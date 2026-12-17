import type {
  BeamPlusCarbonGrade,
  CarbonSummary,
  ProposedBuilding,
  SiteDefinition,
  StructuralSystem,
  ViewCorridor,
} from '../types/studio';
import { computeBuildingTotalHeight } from './kpi';
import { polygonAreaWithHole, polygonBounds, polygonCentroid } from './geo';

/**
 * Embodied carbon emission factors (A1-A3 + A4-A5 upfront) calibrated to
 * CIC Carbon Assessment Tool / HK BEAM Plus NB benchmarks (kgCO2e / m2 GFA).
 */
export const STRUCTURAL_SYSTEM_BENCHMARKS: Record<
  StructuralSystem,
  { label: string; kgCo2PerSqm: number; description: string }
> = {
  'rc-concrete': {
    label: 'RC Concrete Frame',
    kgCo2PerSqm: 580,
    description: 'Conventional cast-in-situ reinforced concrete baseline (CIC HK benchmark).',
  },
  'mic-modular': {
    label: 'MiC Modular Steel/RC',
    kgCo2PerSqm: 445,
    description: 'Modular Integrated Construction (~23% reduction via prefabrication & waste cut).',
  },
  'hybrid-timber': {
    label: 'Hybrid Mass Timber / CLT',
    kgCo2PerSqm: 315,
    description: 'Glulam/CLT slabs on composite core (~46% reduction with biogenic sequestration).',
  },
};

/**
 * Compute BEAM Plus / CIC Embodied Carbon, 20-year Whole-Life Carbon, and Rooftop Solar PV Yield.
 */
export function computeCarbonAndSolarSummary(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  totalGfaSqm: number,
  structuralSystem: StructuralSystem = 'rc-concrete'
): CarbonSummary {
  const safeGfa = Math.max(0, totalGfaSqm);
  const bench = STRUCTURAL_SYSTEM_BENCHMARKS[structuralSystem] ?? STRUCTURAL_SYSTEM_BENCHMARKS['rc-concrete'];

  // Tall high-rise premium (>60m adds structural lateral wind-bracing premium ~8%)
  let tallPremiumSum = 0;
  let totalWeight = 0;
  let pvRoofAreaSqm = 0;

  for (const b of buildings) {
    if (b.footprint.length < 3) continue;
    const fp = polygonAreaWithHole(b.footprint, b.hole);
    const h = computeBuildingTotalHeight(b);
    const bGfa = fp * Math.max(1, b.floors);
    totalWeight += bGfa;
    const heightFactor = h > 100 ? 1.12 : h > 60 ? 1.06 : 1.0;
    tallPremiumSum += bGfa * heightFactor;

    // Available rooftop PV area excludes landscaped green roofs + M&E/parapet reserve (35% net after core/MEP)
    const greenFrac = Math.max(0, Math.min(1, (b.roofGreenPct ?? 0) / 100));
    const usableFrac = Math.max(0.12, 0.58 * (1 - greenFrac * 0.65));
    pvRoofAreaSqm += fp * usableFrac;
  }

  const avgHeightFactor = totalWeight > 0 ? tallPremiumSum / totalWeight : 1.0;
  const embodiedIntensityKgPerSqm =
    safeGfa > 0 ? Number((bench.kgCo2PerSqm * avgHeightFactor).toFixed(1)) : 0;
  const embodiedCarbonTco2e = Number(((safeGfa * embodiedIntensityKgPerSqm) / 1000).toFixed(1));

  const baselineIntensity = 580 * avgHeightFactor;
  const baselineReductionPct =
    baselineIntensity > 0 && safeGfa > 0
      ? Number(
          Math.max(0, ((baselineIntensity - embodiedIntensityKgPerSqm) / baselineIntensity) * 100).toFixed(1)
        )
      : 0;

  // Latitude-adjusted solar yield: HK ~22°N -> ~1,180 kWh/kWp/yr; higher latitudes slightly lower
  const absLat = Math.abs(site.center[1] || 22.3);
  const specificYieldKwhPerKwp = Math.max(820, Math.min(1320, 1280 - Math.max(0, absLat - 22) * 11));
  // Modern high-efficiency monocrystalline PV array: ~0.21 kWp per m² of active aperture
  const pvCapacityKwp = Number((pvRoofAreaSqm * 0.21).toFixed(1));
  const annualPvMwh = Number(((pvCapacityKwp * specificYieldKwhPerKwp) / 1000).toFixed(1));

  // Operational electricity baseline ~135 kWh/m2/yr, grid factor ~0.52 tCO2e/MWh
  const annualDemandMwh = (safeGfa * 135) / 1000;
  const pvOperationalOffsetPct =
    annualDemandMwh > 0
      ? Number(Math.min(100, (annualPvMwh / annualDemandMwh) * 100).toFixed(1))
      : 0;
  const netOperationalMwh = Math.max(0, annualDemandMwh - annualPvMwh);
  const annualOperationalTco2e = Number((netOperationalMwh * 0.52).toFixed(1));
  const twentyYearWholeLifeTco2e = Number(
    (embodiedCarbonTco2e + annualOperationalTco2e * 20).toFixed(1)
  );

  // Assign indicative BEAM Plus Carbon Rating based on embodied reduction + PV offset
  const compositeScore = baselineReductionPct * 1.4 + pvOperationalOffsetPct * 2.5;
  let beamPlusGrade: BeamPlusCarbonGrade = 'Bronze';
  if (compositeScore >= 48) beamPlusGrade = 'Platinum';
  else if (compositeScore >= 26) beamPlusGrade = 'Gold';
  else if (compositeScore >= 10) beamPlusGrade = 'Silver';

  return {
    structuralSystem,
    embodiedCarbonTco2e,
    embodiedIntensityKgPerSqm,
    baselineReductionPct,
    beamPlusGrade,
    pvRoofAreaSqm: Math.round(pvRoofAreaSqm),
    pvCapacityKwp,
    annualPvMwh,
    annualOperationalTco2e,
    pvOperationalOffsetPct,
    twentyYearWholeLifeTco2e,
  };
}

export interface ViewCorridorCheckResult {
  corridorId: string;
  name: string;
  passed: boolean;
  maxActualAngleDeg: number;
  maxAllowedAngleDeg: number;
  maxExceedanceM: number;
  piercedBuildingIds: string[];
}

export interface ViewCorridorSuiteEvaluation {
  results: ViewCorridorCheckResult[];
  allPiercedBuildingIds: Set<string>;
}

/**
 * Evaluate HK Planning ridgeline / view-corridor sightlines from vantage observer to target.
 * Flags any building whose roof vertex inside the horizontal viewing wedge rises above the
 * view plane elevation `observerElevM + dist * tan(maxAngleDeg)`.
 */
export function evaluateViewCorridors(
  buildings: ProposedBuilding[],
  corridors: ViewCorridor[]
): ViewCorridorSuiteEvaluation {
  const results: ViewCorridorCheckResult[] = [];
  const allPiercedBuildingIds = new Set<string>();

  for (const c of corridors) {
    if (!c.enabled) continue;
    const dx = c.target[0] - c.observer[0];
    const dz = c.target[1] - c.observer[1];
    const axisLen = Math.hypot(dx, dz) || 1;
    const ux = dx / axisLen;
    const uz = dz / axisLen;
    const halfConeRad = ((c.halfWidthDeg || 16) * Math.PI) / 180;
    const tanMax = Math.tan((c.maxAngleDeg * Math.PI) / 180);

    let maxActualAngleDeg = 0;
    let maxExceedanceM = 0;
    const piercedIds: string[] = [];

    for (const b of buildings) {
      if (b.footprint.length < 3) continue;
      const topY = computeBuildingTotalHeight(b);
      const pts = [...b.footprint, polygonCentroid(b.footprint)];
      let buildingPierced = false;

      for (const [px, pz] of pts) {
        const vx = px - c.observer[0];
        const vz = pz - c.observer[1];
        const dist = Math.hypot(vx, vz);
        if (dist < 4) continue;
        const proj = vx * ux + vz * uz;
        if (proj <= 0) continue; // behind observer
        const cosAngle = Math.max(-1, Math.min(1, proj / dist));
        const angleRad = Math.acos(cosAngle);
        if (angleRad > halfConeRad) continue;

        const actualAngleDeg = (Math.atan2(topY - c.observerElevM, proj) * 180) / Math.PI;
        if (actualAngleDeg > maxActualAngleDeg) maxActualAngleDeg = actualAngleDeg;

        const allowedH = c.observerElevM + proj * tanMax;
        if (topY > allowedH + 0.1) {
          buildingPierced = true;
          maxExceedanceM = Math.max(maxExceedanceM, topY - allowedH);
        }
      }

      if (buildingPierced) {
        piercedIds.push(b.id);
        allPiercedBuildingIds.add(b.id);
      }
    }

    results.push({
      corridorId: c.id,
      name: c.name,
      passed: piercedIds.length === 0,
      maxActualAngleDeg: Number(maxActualAngleDeg.toFixed(1)),
      maxAllowedAngleDeg: c.maxAngleDeg,
      maxExceedanceM: Number(maxExceedanceM.toFixed(1)),
      piercedBuildingIds: piercedIds,
    });
  }

  return { results, allPiercedBuildingIds };
}

/** Generate a default urban view-corridor sightline aligned across the site parcel. */
export function createDefaultViewCorridor(
  site: SiteDefinition,
  index = 0
): ViewCorridor {
  const b = polygonBounds(site.boundary);
  const span = Math.max(80, Math.hypot(b.width, b.depth) * 0.65);
  return {
    id: `vc-${Math.random().toString(36).slice(2, 8)}`,
    name: index === 0 ? 'Harbour / Ridgeline Corridor' : `View Corridor ${index + 1}`,
    observer: [b.cx - span * 0.55, b.cz + span * 0.55],
    observerElevM: 2.0,
    target: [b.cx + span * 0.55, b.cz - span * 0.55],
    maxAngleDeg: 18,
    halfWidthDeg: 16,
    enabled: true,
  };
}
