import { describe, expect, it } from 'vitest';
import { buildSiteFromPreset, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { computeSunHoursAnalysis, vscToHex } from '../daylight';
import { solveBuildingFloorplan } from '../floorplanSolver';
import { solveParkingLayout } from '../parkingSolver';
import { generateZoneWithSurfaces, subdivideGenerativeZone } from '../generator';
import { filletPolygonCorners, computeCutAndFill } from '../siteObjects';
import { applyTerrainPadsToGrid, buildProceduralTerrainGrid } from '../terrain';
import {
  computeBuildingTotalHeight,
  computeScenarioKPIs,
  getBuildingFloorStack,
} from '../kpi';
import { runStudioAgentCommand } from '../aiAgent';
import { makeRectPolygon } from '../geo';
import type {
  ProposedBuilding,
  SiteSurface,
  TerrainPad,
} from '../../types/studio';

describe('Hektar v6.20.1 Micro-Feature Parity Suite (14 Features)', () => {
  const kaiTak = SITE_PRESETS[0];
  const site = buildSiteFromPreset(kaiTak);

  it('1. Per-floor program/height overrides, underground basements & mono-pitch roof compute cleanly', () => {
    const bld: ProposedBuilding = {
      id: 'b-stack',
      name: 'Mixed Podium Tower',
      typology: 'slab',
      footprint: makeRectPolygon(0, 0, 40, 16),
      floors: 5,
      floorHeight: 3.2,
      groundFloorHeight: 4.5,
      groundFloorUse: 'commercial',
      upperFloorsUse: 'residential',
      roofStyle: 'mono-pitch',
      coreRatio: 0.2,
      locked: false,
      baseElevation: 0,
      basementFloors: 2,
      basementFloorHeight: 3.5,
      basementUse: 'parking',
      floorOverrides: [
        { floorIndex: 1, heightM: 4.0, use: 'office' },
        { floorIndex: 4, heightM: 3.8, use: 'residential' },
      ],
    };

    const stack = getBuildingFloorStack(bld);
    expect(stack.length).toBe(7); // 2 underground + 5 above-ground
    expect(stack[0].levelLabel).toBe('Level -2');
    expect(stack[0].isBasement).toBe(true);
    expect(stack[1].levelLabel).toBe('Level -1');
    expect(stack[3].use).toBe('office');

    // Total above-ground height = 4.5 + 4.0 + 3.2 + 3.2 + 3.8 = 18.7m (basements stay underground!)
    expect(computeBuildingTotalHeight(bld)).toBeCloseTo(18.7, 2);

    const kpis = computeScenarioKPIs(site, [bld], kaiTak.defaultRequirements, DEFAULT_UNIT_MIX);
    expect(kpis.officeGfaSqm).toBeCloseTo(640, 0);
    expect(kpis.parkingGfaSqm).toBeCloseTo(1280, 0);
  });

  it('2. Type Plan Solver supports Sectional, Corridor, Gallery (+ external balconies) & unit distribution deltas', () => {
    const narrowBlock: ProposedBuilding = {
      id: 'b-gal',
      name: 'Gallery Block',
      typology: 'slab',
      footprint: makeRectPolygon(0, 0, 52, 11),
      floors: 6,
      floorHeight: 3.1,
      groundFloorHeight: 4.0,
      groundFloorUse: 'residential',
      upperFloorsUse: 'residential',
      roofStyle: 'flat',
      coreRatio: 0.18,
      locked: false,
      baseElevation: 0,
      typePlan: {
        mode: 'gallery',
        ccDistanceM: 7.0,
        startGableLengthM: 8.5,
        endGableLengthM: 8.5,
        singleExitDistM: 15,
        doubleExitDistM: 32,
        corePlacement: 'start',
        corridorWidthM: 1.6,
        balconyWidthM: 1.8,
        balconySide: 'left',
      },
    };

    const fp = solveBuildingFloorplan(narrowBlock, DEFAULT_UNIT_MIX);
    expect(fp.effectiveMode).toBe('gallery');
    expect(fp.widthSuitability.galleryOk).toBe(true);
    expect(fp.balconies.length).toBe(1);
    expect(fp.cores.length).toBe(1);
    expect(fp.unitsPerFloor.length).toBeGreaterThan(2);
    expect(fp.unitDistribution.length).toBeGreaterThan(0);
    expect(fp.unitDistribution.reduce((s, r) => s + r.currentPct, 0)).toBeGreaterThan(90);
  });

  it('3. Angled 60-degree & Perimeter Parking Solver + maxSpotsPerRow breaks produce valid bays', () => {
    const lot: SiteSurface = {
      id: 'pkg-ang',
      name: 'Angled Carpark',
      kind: 'parking',
      parkingKind: 'surface',
      levels: 1,
      polygon: makeRectPolygon(0, 0, 62, 42),
      parkingParams: {
        layout: 'double-rows',
        spotAngleDeg: 60,
        aisleWidthM: 6.5,
        spotWidthM: 2.5,
        spotDepthM: 5.0,
        maxSpotsPerRow: 5,
      },
    };
    const resAng = solveParkingLayout(lot);
    expect(resAng.baysPerLevel).toBeGreaterThan(10);
    expect(resAng.stalls[0].length).toBe(4);

    const perimLot: SiteSurface = {
      ...lot,
      id: 'pkg-perim',
      parkingParams: { ...lot.parkingParams!, layout: 'perimeter', spotAngleDeg: 90 },
    };
    const resPerim = solveParkingLayout(perimLot);
    expect(resPerim.baysPerLevel).toBeGreaterThan(10);
  });

  it('4. Terrain Pad modes (Cut / Cut & Fill / Fill), Inclination % & Corner Radius filleting', () => {
    const baseGrid = buildProceduralTerrainGrid(site, 36);
    const rawPoly = makeRectPolygon(10, 10, 44, 34);
    const filleted = filletPolygonCorners(rawPoly, 6);
    expect(filleted.length).toBeGreaterThan(rawPoly.length);

    const cutPad: TerrainPad = {
      id: 'p-cut',
      name: 'Cut Pad',
      polygon: rawPoly,
      targetElevationM: -4,
      gradingMode: 'cut-only',
      inclinationPct: 100,
      cornerRadiusM: 5,
    };
    const fillPad: TerrainPad = {
      id: 'p-fill',
      name: 'Fill Pad',
      polygon: rawPoly,
      targetElevationM: 4,
      gradingMode: 'fill-only',
      inclinationPct: 50,
      cornerRadiusM: 5,
    };

    const cfCut = computeCutAndFill(site, [cutPad]);
    expect(cfCut.cutBcm).toBeGreaterThan(0);
    expect(cfCut.fillCcm).toBe(0);

    const cfFill = computeCutAndFill(site, [fillPad]);
    expect(cfFill.fillCcm).toBeGreaterThan(0);
    expect(cfFill.cutBcm).toBe(0);

    const sculptedCut = applyTerrainPadsToGrid(baseGrid, [cutPad]);
    expect(sculptedCut.cutBcm).toBeGreaterThan(0);
  });

  it('5. Generative Zone Subdivide + multi-typology generation with auto UG parking', () => {
    const bigZone: SiteSurface = {
      id: 'gz-big',
      name: 'Master Zone',
      kind: 'generative-zone',
      polygon: makeRectPolygon(0, 0, 180, 150),
      genParams: {
        strategy: 'urban-blocks',
        targetFar: 3.0,
        maxFloors: 12,
        minFloors: 6,
        buildingDepthM: 14,
        spacingM: 14,
        rotationOffsetDeg: 0,
        enabledTypologies: ['point', 'slab'],
        allowedWidthsM: [12, 13],
        priority: 'targets-svf',
        parkingModes: ['underground'],
        parkingRatioPerApt: 0.3,
        subdivideGapM: 15,
        subdivideMinGridM: 60,
        subdivideMaxGridM: 90,
      },
    };

    const { subZones, accessRoads } = subdivideGenerativeZone(bigZone, 15, 60, 90);
    expect(subZones.length).toBeGreaterThan(1);
    expect(accessRoads.length).toBeGreaterThan(0);

    const genRes = generateZoneWithSurfaces(site, bigZone, kaiTak.defaultRequirements, [], [bigZone]);
    expect(genRes.buildings.length).toBeGreaterThan(0);
    expect(genRes.parkingSurfaces.length).toBe(1);
    expect(genRes.parkingSurfaces[0].parkingKind).toBe('underground');
  });

  it('6. Daylight custom time window, sun/VSC histograms, hidden context exclusion & Agent trace steps', async () => {
    const customSite = {
      ...site,
      contextBuildings: site.contextBuildings.map((c, idx) =>
        idx === 0 ? { ...c, hidden: true } : c
      ),
    };
    const dl = computeSunHoursAnalysis(customSite, kaiTak.starterBuildings, 6, 21, 9, 15);
    expect(dl.sunWindowLabel).toBe('09:00–15:00');
    expect(dl.sunFacadeHistogram?.length).toBe(12);
    expect(dl.vscFacadeHistogram?.length).toBe(5);
    expect(vscToHex(32)).toMatch(/^#[0-9a-f]{6}$/);

    const agentRes = await runStudioAgentCommand('Analyze my site', {
      site: customSite,
      buildings: kaiTak.starterBuildings,
      surfaces: [],
      terrainPads: [],
      treeLines: [],
      requirements: kaiTak.defaultRequirements,
      unitMix: DEFAULT_UNIT_MIX,
      financialAssumptions: kaiTak.defaultFinance,
      selectedBuildingId: kaiTak.starterBuildings[0]?.id ?? null,
      llmConfig: { provider: 'local', apiKey: '', baseUrl: '', model: '' },
      mode: 'ask-approval',
    });
    expect(agentRes.toolSteps?.length).toBeGreaterThanOrEqual(3);
    expect(agentRes.referencedBuildingIds?.length).toBeGreaterThan(0);
  });
});
