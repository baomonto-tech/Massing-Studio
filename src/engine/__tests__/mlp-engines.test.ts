import { describe, expect, it } from 'vitest';
import type {
  FinancialAssumptions,
  ProjectRequirements,
  ProposedBuilding,
  SiteDefinition,
} from '../../types/studio';
import { computeFinancialSummary } from '../finance';
import {
  makeLShapePolygon,
  makeRectPolygon,
  minPolygonDistance,
  orientedBoundingBox,
  polygonArea,
  polygonCentroid,
  unionPolygonsArea,
} from '../geo';
import {
  BPR_FIRST_SCHEDULE,
  computeEffectiveFloors,
  computeScenarioKPIs,
  lookupBprFirstSchedule,
} from '../kpi';
import {
  buildSiteFromPreset,
  DEFAULT_HK_FINANCE,
  DEFAULT_UNIT_MIX,
  SITE_PRESETS,
} from '../presets';
import {
  computeClubhouseExemptionSqm,
  computeSbdgReport,
  hkpsgFlatSizeFactorR1,
  hkpsgIntensityFactorR3,
} from '../sbdg';

function makeTestSite(width = 100, depth = 100): SiteDefinition {
  return {
    id: 'test-site',
    name: 'Test Rectangular Site',
    city: 'Hong Kong',
    center: [114.2, 22.32],
    timezoneOffsetHours: 8,
    prevailingWindDeg: 75,
    summerWindDeg: 225,
    boundary: makeRectPolygon(0, 0, width, depth, 0),
    contextRadius: 200,
    contextBuildings: [],
    contextRoads: [],
    environmentalZones: [],
    contextSource: 'custom',
  };
}

function makeTestRequirements(overrides: Partial<ProjectRequirements> = {}): ProjectRequirements {
  return {
    jurisdiction: 'hk-bpr',
    siteClass: 'C',
    maxHeightM: 100,
    targetFar: 5.0,
    maxFar: 8.0,
    maxCoveragePct: 65,
    maxPodiumCoveragePct: 85,
    maxTowerCoveragePct: 40,
    minGreenPct: 20,
    minPrimaryGreenPct: 10,
    setbackM: 5,
    parkingPerUnit: 0.35,
    nearMtr500m: true,
    efficiencyRatio: 0.8,
    includeGfaConcessions: true,
    ...overrides,
  };
}

function makeTestBuilding(overrides: Partial<ProposedBuilding> = {}): ProposedBuilding {
  return {
    id: 'b-1',
    name: 'Test Building',
    typology: 'tower',
    footprint: makeRectPolygon(0, 0, 20, 20, 0),
    floors: 10,
    floorHeight: 3.15,
    groundFloorHeight: 4.5,
    groundFloorUse: 'residential',
    upperFloorsUse: 'residential',
    roofStyle: 'flat',
    coreRatio: 0.2,
    locked: false,
    baseElevation: 0,
    roofGreenPct: 30,
    ...overrides,
  };
}

describe('B(P)R First Schedule Lookup (Cap. 123F)', () => {
  it('contains all 12 statutory height bands', () => {
    expect(BPR_FIRST_SCHEDULE).toHaveLength(12);
  });

  it('returns exact limits across height bands and site classes A, B, C', () => {
    // Band 1: <= 15m
    expect(lookupBprFirstSchedule(12, 'A')).toEqual({
      heightBandLabel: '≤ 15m',
      maxDomScPct: 66.6,
      maxDomPr: 3.3,
      maxNonDomScPct: 100,
      maxNonDomPr: 5.0,
    });
    expect(lookupBprFirstSchedule(15, 'B')).toMatchObject({
      maxDomScPct: 75,
      maxDomPr: 3.75,
      maxNonDomScPct: 100,
      maxNonDomPr: 5.0,
    });
    expect(lookupBprFirstSchedule(15, 'C')).toMatchObject({
      maxDomScPct: 80,
      maxDomPr: 4.0,
    });

    // Mid band: 30-36m
    expect(lookupBprFirstSchedule(33, 'A')).toMatchObject({
      heightBandLabel: '30–36m',
      maxDomScPct: 42,
      maxDomPr: 5.0,
      maxNonDomScPct: 80,
      maxNonDomPr: 9.5,
    });
    expect(lookupBprFirstSchedule(36, 'B')).toMatchObject({
      maxDomScPct: 47.5,
      maxDomPr: 5.7,
      maxNonDomScPct: 82.5,
      maxNonDomPr: 9.9,
    });

    // Band 11: 55-61m
    expect(lookupBprFirstSchedule(61, 'C')).toMatchObject({
      heightBandLabel: '55–61m',
      maxDomScPct: 41,
      maxDomPr: 8.0,
      maxNonDomScPct: 65,
      maxNonDomPr: 13.0,
    });

    // Band 12: > 61m
    expect(lookupBprFirstSchedule(85, 'A')).toEqual({
      heightBandLabel: '> 61m',
      maxDomScPct: 33.33,
      maxDomPr: 8.0,
      maxNonDomScPct: 60,
      maxNonDomPr: 15.0,
    });
    expect(lookupBprFirstSchedule(85, 'B')).toMatchObject({
      maxDomScPct: 37.5,
      maxDomPr: 9.0,
      maxNonDomScPct: 62.5,
      maxNonDomPr: 15.0,
    });
    expect(lookupBprFirstSchedule(120, 'C')).toMatchObject({
      maxDomScPct: 40,
      maxDomPr: 10.0,
      maxNonDomScPct: 65,
      maxNonDomPr: 15.0,
    });
  });
});

describe('Composite PR, Stepped-Roof GFA & Complete 6-Use Accounting', () => {
  it('computes exact stepped-roof GFA matching 0.89^2 and 0.78^2 top-floor tapers', () => {
    const site = makeTestSite(100, 100);
    const req = makeTestRequirements();

    const stepped = makeTestBuilding({
      footprint: makeRectPolygon(0, 0, 20, 20, 0), // 400 m²
      floors: 10,
      roofStyle: 'stepped',
    });
    const expectedEffective = 8 + 0.89 * 0.89 + 0.78 * 0.78; // 9.4005
    expect(computeEffectiveFloors(stepped)).toBeCloseTo(expectedEffective, 6);

    const kpis = computeScenarioKPIs(site, [stepped], req, DEFAULT_UNIT_MIX);
    expect(kpis.totalGfaSqm).toBeCloseTo(400 * expectedEffective, 2);

    // Buildings with < 5 floors do not taper
    const lowStepped = makeTestBuilding({
      footprint: makeRectPolygon(0, 0, 20, 20, 0),
      floors: 4,
      roofStyle: 'stepped',
    });
    expect(computeEffectiveFloors(lowStepped)).toBe(4);
  });

  it('accounts for all 6 BuildingUse values and conserves domestic + nonDomestic = total GFA', () => {
    const site = makeTestSite(120, 120);
    const req = makeTestRequirements({ maxHeightM: 120 });

    const b1 = makeTestBuilding({
      id: 'b1',
      footprint: makeRectPolygon(-30, -30, 20, 20, 0), // 400 m²
      floors: 5,
      groundFloorUse: 'commercial', // 400
      upperFloorsUse: 'residential', // 1600
    });
    const b2 = makeTestBuilding({
      id: 'b2',
      footprint: makeRectPolygon(30, -30, 20, 20, 0), // 400 m²
      floors: 4,
      groundFloorUse: 'civic', // 400
      upperFloorsUse: 'office', // 1200
    });
    const b3 = makeTestBuilding({
      id: 'b3',
      footprint: makeRectPolygon(-30, 30, 20, 20, 0), // 400 m²
      floors: 3,
      groundFloorUse: 'parking', // 400
      upperFloorsUse: 'mixed', // 800 -> 520 res + 280 com
    });

    const kpis = computeScenarioKPIs(site, [b1, b2, b3], req, DEFAULT_UNIT_MIX);
    expect(kpis.residentialGfaSqm).toBeCloseTo(1600 + 520, 1);
    expect(kpis.commercialGfaSqm).toBeCloseTo(400 + 280, 1);
    expect(kpis.officeGfaSqm).toBeCloseTo(1200, 1);
    expect(kpis.civicGfaSqm).toBeCloseTo(400, 1);
    expect(kpis.parkingGfaSqm).toBeCloseTo(400, 1);
    expect(kpis.domesticGfaSqm).toBeCloseTo(2120, 1);
    expect(kpis.nonDomesticGfaSqm).toBeCloseTo(2680, 1);
    expect(kpis.domesticGfaSqm + kpis.nonDomesticGfaSqm).toBeCloseTo(kpis.totalGfaSqm, 4);
  });

  it('computes composite PR trade-off formula and flags over-utilization', () => {
    const site = makeTestSite(100, 100); // 10,000 m²
    const req = makeTestRequirements({ siteClass: 'C', maxHeightM: 120 });

    // >61m Class C: maxDomPr = 10, maxNonDomPr = 15
    // Podium: 2 floors * 5,000 m² = 10,000 m² non-dom -> nonDomPr = 1.0
    // Tower: 25 floors * 3,000 m² = 75,000 m² dom -> domPr = 7.5
    // Permissible domPr = ((15 - 1) * 10) / 15 = 9.3333
    // Composite utilization = 7.5/10 + 1.0/15 = 0.8167 <= 1.0 (compliant)
    const podium = makeTestBuilding({
      id: 'podium',
      footprint: makeRectPolygon(0, 0, 100, 50, 0),
      floors: 2,
      groundFloorHeight: 5,
      floorHeight: 5,
      groundFloorUse: 'commercial',
      upperFloorsUse: 'commercial',
    });
    const tower = makeTestBuilding({
      id: 'tower',
      footprint: makeRectPolygon(0, 0, 60, 50, 0),
      floors: 25,
      baseElevation: 10,
      groundFloorHeight: 3.15,
      floorHeight: 3.15,
      groundFloorUse: 'residential',
      upperFloorsUse: 'residential',
    });

    const kpis = computeScenarioKPIs(site, [podium, tower], req, DEFAULT_UNIT_MIX);
    expect(kpis.nonDomesticPr).toBeCloseTo(1.0, 4);
    expect(kpis.domesticPr).toBeCloseTo(7.5, 4);
    expect(kpis.bprLimits.compositePermissibleDomPr).toBeCloseTo((14 * 10) / 15, 4);
    expect(kpis.bprLimits.compositeUtilizationRatio).toBeCloseTo(7.5 / 10 + 1 / 15, 4);
    expect(kpis.compliance.compositePrOk).toBe(true);

    // Push tower to 33 floors -> domPr = 9.9 -> util = 0.99 + 0.0667 = 1.0567 > 1.0
    const overTower = { ...tower, floors: 33 };
    const kpisOver = computeScenarioKPIs(site, [podium, overTower], req, DEFAULT_UNIT_MIX);
    expect(kpisOver.bprLimits.compositeUtilizationRatio).toBeGreaterThan(1.0);
    expect(kpisOver.compliance.compositePrOk).toBe(false);
  });
});

describe('Unioned Tiered Coverage, Overlaps, Setbacks & Empty Site', () => {
  it('computes unioned podium and tower coverage without double-counting overlaps', () => {
    const site = makeTestSite(100, 100); // 10,000 m²
    const req = makeTestRequirements();

    // Two identical 40x40 (1,600 m²) overlapping buildings shifted by 20m -> union is 60x40 = 2,400 m² (24%), NOT 3,200 m² (32%)
    const bA = makeTestBuilding({
      id: 'a',
      footprint: makeRectPolygon(-10, 0, 40, 40, 0),
      floors: 3, // ~10.8m -> podium only
      groundFloorHeight: 4.5,
      floorHeight: 3.15,
    });
    const bB = makeTestBuilding({
      id: 'b',
      footprint: makeRectPolygon(10, 0, 40, 40, 0),
      floors: 12, // ~39.15m -> podium + tower
      groundFloorHeight: 4.5,
      floorHeight: 3.15,
    });

    const kpis = computeScenarioKPIs(site, [bA, bB], req, DEFAULT_UNIT_MIX);
    expect(kpis.siteCoveragePct).toBeCloseTo(24, 0);
    expect(kpis.podiumCoveragePct).toBeCloseTo(24, 0);
    // Only bB reaches > 15m -> tower coverage = 16%
    expect(kpis.towerCoveragePct).toBeCloseTo(16, 0);
    // Both occupy ground tier and overlap -> overlapCount = 1
    expect(kpis.overlapCount).toBe(1);
    expect(kpis.buildingMetrics[0].overlapsOther).toBe(true);
    expect(kpis.buildingMetrics[1].overlapsOther).toBe(true);
    expect(kpis.compliance.setbackOk).toBe(false);
  });

  it('does NOT flag vertical stacking (tower on podium) as an overlap', () => {
    const site = makeTestSite(100, 100);
    const req = makeTestRequirements();
    const podium = makeTestBuilding({
      id: 'podium',
      footprint: makeRectPolygon(0, 0, 60, 40, 0), // 2,400 m²
      floors: 2,
      groundFloorHeight: 5,
      floorHeight: 4.5,
      baseElevation: 0, // top = 9.5m
    });
    const tower = makeTestBuilding({
      id: 'tower',
      footprint: makeRectPolygon(0, 0, 20, 20, 0), // 400 m² inside podium
      floors: 15,
      groundFloorHeight: 3.15,
      floorHeight: 3.15,
      baseElevation: 9.5, // starts right above podium
    });

    const kpis = computeScenarioKPIs(site, [podium, tower], req, DEFAULT_UNIT_MIX);
    expect(kpis.overlapCount).toBe(0);
    expect(kpis.podiumCoveragePct).toBeCloseTo(24, 0);
    expect(kpis.towerCoveragePct).toBeCloseTo(4, 0);
  });

  it('detects setback encroachments accurately', () => {
    const site = makeTestSite(100, 100); // [-50..50]
    const req = makeTestRequirements({ setbackM: 10 }); // buildable [-40..40]

    const inside = makeTestBuilding({
      id: 'inside',
      footprint: makeRectPolygon(0, 0, 20, 20, 0),
    });
    const encroaching = makeTestBuilding({
      id: 'encroaching',
      footprint: makeRectPolygon(36, 0, 20, 20, 0), // spans x=[26..46], crosses 40m setback
    });

    const kpisOk = computeScenarioKPIs(site, [inside], req, DEFAULT_UNIT_MIX);
    expect(kpisOk.setbackEncroachmentCount).toBe(0);
    expect(kpisOk.buildingMetrics[0].encroachesSetback).toBe(false);

    const kpisBad = computeScenarioKPIs(site, [encroaching], req, DEFAULT_UNIT_MIX);
    expect(kpisBad.setbackEncroachmentCount).toBe(1);
    expect(kpisBad.buildingMetrics[0].encroachesSetback).toBe(true);
    expect(kpisBad.compliance.setbackOk).toBe(false);
  });

  it('scores 0% compliance on an empty site (never 75%)', () => {
    const site = makeTestSite(100, 100);
    const req = makeTestRequirements();
    const kpis = computeScenarioKPIs(site, [], req, DEFAULT_UNIT_MIX);

    expect(kpis.totalGfaSqm).toBe(0);
    expect(kpis.compliance.score).toBe(0);
    expect(kpis.compliance.heightOk).toBe(false);
    expect(kpis.compliance.farOk).toBe(false);
    expect(kpis.compliance.coverageOk).toBe(false);
    expect(kpis.compliance.sbdgOk).toBe(false);
  });
});

describe('SBDG (PNAP APP-152), APP-151 Concessions & HKPSG Engine', () => {
  it('triggers separation when Lp >= 60m or site >= 20,000 m² and merges <15m gaps', () => {
    const smallSite = makeTestSite(100, 100); // 10,000 m² < 20,000
    const req = makeTestRequirements();

    // Two 30m-wide slabs separated by 10m (<15m gap) -> merged continuous facade = 70m >= 60m!
    const s1 = makeTestBuilding({
      id: 's1',
      footprint: makeRectPolygon(-20, 0, 30, 18, 0), // x=[-35..-5]
      floors: 12,
    });
    const s2 = makeTestBuilding({
      id: 's2',
      footprint: makeRectPolygon(20, 0, 30, 18, 0), // x=[5..35], gap=10m
      floors: 12,
    });

    const report = computeSbdgReport(smallSite, [s1, s2], req, {
      siteAreaSqm: 10000,
      openSpaceSqm: 8920,
      openSpacePct: 89.2,
      totalGfaSqm: 12960,
      domesticGfaSqm: 12960,
      domesticPr: 1.3,
      totalUnits: 160,
      estimatedResidents: 340,
      maxBuildingHeightM: 40,
    });

    expect(report.triggered).toBe(true);
    expect(report.maxContinuousFacadeM).toBeCloseTo(70, 1);
    expect(report.zones[0].requiredPlane1Pct).toBe(20);
    expect(report.zones[0].requiredPlane2Pct).toBe(20);
    // Occupied X span = 30 + 30 = 60m out of 100m -> permeability = 40% >= 20%
    expect(report.zones[0].plane1PermeabilityPct).toBeCloseTo(40, 1);
    expect(report.separationPassed).toBe(true);
    // Gap between s1 and s2 is 10m >= 6m EVA requirement
    expect(report.minInterBuildingGapM).toBeCloseTo(10, 1);
    expect(report.evaClearancePassed).toBe(true);
  });

  it('enforces stricter permeability on large sites (>=20,000 m²) and grants sky garden credit', () => {
    const bigSite = makeTestSite(200, 120); // 24,000 m² >= 20,000
    const req = makeTestRequirements();

    // Wide wall-effect slab covering 160m of 200m (20% perm along X) and 92m of 120m (23.33% perm along Z)
    const wall = makeTestBuilding({
      id: 'wall',
      footprint: makeRectPolygon(0, 0, 160, 92, 0),
      floors: 22, // > 60m -> requires 20% / 33.3%
      hasSkyGarden: false,
    });

    const reportFail = computeSbdgReport(bigSite, [wall], req, {
      siteAreaSqm: 24000,
      openSpaceSqm: 9280,
      openSpacePct: 38.7,
      totalGfaSqm: 320000,
      domesticGfaSqm: 320000,
      domesticPr: 13.3,
      totalUnits: 3000,
      estimatedResidents: 6000,
      maxBuildingHeightM: 71,
    });
    expect(reportFail.triggered).toBe(true);
    expect(reportFail.zones[0].requiredPlane1Pct).toBe(20);
    expect(reportFail.zones[0].requiredPlane2Pct).toBe(33.3);
    expect(reportFail.separationPassed).toBe(false);

    // Enabling sky garden adds up to 1/3 required credit (+11.1% on Plane 2 -> 23.33% + 11.1% = 34.43% >= 33.3%)
    const wallWithSky = { ...wall, hasSkyGarden: true };
    const reportPass = computeSbdgReport(bigSite, [wallWithSky], req, {
      siteAreaSqm: 24000,
      openSpaceSqm: 9280,
      openSpacePct: 38.7,
      totalGfaSqm: 320000,
      domesticGfaSqm: 320000,
      domesticPr: 13.3,
      totalUnits: 3000,
      estimatedResidents: 6000,
      maxBuildingHeightM: 71,
    });
    expect(reportPass.zones[0].plane2PermeabilityPct).toBeGreaterThanOrEqual(33.3);
    expect(reportPass.separationPassed).toBe(true);
  });

  it('computes Site Coverage of Greenery (Primary Zone <=15m vs Overall) accurately', () => {
    const site = makeTestSite(100, 100); // 10,000 m²
    const req = makeTestRequirements({ minPrimaryGreenPct: 15, minGreenPct: 30 });

    const podium = makeTestBuilding({
      id: 'p',
      footprint: makeRectPolygon(0, 0, 80, 50, 0), // 4,000 m²
      floors: 2, // 9.5m <= 15m -> Primary zone
      groundFloorHeight: 5,
      floorHeight: 4.5,
      roofGreenPct: 50, // 2,000 m² primary elevated green
    });
    const tower = makeTestBuilding({
      id: 't',
      footprint: makeRectPolygon(0, 0, 20, 20, 0), // 400 m²
      floors: 20, // > 15m -> Upper roof only
      baseElevation: 9.5,
      roofGreenPct: 50, // 200 m² upper elevated green
    });

    // openSpaceSqm = 6,000 -> atGradeGreenSqm = 3,300 (33%)
    // podiumGreen = 2,000 -> primaryZonePct = (3,300 + 2,000) / 10,000 = 53%
    // overall = (3,300 + 2,200) / 10,000 = 55%
    const report = computeSbdgReport(site, [podium, tower], req, {
      siteAreaSqm: 10000,
      openSpaceSqm: 6000,
      openSpacePct: 60,
      totalGfaSqm: 16000,
      domesticGfaSqm: 8000,
      domesticPr: 0.8,
      totalUnits: 100,
      estimatedResidents: 220,
      maxBuildingHeightM: 72,
    });

    expect(report.greenery.atGradeGreenSqm).toBeCloseTo(3300, 1);
    expect(report.greenery.elevatedGreenSqm).toBeCloseTo(2200, 1);
    expect(report.greenery.primaryZonePct).toBeCloseTo(53, 1);
    expect(report.greenery.overallPct).toBeCloseTo(55, 1);
    expect(report.greenery.passed).toBe(true);
  });

  it('enforces APP-151 10% concession cap, APP-104 clubhouse sliding scale, sky garden & refuge floors', () => {
    expect(computeClubhouseExemptionSqm(20000)).toBeCloseTo(1000, 1);
    expect(computeClubhouseExemptionSqm(26000)).toBeCloseTo(1250, 1); // floor kicks in
    expect(computeClubhouseExemptionSqm(60000)).toBeCloseTo(2400, 1);
    expect(computeClubhouseExemptionSqm(80000)).toBeCloseTo(3000, 1); // floor kicks in
    expect(computeClubhouseExemptionSqm(110000)).toBeCloseTo(3500, 1);
    expect(computeClubhouseExemptionSqm(200000)).toBeCloseTo(5000, 1);

    const site = makeTestSite(100, 100);
    const req = makeTestRequirements();
    const tallTower = makeTestBuilding({
      footprint: makeRectPolygon(0, 0, 20, 20, 0), // 400 m²
      floors: 30, // > 25 -> 1 refuge floor
      hasSkyGarden: true, // uncapped = 400 * 0.6 = 240 m²
    });

    const report = computeSbdgReport(site, [tallTower], req, {
      siteAreaSqm: 10000,
      openSpaceSqm: 9600,
      openSpacePct: 96,
      totalGfaSqm: 12000,
      domesticGfaSqm: 12000,
      domesticPr: 1.2,
      totalUnits: 200,
      estimatedResidents: 400,
      maxBuildingHeightM: 96,
    });

    // Cap = 10% of 12,000 = 1,200
    // Balcony = min(400, 300) = 300
    // Utility = 200 * 0.75 = 150
    // Clubhouse = 12,000 * 0.05 = 600
    // Precast = 12,000 * 0.015 = 180
    // Sum = 1,230 -> capped at 1,200!
    expect(report.concessions.capSqm).toBeCloseTo(1200, 1);
    expect(report.concessions.balconyExemptSqm).toBeCloseTo(300, 1);
    expect(report.concessions.utilityPlatformExemptSqm).toBeCloseTo(150, 1);
    expect(report.concessions.clubhouseExemptSqm).toBeCloseTo(600, 1);
    expect(report.concessions.precastWallExemptSqm).toBeCloseTo(180, 1);
    expect(report.concessions.totalCappedSqm).toBeCloseTo(1200, 1);
    expect(report.concessions.cappedPctOfAccountable).toBeCloseTo(10, 2);
    expect(report.concessions.uncappedSkyGardenSqm).toBeCloseTo(240, 1);
    expect(report.concessions.refugeFloorsRequired).toBe(1);
    expect(report.concessions.eligible).toBe(true);
  });

  it('computes HKPSG parking, loading bays and motorcycle spaces accurately', () => {
    expect(hkpsgFlatSizeFactorR1(35)).toBe(0.4);
    expect(hkpsgFlatSizeFactorR1(60)).toBe(0.7);
    expect(hkpsgFlatSizeFactorR1(85)).toBe(1.0);
    expect(hkpsgFlatSizeFactorR1(120)).toBe(1.2);
    expect(hkpsgIntensityFactorR3(0.8)).toBe(1.3);
    expect(hkpsgIntensityFactorR3(4.0)).toBe(1.0);
    expect(hkpsgIntensityFactorR3(6.5)).toBe(0.85);

    const site = makeTestSite(100, 100);
    const reqMtr = makeTestRequirements({ nearMtr500m: true });
    const reqNonMtr = makeTestRequirements({ nearMtr500m: false });

    const metrics = {
      siteAreaSqm: 10000,
      openSpaceSqm: 7000,
      openSpacePct: 70,
      totalGfaSqm: 40000,
      domesticGfaSqm: 40000,
      domesticPr: 4.0, // R3 = 1.0
      totalUnits: 500, // avgFlatGfa = 80 -> R1 = 1.0
      estimatedResidents: 1100,
      maxBuildingHeightM: 80,
    };

    const rMtr = computeSbdgReport(site, [], reqMtr, metrics);
    const rNonMtr = computeSbdgReport(site, [], reqNonMtr, metrics);

    // Near MTR: ceil((500 / 5.5) * 1.0 * 0.75 * 1.0) = ceil(68.18) = 69
    expect(rMtr.hkpsg.hkpsgParkingRequired).toBe(Math.ceil((500 / 5.5) * 1.0 * 0.75 * 1.0));
    // Non MTR: ceil((500 / 5.5) * 1.0 * 1.0 * 1.0) = ceil(90.91) = 91
    expect(rNonMtr.hkpsg.hkpsgParkingRequired).toBe(Math.ceil((500 / 5.5) * 1.0 * 1.0 * 1.0));
    expect(rMtr.hkpsg.loadingBaysRequired).toBe(1);
    expect(rMtr.hkpsg.motorcycleSpacesRequired).toBe(Math.ceil(rMtr.hkpsg.hkpsgParkingRequired * 0.1));
    expect(rMtr.hkpsg.requiredPrivateOpenSpaceSqm).toBe(1100);
  });
});

describe('Financial Pro-Forma Engine (GDV, TDC, PoC, RLV, AV)', () => {
  it('computes exact GDV, TDC, Profit, PoC%, RLV and Accommodation Value', () => {
    const assumptions: FinancialAssumptions = {
      currencySymbol: 'HK$',
      landCostTotalM: 1000,
      resSalePricePerSqm: 200000,
      comValuePerSqm: 150000,
      officeValuePerSqm: 120000,
      carparkPricePerBay: 2000000,
      towerConstructionPerSqm: 40000,
      podiumConstructionPerSqm: 50000,
      basementCostPerBay: 1000000,
      professionalFeesPct: 10,
      marketingPct: 2,
      contingencyPct: 5,
      financeRatePct: 6,
      constructionMonths: 24, // 2 years -> S-curve factor = 0.5 * 0.06 * 2 = 0.06
      targetProfitOnCostPct: 20,
    };

    const result = computeFinancialSummary(
      {
        totalGfaSqm: 30000,
        residentialNfaSqm: 16000,
        commercialNfaSqm: 4000,
        officeNfaSqm: 2000,
        podiumGfaSqm: 10000,
        towerGfaSqm: 20000,
        parkingBays: 100,
      },
      assumptions
    );

    // GDV = 3200 + 600 + 240 + 200 = 4240M
    expect(result.gdvResidentialM).toBeCloseTo(3200, 4);
    expect(result.gdvCommercialM).toBeCloseTo(600, 4);
    expect(result.gdvOfficeM).toBeCloseTo(240, 4);
    expect(result.gdvCarparkM).toBeCloseTo(200, 4);
    expect(result.totalGdvM).toBeCloseTo(4240, 4);

    // Hard = (10k*50k + 20k*40k)/1e6 = 500 + 800 = 1300M; Basement = 100M -> baseHard = 1400M
    expect(result.hardConstructionM).toBeCloseTo(1300, 4);
    expect(result.basementCostM).toBeCloseTo(100, 4);

    // Prof fees = 140M, Marketing = 2% of 4240 = 84.8M -> softAndMarketing = 224.8M
    expect(result.softAndMarketingM).toBeCloseTo(224.8, 4);
    // Contingency = 5% of 1400 = 70M
    expect(result.contingencyM).toBeCloseTo(70, 4);

    // Pre-finance = 1400 + 224.8 + 70 + 1000 = 2694.8M
    // Finance = 2694.8 * 0.5 * 0.06 * 2 = 161.688M
    const expectedFinance = 2694.8 * 0.06;
    const expectedTdc = 2694.8 + expectedFinance;
    expect(result.financeCostM).toBeCloseTo(expectedFinance, 4);
    expect(result.totalDevCostM).toBeCloseTo(expectedTdc, 4);

    // Profit
    const expectedProfit = 4240 - expectedTdc;
    expect(result.netProfitM).toBeCloseTo(expectedProfit, 4);
    expect(result.profitOnCostPct).toBeCloseTo((expectedProfit / expectedTdc) * 100, 4);
    expect(result.profitOnGdvPct).toBeCloseTo((expectedProfit / 4240) * 100, 4);

    // RLV = 4240 / 1.2 - (TDC - 1000)
    const expectedRlv = 4240 / 1.2 - (expectedTdc - 1000);
    expect(result.residualLandValueM).toBeCloseTo(expectedRlv, 4);
    expect(result.accommodationValuePerSqm).toBeCloseTo((expectedRlv * 1e6) / 30000, 2);
  });

  it('clamps negative RLV to 0 and handles zero GFA without NaN', () => {
    const emptyFin = computeFinancialSummary(
      {
        totalGfaSqm: 0,
        residentialNfaSqm: 0,
        commercialNfaSqm: 0,
        officeNfaSqm: 0,
        podiumGfaSqm: 0,
        towerGfaSqm: 0,
        parkingBays: 0,
      },
      DEFAULT_HK_FINANCE
    );
    expect(emptyFin.totalGdvM).toBe(0);
    expect(emptyFin.residualLandValueM).toBe(0);
    expect(emptyFin.accommodationValuePerSqm).toBe(0);
    expect(Number.isNaN(emptyFin.profitOnGdvPct)).toBe(false);
  });

  it('integrates end-to-end on the Kai Tak HK preset without errors', () => {
    const kaitak = SITE_PRESETS[0];
    const site = buildSiteFromPreset(kaitak);
    const kpis = computeScenarioKPIs(
      site,
      kaitak.starterBuildings,
      kaitak.defaultRequirements,
      DEFAULT_UNIT_MIX,
      kaitak.defaultFinance
    );

    expect(kpis.totalGfaSqm).toBeGreaterThan(25000);
    expect(kpis.podiumCoveragePct).toBeGreaterThan(30);
    expect(kpis.towerCoveragePct).toBeLessThan(30);
    expect(kpis.finance.totalGdvM).toBeGreaterThan(3000);
    expect(kpis.sbdg.zones).toHaveLength(3);
    expect(kpis.compliance.score).toBeGreaterThan(0);
  });
});

describe('Geometry Primitives (geo.ts)', () => {
  it('computes exact area-weighted Shoelace centroid for asymmetric L-shape', () => {
    // 40x40 L-shape with 10m wings centered around (0,0) -> spans [-20..20] in X and Z
    // Horizontal bar: [-20..20] x [-20..-10] -> area 400, centroid (0, -15)
    // Vertical bar:   [-20..-10] x [-10..20] -> area 300, centroid (-15, 5)
    // Area-weighted centroid: cx = (400*0 + 300*(-15)) / 700 = -4500/700 = -6.4286
    //                         cz = (400*(-15) + 300*5) / 700 = -4500/700 = -6.4286
    const lShape = makeLShapePolygon(0, 0, 40, 40, 10, 0);
    expect(polygonArea(lShape)).toBeCloseTo(700, 4);
    const [cx, cz] = polygonCentroid(lShape);
    expect(cx).toBeCloseTo(-4500 / 700, 3);
    expect(cz).toBeCloseTo(-4500 / 700, 3);
  });

  it('recovers rotated rectangle dimensions and orientation via OBB', () => {
    const angle = Math.PI / 6; // 30 deg
    const rect = makeRectPolygon(12, -8, 60, 24, angle);
    const obb = orientedBoundingBox(rect);
    expect(obb.width).toBeCloseTo(60, 2);
    expect(obb.depth).toBeCloseTo(24, 2);
    expect(obb.cx).toBeCloseTo(12, 2);
    expect(obb.cz).toBeCloseTo(-8, 2);
    expect(Math.abs(obb.angleRad - angle)).toBeLessThan(1e-3);
  });

  it('computes accurate minPolygonDistance for separated and overlapping polygons', () => {
    const a = makeRectPolygon(-20, 0, 20, 20, 0); // x=[-30..-10]
    const b = makeRectPolygon(15, 0, 20, 20, 0); // x=[5..25] -> clear gap = 15m
    expect(minPolygonDistance(a, b)).toBeCloseTo(15, 3);

    const c = makeRectPolygon(-5, 0, 20, 20, 0); // overlaps a
    expect(minPolygonDistance(a, c)).toBe(0);
  });

  it('computes exact unioned polygon area with clipping to site boundary', () => {
    const origin: [number, number] = [114.2, 22.32];
    const site = makeRectPolygon(0, 0, 100, 100, 0); // 10,000 m²
    const sq1 = makeRectPolygon(-10, 0, 40, 40, 0); // 1,600 m²
    const sq2 = makeRectPolygon(10, 0, 40, 40, 0); // 1,600 m², overlaps sq1 by 800 m²
    const unionArea = unionPolygonsArea([{ outer: sq1 }, { outer: sq2 }], origin, site);
    expect(Math.abs(unionArea - 2400)).toBeLessThan(15); // within <0.6% of WGS84 geodesic Turf area

    // Polygon hanging half outside site boundary gets clipped
    const spillover = makeRectPolygon(50, 0, 40, 40, 0); // x=[30..70], site ends at x=50 -> 20x40 = 800 m² inside
    const clippedArea = unionPolygonsArea([{ outer: spillover }], origin, site);
    expect(Math.abs(clippedArea - 800)).toBeLessThan(10);
  });
});
