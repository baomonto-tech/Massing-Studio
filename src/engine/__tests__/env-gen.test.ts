import { describe, expect, it } from 'vitest';
import type { LLMConfig, ProposedBuilding, SiteDefinition } from '../../types/studio';
import {
  computeSunHoursAnalysis,
  getSolarArcPoints,
  getSunDirection,
  sunHoursToHex,
  svfToHex,
  vdfToHex,
} from '../daylight';
import { computeWindAnalysis, windVrToHex } from '../wind';
import {
  generateAllOptions,
  generateFromPrompt,
  generateMassingByStrategy,
  generateParetoFrontier,
  type GenerativeStrategy,
} from '../generator';
import {
  insetPolygon,
  makeRectPolygon,
  orientedBoundingBox,
  polygonEncroachesBoundary,
  polygonsOverlap,
} from '../geo';
import { buildSiteFromPreset, DEFAULT_HK_FINANCE, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { computeBuildingTotalHeight } from '../kpi';

function createCleanSite(overrides?: Partial<SiteDefinition>): SiteDefinition {
  const base = buildSiteFromPreset(SITE_PRESETS[0]);
  return {
    ...base,
    contextBuildings: [],
    ...overrides,
  };
}

const LOCAL_LLM_CONFIG: LLMConfig = {
  provider: 'local',
  apiKey: '',
  baseUrl: '',
  model: '',
};

describe('daylight.ts — Solar Geometry, Heliodon Arc, SVF & CIE VDF', () => {
  it('computes accurate sun directions with explicit timezone offsets across HK, Singapore, Stockholm, and London', () => {
    // Hong Kong (UTC+8) on Summer Solstice Jun 21 at 12:30 HKT -> near zenith (~89 deg)
    const hkNoon = getSunDirection([114.2055, 22.3185], 6, 21, 12.5, 8);
    expect(hkNoon.isDaytime).toBe(true);
    expect(hkNoon.altitudeDeg).toBeGreaterThan(80);
    expect(hkNoon.direction.length()).toBeCloseTo(1, 5);

    const hkNight = getSunDirection([114.2055, 22.3185], 6, 21, 2, 8);
    expect(hkNight.isDaytime).toBe(false);
    expect(hkNight.altitudeDeg).toBeLessThan(0);

    // Singapore (103.86°E uses UTC+8, NOT UTC+7 longitude approx!)
    // Explicit UTC+8 vs fallback UTC+7 must differ meaningfully in the morning (08:00 SGT)
    const sgExplicit = getSunDirection([103.864, 1.2755], 3, 21, 8, 8);
    const sgApprox = getSunDirection([103.864, 1.2755], 3, 21, 8); // approx Math.round(103.86/15) = 7
    expect(sgExplicit.isDaytime).toBe(true);
    expect(Math.abs(sgExplicit.altitudeDeg - sgApprox.altitudeDeg)).toBeGreaterThan(10);
    // At 13:05 SGT on equinox, Singapore sun is almost directly overhead
    const sgNoon = getSunDirection([103.864, 1.2755], 3, 21, 13.1, 8);
    expect(sgNoon.altitudeDeg).toBeGreaterThan(85);

    // Stockholm (UTC+1) on Jun 21 at 12:00 CET -> ~54 deg altitude, long summer daylight
    const stoNoon = getSunDirection([18.0998, 59.3026], 6, 21, 12, 1);
    expect(stoNoon.isDaytime).toBe(true);
    expect(stoNoon.altitudeDeg).toBeGreaterThan(48);
    expect(stoNoon.altitudeDeg).toBeLessThan(60);

    // London (UTC+0) on Dec 21 at 12:00 GMT -> low winter sun ~15 deg, South azimuth (~180 deg)
    const lonWinter = getSunDirection([-0.0195, 51.5045], 12, 21, 12, 0);
    expect(lonWinter.isDaytime).toBe(true);
    expect(lonWinter.altitudeDeg).toBeGreaterThan(12);
    expect(lonWinter.altitudeDeg).toBeLessThan(18);
    expect(lonWinter.azimuthDeg).toBeGreaterThan(165);
    expect(lonWinter.azimuthDeg).toBeLessThan(195);
  });

  it('generates 3D Heliodon solar arc points and hourly ticks', () => {
    const hkArc = getSolarArcPoints([114.2055, 22.3185], 6, 21, 8, 100);
    expect(hkArc.points.length).toBeGreaterThan(20);
    expect(hkArc.ticks.length).toBeGreaterThanOrEqual(11);
    expect(hkArc.sunriseHour).not.toBeNull();
    expect(hkArc.sunsetHour).not.toBeNull();
    expect((hkArc.sunsetHour ?? 0) - (hkArc.sunriseHour ?? 0)).toBeGreaterThan(12);
    expect(hkArc.maxAltitudeDeg).toBeGreaterThan(80);

    // Points sit on sphere of radius ~100m
    const midPt = hkArc.points[Math.floor(hkArc.points.length / 2)];
    expect(Math.hypot(midPt[0], midPt[1], midPt[2])).toBeCloseTo(100, 0);

    // Stockholm summer solstice has > 17h daylight
    const stoArc = getSolarArcPoints([18.0998, 59.3026], 6, 21, 1, 120);
    expect((stoArc.sunsetHour ?? 0) - (stoArc.sunriseHour ?? 0)).toBeGreaterThan(17);
  });

  it('computes near-1.0 SVF on an empty site and lower SVF/VDF in a dense enclosed courtyard', () => {
    const emptySite = createCleanSite({
      boundary: makeRectPolygon(0, 0, 80, 60, 0),
    });

    const openResult = computeSunHoursAnalysis(emptySite, [], 6, 21);
    expect(openResult.cells.length).toBeGreaterThan(40);
    expect(openResult.avgCourtyardSvf).toBeGreaterThan(0.98);
    expect(openResult.avgCourtyardSunHours).toBeGreaterThan(10);
    expect(openResult.pctMeeting4h).toBe(100);

    // Dense deep courtyard (tall narrow walls surrounding a tight inner well)
    const denseCourtyard: ProposedBuilding = {
      id: 'b-deep-court',
      name: 'Deep Enclosed Courtyard',
      typology: 'courtyard',
      footprint: makeRectPolygon(0, 0, 72, 52, 0),
      hole: makeRectPolygon(0, 0, 26, 20, 0),
      floors: 18,
      floorHeight: 3.2,
      groundFloorHeight: 4.5,
      groundFloorUse: 'commercial',
      upperFloorsUse: 'residential',
      roofStyle: 'flat',
      coreRatio: 0.2,
      locked: false,
      baseElevation: 0,
    };

    const denseResult = computeSunHoursAnalysis(emptySite, [denseCourtyard], 12, 21);
    expect(denseResult.cells.length).toBeGreaterThan(0);
    expect(denseResult.avgCourtyardSvf).toBeLessThan(openResult.avgCourtyardSvf - 0.25);
    expect(denseResult.buildingVdfScores['b-deep-court']).toBeGreaterThan(0);
    expect(denseResult.buildingVdfScores['b-deep-court']).toBeLessThan(35);
    expect(denseResult.avgVdfPct).toBeGreaterThan(0);
    // Inner low-tier faces in a 58m-tall 20m-wide well should drop below 8% VDF, reducing pass rate below 100%
    expect(denseResult.pctFacadesMeeting8Vdf).toBeLessThan(100);
    expect(denseResult.pctFacadesMeeting4Vdf).toBeGreaterThanOrEqual(denseResult.pctFacadesMeeting8Vdf);

    // Verify color ramps
    expect(sunHoursToHex(6, 12)).toMatch(/^#[0-9a-f]{6}$/);
    expect(svfToHex(0.72)).toMatch(/^#[0-9a-f]{6}$/);
    expect(vdfToHex(3.2)).toMatch(/^#[0-9a-f]{6}$/);
    expect(vdfToHex(12.5)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('wind.ts — AVA Directional FAR_theta, Permeability & 3D Streamlines', () => {
  const site = createCleanSite({
    boundary: makeRectPolygon(0, 0, 100, 80, 0),
    prevailingWindDeg: 0, // Wind from North blowing South (+Z), perpendicular axis is East-West (X)
  });

  it('detects wall-effect for a wide continuous tall slab vs good FAR for slender spaced towers', () => {
    const wallSlab: ProposedBuilding = {
      id: 'b-wall',
      name: 'Wall-Effect Slab',
      typology: 'slab',
      footprint: makeRectPolygon(0, 0, 90, 16, 0),
      floors: 20,
      floorHeight: 3.2,
      groundFloorHeight: 4.5,
      groundFloorUse: 'commercial',
      upperFloorsUse: 'residential',
      roofStyle: 'flat',
      coreRatio: 0.2,
      locked: false,
      baseElevation: 0,
    };

    const wallRes = computeWindAnalysis(site, [wallSlab], 0, 'N');
    // 90m width * 65.3m height / 8000m² = 0.735 -> wall-effect (> 0.60)
    expect(wallRes.frontalAreaRatio).toBeGreaterThan(0.6);
    expect(wallRes.frontalAreaStatus).toBe('wall-effect');
    expect(wallRes.podiumPermeabilityPct).toBeLessThanOrEqual(15);
    expect(wallRes.directionalFar).toHaveLength(8);
    // East-West wind (90 deg) sees only the 16m narrow end -> much lower FAR
    const eastFar = wallRes.directionalFar.find((d) => d.label === 'E')!.far;
    expect(eastFar).toBeLessThan(wallRes.frontalAreaRatio * 0.35);

    const slenderTowers: ProposedBuilding[] = [
      {
        ...wallSlab,
        id: 't-1',
        name: 'Slender Tower West',
        typology: 'tower',
        footprint: makeRectPolygon(-30, 0, 16, 16, 0),
        floors: 16,
      },
      {
        ...wallSlab,
        id: 't-2',
        name: 'Slender Tower East',
        typology: 'tower',
        footprint: makeRectPolygon(30, 0, 16, 16, 0),
        floors: 16,
      },
    ];

    const towerRes = computeWindAnalysis(site, slenderTowers, 0, 'N');
    // 2 * 16m * 52.5m / 8000m² = 0.21 -> good (< 0.35)
    expect(towerRes.frontalAreaRatio).toBeLessThan(0.35);
    expect(towerRes.frontalAreaStatus).toBe('good');
    expect(towerRes.podiumPermeabilityPct).toBeGreaterThan(60);
    expect(towerRes.breezewayClearWidthM).toBeGreaterThanOrEqual(40);
    expect(towerRes.avgPedestrianVr).toBeGreaterThan(wallRes.avgPedestrianVr);

    // Streamlines & velocity cells
    expect(towerRes.cells.length).toBeGreaterThan(40);
    expect(towerRes.streamlines.length).toBeGreaterThanOrEqual(16);
    for (const s of towerRes.streamlines) {
      expect(s.points.length).toBeGreaterThan(10);
      expect(s.velocityRatio).toBeGreaterThanOrEqual(0.1);
      expect(s.velocityRatio).toBeLessThanOrEqual(1.4);
    }

    expect(windVrToHex(0.2)).toMatch(/^#[0-9a-f]{6}$/);
    expect(windVrToHex(0.95)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('generator.ts — OBB Alignment, Locked Preservation, Iterative Edits & Pareto Frontier', () => {
  it('aligns all 6 strategies to a 30-degree rotated parcel OBB with strict containment', () => {
    const angle30 = Math.PI / 6; // 30 degrees
    const rotatedBoundary = makeRectPolygon(0, 0, 112, 82, angle30);
    const site = createCleanSite({ boundary: rotatedBoundary });
    const req = SITE_PRESETS[0].defaultRequirements;
    const buildable = insetPolygon(site.boundary, req.setbackM, site.center);
    const buildableObb = orientedBoundingBox(buildable);

    const strategies: GenerativeStrategy[] = [
      'courtyard',
      'solar-slabs',
      'podium-towers',
      'urban-blocks',
      'point-towers',
      'stepped-terraces',
    ];

    for (const s of strategies) {
      const opt = generateMassingByStrategy(site, req, [], s);
      expect(opt.buildings.length).toBeGreaterThan(0);

      for (const b of opt.buildings) {
        // Strict containment inside buildable envelope
        expect(polygonEncroachesBoundary(b.footprint, buildable, site.center)).toBe(false);

        // Building OBB angle must align with parcel OBB (mod 90 deg) within ~4 degrees
        const bObb = orientedBoundingBox(b.footprint);
        const rawDiff = Math.abs(bObb.angleRad - buildableObb.angleRad);
        const mod90 = Math.min(rawDiff, Math.abs(rawDiff - Math.PI / 2), Math.abs(rawDiff - Math.PI));
        expect((mod90 * 180) / Math.PI).toBeLessThan(4.5);
      }
    }
  });

  it('strictly preserves locked buildings and avoids overlapping them', () => {
    const preset = SITE_PRESETS[0];
    const site = buildSiteFromPreset(preset);
    const req = preset.defaultRequirements;

    const lockedBuilding: ProposedBuilding = {
      id: 'b-heritage-locked',
      name: 'Locked Heritage Hall',
      typology: 'slab',
      footprint: makeRectPolygon(-22, 0, 26, 22, 0),
      floors: 6,
      floorHeight: 3.5,
      groundFloorHeight: 4.8,
      groundFloorUse: 'civic',
      upperFloorsUse: 'civic',
      roofStyle: 'gabled',
      coreRatio: 0.2,
      locked: true,
      baseElevation: 0,
    };

    const options = generateAllOptions(site, req, [lockedBuilding]);
    expect(options).toHaveLength(6);

    for (const opt of options) {
      const kept = opt.buildings.find((b) => b.id === lockedBuilding.id);
      expect(kept).toBeDefined();
      expect(kept!.floors).toBe(lockedBuilding.floors);
      expect(kept!.locked).toBe(true);

      const lockedTop = computeBuildingTotalHeight(lockedBuilding);
      for (const other of opt.buildings) {
        if (other.id === lockedBuilding.id) continue;
        const otherTop = computeBuildingTotalHeight(other);
        const sameTier =
          other.baseElevation < lockedTop - 0.15 && lockedBuilding.baseElevation < otherTop - 0.15;
        if (sameTier) {
          expect(
            polygonsOverlap(
              { outer: other.footprint, hole: other.hole },
              { outer: lockedBuilding.footprint, hole: lockedBuilding.hole },
              site.center
            )
          ).toBe(false);
        }
      }
    }
  });

  it('supports iterative natural-language edits on existing unlocked buildings', async () => {
    const preset = SITE_PRESETS[0];
    const site = buildSiteFromPreset(preset);
    const req = preset.defaultRequirements;
    const starter = preset.starterBuildings.map((b) => ({
      ...b,
      locked: b.id === 'b-tower-e', // Lock Tower 2 (East) to ensure it is untouched
    }));

    // 1. Raise Tower 1 by 3 floors
    const raised = await generateFromPrompt(
      'raise Tower 1 by 3 floors',
      site,
      req,
      starter,
      LOCAL_LLM_CONFIG
    );
    const t1Before = starter.find((b) => b.id === 'b-tower-w')!;
    const t1After = raised.buildings.find((b) => b.id === 'b-tower-w')!;
    const t2LockedBefore = starter.find((b) => b.id === 'b-tower-e')!;
    const t2LockedAfter = raised.buildings.find((b) => b.id === 'b-tower-e')!;
    expect(t1After.floors).toBe(t1Before.floors + 3);
    expect(t2LockedAfter.floors).toBe(t2LockedBefore.floors);

    // 2. Lower podium (and verify perched unlocked tower shifts baseElevation cleanly)
    const lowered = await generateFromPrompt(
      'lower podium',
      site,
      req,
      starter,
      LOCAL_LLM_CONFIG
    );
    const podBefore = starter.find((b) => b.id === 'b-podium')!;
    const podAfter = lowered.buildings.find((b) => b.id === 'b-podium')!;
    expect(podAfter.floors).toBe(podBefore.floors - 1);
    const t1Lowered = lowered.buildings.find((b) => b.id === 'b-tower-w')!;
    expect(t1Lowered.baseElevation).toBeCloseTo(computeBuildingTotalHeight(podAfter), 1);

    // 3. Rotate unlocked buildings by 15 degrees
    const rotated = await generateFromPrompt(
      'rotate 15 degrees',
      site,
      req,
      starter,
      LOCAL_LLM_CONFIG
    );
    const villaBefore = starter.find((b) => b.id === 'b-slab-s')!;
    const villaAfter = rotated.buildings.find((b) => b.id === 'b-slab-s')!;
    expect(villaAfter.footprint[0][0]).not.toBeCloseTo(villaBefore.footprint[0][0], 2);
    // Locked Tower 2 unchanged
    expect(rotated.buildings.find((b) => b.id === 'b-tower-e')!.footprint[0][0]).toBeCloseTo(
      t2LockedBefore.footprint[0][0],
      5
    );

    // 4. Add sky garden
    const skyGarden = await generateFromPrompt(
      'add sky garden to slab',
      site,
      req,
      starter,
      LOCAL_LLM_CONFIG
    );
    expect(skyGarden.buildings.find((b) => b.id === 'b-slab-s')!.hasSkyGarden).toBe(true);

    // 5. Roof style edit
    const stepped = await generateFromPrompt(
      'make slab roof stepped',
      site,
      req,
      starter,
      LOCAL_LLM_CONFIG
    );
    expect(stepped.buildings.find((b) => b.id === 'b-slab-s')!.roofStyle).toBe('stepped');
  });

  it('generates a multi-objective Pareto frontier with valid non-dominated candidates', () => {
    const preset = SITE_PRESETS[0];
    const site = buildSiteFromPreset(preset);
    const req = preset.defaultRequirements;

    const candidates = generateParetoFrontier(
      site,
      req,
      DEFAULT_UNIT_MIX,
      [],
      DEFAULT_HK_FINANCE
    );

    expect(candidates.length).toBeGreaterThanOrEqual(20);
    expect(candidates.length).toBeLessThanOrEqual(24);

    const optimal = candidates.filter((c) => c.isParetoOptimal);
    expect(optimal.length).toBeGreaterThanOrEqual(1);

    // Verify all fields are finite & well-bounded
    for (const c of candidates) {
      expect(c.far).toBeGreaterThan(0);
      expect(c.totalGfaSqm).toBeGreaterThan(0);
      expect(c.maxHeightM).toBeGreaterThan(0);
      expect(c.sbdgPermeabilityPct).toBeGreaterThanOrEqual(0);
      expect(c.sbdgPermeabilityPct).toBeLessThanOrEqual(100);
      expect(c.windFar).toBeGreaterThanOrEqual(0);
      expect(c.daylightProxyScore).toBeGreaterThanOrEqual(10);
      expect(c.daylightProxyScore).toBeLessThanOrEqual(100);
      expect(c.complianceScore).toBeGreaterThanOrEqual(0);
      expect(c.complianceScore).toBeLessThanOrEqual(100);
      expect(Number.isFinite(c.profitOnCostPct)).toBe(true);
      expect(Number.isFinite(c.rlvM)).toBe(true);
    }

    // Verify true non-dominance: no optimal candidate is strictly dominated across (far, environmentalScore, complianceScore+rlv)
    const maxRlv = Math.max(1, ...candidates.map((c) => c.rlvM));
    const obj = (c: (typeof candidates)[number]) => [
      c.far,
      c.environmentalScore,
      c.complianceScore * 0.6 +
        Math.max(0, c.rlvM / maxRlv) * 40 * 0.7 +
        Math.max(-10, Math.min(20, c.profitOnCostPct * 0.5)),
    ];

    for (const opt of optimal) {
      const oo = obj(opt);
      for (const other of candidates) {
        if (other.id === opt.id) continue;
        const ot = obj(other);
        const dominates =
          ot[0] >= oo[0] - 1e-6 &&
          ot[1] >= oo[1] - 1e-6 &&
          ot[2] >= oo[2] - 1e-6 &&
          (ot[0] > oo[0] + 1e-6 || ot[1] > oo[1] + 1e-6 || ot[2] > oo[2] + 1e-6);
        expect(dominates).toBe(false);
      }
    }
  });
});
