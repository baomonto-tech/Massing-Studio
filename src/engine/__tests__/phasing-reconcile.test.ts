import { describe, expect, it } from 'vitest';
import { computeScenarioKPIs } from '../kpi';
import { buildSiteFromPreset, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { rebalanceBuildingsToTarget } from '../phasing';
import { buildDiagrammaticElevationSVG, buildFeasibilityReportHTML } from '../exporters';
import { makeRectPolygon, polygonArea } from '../geo';

describe('MLP Phasing Ledger, NOFA/GFA/CFA, QS MOD & Auto-Rebalancer', () => {
  const hskPreset = SITE_PRESETS.find((p) => p.id === 'hk-hsk-polyu')!;
  const hskSite = buildSiteFromPreset(hskPreset);

  it('loads PolyU HSK Area 3 preset with ~43,700 m2 site and 97m net AGL cap (110 - 13 mPD)', () => {
    expect(hskPreset).toBeDefined();
    const area = polygonArea(hskSite.boundary);
    expect(area).toBeGreaterThan(41500);
    expect(area).toBeLessThan(46000);
    expect(hskSite.siteFormationMpd).toBe(13);

    const kpis = computeScenarioKPIs(
      hskSite,
      hskPreset.starterBuildings,
      hskPreset.defaultRequirements,
      DEFAULT_UNIT_MIX,
      hskPreset.defaultFinance
    );

    expect(kpis.phasing.netMaxHeightAglM).toBe(97);
    expect(kpis.phasing.rows.some((r) => r.phase === '1A')).toBe(true);
    expect(kpis.phasing.rows.some((r) => r.phase === '1B')).toBe(true);
    expect(kpis.phasing.rows.some((r) => r.phase === '2')).toBe(true);

    const ultRow = kpis.phasing.rows.find((r) => r.phase === 'ultimate')!;
    expect(ultRow.plotRatio + kpis.phasing.remainingPr).toBeCloseTo(
      hskPreset.defaultRequirements.maxFar,
      4
    );
    expect(ultRow.cfaSqm).toBeGreaterThan(ultRow.gfaSqm);
    expect(ultRow.nofaSqm).toBeLessThan(ultRow.gfaSqm);
  });

  it('enforces strict MOD escalation monotonicity (3.0% < 3.5% < 4.0%)', () => {
    const kpis = computeScenarioKPIs(
      hskSite,
      hskPreset.starterBuildings,
      hskPreset.defaultRequirements,
      DEFAULT_UNIT_MIX,
      hskPreset.defaultFinance
    );
    const qs = kpis.phasing.qsCost;
    expect(qs.phase1aConstantM).toBeGreaterThan(1000);
    expect(qs.modMonotonicOk).toBe(true);
    expect(qs.phase1aMod30M).toBeLessThan(qs.phase1aMod35M);
    expect(qs.phase1aMod35M).toBeLessThan(qs.phase1aMod40M);
    expect(qs.cumulative1abMod35M).toBeGreaterThan(qs.phase1aMod35M);
  });

  it('detects >15% accommodation cap breach, mPD height breach, and zero-area blocks', () => {
    const badBuildings = [
      {
        id: 'b-huge-hostel',
        name: 'Oversized Hostel',
        typology: 'tower' as const,
        footprint: makeRectPolygon(0, 0, 50, 50),
        floors: 35, // 35 * 3.5 = 122.5m -> 135.5 mPD > 110 mPD cap!
        floorHeight: 3.5,
        groundFloorHeight: 3.5,
        groundFloorUse: 'residential' as const,
        upperFloorsUse: 'residential' as const,
        roofStyle: 'flat' as const,
        coreRatio: 0.16,
        locked: false,
        baseElevation: 0,
        phase: '1A' as const,
      },
      {
        id: 'b-zero-pod',
        name: 'Zero Podium',
        typology: 'slab' as const,
        footprint: [[0, 0], [0, 0], [0, 0]] as [number, number][],
        floors: 1,
        floorHeight: 5,
        groundFloorHeight: 5,
        groundFloorUse: 'civic' as const,
        upperFloorsUse: 'civic' as const,
        roofStyle: 'flat' as const,
        coreRatio: 0.2,
        locked: false,
        baseElevation: 0,
        phase: '1A' as const,
      },
    ];

    const kpis = computeScenarioKPIs(
      hskSite,
      badBuildings,
      hskPreset.defaultRequirements,
      DEFAULT_UNIT_MIX,
      hskPreset.defaultFinance
    );

    const ids = new Set(kpis.phasing.alerts.map((a) => a.id));
    expect(ids.has('mpd-height')).toBe(true);
    expect(ids.has('accomm-cap')).toBe(true);
    expect(ids.has('zero-volume')).toBe(true);
    expect(kpis.phasing.accommodationCapOk).toBe(false);
  });

  it('rebalances unlocked buildings to Phase 1A target PR while preserving locked buildings', () => {
    const lockedBlock = {
      ...hskPreset.starterBuildings[4], // Global Academy
      locked: true,
      floors: 4,
    };
    const testBuildings = hskPreset.starterBuildings.map((b, idx) =>
      idx === 4 ? lockedBlock : { ...b, floors: Math.max(2, Math.round(b.floors * 0.5)) }
    );

    const { buildings: rebalanced } = rebalanceBuildingsToTarget(
      hskSite,
      testBuildings,
      { ...hskPreset.defaultRequirements, phase1TargetPr: 2.0 }
    );

    // Locked building stays exactly 4 floors
    expect(rebalanced[4].floors).toBe(4);

    const kpis = computeScenarioKPIs(
      hskSite,
      rebalanced,
      { ...hskPreset.defaultRequirements, phase1TargetPr: 2.0 },
      DEFAULT_UNIT_MIX,
      hskPreset.defaultFinance
    );
    const p1aRow = kpis.phasing.rows.find((r) => r.phase === '1A')!;
    expect(p1aRow.plotRatio).toBeGreaterThan(1.7);
    expect(p1aRow.plotRatio).toBeLessThan(2.35);
    expect(kpis.maxBuildingHeightM).toBeLessThanOrEqual(97.1);
  });

  it('embeds Unfolded Elevation SVG and Phasing/QS Ledger in Feasibility Dossier HTML', () => {
    const kpis = computeScenarioKPIs(
      hskSite,
      hskPreset.starterBuildings,
      hskPreset.defaultRequirements,
      DEFAULT_UNIT_MIX,
      hskPreset.defaultFinance
    );
    const scenario = {
      id: 's-hsk',
      name: 'Scheme 2 · Phased Campus',
      description: 'Test',
      createdAt: Date.now(),
      buildings: hskPreset.starterBuildings,
      requirements: hskPreset.defaultRequirements,
      unitMix: DEFAULT_UNIT_MIX,
      financialAssumptions: hskPreset.defaultFinance,
    };

    const elevSvg = buildDiagrammaticElevationSVG(hskSite, scenario, kpis);
    expect(elevSvg).toContain('+13mPD');
    expect(elevSvg).toContain('+110mPD Cap');

    const html = buildFeasibilityReportHTML(hskSite, scenario, kpis);
    expect(html).toContain('CDO Phasing PR Ledger');
    expect(html).toContain('Diagrammatic unfolded massing profile');
  });
});
