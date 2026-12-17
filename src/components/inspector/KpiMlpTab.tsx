import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Leaf,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import type {
  JurisdictionPreset,
  Scenario,
  ScenarioKPIs,
  SiteClass,
  StructuralSystem,
} from '../../types/studio';
import { STRUCTURAL_SYSTEM_BENCHMARKS } from '../../engine/carbon';

const SQM_TO_SQFT = 10.7639104;
const M_TO_FT = 3.2808399;

export function fmtArea(sqm: number, unitSystem: 'metric' | 'imperial'): string {
  if (unitSystem === 'imperial') {
    return `${Math.round(sqm * SQM_TO_SQFT).toLocaleString()} ft²`;
  }
  return `${Math.round(sqm).toLocaleString()} m²`;
}

export function fmtLen(m: number, unitSystem: 'metric' | 'imperial', decimals = 1): string {
  if (unitSystem === 'imperial') {
    return `${(m * M_TO_FT).toFixed(decimals)} ft`;
  }
  return `${m.toFixed(decimals)} m`;
}

const JURISDICTION_LABELS: Record<JurisdictionPreset, string> = {
  'hk-bpr': 'HK B(P)R + SBDG',
  'sg-ura': 'Singapore URA',
  'uk-bre': 'UK BRE Daylight',
  generic: 'Generic Metric',
};

interface KpiMlpTabProps {
  scenario: Scenario;
  kpis: ScenarioKPIs;
}

export const KpiMlpTab: React.FC<KpiMlpTabProps> = ({ scenario, kpis }) => {
  const unitSystem = useStudioStore((s) => s.unitSystem);
  const selectedBuildingId = useStudioStore((s) => s.selectedBuildingId);
  const selectBuilding = useStudioStore((s) => s.selectBuilding);
  const toggleLockBuilding = useStudioStore((s) => s.toggleLockBuilding);
  const deleteBuilding = useStudioStore((s) => s.deleteBuilding);
  const updateRequirements = useStudioStore((s) => s.updateRequirements);
  const rebalanceActiveScenarioToTarget = useStudioStore(
    (s) => s.rebalanceActiveScenarioToTarget
  );

  const [phasingOpen, setPhasingOpen] = useState(true);
  const [sbdgOpen, setSbdgOpen] = useState(true);
  const [reqOpen, setReqOpen] = useState(true);
  const [statFilter, setStatFilter] = useState<'all' | 'areas' | 'ratios' | 'quantities' | 'cutfill'>('all');
  const [zonesDropdownOpen, setZonesDropdownOpen] = useState(false);

  const activeStatZoneIds = useStudioStore((s) => s.activeStatZoneIds);
  const setActiveStatZoneIds = useStudioStore((s) => s.setActiveStatZoneIds);

  const req = scenario.requirements;
  const { sbdg, bprLimits } = kpis;
  const scopedZones = kpis.zoneStats.filter((z) => activeStatZoneIds.includes(z.zoneId));
  const useZoneScope = scopedZones.length > 0;
  const displayGfa = useZoneScope ? scopedZones.reduce((a, z) => a + z.gfaSqm, 0) : kpis.totalGfaSqm;
  const displayGia = useZoneScope
    ? scopedZones.reduce((a, z) => a + (z.giaSqm ?? z.gfaSqm * 0.94), 0)
    : kpis.giaSqm;
  const displayNia = useZoneScope
    ? scopedZones.reduce((a, z) => a + (z.niaSqm ?? z.gfaSqm * 0.8), 0)
    : kpis.totalNfaSqm;
  const displayPark = useZoneScope
    ? scopedZones.reduce((a, z) => a + (z.parkAreaSqm ?? 0), 0)
    : kpis.parkAreaSqm;
  const displayRoad = useZoneScope
    ? scopedZones.reduce((a, z) => a + (z.roadAreaSqm ?? 0), 0)
    : kpis.roadAreaSqm;
  const displayCores = useZoneScope
    ? scopedZones.reduce((a, z) => a + (z.cores ?? 1), 0)
    : kpis.circulationCores;
  const displayUnits = useZoneScope
    ? scopedZones.reduce((a, z) => a + z.units, 0)
    : kpis.totalUnits;
  const displayBays = useZoneScope
    ? scopedZones.reduce((a, z) => a + (z.parkingBays ?? 0), 0)
    : kpis.parkingByType.surface +
      kpis.parkingByType.underground +
      kpis.parkingByType.multiStorey +
      kpis.parkingByType.elevatedCourtyard;

  const compPct = Math.round(bprLimits.compositeUtilizationRatio * 100);
  const farAndCompOk = kpis.compliance.farOk && kpis.compliance.compositePrOk;

  const totalGfa = Math.max(1, kpis.totalGfaSqm);
  const mixSlices = [
    { label: 'Res', value: kpis.residentialGfaSqm, color: 'bg-emerald-500', dot: '#10b981' },
    { label: 'Com', value: kpis.commercialGfaSqm, color: 'bg-amber-500', dot: '#f59e0b' },
    { label: 'Off', value: kpis.officeGfaSqm, color: 'bg-sky-500', dot: '#0ea5e9' },
    { label: 'Civic', value: kpis.civicGfaSqm, color: 'bg-violet-500', dot: '#8b5cf6' },
    { label: 'Pkg', value: kpis.parkingGfaSqm, color: 'bg-slate-400', dot: '#94a3b8' },
  ];

  return (
    <div className="space-y-3.5">
      {/* Hektar Statistics Filter Matrix (Areas, Ratios, Quantities, Cut & Fill, Zones) */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'areas', label: 'Areas' },
              { id: 'ratios', label: 'Ratios' },
              { id: 'quantities', label: 'Quantities' },
              { id: 'cutfill', label: 'Cut & Fill' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setStatFilter(f.id)}
              className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition ${
                statFilter === f.id
                  ? 'bg-emerald-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
          <div className="relative ml-auto">
            <button
              onClick={() => setZonesDropdownOpen(!zonesDropdownOpen)}
              className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition ${
                useZoneScope
                  ? 'border-cyan-500 bg-cyan-50 text-cyan-800'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              Zones ({scopedZones.length}/{kpis.zoneStats.length})
            </button>
            {zonesDropdownOpen && (
              <div className="absolute right-0 z-20 mt-1 w-48 space-y-1 rounded-xl border border-slate-200 bg-white p-2 text-[11px] shadow-lg">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1 text-[10px] font-bold text-slate-500 uppercase">
                  <span>Scope Statistics</span>
                  {useZoneScope && (
                    <button
                      onClick={() => setActiveStatZoneIds([])}
                      className="text-emerald-700 hover:underline"
                    >
                      All Site
                    </button>
                  )}
                </div>
                {kpis.zoneStats.length === 0 ? (
                  <div className="py-1 text-[10.5px] text-slate-400">
                    Draw a Statistics zone via Surfaces to filter KPIs.
                  </div>
                ) : (
                  kpis.zoneStats.map((z) => {
                    const checked = activeStatZoneIds.includes(z.zoneId);
                    return (
                      <label
                        key={z.zoneId}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 hover:bg-slate-50"
                      >
                        <span className="truncate font-medium text-slate-700">
                          {z.zoneName} ({z.buildingCount})
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setActiveStatZoneIds(
                              checked
                                ? activeStatZoneIds.filter((id) => id !== z.zoneId)
                                : [...activeStatZoneIds, z.zoneId]
                            )
                          }
                          className="accent-cyan-600"
                        />
                      </label>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {useZoneScope && (
          <div className="flex items-center justify-between rounded-lg border border-cyan-200 bg-cyan-50/70 px-2.5 py-1.5 text-[11px] text-cyan-900">
            <span className="font-semibold">
              Scoped ({scopedZones.map((z) => z.zoneName).join(', ')})
            </span>
            <span className="font-mono-num">
              {displayUnits} u · {fmtArea(displayGfa, unitSystem)}
            </span>
          </div>
        )}

        {(statFilter === 'all' || statFilter === 'areas') && (
          <div className="space-y-1 text-[11px]">
            <div className="text-[10px] font-bold text-slate-400 uppercase">Areas</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">GFA</span>
                <span className="font-mono-num font-semibold">{fmtArea(displayGfa, unitSystem)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">GIA</span>
                <span className="font-mono-num font-semibold">{fmtArea(displayGia, unitSystem)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">NIA</span>
                <span className="font-mono-num font-semibold">{fmtArea(displayNia, unitSystem)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Avg Unit</span>
                <span className="font-mono-num font-semibold">
                  {(displayUnits > 0 ? displayNia / displayUnits : kpis.avgUnitSizeSqm).toFixed(1)} m²
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Park</span>
                <span className="font-mono-num font-semibold text-emerald-700">{fmtArea(displayPark, unitSystem)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Road / Pkg</span>
                <span className="font-mono-num font-semibold">
                  {fmtArea(displayRoad + (useZoneScope ? 0 : kpis.parkingCoverageSqm), unitSystem)}
                </span>
              </div>
            </div>
          </div>
        )}

        {(statFilter === 'all' || statFilter === 'ratios') && (
          <div className="space-y-1 border-t border-slate-100 pt-1.5 text-[11px]">
            <div className="text-[10px] font-bold text-slate-400 uppercase">Ratios</div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-slate-50 p-1.5">
                <div className="text-[9.5px] text-slate-400">Units / Core</div>
                <div className="font-mono-num font-bold text-slate-800">
                  {(displayUnits / Math.max(1, displayCores)).toFixed(1)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-1.5">
                <div className="text-[9.5px] text-slate-400">GIA / GFA</div>
                <div className="font-mono-num font-bold text-slate-800">
                  {(displayGfa > 0 ? (displayGia / displayGfa) * 100 : kpis.giaToGfaPct).toFixed(0)}%
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-1.5">
                <div className="text-[9.5px] text-slate-400">NIA / GFA</div>
                <div className="font-mono-num font-bold text-slate-800">
                  {(displayGfa > 0 ? (displayNia / displayGfa) * 100 : kpis.niaToGfaPct).toFixed(0)}%
                </div>
              </div>
            </div>
          </div>
        )}

        {(statFilter === 'all' || statFilter === 'quantities') && (
          <div className="space-y-1 border-t border-slate-100 pt-1.5 text-[11px]">
            <div className="text-[10px] font-bold text-slate-400 uppercase">Quantities</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Circ. Cores</span>
                <span className="font-mono-num font-semibold">{displayCores}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Avg Storeys</span>
                <span className="font-mono-num font-semibold">{kpis.avgFloors.toFixed(1)} F</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Planted Trees</span>
                <span className="font-mono-num font-semibold">{kpis.treeCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Drawn Bays</span>
                <span className="font-mono-num font-semibold">{displayBays}</span>
              </div>
            </div>
          </div>
        )}

        {(statFilter === 'all' || statFilter === 'cutfill') && (
          <div className="flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px]">
            <span className="text-[10px] font-bold text-slate-400 uppercase">Earthworks</span>
            <span className="font-mono-num font-semibold text-slate-700">
              Cut <strong className="text-amber-700">{kpis.cutVolumeBcm.toLocaleString()} BCM</strong> · Fill{' '}
              <strong className="text-emerald-700">{kpis.fillVolumeCcm.toLocaleString()} CCM</strong>
            </span>
          </div>
        )}
      </div>

      {/* Compliance Header + Jurisdiction & Site Class */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
              MLP Statutory Compliance
            </div>
            <div className="mt-0.5 text-xs font-medium text-slate-700">
              {kpis.compliance.score === 100
                ? 'All statutory & SBDG checks passed'
                : `${
                    [
                      kpis.compliance.heightOk,
                      kpis.compliance.farOk,
                      kpis.compliance.compositePrOk,
                      kpis.compliance.coverageOk,
                      kpis.compliance.towerCoverageOk,
                      kpis.compliance.greenOk,
                      kpis.compliance.setbackOk,
                      kpis.compliance.sbdgOk,
                    ].filter(Boolean).length
                  }/8 planning criteria met`}
            </div>
          </div>
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-mono-num text-sm font-bold ring-2 ${
              kpis.compliance.score === 100
                ? 'bg-emerald-100 text-emerald-800 ring-emerald-300'
                : kpis.compliance.score >= 75
                  ? 'bg-amber-100 text-amber-800 ring-amber-300'
                  : 'bg-rose-100 text-rose-800 ring-rose-300'
            }`}
          >
            {kpis.compliance.score}%
          </div>
        </div>

        {/* Jurisdiction + Site Class row */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2">
          <select
            value={req.jurisdiction}
            onChange={(e) =>
              updateRequirements({ jurisdiction: e.target.value as JurisdictionPreset })
            }
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
            title="Statutory Planning Jurisdiction"
          >
            {(Object.keys(JURISDICTION_LABELS) as JurisdictionPreset[]).map((k) => (
              <option key={k} value={k}>
                {JURISDICTION_LABELS[k]}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
            <span className="px-1 text-[10px] font-semibold text-slate-400">Class</span>
            {(['A', 'B', 'C'] as SiteClass[]).map((cls) => (
              <button
                key={cls}
                onClick={() => updateRequirements({ siteClass: cls })}
                className={`rounded-md px-2 py-0.5 font-mono-num text-[11px] font-bold transition ${
                  req.siteClass === cls
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
                title={`B(P)R Site Class ${cls}`}
              >
                {cls}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Setback Encroachment & Overlap Alerts */}
      {(kpis.setbackEncroachmentCount > 0 || kpis.overlapCount > 0) && (
        <div className="space-y-1.5">
          {kpis.setbackEncroachmentCount > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-medium text-rose-800">
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
              <span>
                <strong>{kpis.setbackEncroachmentCount}</strong> volume
                {kpis.setbackEncroachmentCount > 1 ? 's' : ''} encroach beyond the{' '}
                {fmtLen(req.setbackM, unitSystem)} setback envelope.
              </span>
            </div>
          )}
          {kpis.overlapCount > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>{kpis.overlapCount}</strong> same-tier footprint overlap
                {kpis.overlapCount > 1 ? 's' : ''} detected between volumes.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Key MLP KPI Grid */}
      <div className="grid grid-cols-2 gap-2">
        <KpiCard
          label="Total GFA"
          value={fmtArea(kpis.totalGfaSqm, unitSystem)}
          sub={`NFA ${fmtArea(kpis.totalNfaSqm, unitSystem)}`}
        />
        <KpiCard
          label="FAR / Plot Ratio"
          value={kpis.far.toFixed(2)}
          sub={`Dom ${kpis.domesticPr.toFixed(2)} · ND ${kpis.nonDomesticPr.toFixed(2)}`}
          extra={`Composite PR: ${compPct}% ${kpis.compliance.compositePrOk ? 'OK' : 'EXCEEDS'}`}
          status={farAndCompOk ? 'ok' : 'warn'}
        />
        <KpiCard
          label="Podium SC (≤15m)"
          value={`${kpis.podiumCoveragePct.toFixed(1)}%`}
          sub={`Limit ≤ ${req.maxPodiumCoveragePct}%`}
          extra={`B(P)R 1st Sch: ≤${bprLimits.maxNonDomScPct}% ND`}
          status={kpis.compliance.coverageOk ? 'ok' : 'warn'}
        />
        <KpiCard
          label="Tower SC (>15m)"
          value={`${kpis.towerCoveragePct.toFixed(1)}%`}
          sub={`Limit ≤ ${req.maxTowerCoveragePct}%`}
          extra={`B(P)R ${bprLimits.heightBandLabel}: ≤${bprLimits.maxDomScPct}% Dom`}
          status={kpis.compliance.towerCoverageOk ? 'ok' : 'warn'}
        />
        <KpiCard
          label="Total Units"
          value={kpis.totalUnits.toLocaleString()}
          sub={`~${kpis.estimatedResidents.toLocaleString()} pop · ${kpis.requiredParking} pkg`}
        />
        <KpiCard
          label="Max Height"
          value={fmtLen(kpis.maxBuildingHeightM, unitSystem)}
          sub={`Limit ≤ ${fmtLen(req.maxHeightM, unitSystem, 0)} (${bprLimits.heightBandLabel})`}
          status={kpis.compliance.heightOk ? 'ok' : 'warn'}
        />
      </div>

      {/* Complete 6-Use Program Mix Stacked Bar */}
      <div className="rounded-xl border border-slate-200 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-800">
          <span>Program Mix (GFA)</span>
          <span className="font-mono-num text-[11px] text-slate-500">
            Site {fmtArea(kpis.siteAreaSqm, unitSystem)}
          </span>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          {kpis.totalGfaSqm > 0 &&
            mixSlices.map((s) =>
              s.value > 0 ? (
                <div
                  key={s.label}
                  style={{ width: `${(s.value / totalGfa) * 100}%` }}
                  className={s.color}
                  title={`${s.label}: ${fmtArea(s.value, unitSystem)} (${((s.value / totalGfa) * 100).toFixed(1)}%)`}
                />
              ) : null
            )}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1 text-[10px] text-slate-600">
          {mixSlices.map((s) => (
            <div key={s.label} className="flex items-center gap-1 truncate">
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-xs"
                style={{ backgroundColor: s.dot }}
              />
              <span>{s.label}:</span>
              <strong className="font-mono-num text-slate-900">
                {unitSystem === 'imperial'
                  ? Math.round(s.value * SQM_TO_SQFT).toLocaleString()
                  : Math.round(s.value).toLocaleString()}
              </strong>
            </div>
          ))}
          <div className="flex items-center gap-1 truncate text-slate-500">
            <span className="inline-block h-2 w-2 shrink-0 rounded-xs bg-teal-400" />
            <span>Dom:</span>
            <strong className="font-mono-num text-slate-800">
              {kpis.totalGfaSqm > 0
                ? `${Math.round((kpis.domesticGfaSqm / kpis.totalGfaSqm) * 100)}%`
                : '0%'}
            </strong>
          </div>
        </div>
      </div>

      {/* MLP Phasing Ledger, CFA/MOD Cost & QA Reconciliation Card */}
      {kpis.phasing && (
        <div className="overflow-hidden rounded-xl border border-indigo-200/80 bg-white">
          <button
            onClick={() => setPhasingOpen((v) => !v)}
            className="flex w-full items-center justify-between bg-indigo-50/70 px-3 py-2.5 text-left transition hover:bg-indigo-50"
          >
            <div className="flex items-center gap-1.5">
              {phasingOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-indigo-600" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-indigo-600" />
              )}
              <span className="text-xs font-bold text-slate-900">
                Phasing PR Ledger, CFA &amp; QS MOD
              </span>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 font-mono-num text-[10px] font-bold ${
                kpis.phasing.alerts.some((a) => a.severity === 'error')
                  ? 'bg-rose-100 text-rose-700'
                  : kpis.phasing.alerts.some((a) => a.severity === 'warning')
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {kpis.phasing.qsCost.phase1aMod35M > 0
                ? `Ph1 ${kpis.phasing.qsCost.phase1aMod35M.toFixed(0)}M MOD`
                : `Rem PR ${kpis.phasing.remainingPr.toFixed(2)}`}
            </span>
          </button>

          {phasingOpen && (
            <div className="space-y-3 border-t border-indigo-100 p-3 text-[11px]">
              {/* CDO PR & GFA/CFA Phasing Ledger */}
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-[10px]">
                  <thead className="bg-slate-50 font-semibold text-slate-500">
                    <tr>
                      <th className="px-2 py-1">Phase</th>
                      <th className="px-1.5 py-1 text-right">PR</th>
                      <th className="px-1.5 py-1 text-right">GFA</th>
                      <th className="px-2 py-1 text-right">CFA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-num">
                    {kpis.phasing.rows.map((r) => (
                      <tr
                        key={r.phase}
                        className={r.phase === 'ultimate' ? 'bg-slate-50 font-bold text-slate-900' : ''}
                      >
                        <td className="px-2 py-1 font-sans text-slate-700">{r.label}</td>
                        <td className="px-1.5 py-1 text-right">{r.plotRatio.toFixed(2)}</td>
                        <td className="px-1.5 py-1 text-right">
                          {Math.round(r.gfaSqm).toLocaleString()}
                        </td>
                        <td className="px-2 py-1 text-right">
                          {Math.round(r.cfaSqm).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-indigo-50/40 text-indigo-900">
                      <td className="px-2 py-1 font-sans font-semibold">Remaining Balance</td>
                      <td className="px-1.5 py-1 text-right font-bold">
                        {kpis.phasing.remainingPr.toFixed(2)}
                      </td>
                      <td className="px-1.5 py-1 text-right" colSpan={2}>
                        {Math.round(kpis.phasing.remainingGfaSqm).toLocaleString()} m² GFA
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Phase 1A QS Constant vs MOD Escalation vs Budget Cap */}
              {kpis.phasing.qsCost.phase1aConstantM > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-semibold text-slate-700">
                    <span>Phase 1A QS Cost (Const → MOD 6-yr)</span>
                    <span
                      className={`font-mono-num ${
                        kpis.phasing.qsCost.withinBudgetCap ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      Cap {kpis.phasing.qsCost.budgetCapModM.toLocaleString()}M
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 text-center font-mono-num text-[10px]">
                    <div className="rounded bg-white p-1 border border-slate-200">
                      <div className="text-[9px] text-slate-400">Const</div>
                      <div className="font-bold text-slate-900">
                        {kpis.phasing.qsCost.phase1aConstantM.toFixed(0)}M
                      </div>
                    </div>
                    <div className="rounded bg-white p-1 border border-slate-200">
                      <div className="text-[9px] text-slate-400">3.0%</div>
                      <div className="font-semibold text-slate-700">
                        {kpis.phasing.qsCost.phase1aMod30M.toFixed(0)}M
                      </div>
                    </div>
                    <div className="rounded bg-indigo-50 p-1 border border-indigo-200">
                      <div className="text-[9px] text-indigo-600">3.5% Base</div>
                      <div className="font-bold text-indigo-900">
                        {kpis.phasing.qsCost.phase1aMod35M.toFixed(0)}M
                      </div>
                    </div>
                    <div className="rounded bg-white p-1 border border-slate-200">
                      <div className="text-[9px] text-slate-400">4.0%</div>
                      <div className="font-semibold text-slate-700">
                        {kpis.phasing.qsCost.phase1aMod40M.toFixed(0)}M
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>
                      Unit Rate: <strong className="font-mono-num">${kpis.phasing.qsCost.phase1aUnitRatePerCfa.toLocaleString()}/m² CFA</strong>
                    </span>
                    {kpis.phasing.qsCost.cumulative1abMod35M > kpis.phasing.qsCost.phase1aMod35M && (
                      <span>
                        1A+1B: <strong className="font-mono-num">{kpis.phasing.qsCost.cumulative1abMod35M.toFixed(0)}M MOD</strong>
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Automated Brief <-> 3D QA Reconciliation Alerts */}
              {kpis.phasing.alerts.length > 0 && (
                <div className="space-y-1">
                  {kpis.phasing.alerts.map((a) => (
                    <div
                      key={a.id}
                      className={`flex items-start gap-1.5 rounded-md border px-2 py-1 text-[10px] ${
                        a.severity === 'error'
                          ? 'border-rose-200 bg-rose-50 text-rose-800'
                          : a.severity === 'warning'
                            ? 'border-amber-200 bg-amber-50 text-amber-900'
                            : 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                      }`}
                    >
                      <span className="mt-0.5 shrink-0 font-bold">
                        {a.severity === 'ok' ? '✓' : a.severity === 'warning' ? '!' : '✕'}
                      </span>
                      <div>
                        <span className="font-semibold">{a.title}:</span> {a.detail}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Dynamic Client Brief Inputs + Auto-Rebalance */}
              <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                <div>
                  <label className="block text-[9.5px] text-slate-500">Ph 1A PR</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0.2}
                    max={10}
                    value={req.phase1TargetPr ?? 2.0}
                    onChange={(e) =>
                      updateRequirements({ phase1TargetPr: parseFloat(e.target.value) || 2.0 })
                    }
                    className="mt-0.5 w-full rounded border border-slate-200 px-1.5 py-1 font-mono-num text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] text-slate-500">Budget Cap (M)</label>
                  <input
                    type="number"
                    step={250}
                    min={500}
                    value={req.phase1BudgetCapModM ?? 7000}
                    onChange={(e) =>
                      updateRequirements({ phase1BudgetCapModM: parseFloat(e.target.value) || 7000 })
                    }
                    className="mt-0.5 w-full rounded border border-slate-200 px-1.5 py-1 font-mono-num text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] text-slate-500">Cap (mPD)</label>
                  <input
                    type="number"
                    step={5}
                    min={20}
                    value={req.maxHeightMpd ?? 110}
                    onChange={(e) => {
                      const mpd = parseFloat(e.target.value) || 110;
                      const netAgl = Math.max(15, mpd - 13);
                      updateRequirements({ maxHeightMpd: mpd, maxHeightM: netAgl });
                    }}
                    className="mt-0.5 w-full rounded border border-slate-200 px-1.5 py-1 font-mono-num text-[11px]"
                  />
                </div>
              </div>

              <button
                onClick={rebalanceActiveScenarioToTarget}
                className="w-full rounded-lg bg-indigo-600 py-1.5 text-[11px] font-semibold text-white shadow-xs transition hover:bg-indigo-700"
                title="Automatically scale unlocked building storeys to match Phase 1A Target PR & Target FAR within mPD height limit"
              >
                Auto-Rebalance 3D to Target PR &amp; Cap
              </button>
            </div>
          )}
        </div>
      )}

      {/* Dedicated SBDG (PNAP APP-152) & APP-151 Concessions Collapsible Card */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          onClick={() => setSbdgOpen((v) => !v)}
          className="flex w-full items-center justify-between bg-slate-50 px-3 py-2.5 text-left transition hover:bg-slate-100/80"
        >
          <div className="flex items-center gap-1.5">
            {sbdgOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
            )}
            <span className="text-xs font-bold text-slate-900">
              SBDG (APP-152) & APP-151 Concessions
            </span>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
              sbdg.overallPassed
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-rose-100 text-rose-700'
            }`}
          >
            {sbdg.overallPassed ? (
              <>
                <ShieldCheck className="h-3 w-3" /> PASS
              </>
            ) : (
              <>
                <AlertTriangle className="h-3 w-3" /> CHECK
              </>
            )}
          </span>
        </button>

        {sbdgOpen && (
          <div className="space-y-3 border-t border-slate-200 p-3 text-[11px]">
            {/* Trigger & Building Separation Table */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">Building Separation (APP-152)</span>
                <span className="font-mono-num text-[10px] text-slate-500">
                  Max Lp: {fmtLen(sbdg.maxContinuousFacadeM, unitSystem)}
                </span>
              </div>
              <div className="rounded-md bg-slate-50 px-2 py-1 text-[10px] text-slate-600">
                {sbdg.triggerReason}
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200">
                <table className="w-full text-left text-[10px]">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-2 py-1 font-semibold">Zone</th>
                      <th className="px-1.5 py-1 font-semibold">Lp</th>
                      <th className="px-1.5 py-1 font-semibold">P1 %</th>
                      <th className="px-1.5 py-1 font-semibold">P2 %</th>
                      <th className="px-1.5 py-1 text-right font-semibold">OK</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-num">
                    {sbdg.zones.map((z) => (
                      <tr key={z.zone}>
                        <td className="px-2 py-1 font-sans font-medium text-slate-700">
                          {z.label.replace(' Zone', '')}{' '}
                          <span className="text-[9px] text-slate-400">{z.heightRange}</span>
                        </td>
                        <td className="px-1.5 py-1 text-slate-700">
                          {z.continuousLengthM.toFixed(0)}m
                        </td>
                        <td
                          className={`px-1.5 py-1 ${
                            z.plane1PermeabilityPct >= z.requiredPlane1Pct - 0.05
                              ? 'text-emerald-700'
                              : 'font-semibold text-rose-600'
                          }`}
                          title={`Required ≥ ${z.requiredPlane1Pct}%`}
                        >
                          {z.plane1PermeabilityPct.toFixed(0)}%
                          <span className="text-[9px] text-slate-400">/{z.requiredPlane1Pct}</span>
                        </td>
                        <td
                          className={`px-1.5 py-1 ${
                            z.plane2PermeabilityPct >= z.requiredPlane2Pct - 0.05
                              ? 'text-emerald-700'
                              : 'font-semibold text-rose-600'
                          }`}
                          title={`Required ≥ ${z.requiredPlane2Pct}%`}
                        >
                          {z.plane2PermeabilityPct.toFixed(0)}%
                          <span className="text-[9px] text-slate-400">/{z.requiredPlane2Pct}</span>
                        </td>
                        <td className="px-1.5 py-1 text-right">
                          {z.passed ? (
                            <CheckCircle2 className="ml-auto h-3 w-3 text-emerald-500" />
                          ) : (
                            <AlertTriangle className="ml-auto h-3 w-3 text-rose-500" />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* EVA >= 6.0m clearance */}
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5">
                <span className="text-[11px] font-medium text-slate-700">
                  EVA Inter-Building Gap (≥6.0m)
                </span>
                <span
                  className={`font-mono-num text-[11px] font-bold ${
                    sbdg.evaClearancePassed ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  {sbdg.minInterBuildingGapM !== null
                    ? `${fmtLen(sbdg.minInterBuildingGapM, unitSystem)} · ${sbdg.evaClearancePassed ? 'PASS' : 'FAIL'}`
                    : sbdg.evaClearancePassed
                      ? 'Perimeter OK'
                      : 'Tight'}
                </span>
              </div>
            </div>

            {/* Site Coverage of Greenery Bars */}
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 font-semibold text-slate-800">
                  <Leaf className="h-3 w-3 text-emerald-600" />
                  Site Coverage of Greenery
                </span>
                <span
                  className={`text-[10px] font-bold ${
                    sbdg.greenery.passed ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  {sbdg.greenery.passed ? 'Compliant' : 'Deficit'}
                </span>
              </div>

              <ProgressBarRow
                label="Primary Zone (≤15m)"
                pct={sbdg.greenery.primaryZonePct}
                requiredPct={sbdg.greenery.requiredPrimaryPct}
              />
              <ProgressBarRow
                label="Overall Greenery"
                pct={sbdg.greenery.overallPct}
                requiredPct={sbdg.greenery.requiredOverallPct}
              />
              <div className="flex justify-between font-mono-num text-[10px] text-slate-500">
                <span>At-grade: {fmtArea(sbdg.greenery.atGradeGreenSqm, unitSystem)}</span>
                <span>Roof/Deck: {fmtArea(sbdg.greenery.elevatedGreenSqm, unitSystem)}</span>
              </div>
            </div>

            {/* 10% GFA Concession Cap Pool (APP-151) */}
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between">
                <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={req.includeGfaConcessions}
                    onChange={(e) =>
                      updateRequirements({ includeGfaConcessions: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                  <span>APP-151 10% GFA Cap Pool</span>
                </label>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    sbdg.concessions.eligible
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {sbdg.concessions.eligible ? 'Eligible' : 'Ineligible'}
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    sbdg.concessions.eligible ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                  style={{
                    width: `${Math.min(100, (sbdg.concessions.cappedPctOfAccountable / 10) * 100)}%`,
                  }}
                />
              </div>
              <div className="flex justify-between font-mono-num text-[10px] text-slate-600">
                <span>
                  Used: <strong>{sbdg.concessions.cappedPctOfAccountable.toFixed(1)}%</strong> (
                  {fmtArea(sbdg.concessions.totalCappedSqm, unitSystem)})
                </span>
                <span>Cap 10%: {fmtArea(sbdg.concessions.capSqm, unitSystem)}</span>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-50 p-2 font-mono-num text-[10px] text-slate-600">
                <div>Balcony: {fmtArea(sbdg.concessions.balconyExemptSqm, unitSystem)}</div>
                <div>Util. Plat: {fmtArea(sbdg.concessions.utilityPlatformExemptSqm, unitSystem)}</div>
                <div>Clubhouse: {fmtArea(sbdg.concessions.clubhouseExemptSqm, unitSystem)}</div>
                <div>Precast: {fmtArea(sbdg.concessions.precastWallExemptSqm, unitSystem)}</div>
              </div>

              <div className="flex items-center justify-between text-[10px] text-slate-600">
                <span>
                  Uncapped Sky Gardens:{' '}
                  <strong className="font-mono-num text-emerald-700">
                    {fmtArea(sbdg.concessions.uncappedSkyGardenSqm, unitSystem)}
                  </strong>
                </span>
                <span>
                  Refuge Floors:{' '}
                  <strong className="font-mono-num text-slate-900">
                    {sbdg.concessions.refugeFloorsRequired}
                  </strong>
                </span>
              </div>
            </div>

            {/* HKPSG Open Space & Car Parking */}
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">HKPSG Open Space & Parking</span>
                <label className="flex cursor-pointer items-center gap-1 text-[10px] font-medium text-slate-600">
                  <input
                    type="checkbox"
                    checked={req.nearMtr500m}
                    onChange={(e) => updateRequirements({ nearMtr500m: e.target.checked })}
                    className="h-3 w-3 accent-emerald-600"
                  />
                  <span>≤500m MTR (R2=0.75)</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2">
                  <div className="text-slate-500">Private Open Space</div>
                  <div
                    className={`mt-0.5 font-mono-num font-bold ${
                      sbdg.hkpsg.openSpacePassed ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {fmtArea(sbdg.hkpsg.providedOpenSpaceSqm, unitSystem)}
                  </div>
                  <div className="font-mono-num text-[9px] text-slate-400">
                    Req ≥ {fmtArea(sbdg.hkpsg.requiredPrivateOpenSpaceSqm, unitSystem)} (1m²/res)
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2">
                  <div className="text-slate-500">HKPSG Parking</div>
                  <div className="mt-0.5 font-mono-num font-bold text-slate-900">
                    {sbdg.hkpsg.hkpsgParkingRequired} cars
                  </div>
                  <div className="font-mono-num text-[9px] text-slate-400">
                    {sbdg.hkpsg.loadingBaysRequired} L/UL · {sbdg.hkpsg.motorcycleSpacesRequired} MC
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Editable Planning Requirements Sliders */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          onClick={() => setReqOpen((v) => !v)}
          className="flex w-full items-center justify-between bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100/80"
        >
          <span className="flex items-center gap-1.5">
            {reqOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
            )}
            Planning Requirements
          </span>
          <span className="font-mono-num text-[10px] text-slate-500">
            FAR {req.targetFar} · H≤{req.maxHeightM}m
          </span>
        </button>

        {reqOpen && (
          <div className="space-y-2.5 border-t border-slate-200 p-3">
            <RangeSlider
              label="Max Height Limit"
              value={req.maxHeightM}
              display={fmtLen(req.maxHeightM, unitSystem, 0)}
              min={12}
              max={200}
              step={1}
              onChange={(v) => updateRequirements({ maxHeightM: v })}
            />
            <RangeSlider
              label="Target FAR / Plot Ratio"
              value={req.targetFar}
              display={`${req.targetFar.toFixed(1)} (Max ${req.maxFar.toFixed(1)})`}
              min={0.5}
              max={15}
              step={0.1}
              onChange={(v) =>
                updateRequirements({
                  targetFar: v,
                  maxFar: Math.max(Number((v + 0.5).toFixed(1)), req.maxFar),
                })
              }
            />
            <RangeSlider
              label="Max Podium Coverage (≤15m)"
              value={req.maxPodiumCoveragePct}
              display={`${req.maxPodiumCoveragePct}%`}
              min={25}
              max={100}
              step={1}
              onChange={(v) => updateRequirements({ maxPodiumCoveragePct: v, maxCoveragePct: v })}
            />
            <RangeSlider
              label="Max Tower Coverage (>15m)"
              value={req.maxTowerCoveragePct}
              display={`${req.maxTowerCoveragePct}%`}
              min={15}
              max={80}
              step={1}
              onChange={(v) => updateRequirements({ maxTowerCoveragePct: v })}
            />
            <RangeSlider
              label="Site Setback"
              value={req.setbackM}
              display={fmtLen(req.setbackM, unitSystem)}
              min={0}
              max={18}
              step={0.5}
              onChange={(v) => updateRequirements({ setbackM: v })}
            />
            <RangeSlider
              label="Min Overall Greenery"
              value={req.minGreenPct}
              display={`${req.minGreenPct}% (Prim ≥${req.minPrimaryGreenPct}%)`}
              min={10}
              max={60}
              step={1}
              onChange={(v) =>
                updateRequirements({
                  minGreenPct: v,
                  minPrimaryGreenPct: Math.min(req.minPrimaryGreenPct, Math.round(v * 0.5)),
                })
              }
            />
          </div>
        )}
      </div>

      {/* Embodied Carbon (BEAM Plus) & Rooftop Solar PV Card */}
      <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-950">
            <Leaf className="h-3.5 w-3.5 text-emerald-700" />
            Embodied Carbon &amp; Solar PV
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              kpis.carbon.beamPlusGrade === 'Platinum'
                ? 'bg-emerald-700 text-white'
                : kpis.carbon.beamPlusGrade === 'Gold'
                  ? 'bg-amber-200 text-amber-900'
                  : 'bg-slate-200 text-slate-700'
            }`}
          >
            BEAM+ {kpis.carbon.beamPlusGrade}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {(['rc-concrete', 'mic-modular', 'hybrid-timber'] as StructuralSystem[]).map((sys) => {
            const active = (req.structuralSystem ?? 'rc-concrete') === sys;
            const shortLabel =
              sys === 'rc-concrete' ? 'RC Frame' : sys === 'mic-modular' ? 'MiC Modular' : 'Hybrid Timber';
            return (
              <button
                key={sys}
                onClick={() => updateRequirements({ structuralSystem: sys })}
                title={STRUCTURAL_SYSTEM_BENCHMARKS[sys].description}
                className={`rounded-lg border py-1 text-[10px] font-semibold transition ${
                  active
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {shortLabel}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-emerald-200/80 bg-white p-2">
            <div className="text-[10px] text-slate-500">Upfront Embodied</div>
            <div className="font-mono-num font-bold text-slate-900">
              {kpis.carbon.embodiedCarbonTco2e.toLocaleString()} tCO₂e
            </div>
            <div className="font-mono-num text-[9.5px] text-emerald-700">
              {kpis.carbon.embodiedIntensityKgPerSqm} kgCO₂e/m² (-{kpis.carbon.baselineReductionPct}%)
            </div>
          </div>
          <div className="rounded-lg border border-emerald-200/80 bg-white p-2">
            <div className="text-[10px] text-slate-500">Rooftop Solar PV</div>
            <div className="font-mono-num font-bold text-slate-900">
              {kpis.carbon.annualPvMwh.toLocaleString()} MWh/yr
            </div>
            <div className="font-mono-num text-[9.5px] text-sky-700">
              {kpis.carbon.pvCapacityKwp} kWp ({kpis.carbon.pvOperationalOffsetPct}% offset)
            </div>
          </div>
        </div>
      </div>

      {/* Building Schedule List */}
      <div className="rounded-xl border border-slate-200 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Building2 className="h-3.5 w-3.5 text-slate-500" />
            Building Schedule ({scenario.buildings.length})
          </span>
          <span className="text-[10px] text-slate-400">Click to edit</span>
        </div>
        <div className="space-y-1.5">
          {scenario.buildings.map((b) => {
            const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
            const sel = b.id === selectedBuildingId;
            return (
              <div
                key={b.id}
                onClick={() => selectBuilding(b.id)}
                className={`flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs transition ${
                  sel
                    ? 'border-emerald-500 bg-emerald-50/70'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-1 font-medium text-slate-800">
                    <span className="truncate">{b.name}</span>
                    {bm?.exceedsMaxHeight && (
                      <span
                        className="shrink-0 rounded bg-rose-100 px-1 text-[9px] font-bold text-rose-700"
                        title="Exceeds max height limit"
                      >
                        H!
                      </span>
                    )}
                    {bm?.encroachesSetback && (
                      <span
                        className="shrink-0 rounded bg-rose-100 px-1 text-[9px] font-bold text-rose-700"
                        title="Encroaches setback envelope"
                      >
                        SB!
                      </span>
                    )}
                    {bm?.overlapsOther && (
                      <span
                        className="shrink-0 rounded bg-amber-100 px-1 text-[9px] font-bold text-amber-800"
                        title="Overlaps another volume"
                      >
                        OVL
                      </span>
                    )}
                  </div>
                  <div className="font-mono-num text-[10px] text-slate-500">
                    {b.floors}F · {fmtLen(bm?.totalHeightM ?? 0, unitSystem)} ·{' '}
                    {fmtArea(bm?.gfaSqm ?? 0, unitSystem)} · {bm?.unitCount ?? 0}u
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLockBuilding(b.id);
                    }}
                    className={`rounded p-1 ${
                      b.locked
                        ? 'bg-amber-100 text-amber-700'
                        : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                    }`}
                    title={b.locked ? 'Unlock volume' : 'Lock volume during AI/Pareto regeneration'}
                  >
                    {b.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteBuilding(b.id);
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                    title="Delete volume"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
          {scenario.buildings.length === 0 && (
            <div className="py-4 text-center text-xs text-slate-400">
              No volumes yet. Use the left drawing tools or AI / Pareto tab.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const KpiCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  extra?: string;
  status?: 'ok' | 'warn';
}> = ({ label, value, sub, extra, status }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
    <div className="flex items-center justify-between gap-1">
      <span className="truncate text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
        {label}
      </span>
      {status === 'ok' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
      {status === 'warn' && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-500" />}
    </div>
    <div className="mt-0.5 font-mono-num text-[15px] font-bold text-slate-900">{value}</div>
    <div className="mt-0.5 truncate text-[10px] text-slate-500">{sub}</div>
    {extra && (
      <div className="mt-0.5 truncate font-mono-num text-[9.5px] font-medium text-slate-600">
        {extra}
      </div>
    )}
  </div>
);

const ProgressBarRow: React.FC<{ label: string; pct: number; requiredPct: number }> = ({
  label,
  pct,
  requiredPct,
}) => {
  const ok = pct >= requiredPct - 0.1;
  return (
    <div>
      <div className="mb-0.5 flex items-center justify-between text-[10px]">
        <span className="text-slate-600">{label}</span>
        <span className={`font-mono-num font-semibold ${ok ? 'text-emerald-700' : 'text-rose-600'}`}>
          {pct.toFixed(1)}% / {requiredPct}% req
        </span>
      </div>
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`}
          style={{ width: `${Math.min(100, pct)}%` }}
        />
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-slate-900/60"
          style={{ left: `${Math.min(100, requiredPct)}%` }}
          title={`Minimum ${requiredPct}%`}
        />
      </div>
    </div>
  );
};

const RangeSlider: React.FC<{
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}> = ({ label, value, display, min, max, step, onChange }) => (
  <div>
    <div className="mb-1 flex items-center justify-between text-[11px]">
      <span className="text-slate-600">{label}</span>
      <span className="font-mono-num font-semibold text-slate-900">{display}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-emerald-600"
    />
  </div>
);
