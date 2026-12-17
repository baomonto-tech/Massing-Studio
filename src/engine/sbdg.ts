import type {
  ProjectRequirements,
  ProposedBuilding,
  SbdgReport,
  SbdgZoneResult,
  SiteDefinition,
} from '../types/studio';
import {
  minPolygonDistance,
  orientedBoundingBox,
  polygonAreaWithHole,
  projectPolygonsToAxisIntervals,
} from './geo';

export interface SbdgMetricsInput {
  siteAreaSqm: number;
  openSpaceSqm: number;
  openSpacePct: number;
  explicitParkSqm?: number;
  totalGfaSqm: number;
  domesticGfaSqm: number;
  domesticPr: number;
  totalUnits: number;
  estimatedResidents: number;
  maxBuildingHeightM: number;
}

interface AssessmentZoneSpec {
  zone: 'low' | 'mid' | 'high';
  label: string;
  heightRange: string;
  minZ: number;
  maxZ: number;
}

const SBDG_ZONES: AssessmentZoneSpec[] = [
  { zone: 'low', label: 'Low Zone', heightRange: '0–20m', minZ: 0, maxZ: 20 },
  { zone: 'mid', label: 'Mid Zone', heightRange: '20–60m', minZ: 20, maxZ: 60 },
  { zone: 'high', label: 'High Zone', heightRange: '>60m', minZ: 60, maxZ: Infinity },
];

const CONTINUOUS_GAP_THRESHOLD_M = 15.0;

function getBuildingTopHeight(b: ProposedBuilding): number {
  const floors = Math.max(1, Math.round(b.floors));
  return b.baseElevation + b.groundFloorHeight + Math.max(0, floors - 1) * b.floorHeight;
}

/**
 * Merge 1D intervals separated by strictly less than gapThresholdM and return the maximum continuous length.
 */
function maxContinuousSpan(intervals: Array<[number, number]>, gapThresholdM: number): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    if (sorted[i][0] - last[1] < gapThresholdM) {
      last[1] = Math.max(last[1], sorted[i][1]);
    } else {
      merged.push([sorted[i][0], sorted[i][1]]);
    }
  }
  let maxLen = 0;
  for (const [s, e] of merged) {
    maxLen = Math.max(maxLen, e - s);
  }
  return maxLen;
}

/**
 * Compute occupied span along an axis clamped to [siteMin, siteMax], and resulting permeability %.
 */
function computeAxisPermeability(
  intervals: Array<[number, number]>,
  siteInterval: [number, number]
): number {
  const [siteMin, siteMax] = siteInterval;
  const siteSpan = Math.max(1, siteMax - siteMin);
  let occupied = 0;
  for (const [s, e] of intervals) {
    const cs = Math.max(siteMin, s);
    const ce = Math.min(siteMax, e);
    if (ce > cs) occupied += ce - cs;
  }
  const clampedOccupied = Math.min(siteSpan, occupied);
  return Math.max(0, Math.min(100, ((siteSpan - clampedOccupied) / siteSpan) * 100));
}

/**
 * PNAP APP-104 sliding scale for exempted residential recreational facilities (clubhouse) GFA.
 */
export function computeClubhouseExemptionSqm(domesticGfaSqm: number): number {
  if (domesticGfaSqm <= 0) return 0;
  if (domesticGfaSqm <= 25000) return domesticGfaSqm * 0.05;
  if (domesticGfaSqm <= 50000) return Math.max(domesticGfaSqm * 0.045, 1250);
  if (domesticGfaSqm <= 75000) return Math.max(domesticGfaSqm * 0.04, 2250);
  if (domesticGfaSqm <= 100000) return Math.max(domesticGfaSqm * 0.035, 3000);
  if (domesticGfaSqm <= 125000) return Math.max(domesticGfaSqm * 0.03, 3500);
  return Math.max(domesticGfaSqm * 0.025, 3750);
}

/**
 * HKPSG Table 10 R1 flat-size demand adjustment ratio (by average flat GFA m²).
 */
export function hkpsgFlatSizeFactorR1(avgFlatGfaSqm: number): number {
  if (avgFlatGfaSqm <= 40) return 0.4;
  if (avgFlatGfaSqm <= 70) return 0.7;
  if (avgFlatGfaSqm <= 100) return 1.0;
  if (avgFlatGfaSqm <= 130) return 1.2;
  if (avgFlatGfaSqm <= 160) return 1.4;
  return 1.5;
}

/**
 * HKPSG Table 10 R3 development intensity adjustment ratio (by domestic Plot Ratio).
 */
export function hkpsgIntensityFactorR3(domesticPr: number): number {
  if (domesticPr <= 1.0) return 1.3;
  if (domesticPr <= 2.0) return 1.15;
  if (domesticPr <= 5.0) return 1.0;
  if (domesticPr <= 8.0) return 0.85;
  return 0.75;
}

/**
 * Compute Hong Kong SBDG (PNAP APP-152), GFA Concessions (APP-151 / APP-104 / JPN 1 & 2),
 * EVA Clearance, and HKPSG Open Space & Parking compliance report.
 */
export function computeSbdgReport(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  requirements: ProjectRequirements,
  metricsInput: SbdgMetricsInput
): SbdgReport {
  const siteAreaSqm = Math.max(1, metricsInput.siteAreaSqm);
  const obb = orientedBoundingBox(site.boundary);
  const axis1 = obb.angleRad;
  const axis2 = obb.angleRad + Math.PI / 2;

  const siteProj1 = projectPolygonsToAxisIntervals([site.boundary], axis1);
  const siteProj2 = projectPolygonsToAxisIntervals([site.boundary], axis2);
  const siteInterval1: [number, number] =
    siteProj1.length > 0 ? siteProj1[0] : [-obb.width / 2, obb.width / 2];
  const siteInterval2: [number, number] =
    siteProj2.length > 0 ? siteProj2[0] : [-obb.depth / 2, obb.depth / 2];

  // Required permeability thresholds (PNAP APP-152)
  const requiredPlane1Pct = 20;
  let requiredPlane2Pct = 20;
  if (siteAreaSqm >= 20000) {
    requiredPlane2Pct = metricsInput.maxBuildingHeightM <= 60 ? 25 : 33.3;
  }

  // Evaluate Low (0..20m), Mid (20..60m), High (>60m) zones
  const zones: SbdgZoneResult[] = [];
  let maxContinuousFacadeM = 0;

  for (const spec of SBDG_ZONES) {
    const zoneBuildings = buildings.filter((b) => {
      const topY = getBuildingTopHeight(b);
      return topY > spec.minZ + 0.05 && b.baseElevation < spec.maxZ - 0.05;
    });

    if (zoneBuildings.length === 0) {
      zones.push({
        zone: spec.zone,
        label: spec.label,
        heightRange: spec.heightRange,
        continuousLengthM: 0,
        plane1PermeabilityPct: 100,
        plane2PermeabilityPct: 100,
        requiredPlane1Pct,
        requiredPlane2Pct,
        passed: true,
      });
      continue;
    }

    const footprints = zoneBuildings.map((b) => b.footprint);
    const intervals1 = projectPolygonsToAxisIntervals(footprints, axis1);
    const intervals2 = projectPolygonsToAxisIntervals(footprints, axis2);

    const cont1 = maxContinuousSpan(intervals1, CONTINUOUS_GAP_THRESHOLD_M);
    const cont2 = maxContinuousSpan(intervals2, CONTINUOUS_GAP_THRESHOLD_M);
    const continuousLengthM = Math.max(cont1, cont2);
    maxContinuousFacadeM = Math.max(maxContinuousFacadeM, continuousLengthM);

    const rawPerm1 = computeAxisPermeability(intervals1, siteInterval1);
    const rawPerm2 = computeAxisPermeability(intervals2, siteInterval2);

    // Up to 1/3 permeability credit if any building in the zone provides a sky garden
    const hasSkyGarden = zoneBuildings.some((b) => Boolean(b.hasSkyGarden));
    const credit1 = hasSkyGarden ? requiredPlane1Pct / 3 : 0;
    const credit2 = hasSkyGarden ? requiredPlane2Pct / 3 : 0;

    const plane1PermeabilityPct = Math.min(100, rawPerm1 + credit1);
    const plane2PermeabilityPct = Math.min(100, rawPerm2 + credit2);

    const zoneTriggered = siteAreaSqm >= 20000 || continuousLengthM >= 60;
    const passed =
      !zoneTriggered ||
      (plane1PermeabilityPct >= requiredPlane1Pct - 0.05 &&
        plane2PermeabilityPct >= requiredPlane2Pct - 0.05);

    zones.push({
      zone: spec.zone,
      label: spec.label,
      heightRange: spec.heightRange,
      continuousLengthM,
      plane1PermeabilityPct,
      plane2PermeabilityPct,
      requiredPlane1Pct,
      requiredPlane2Pct,
      passed,
    });
  }

  const triggered = siteAreaSqm >= 20000 || maxContinuousFacadeM >= 60;
  let triggerReason = 'Not triggered (site < 20,000 m² & Lp < 60m)';
  if (siteAreaSqm >= 20000 && maxContinuousFacadeM >= 60) {
    triggerReason = 'Site ≥ 20,000 m² & continuous facade Lp ≥ 60m';
  } else if (siteAreaSqm >= 20000) {
    triggerReason = 'Site area ≥ 20,000 m² (PNAP APP-152)';
  } else if (maxContinuousFacadeM >= 60) {
    triggerReason = 'Continuous facade Lp ≥ 60m (PNAP APP-152)';
  }

  const separationPassed = !triggered || zones.every((z) => z.passed);

  // Inter-building gap & EVA clearance (>= 6.0m between same-tier buildings)
  let minInterBuildingGapM: number | null = null;
  for (let i = 0; i < buildings.length; i++) {
    const a = buildings[i];
    const aTop = getBuildingTopHeight(a);
    for (let j = i + 1; j < buildings.length; j++) {
      const b = buildings[j];
      const bTop = getBuildingTopHeight(b);
      const sameTier = a.baseElevation < bTop - 0.1 && b.baseElevation < aTop - 0.1;
      if (!sameTier) continue;
      const dist = minPolygonDistance(a.footprint, b.footprint);
      if (Number.isFinite(dist)) {
        minInterBuildingGapM =
          minInterBuildingGapM === null ? dist : Math.min(minInterBuildingGapM, dist);
      }
    }
  }

  const evaClearancePassed =
    buildings.length === 0
      ? true
      : minInterBuildingGapM !== null
        ? minInterBuildingGapM >= 6.0
        : metricsInput.openSpacePct >= 20;

  // Site Coverage of Greenery (PNAP APP-152 Table 2)
  const explicitPark = Math.min(
    Math.max(0, metricsInput.openSpaceSqm),
    Math.max(0, metricsInput.explicitParkSqm ?? 0)
  );
  const atGradeGreenSqm =
    Math.max(0, metricsInput.openSpaceSqm - explicitPark) * 0.55 + explicitPark * 0.9;
  let podiumGreenSqm = 0;
  let elevatedGreenSqm = 0;

  for (const b of buildings) {
    const fpArea = polygonAreaWithHole(b.footprint, b.hole);
    const greenPct = Math.max(0, Math.min(100, b.roofGreenPct ?? 25));
    const bGreenSqm = fpArea * (greenPct / 100);
    elevatedGreenSqm += bGreenSqm;
    const topY = getBuildingTopHeight(b);
    if (topY <= 15.05) {
      podiumGreenSqm += bGreenSqm;
    }
  }

  const totalGreenSqm = atGradeGreenSqm + elevatedGreenSqm;
  const primaryZonePct = ((atGradeGreenSqm + podiumGreenSqm) / siteAreaSqm) * 100;
  const overallPct = (totalGreenSqm / siteAreaSqm) * 100;
  const requiredPrimaryPct = requirements.minPrimaryGreenPct;
  const requiredOverallPct = requirements.minGreenPct;
  const greeneryPassed =
    primaryZonePct >= requiredPrimaryPct - 0.1 && overallPct >= requiredOverallPct - 0.1;

  // GFA Concessions (PNAP APP-151 + APP-104 + JPN 1 & 2)
  const totalAccountableGfa = Math.max(0, metricsInput.totalGfaSqm);
  const domGfa = Math.max(0, metricsInput.domesticGfaSqm);
  const units = Math.max(0, metricsInput.totalUnits);

  const capSqm = totalAccountableGfa * 0.1;
  const balconyExemptSqm = Math.min(units * 2.0, domGfa * 0.025);
  const utilityPlatformExemptSqm = units * 0.75;
  const clubhouseExemptSqm = computeClubhouseExemptionSqm(domGfa);
  const precastWallExemptSqm = domGfa * 0.015;
  const totalCappedSqm = Math.min(
    capSqm,
    balconyExemptSqm + utilityPlatformExemptSqm + clubhouseExemptSqm + precastWallExemptSqm
  );
  const cappedPctOfAccountable =
    totalAccountableGfa > 0 ? (totalCappedSqm / totalAccountableGfa) * 100 : 0;

  let uncappedSkyGardenSqm = 0;
  let refugeFloorsRequired = 0;
  for (const b of buildings) {
    if (b.hasSkyGarden) {
      uncappedSkyGardenSqm += polygonAreaWithHole(b.footprint, b.hole) * 0.6;
    }
    const floors = Math.max(1, Math.round(b.floors));
    if (floors > 25) {
      refugeFloorsRequired += Math.floor((floors - 1) / 25);
    }
  }

  const concessionsEligible =
    buildings.length > 0 &&
    requirements.includeGfaConcessions &&
    separationPassed &&
    greeneryPassed;

  // HKPSG Open Space & Parking
  const requiredPrivateOpenSpaceSqm = Math.max(0, metricsInput.estimatedResidents) * 1.0;
  const providedOpenSpaceSqm = Math.max(0, metricsInput.openSpaceSqm) + podiumGreenSqm;
  const openSpacePassed = providedOpenSpaceSqm >= requiredPrivateOpenSpaceSqm;

  let hkpsgParkingRequired = 0;
  let loadingBaysRequired = 0;
  let motorcycleSpacesRequired = 0;

  if (units > 0) {
    const avgFlatGfa = domGfa / units;
    const r1 = hkpsgFlatSizeFactorR1(avgFlatGfa);
    const r2 = requirements.nearMtr500m ? 0.75 : 1.0;
    const r3 = hkpsgIntensityFactorR3(metricsInput.domesticPr);
    hkpsgParkingRequired = Math.ceil((units / 5.5) * r1 * r2 * r3);
    loadingBaysRequired = Math.max(1, Math.ceil(units / 800));
    motorcycleSpacesRequired = Math.ceil(hkpsgParkingRequired * 0.1);
  }

  const overallPassed =
    separationPassed && evaClearancePassed && greeneryPassed && openSpacePassed;

  return {
    triggered,
    triggerReason,
    maxContinuousFacadeM,
    zones,
    separationPassed,
    minInterBuildingGapM,
    evaClearancePassed,
    greenery: {
      atGradeGreenSqm,
      elevatedGreenSqm,
      totalGreenSqm,
      primaryZonePct,
      overallPct,
      requiredPrimaryPct,
      requiredOverallPct,
      passed: greeneryPassed,
    },
    concessions: {
      eligible: concessionsEligible,
      capSqm,
      balconyExemptSqm,
      utilityPlatformExemptSqm,
      clubhouseExemptSqm,
      precastWallExemptSqm,
      totalCappedSqm,
      cappedPctOfAccountable,
      uncappedSkyGardenSqm,
      refugeFloorsRequired,
    },
    hkpsg: {
      requiredPrivateOpenSpaceSqm,
      providedOpenSpaceSqm,
      openSpacePassed,
      hkpsgParkingRequired,
      loadingBaysRequired,
      motorcycleSpacesRequired,
    },
    overallPassed,
  };
}
