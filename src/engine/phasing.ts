import type {
  BuildingMetrics,
  DevelopmentPhase,
  InstitutionalQsCost,
  PhaseLedgerRow,
  PhasingReconciliationSummary,
  ProjectRequirements,
  ProposedBuilding,
  ReconciliationAlert,
  SiteDefinition,
} from '../types/studio';
import { polygonAreaWithHole } from './geo';
import { computeBuildingTotalHeight, computeEffectiveFloors } from './kpi';

const PHASE_ORDER: Array<{ phase: DevelopmentPhase; label: string }> = [
  { phase: '1A', label: 'Phase 1A (Initial)' },
  { phase: '1B', label: 'Phase 1B (Near-Term)' },
  { phase: '2', label: 'Phase 2 (Expansion)' },
  { phase: 'future', label: 'Future Reserve' },
];

/**
 * 6-year construction S-curve escalation factor from Q3 2026 Constant Prices to MOD.
 * Matches RLB J033590 escalation structure: +2.0% step to Year 1 (2027),
 * then annual compound escalation at ratePct (3.0%, 3.5% Base, 4.0%) across a 6-year S-curve.
 */
export function computeSixYearModFactor(annualRatePct: number, startYearOffset = 0): number {
  const weights = [0.02, 0.08, 0.2, 0.32, 0.25, 0.13];
  const r = Math.max(0, annualRatePct) / 100;
  let factor = 0;
  for (let yr = 0; yr < weights.length; yr++) {
    const t = startYearOffset + yr;
    factor += weights[yr] * 1.02 * Math.pow(1 + r, t);
  }
  return factor;
}

function estimatePhaseQsConstantM(
  acadCfaSqm: number,
  accommCfaSqm: number,
  carparkCfaSqm: number,
  extSiteSqm: number
): number {
  if (acadCfaSqm + accommCfaSqm <= 1) return 0;
  // RLB Q3 2026 unit rates (HK$/m2 CFA): blended Academic B&BW ~32,800, Accommodation 28,620
  const acadBbwM = (acadCfaSqm * 32800) / 1e6;
  const accommBbwM = (accommCfaSqm * 28620) / 1e6;
  const siteAndFoundM = ((acadCfaSqm + accommCfaSqm + carparkCfaSqm) * 7100) / 1e6;
  const extWorksM = (extSiteSqm * 8300) / 1e6;
  const carparkM = (carparkCfaSqm * 25000) / 1e6;

  const totalConstructionM = acadBbwM + accommBbwM + siteAndFoundM + extWorksM + carparkM;
  const feM = acadBbwM * 0.165 + accommBbwM * 0.125;
  const consultancyM = totalConstructionM * 0.08;
  const contingencyM = (totalConstructionM + feM + consultancyM) * 0.10;
  return totalConstructionM + feM + consultancyM + contingencyM;
}

export function computePhasingAndReconciliation(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  requirements: ProjectRequirements,
  siteAreaSqm: number,
  buildingMetrics: BuildingMetrics[]
): PhasingReconciliationSummary {
  const acadNofaToCfa = requirements.academicNofaToCfa ?? 0.52;
  const acadGfaToCfa = requirements.academicGfaToCfa ?? 0.81;
  const accommNofaToCfa = requirements.accommNofaToCfa ?? 0.75;
  const accommGfaToCfa = requirements.accommGfaToCfa ?? 0.88;

  const maxGfaAllowanceSqm = siteAreaSqm * requirements.maxFar;
  const netMaxHeightAglM =
    requirements.maxHeightMpd !== undefined && site.siteFormationMpd !== undefined
      ? Math.max(10, requirements.maxHeightMpd - site.siteFormationMpd)
      : requirements.maxHeightM;

  const metricsMap = new Map<string, BuildingMetrics>();
  for (const bm of buildingMetrics) metricsMap.set(bm.id, bm);

  const buckets: Record<
    DevelopmentPhase,
    {
      blocks: number;
      gfa: number;
      cfa: number;
      nofa: number;
      acadGfa: number;
      accommGfa: number;
      acadCfa: number;
      accommCfa: number;
    }
  > = {
    '1A': { blocks: 0, gfa: 0, cfa: 0, nofa: 0, acadGfa: 0, accommGfa: 0, acadCfa: 0, accommCfa: 0 },
    '1B': { blocks: 0, gfa: 0, cfa: 0, nofa: 0, acadGfa: 0, accommGfa: 0, acadCfa: 0, accommCfa: 0 },
    '2': { blocks: 0, gfa: 0, cfa: 0, nofa: 0, acadGfa: 0, accommGfa: 0, acadCfa: 0, accommCfa: 0 },
    future: { blocks: 0, gfa: 0, cfa: 0, nofa: 0, acadGfa: 0, accommGfa: 0, acadCfa: 0, accommCfa: 0 },
  };

  let zeroVolumeCount = 0;
  let mpdBreachCount = 0;
  let maxTopMpd = site.siteFormationMpd ?? 0;

  for (const b of buildings) {
    const ph: DevelopmentPhase = b.phase ?? '1A';
    const bm = metricsMap.get(b.id);
    const fpArea = polygonAreaWithHole(b.footprint, b.hole);
    if (fpArea < 1 || b.floors < 1) {
      zeroVolumeCount++;
    }

    const totalH = computeBuildingTotalHeight(b);
    const topMpd = (site.siteFormationMpd ?? 0) + totalH;
    if (topMpd > maxTopMpd) maxTopMpd = topMpd;
    if (
      requirements.maxHeightMpd !== undefined &&
      site.siteFormationMpd !== undefined &&
      topMpd > requirements.maxHeightMpd + 0.1
    ) {
      mpdBreachCount++;
    }

    const gfa = bm?.gfaSqm ?? fpArea * computeEffectiveFloors(b);
    const domGfa = bm?.domesticGfaSqm ?? (b.upperFloorsUse === 'residential' ? gfa : 0);
    const nonDomGfa = Math.max(0, gfa - domGfa);

    const acadCfa = nonDomGfa / Math.max(0.4, acadGfaToCfa);
    const accommCfa = domGfa / Math.max(0.4, accommGfaToCfa);
    const cfa = acadCfa + accommCfa;
    const nofa = acadCfa * acadNofaToCfa + accommCfa * accommNofaToCfa;

    const bucket = buckets[ph];
    bucket.blocks += 1;
    bucket.gfa += gfa;
    bucket.cfa += cfa;
    bucket.nofa += nofa;
    bucket.acadGfa += nonDomGfa;
    bucket.accommGfa += domGfa;
    bucket.acadCfa += acadCfa;
    bucket.accommCfa += accommCfa;

    // Account for vertical overbuild expansion floors (allocated into Phase 2)
    if (b.futureExtraFloors && b.futureExtraFloors > 0) {
      const extraGfa = fpArea * b.futureExtraFloors;
      const isDom = b.upperFloorsUse === 'residential';
      const exAcadGfa = isDom ? 0 : extraGfa;
      const exAccommGfa = isDom ? extraGfa : 0;
      const exAcadCfa = exAcadGfa / Math.max(0.4, acadGfaToCfa);
      const exAccommCfa = exAccommGfa / Math.max(0.4, accommGfaToCfa);
      const exNofa = exAcadCfa * acadNofaToCfa + exAccommCfa * accommNofaToCfa;
      const p2 = buckets['2'];
      p2.gfa += extraGfa;
      p2.cfa += exAcadCfa + exAccommCfa;
      p2.nofa += exNofa;
      p2.acadGfa += exAcadGfa;
      p2.accommGfa += exAccommGfa;
      p2.acadCfa += exAcadCfa;
      p2.accommCfa += exAccommCfa;
    }
  }

  const rows: PhaseLedgerRow[] = [];
  let ultBlocks = 0;
  let ultGfa = 0;
  let ultCfa = 0;
  let ultNofa = 0;
  let ultAcadGfa = 0;
  let ultAccommGfa = 0;

  for (const { phase, label } of PHASE_ORDER) {
    const bk = buckets[phase];
    if (bk.blocks === 0 && bk.gfa < 1 && phase !== '1A') continue;
    ultBlocks += bk.blocks;
    ultGfa += bk.gfa;
    ultCfa += bk.cfa;
    ultNofa += bk.nofa;
    ultAcadGfa += bk.acadGfa;
    ultAccommGfa += bk.accommGfa;

    rows.push({
      phase,
      label,
      blockCount: bk.blocks,
      gfaSqm: bk.gfa,
      cfaSqm: bk.cfa,
      nofaSqm: bk.nofa,
      academicGfaSqm: bk.acadGfa,
      accommGfaSqm: bk.accommGfa,
      plotRatio: bk.gfa / Math.max(1, siteAreaSqm),
      shareOfMaxGfaPct: maxGfaAllowanceSqm > 0 ? (bk.gfa / maxGfaAllowanceSqm) * 100 : 0,
    });
  }

  const ultimatePr = ultGfa / Math.max(1, siteAreaSqm);
  const remainingGfaSqm = maxGfaAllowanceSqm - ultGfa;
  const remainingPr = requirements.maxFar - ultimatePr;

  rows.push({
    phase: 'ultimate',
    label: 'Ultimate Total (All Phases)',
    blockCount: ultBlocks,
    gfaSqm: ultGfa,
    cfaSqm: ultCfa,
    nofaSqm: ultNofa,
    academicGfaSqm: ultAcadGfa,
    accommGfaSqm: ultAccommGfa,
    plotRatio: ultimatePr,
    shareOfMaxGfaPct: maxGfaAllowanceSqm > 0 ? (ultGfa / maxGfaAllowanceSqm) * 100 : 0,
  });

  // QS Cost & MOD Escalation for Phase 1A and Cumulative 1A+1B
  const p1a = buckets['1A'];
  const p1b = buckets['1B'];
  const p1aCarparkCfa = p1a.cfa > 100 ? Math.min(8000, Math.round(siteAreaSqm * 0.115)) : 0;
  const p1aExtArea = p1a.cfa > 100 ? Math.round(siteAreaSqm * 0.45) : 0;
  const p1aTotalCfaWithCp = p1a.cfa + p1aCarparkCfa;

  const phase1aConstantM = estimatePhaseQsConstantM(
    p1a.acadCfa,
    p1a.accommCfa,
    p1aCarparkCfa,
    p1aExtArea
  );

  const modFactor30 = computeSixYearModFactor(3.0, 0);
  const modFactor35 = computeSixYearModFactor(3.5, 0);
  const modFactor40 = computeSixYearModFactor(4.0, 0);

  const phase1aMod30M = phase1aConstantM * modFactor30;
  const phase1aMod35M = phase1aConstantM * modFactor35;
  const phase1aMod40M = phase1aConstantM * modFactor40;

  const p1bCarparkCfa = p1b.cfa > 100 ? Math.min(8000, Math.round(siteAreaSqm * 0.115)) : 0;
  const p1bExtArea = p1b.cfa > 100 ? Math.round(siteAreaSqm * 0.25) : 0;
  const p1bConstantM = estimatePhaseQsConstantM(
    p1b.acadCfa,
    p1b.accommCfa,
    p1bCarparkCfa,
    p1bExtArea
  );
  const cumulative1abConstantM = phase1aConstantM + p1bConstantM;
  const cumulative1abMod35M =
    phase1aMod35M + p1bConstantM * computeSixYearModFactor(3.5, 5);

  const budgetCapModM = requirements.phase1BudgetCapModM ?? 7000;
  const withinBudgetCap = phase1aMod35M <= budgetCapModM + 0.1;
  const modMonotonicOk = phase1aMod30M <= phase1aMod35M && phase1aMod35M <= phase1aMod40M;

  const qsCost: InstitutionalQsCost = {
    phase1aConstantM: Number(phase1aConstantM.toFixed(1)),
    phase1aMod30M: Number(phase1aMod30M.toFixed(1)),
    phase1aMod35M: Number(phase1aMod35M.toFixed(1)),
    phase1aMod40M: Number(phase1aMod40M.toFixed(1)),
    phase1aUnitRatePerCfa:
      p1aTotalCfaWithCp > 0 ? Math.round((phase1aConstantM * 1e6) / p1aTotalCfaWithCp) : 0,
    cumulative1abConstantM: Number(cumulative1abConstantM.toFixed(1)),
    cumulative1abMod35M: Number(cumulative1abMod35M.toFixed(1)),
    budgetCapModM,
    withinBudgetCap,
    modMonotonicOk,
  };

  // Accommodation quota check (against ultimate max GFA allowance when defined, or built GFA)
  const maxAccommodationPct = requirements.maxAccommodationPct ?? 100;
  const denomGfa = Math.max(1, ultGfa);
  const accommodationSharePct = (ultAccommGfa / denomGfa) * 100;
  const accommodationCapOk =
    maxAccommodationPct >= 100 ||
    ultAccommGfa <= maxGfaAllowanceSqm * (maxAccommodationPct / 100) + 10;

  // Build QA Reconciliation Alerts
  const alerts: ReconciliationAlert[] = [];

  if (zeroVolumeCount > 0) {
    alerts.push({
      id: 'zero-volume',
      severity: 'error',
      title: 'Zero-Area / Zero-Floor Block Detected',
      detail: `${zeroVolumeCount} block(s) have empty footprint or 0 storeys.`,
    });
  }

  if (mpdBreachCount > 0) {
    alerts.push({
      id: 'mpd-height',
      severity: 'error',
      title: `Exceeds ${requirements.maxHeightMpd} mPD Height Cap`,
      detail: `${mpdBreachCount} block(s) reach ${maxTopMpd.toFixed(1)} mPD above statutory ceiling.`,
    });
  } else if (requirements.maxHeightMpd !== undefined) {
    alerts.push({
      id: 'mpd-height-ok',
      severity: 'ok',
      title: 'mPD Datum Height Compliant',
      detail: `Tallest block ${maxTopMpd.toFixed(1)} mPD ≤ ${requirements.maxHeightMpd} mPD cap.`,
    });
  }

  if (maxAccommodationPct < 100) {
    const capSqm = maxGfaAllowanceSqm * (maxAccommodationPct / 100);
    alerts.push({
      id: 'accomm-cap',
      severity: accommodationCapOk ? 'ok' : 'error',
      title: accommodationCapOk ? 'Accommodation Quota Compliant' : 'Accommodation Cap Exceeded',
      detail: `${Math.round(ultAccommGfa).toLocaleString()} m² vs ≤${maxAccommodationPct}% cap (${Math.round(capSqm).toLocaleString()} m²).`,
    });
  }

  if (requirements.phase1TargetPr !== undefined && requirements.phase1TargetPr > 0) {
    const p1aPr = p1a.gfa / Math.max(1, siteAreaSqm);
    const diffPct = ((p1aPr - requirements.phase1TargetPr) / requirements.phase1TargetPr) * 100;
    const withinTol = Math.abs(diffPct) <= 5.0;
    alerts.push({
      id: 'p1a-pr-sync',
      severity: withinTol ? 'ok' : 'warning',
      title: withinTol ? 'Phase 1A PR Synchronized' : 'Phase 1A PR Variance vs Target',
      detail: `3D Phase 1A PR ${p1aPr.toFixed(2)} vs target ${requirements.phase1TargetPr.toFixed(2)} (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%).`,
    });
  }

  if (requirements.phase1BudgetCapModM !== undefined && p1a.gfa > 0) {
    alerts.push({
      id: 'budget-cap',
      severity: withinBudgetCap ? 'ok' : 'error',
      title: withinBudgetCap ? 'Within Phase 1 MOD Budget' : 'Exceeds Phase 1 MOD Budget Cap',
      detail: `Est. ${qsCost.phase1aMod35M.toFixed(0)}M MOD (3.5%) vs ${budgetCapModM.toLocaleString()}M ceiling.`,
    });
  }

  if (remainingGfaSqm < -10) {
    alerts.push({
      id: 'ult-pr-over',
      severity: 'error',
      title: 'Ultimate PR Exceeds Statutory Max',
      detail: `Total PR ${ultimatePr.toFixed(2)} exceeds Max PR ${requirements.maxFar.toFixed(2)} by ${Math.round(-remainingGfaSqm).toLocaleString()} m².`,
    });
  }

  return {
    netMaxHeightAglM,
    maxGfaAllowanceSqm,
    remainingPr,
    remainingGfaSqm,
    accommodationSharePct,
    maxAccommodationPct,
    accommodationCapOk,
    rows,
    qsCost,
    alerts,
  };
}

/**
 * Rebalance unlocked building storeys so 3D massing hits Phase 1A Target PR (and/or overall Target FAR)
 * while strictly obeying mPD/AGL height caps and keeping locked blocks untouched.
 */
export function rebalanceBuildingsToTarget(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  requirements: ProjectRequirements
): { buildings: ProposedBuilding[]; summary: string } {
  if (buildings.length === 0) {
    return { buildings, summary: 'No buildings to rebalance.' };
  }

  const siteAreaSqm = Math.max(100, polygonAreaWithHole(site.boundary));
  const netMaxAgl =
    requirements.maxHeightMpd !== undefined && site.siteFormationMpd !== undefined
      ? Math.max(10, requirements.maxHeightMpd - site.siteFormationMpd)
      : requirements.maxHeightM;

  const updated = buildings.map((b) => ({ ...b }));

  const rebalanceGroup = (group: ProposedBuilding[], targetGfa: number) => {
    if (targetGfa <= 0 || group.length === 0) return;
    let lockedGfa = 0;
    let unlockedGfa = 0;
    const unlocked: ProposedBuilding[] = [];

    for (const b of group) {
      const fp = polygonAreaWithHole(b.footprint, b.hole);
      const gfa = fp * computeEffectiveFloors(b);
      if (b.locked) lockedGfa += gfa;
      else {
        unlockedGfa += gfa;
        unlocked.push(b);
      }
    }

    if (unlocked.length === 0) return;
    const needed = Math.max(100, targetGfa - lockedGfa);
    const scale = needed / Math.max(100, unlockedGfa);

    for (const b of unlocked) {
      const maxAvailH = Math.max(b.groundFloorHeight, netMaxAgl - b.baseElevation);
      const maxFloors = 1 + Math.floor((maxAvailH - b.groundFloorHeight) / Math.max(2.5, b.floorHeight));
      const nextFloors = Math.max(1, Math.min(maxFloors, Math.round(b.floors * scale)));
      b.floors = nextFloors;
    }
  };

  const hasPhases = updated.some((b) => b.phase && b.phase !== '1A');
  if (hasPhases && requirements.phase1TargetPr) {
    const p1a = updated.filter((b) => (b.phase ?? '1A') === '1A');
    rebalanceGroup(p1a, siteAreaSqm * requirements.phase1TargetPr);

    if (requirements.phase1bTargetPr) {
      const p1b = updated.filter((b) => b.phase === '1B');
      rebalanceGroup(p1b, siteAreaSqm * requirements.phase1bTargetPr);
    }
    const remTarget = Math.max(
      0,
      requirements.targetFar -
        (requirements.phase1TargetPr || 0) -
        (requirements.phase1bTargetPr || 0)
    );
    const p2 = updated.filter((b) => b.phase === '2');
    if (p2.length > 0 && remTarget > 0.1) {
      rebalanceGroup(p2, siteAreaSqm * remTarget);
    }
  } else {
    rebalanceGroup(updated, siteAreaSqm * requirements.targetFar);
  }

  const totalGfa = updated.reduce(
    (acc, b) => acc + polygonAreaWithHole(b.footprint, b.hole) * computeEffectiveFloors(b),
    0
  );
  const newFar = totalGfa / siteAreaSqm;
  return {
    buildings: updated,
    summary: `Rebalanced unlocked volumes to PR ${newFar.toFixed(2)} (${Math.round(totalGfa).toLocaleString()} m² GFA) within ${netMaxAgl.toFixed(0)}m AGL cap`,
  };
}
