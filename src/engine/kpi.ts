import type {
  BprScheduleLimits,
  BuildingMetrics,
  BuildingUse,
  FinancialAssumptions,
  ProjectRequirements,
  ProposedBuilding,
  ScenarioKPIs,
  SiteClass,
  SiteDefinition,
  SiteSurface,
  TerrainPad,
  TreeLine,
  UnitTemplate,
} from '../types/studio';
import { computeFinancialSummary } from './finance';
import {
  insetPolygon,
  polygonArea,
  polygonAreaWithHole,
  polygonEncroachesBoundary,
  polygonsOverlap,
  unionPolygonsArea,
} from './geo';
import { DEFAULT_HK_FINANCE } from './presets';
import { computeSbdgReport } from './sbdg';
import { computePhasingAndReconciliation } from './phasing';
import { computeCarbonAndSolarSummary } from './carbon';
import {
  computeBuildingCores,
  computeCutAndFill,
  computeParkingBays,
  computeZonedStats,
  sampleTreeLinePositions,
} from './siteObjects';

export interface BprScheduleBand {
  maxHeightM: number;
  heightBandLabel: string;
  domScPct: Record<SiteClass, number>;
  domPr: Record<SiteClass, number>;
  nonDomScPct: Record<SiteClass, number>;
  nonDomPr: Record<SiteClass, number>;
}

/**
 * Exact 12-band Hong Kong Building (Planning) Regulations (Cap. 123F) First Schedule.
 */
export const BPR_FIRST_SCHEDULE: readonly BprScheduleBand[] = [
  {
    maxHeightM: 15,
    heightBandLabel: '≤ 15m',
    domScPct: { A: 66.6, B: 75, C: 80 },
    domPr: { A: 3.3, B: 3.75, C: 4.0 },
    nonDomScPct: { A: 100, B: 100, C: 100 },
    nonDomPr: { A: 5.0, B: 5.0, C: 5.0 },
  },
  {
    maxHeightM: 18,
    heightBandLabel: '15–18m',
    domScPct: { A: 60, B: 67, C: 72 },
    domPr: { A: 3.6, B: 4.0, C: 4.3 },
    nonDomScPct: { A: 97.5, B: 97.5, C: 97.5 },
    nonDomPr: { A: 5.8, B: 5.8, C: 5.8 },
  },
  {
    maxHeightM: 21,
    heightBandLabel: '18–21m',
    domScPct: { A: 56, B: 62, C: 67 },
    domPr: { A: 3.9, B: 4.3, C: 4.7 },
    nonDomScPct: { A: 95, B: 95, C: 95 },
    nonDomPr: { A: 6.7, B: 6.7, C: 6.7 },
  },
  {
    maxHeightM: 24,
    heightBandLabel: '21–24m',
    domScPct: { A: 52, B: 58, C: 63 },
    domPr: { A: 4.2, B: 4.6, C: 5.0 },
    nonDomScPct: { A: 92, B: 92, C: 92 },
    nonDomPr: { A: 7.4, B: 7.4, C: 7.4 },
  },
  {
    maxHeightM: 27,
    heightBandLabel: '24–27m',
    domScPct: { A: 49, B: 55, C: 59 },
    domPr: { A: 4.4, B: 4.9, C: 5.3 },
    nonDomScPct: { A: 89, B: 89, C: 89 },
    nonDomPr: { A: 8.0, B: 8.0, C: 8.0 },
  },
  {
    maxHeightM: 30,
    heightBandLabel: '27–30m',
    domScPct: { A: 46, B: 52, C: 55 },
    domPr: { A: 4.6, B: 5.2, C: 5.5 },
    nonDomScPct: { A: 85, B: 85, C: 85 },
    nonDomPr: { A: 8.5, B: 8.5, C: 8.5 },
  },
  {
    maxHeightM: 36,
    heightBandLabel: '30–36m',
    domScPct: { A: 42, B: 47.5, C: 50 },
    domPr: { A: 5.0, B: 5.7, C: 6.0 },
    nonDomScPct: { A: 80, B: 82.5, C: 85 },
    nonDomPr: { A: 9.5, B: 9.9, C: 10.2 },
  },
  {
    maxHeightM: 43,
    heightBandLabel: '36–43m',
    domScPct: { A: 39, B: 44, C: 47 },
    domPr: { A: 5.4, B: 6.1, C: 6.5 },
    nonDomScPct: { A: 75, B: 77.5, C: 80 },
    nonDomPr: { A: 10.5, B: 10.8, C: 11.2 },
  },
  {
    maxHeightM: 49,
    heightBandLabel: '43–49m',
    domScPct: { A: 37, B: 41, C: 44 },
    domPr: { A: 5.9, B: 6.5, C: 7.0 },
    nonDomScPct: { A: 69, B: 72.5, C: 75 },
    nonDomPr: { A: 11.0, B: 11.6, C: 12.0 },
  },
  {
    maxHeightM: 55,
    heightBandLabel: '49–55m',
    domScPct: { A: 35, B: 39, C: 42 },
    domPr: { A: 6.3, B: 7.0, C: 7.5 },
    nonDomScPct: { A: 64, B: 67.5, C: 70 },
    nonDomPr: { A: 11.5, B: 12.1, C: 12.6 },
  },
  {
    maxHeightM: 61,
    heightBandLabel: '55–61m',
    domScPct: { A: 34, B: 38, C: 41 },
    domPr: { A: 6.8, B: 7.6, C: 8.0 },
    nonDomScPct: { A: 60, B: 62.5, C: 65 },
    nonDomPr: { A: 12.2, B: 12.5, C: 13.0 },
  },
  {
    maxHeightM: Infinity,
    heightBandLabel: '> 61m',
    domScPct: { A: 33.33, B: 37.5, C: 40 },
    domPr: { A: 8.0, B: 9.0, C: 10.0 },
    nonDomScPct: { A: 60, B: 62.5, C: 65 },
    nonDomPr: { A: 15.0, B: 15.0, C: 15.0 },
  },
];

export interface BprScheduleLookupResult {
  heightBandLabel: string;
  maxDomScPct: number;
  maxDomPr: number;
  maxNonDomScPct: number;
  maxNonDomPr: number;
}

/**
 * Look up statutory Domestic & Non-Domestic Site Coverage and Plot Ratio limits
 * from the 12-band Hong Kong B(P)R First Schedule.
 */
export function lookupBprFirstSchedule(
  maxHeightM: number,
  siteClass: SiteClass
): BprScheduleLookupResult {
  const h = Math.max(0, maxHeightM);
  const band =
    BPR_FIRST_SCHEDULE.find((row) => h <= row.maxHeightM) ??
    BPR_FIRST_SCHEDULE[BPR_FIRST_SCHEDULE.length - 1];

  return {
    heightBandLabel: band.heightBandLabel,
    maxDomScPct: band.domScPct[siteClass],
    maxDomPr: band.domPr[siteClass],
    maxNonDomScPct: band.nonDomScPct[siteClass],
    maxNonDomPr: band.nonDomPr[siteClass],
  };
}

export interface FloorStackEntry {
  levelLabel: string;
  isBasement: boolean;
  floorIndex: number;
  heightM: number;
  use: BuildingUse;
  elevationM: number;
}

/**
 * Return the complete level stack (underground basements Level -N..-1 followed by above-ground
 * Level 0..N-1) honoring per-floor height/use overrides cleanly.
 */
export function getBuildingFloorStack(b: ProposedBuilding): FloorStackEntry[] {
  const stack: FloorStackEntry[] = [];
  const basementCount = Math.max(0, Math.min(6, Math.round(b.basementFloors ?? 0)));
  const bH = Math.max(2.4, b.basementFloorHeight ?? 3.2);
  const bUse = b.basementUse ?? 'parking';

  for (let bi = basementCount; bi >= 1; bi--) {
    stack.push({
      levelLabel: `Level -${bi}`,
      isBasement: true,
      floorIndex: -bi,
      heightM: bH,
      use: bUse,
      elevationM: b.baseElevation - bi * bH,
    });
  }

  const overrides = new Map<number, { heightM?: number; use?: BuildingUse }>();
  for (const ov of b.floorOverrides ?? []) {
    overrides.set(ov.floorIndex, ov);
  }

  const floors = Math.max(1, Math.round(b.floors));
  let curY = b.baseElevation;
  for (let f = 0; f < floors; f++) {
    const ov = overrides.get(f);
    const defaultH = f === 0 ? b.groundFloorHeight : b.floorHeight;
    const defaultUse = f === 0 ? b.groundFloorUse : b.upperFloorsUse;
    const heightM = ov?.heightM ?? defaultH;
    const use = ov?.use ?? defaultUse;
    stack.push({
      levelLabel: `Level ${f}`,
      isBasement: false,
      floorIndex: f,
      heightM,
      use,
      elevationM: curY,
    });
    curY += heightM;
  }

  return stack;
}

export function computeBuildingTotalHeight(b: ProposedBuilding): number {
  return b.baseElevation + computeBuildingOwnHeight(b);
}

export function computeBuildingOwnHeight(b: ProposedBuilding): number {
  const floors = Math.max(1, Math.round(b.floors));
  if (!b.floorOverrides || b.floorOverrides.length === 0) {
    return b.groundFloorHeight + Math.max(0, floors - 1) * b.floorHeight;
  }
  const overrides = new Map(b.floorOverrides.map((o) => [o.floorIndex, o.heightM]));
  let total = 0;
  for (let f = 0; f < floors; f++) {
    total += overrides.get(f) ?? (f === 0 ? b.groundFloorHeight : b.floorHeight);
  }
  return total;
}

/**
 * Compute exact effective floor count matching 3D stepped-roof taper geometry:
 * top floor scales by 0.78^2 = 0.6084, second-from-top scales by 0.89^2 = 0.7921.
 */
export function computeEffectiveFloors(b: ProposedBuilding): number {
  const floors = Math.max(1, Math.round(b.floors));
  if (b.roofStyle === 'stepped' && floors >= 5) {
    return floors - 2 + 0.89 * 0.89 + 0.78 * 0.78;
  }
  return floors;
}

/**
 * Solve integer unit counts per building floorplate from net residential area & unit mix target shares.
 */
export function distributeUnits(
  residentialNfaSqm: number,
  unitMix: UnitTemplate[]
): { totalUnits: number; breakdown: Record<string, number> } {
  const breakdown: Record<string, number> = {};
  for (const tpl of unitMix) breakdown[tpl.id] = 0;
  if (residentialNfaSqm < 25 || unitMix.length === 0) {
    return { totalUnits: 0, breakdown };
  }

  const totalShare = unitMix.reduce((acc, t) => acc + Math.max(0, t.targetShare), 0);
  if (totalShare <= 0) return { totalUnits: 0, breakdown };

  // Weighted average unit size
  const weightedAvgArea = unitMix.reduce(
    (acc, t) => acc + (Math.max(0, t.targetShare) / totalShare) * Math.max(18, t.areaSqm),
    0
  );

  const estimatedTotal = Math.floor(residentialNfaSqm / Math.max(20, weightedAvgArea));
  if (estimatedTotal <= 0) return { totalUnits: 0, breakdown };

  // Largest-remainder apportionment to match targetShare percentages
  const exact = unitMix.map((t) => {
    const raw = (estimatedTotal * Math.max(0, t.targetShare)) / totalShare;
    return {
      id: t.id,
      area: Math.max(18, t.areaSqm),
      floor: Math.floor(raw),
      rem: raw - Math.floor(raw),
    };
  });

  let assigned = exact.reduce((a, e) => a + e.floor, 0);
  const sortedByRem = [...exact].sort((a, b) => b.rem - a.rem);
  let i = 0;
  while (assigned < estimatedTotal && sortedByRem.length > 0) {
    sortedByRem[i % sortedByRem.length].floor += 1;
    assigned++;
    i++;
  }

  // Verify total area doesn't exceed available residential NFA
  let usedArea = exact.reduce((a, e) => a + e.floor * e.area, 0);
  while (usedArea > residentialNfaSqm + 15) {
    const candidate = [...exact]
      .filter((e) => e.floor > 0)
      .sort((a, b) => b.area - a.area)[0];
    if (!candidate) break;
    candidate.floor -= 1;
    usedArea -= candidate.area;
  }

  let totalUnits = 0;
  for (const e of exact) {
    breakdown[e.id] = e.floor;
    totalUnits += e.floor;
  }
  return { totalUnits, breakdown };
}

export function computeScenarioKPIs(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  requirements: ProjectRequirements,
  unitMix: UnitTemplate[],
  financialAssumptions?: FinancialAssumptions,
  surfaces: SiteSurface[] = [],
  terrainPads: TerrainPad[] = [],
  treeLines: TreeLine[] = []
): ScenarioKPIs {
  const siteAreaSqm = Math.max(1, polygonArea(site.boundary));
  const buildablePoly = insetPolygon(site.boundary, requirements.setbackM, site.center);
  const buildableAreaSqm = Math.max(0, polygonArea(buildablePoly));

  // Precompute pairwise same-elevation-tier footprint overlaps
  const overlapFlags = new Array<boolean>(buildings.length).fill(false);
  let overlapCount = 0;
  for (let i = 0; i < buildings.length; i++) {
    const a = buildings[i];
    const aTop = computeBuildingTotalHeight(a);
    for (let j = i + 1; j < buildings.length; j++) {
      const b = buildings[j];
      const bTop = computeBuildingTotalHeight(b);
      const sameTier = a.baseElevation < bTop - 0.1 && b.baseElevation < aTop - 0.1;
      if (!sameTier) continue;
      if (
        polygonsOverlap(
          { outer: a.footprint, hole: a.hole },
          { outer: b.footprint, hole: b.hole },
          site.center
        )
      ) {
        overlapFlags[i] = true;
        overlapFlags[j] = true;
        overlapCount += 1;
      }
    }
  }

  let totalGfaSqm = 0;
  let totalNfaSqm = 0;
  let domesticGfaSqm = 0;
  let nonDomesticGfaSqm = 0;
  let residentialGfaSqm = 0;
  let commercialGfaSqm = 0;
  let officeGfaSqm = 0;
  let civicGfaSqm = 0;
  let parkingGfaSqm = 0;
  let residentialNfaSqm = 0;
  let commercialNfaSqm = 0;
  let officeNfaSqm = 0;
  let podiumGfaSqm = 0;
  let towerGfaSqm = 0;
  let maxBuildingHeightM = 0;
  let totalUnits = 0;
  let totalFloorsSum = 0;
  let circulationCores = 0;
  let setbackEncroachmentCount = 0;

  const totalUnitBreakdown: Record<string, number> = {};
  for (const tpl of unitMix) totalUnitBreakdown[tpl.id] = 0;

  const buildingMetrics: BuildingMetrics[] = [];

  for (let idx = 0; idx < buildings.length; idx++) {
    const b = buildings[idx];
    const fpArea = polygonAreaWithHole(b.footprint, b.hole);
    const floors = Math.max(1, Math.round(b.floors));
    const totalHeightM = computeBuildingTotalHeight(b);
    const effectiveFloors = computeEffectiveFloors(b);

    const gfa = fpArea * effectiveFloors;
    const effRatio = Math.max(0.5, Math.min(0.95, 1 - b.coreRatio));
    const nfa = gfa * effRatio;

    const gfGfa = fpArea;
    const upperGfa = Math.max(0, gfa - gfGfa);

    let bResGfa = 0;
    let bComGfa = 0;
    let bOffGfa = 0;
    let bCivicGfa = 0;
    let bParkingGfa = 0;

    const addUse = (use: ProposedBuilding['groundFloorUse'], area: number) => {
      if (use === 'residential') bResGfa += area;
      else if (use === 'commercial') bComGfa += area;
      else if (use === 'office') bOffGfa += area;
      else if (use === 'civic') bCivicGfa += area;
      else if (use === 'parking') bParkingGfa += area;
      else if (use === 'mixed') {
        bResGfa += area * 0.65;
        bComGfa += area * 0.35;
      }
    };

    const hasStackOverrides =
      (b.floorOverrides && b.floorOverrides.length > 0) || (b.basementFloors ?? 0) > 0;

    if (hasStackOverrides) {
      const stack = getBuildingFloorStack(b);
      let aboveGfa = 0;
      for (const lv of stack) {
        if (lv.isBasement) {
          addUse(lv.use, fpArea);
          continue;
        }
        let scaleArea = 1;
        if (b.roofStyle === 'stepped' && floors >= 5) {
          if (lv.floorIndex === floors - 1) scaleArea = 0.78 * 0.78;
          else if (lv.floorIndex === floors - 2) scaleArea = 0.89 * 0.89;
        }
        const lvArea = fpArea * scaleArea;
        aboveGfa += lvArea;
        addUse(lv.use, lvArea);
      }
      // Keep primary gfa equal to above-ground accountable GFA when basements are parking
      if ((b.basementFloors ?? 0) > 0 && b.basementUse && b.basementUse !== 'parking') {
        totalGfaSqm += (b.basementFloors ?? 0) * fpArea;
      }
      void aboveGfa;
    } else {
      addUse(b.groundFloorUse, gfGfa);
      addUse(b.upperFloorsUse, upperGfa);
    }

    const bDomGfa = bResGfa;
    const bNonDomGfa = bComGfa + bOffGfa + bCivicGfa + bParkingGfa;

    const bResNfa = bResGfa * effRatio;
    const bComNfa = bComGfa * effRatio;
    const bOffNfa = bOffGfa * effRatio;

    const { totalUnits: bUnits, breakdown: bUnitBreakdown } = distributeUnits(bResNfa, unitMix);

    const encroachesSetback = polygonEncroachesBoundary(b.footprint, buildablePoly, site.center);
    if (encroachesSetback) setbackEncroachmentCount += 1;

    const refugeFloorsNeeded = floors > 25 ? Math.floor((floors - 1) / 25) : 0;

    if (totalHeightM <= 15.05) {
      podiumGfaSqm += gfa;
    } else {
      towerGfaSqm += gfa;
    }

    totalGfaSqm += gfa;
    totalNfaSqm += nfa;
    domesticGfaSqm += bDomGfa;
    nonDomesticGfaSqm += bNonDomGfa;
    residentialGfaSqm += bResGfa;
    commercialGfaSqm += bComGfa;
    officeGfaSqm += bOffGfa;
    civicGfaSqm += bCivicGfa;
    parkingGfaSqm += bParkingGfa;
    residentialNfaSqm += bResNfa;
    commercialNfaSqm += bComNfa;
    officeNfaSqm += bOffNfa;
    maxBuildingHeightM = Math.max(maxBuildingHeightM, totalHeightM);
    totalUnits += bUnits;
    totalFloorsSum += floors;
    circulationCores += computeBuildingCores(b, fpArea);

    for (const key of Object.keys(bUnitBreakdown)) {
      totalUnitBreakdown[key] = (totalUnitBreakdown[key] || 0) + bUnitBreakdown[key];
    }

    buildingMetrics.push({
      id: b.id,
      name: b.name,
      footprintSqm: fpArea,
      totalHeightM,
      gfaSqm: gfa,
      nfaSqm: nfa,
      domesticGfaSqm: bDomGfa,
      nonDomesticGfaSqm: bNonDomGfa,
      residentialGfaSqm: bResGfa,
      commercialGfaSqm: bComGfa,
      officeGfaSqm: bOffGfa,
      civicGfaSqm: bCivicGfa,
      parkingGfaSqm: bParkingGfa,
      residentialNfaSqm: bResNfa,
      unitCount: bUnits,
      unitBreakdown: bUnitBreakdown,
      exceedsMaxHeight: totalHeightM > requirements.maxHeightM + 0.05,
      encroachesSetback,
      overlapsOther: overlapFlags[idx],
      refugeFloorsNeeded,
    });
  }

  // True unioned polygon site coverage clipped to site.boundary
  const groundPolys = buildings
    .filter((b) => b.baseElevation < 0.5)
    .map((b) => ({ outer: b.footprint, hole: b.hole }));
  const podiumPolys = buildings
    .filter((b) => b.baseElevation < 14.95 && computeBuildingTotalHeight(b) > 0.05)
    .map((b) => ({ outer: b.footprint, hole: b.hole }));
  const towerPolys = buildings
    .filter((b) => computeBuildingTotalHeight(b) > 15.05)
    .map((b) => ({ outer: b.footprint, hole: b.hole }));

  const totalFootprintSqm = unionPolygonsArea(groundPolys, site.center, site.boundary);
  const podiumFootprintSqm = unionPolygonsArea(podiumPolys, site.center, site.boundary);
  const towerFootprintSqm = unionPolygonsArea(towerPolys, site.center, site.boundary);

  const siteCoveragePct = (totalFootprintSqm / siteAreaSqm) * 100;
  const podiumCoveragePct = (podiumFootprintSqm / siteAreaSqm) * 100;
  const towerCoveragePct = (towerFootprintSqm / siteAreaSqm) * 100;
  const openSpaceSqm = Math.max(0, siteAreaSqm - totalFootprintSqm);
  const openSpacePct = (openSpaceSqm / siteAreaSqm) * 100;

  const far = totalGfaSqm / siteAreaSqm;
  const domesticPr = domesticGfaSqm / siteAreaSqm;
  const nonDomesticPr = nonDomesticGfaSqm / siteAreaSqm;

  // Estimate residents from unit mix (1.2 for studio, 1.7 for 1BR, 2.5 for 2BR, 3.4 for 3BR+)
  let estimatedResidents = 0;
  for (const tpl of unitMix) {
    const count = totalUnitBreakdown[tpl.id] || 0;
    const factor =
      tpl.areaSqm < 42 ? 1.2 : tpl.areaSqm < 62 ? 1.7 : tpl.areaSqm < 88 ? 2.5 : 3.4;
    estimatedResidents += count * factor;
  }
  estimatedResidents = Math.round(estimatedResidents);

  // Statutory B(P)R First Schedule & Composite PR Trade-off
  const scheduleLookupHeight = buildings.length > 0 ? maxBuildingHeightM : requirements.maxHeightM;
  const bprBand = lookupBprFirstSchedule(scheduleLookupHeight, requirements.siteClass);
  const compositePermissibleDomPr = Math.max(
    0,
    ((bprBand.maxNonDomPr - nonDomesticPr) * bprBand.maxDomPr) / bprBand.maxNonDomPr
  );
  const compositeUtilizationRatio =
    domesticPr / bprBand.maxDomPr + nonDomesticPr / bprBand.maxNonDomPr;

  const bprLimits: BprScheduleLimits = {
    heightBandLabel: bprBand.heightBandLabel,
    maxDomScPct: bprBand.maxDomScPct,
    maxDomPr: bprBand.maxDomPr,
    maxNonDomScPct: bprBand.maxNonDomScPct,
    maxNonDomPr: bprBand.maxNonDomPr,
    compositePermissibleDomPr,
    compositeUtilizationRatio,
  };

  // Site surfaces, cut/fill earthworks & tree counts (Hektar parity)
  let parkAreaSqm = 0;
  let roadAreaSqm = 0;
  let parkingCoverageSqm = 0;
  const parkingByType = {
    surface: 0,
    underground: 0,
    multiStorey: 0,
    elevatedCourtyard: 0,
  };
  for (const s of surfaces) {
    const area = polygonArea(s.polygon);
    if (s.kind === 'park') parkAreaSqm += area;
    else if (s.kind === 'road') roadAreaSqm += area;
    else if (s.kind === 'parking') {
      parkingCoverageSqm += area;
      const bays = computeParkingBays(s);
      if (s.parkingKind === 'underground') parkingByType.underground += bays;
      else if (s.parkingKind === 'multi-storey') parkingByType.multiStorey += bays;
      else if (s.parkingKind === 'elevated-courtyard') parkingByType.elevatedCourtyard += bays;
      else parkingByType.surface += bays;
    }
  }

  const cutFill = computeCutAndFill(site, terrainPads);
  const treeCount = treeLines.reduce(
    (sum, tl) => sum + sampleTreeLinePositions(tl).length,
    0
  );
  const zoneStats = computeZonedStats(buildings, buildingMetrics, surfaces);

  const giaSqm = totalGfaSqm * 0.92;
  const giaToGfaPct = totalGfaSqm > 0 ? (giaSqm / totalGfaSqm) * 100 : 0;
  const niaToGfaPct = totalGfaSqm > 0 ? (totalNfaSqm / totalGfaSqm) * 100 : 0;
  const avgUnitSizeSqm = totalUnits > 0 ? residentialNfaSqm / totalUnits : 0;
  const avgFloors = buildings.length > 0 ? totalFloorsSum / buildings.length : 0;
  const unitsPerCore = circulationCores > 0 ? totalUnits / circulationCores : 0;

  // SBDG (PNAP APP-152), APP-151 GFA Concessions, EVA & HKPSG Report
  const sbdg = computeSbdgReport(site, buildings, requirements, {
    siteAreaSqm,
    openSpaceSqm,
    openSpacePct,
    explicitParkSqm: parkAreaSqm,
    totalGfaSqm,
    domesticGfaSqm,
    domesticPr,
    totalUnits,
    estimatedResidents,
    maxBuildingHeightM,
  });

  const requiredParking =
    requirements.jurisdiction === 'hk-bpr'
      ? sbdg.hkpsg.hkpsgParkingRequired
      : Math.ceil(totalUnits * requirements.parkingPerUnit);

  // Financial Pro-Forma Summary
  const finance = computeFinancialSummary(
    {
      totalGfaSqm,
      residentialNfaSqm,
      commercialNfaSqm,
      officeNfaSqm,
      podiumGfaSqm,
      towerGfaSqm,
      parkingBays: requiredParking,
    },
    financialAssumptions ?? DEFAULT_HK_FINANCE
  );

  // Multi-Phase PR Ledger, NOFA->GFA->CFA, Institutional QS Cost & QA Reconciliation
  const phasing = computePhasingAndReconciliation(
    site,
    buildings,
    requirements,
    siteAreaSqm,
    buildingMetrics
  );

  // Embodied Carbon & Operational Solar PV (BEAM Plus)
  const carbon = computeCarbonAndSolarSummary(
    site,
    buildings,
    totalGfaSqm,
    requirements.structuralSystem ?? 'rc-concrete'
  );

  // Compliance evaluation (empty site scores 0)
  let compliance: ScenarioKPIs['compliance'];
  if (buildings.length === 0) {
    compliance = {
      heightOk: false,
      farOk: false,
      compositePrOk: false,
      coverageOk: false,
      towerCoverageOk: false,
      greenOk: false,
      setbackOk: false,
      sbdgOk: false,
      score: 0,
    };
  } else {
    const heightOk = maxBuildingHeightM <= requirements.maxHeightM + 0.1;
    const farOk = far <= requirements.maxFar + 0.05 && far >= requirements.targetFar * 0.7;
    const compositePrOk = compositeUtilizationRatio <= 1.005;
    const coverageOk = podiumCoveragePct <= requirements.maxPodiumCoveragePct + 0.2;
    const towerCoverageOk = towerCoveragePct <= requirements.maxTowerCoveragePct + 0.2;
    const greenOk = sbdg.greenery.passed;
    const setbackOk = setbackEncroachmentCount === 0 && overlapCount === 0;
    const sbdgOk = sbdg.overallPassed;

    const checks = [
      heightOk,
      farOk,
      compositePrOk,
      coverageOk,
      towerCoverageOk,
      greenOk,
      setbackOk,
      sbdgOk,
    ];
    const passedCount = checks.filter(Boolean).length;
    const score = Math.round((passedCount / checks.length) * 100);

    compliance = {
      heightOk,
      farOk,
      compositePrOk,
      coverageOk,
      towerCoverageOk,
      greenOk,
      setbackOk,
      sbdgOk,
      score,
    };
  }

  return {
    siteAreaSqm,
    buildableAreaSqm,
    totalFootprintSqm,
    podiumCoveragePct,
    towerCoveragePct,
    siteCoveragePct,
    openSpaceSqm,
    openSpacePct,
    totalGfaSqm,
    totalNfaSqm,
    domesticGfaSqm,
    nonDomesticGfaSqm,
    residentialGfaSqm,
    commercialGfaSqm,
    officeGfaSqm,
    civicGfaSqm,
    parkingGfaSqm,
    residentialNfaSqm,
    far,
    domesticPr,
    nonDomesticPr,
    maxBuildingHeightM,
    totalUnits,
    estimatedResidents,
    requiredParking,
    unitBreakdown: totalUnitBreakdown,
    buildingMetrics,
    bprLimits,
    setbackEncroachmentCount,
    overlapCount,
    sbdg,
    finance,
    phasing,
    carbon,
    giaSqm,
    giaToGfaPct,
    niaToGfaPct,
    avgUnitSizeSqm,
    avgFloors,
    circulationCores,
    unitsPerCore,
    parkAreaSqm,
    roadAreaSqm,
    parkingCoverageSqm,
    parkingByType,
    cutVolumeBcm: cutFill.cutBcm,
    fillVolumeCcm: cutFill.fillCcm,
    treeCount,
    zoneStats,
    compliance,
  };
}
