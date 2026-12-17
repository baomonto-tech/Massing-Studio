import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns3,
  Copy,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { computeScenarioKPIs } from '../engine/kpi';
import { polygonBounds } from '../engine/geo';
import { fmtArea, fmtLen } from './inspector/KpiMlpTab';
import { Compare3DSplitView } from './Compare3DSplitView';
import type { Scenario, SiteDefinition } from '../types/studio';

const ScenarioMiniPlan: React.FC<{ site: SiteDefinition; scenario: Scenario }> = ({
  site,
  scenario,
}) => {
  const b = polygonBounds(site.boundary);
  const pad = Math.max(b.width, b.depth) * 0.12 + 8;
  const minX = b.minX - pad;
  const minZ = b.minZ - pad;
  const w = Math.max(20, b.width + pad * 2);
  const h = Math.max(20, b.depth + pad * 2);
  const toPts = (pts: [number, number][]) =>
    pts.map(([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`${minX} ${minZ} ${w} ${h}`}
      className="h-24 w-full rounded-lg border border-slate-200/80 bg-slate-50"
      preserveAspectRatio="xMidYMid meet"
    >
      <polygon
        points={toPts(site.boundary)}
        fill="#ecfdf5"
        stroke="#059669"
        strokeWidth={Math.max(0.8, w * 0.008)}
      />
      {(scenario.surfaces ?? []).map((s) => (
        <polygon
          key={s.id}
          points={toPts(s.polygon)}
          fill={s.kind === 'park' ? '#86efac' : s.kind === 'road' ? '#94a3b8' : '#cbd5e1'}
          fillOpacity={0.75}
        />
      ))}
      {scenario.buildings.map((bld) => (
        <polygon
          key={bld.id}
          points={toPts(bld.footprint)}
          fill={
            bld.upperFloorsUse === 'office'
              ? '#60a5fa'
              : bld.upperFloorsUse === 'civic'
                ? '#a78bfa'
                : '#334155'
          }
          fillOpacity={0.82}
          stroke="#ffffff"
          strokeWidth={Math.max(0.5, w * 0.005)}
        />
      ))}
    </svg>
  );
};

function fmtMoneyShort(valM: number, sym: string): string {
  const sign = valM < 0 ? '-' : '';
  const abs = Math.abs(valM);
  if (abs >= 1000) return `${sign}${sym}${(abs / 1000).toFixed(2)}B`;
  return `${sign}${sym}${abs.toFixed(1)}M`;
}

export const CompareModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);
  const compareScenarioIds = useStudioStore((s) => s.compareScenarioIds);
  const unitSystem = useStudioStore((s) => s.unitSystem);

  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const setActiveScenario = useStudioStore((s) => s.setActiveScenario);
  const createScenario = useStudioStore((s) => s.createScenario);
  const deleteScenario = useStudioStore((s) => s.deleteScenario);
  const runEnvForAllScenarios = useStudioStore((s) => s.runEnvForAllScenarios);

  const [minFar, setMinFar] = useState(0);
  const [maxHeightFilter, setMaxHeightFilter] = useState(200);
  const [minUnits, setMinUnits] = useState(0);
  const [onlyCompliant, setOnlyCompliant] = useState(false);
  const [onlyChecked, setOnlyChecked] = useState(false);
  const [viewMode, setViewMode] = useState<'matrix' | 'split3d'>('matrix');
  const [referenceId, setReferenceId] = useState<string>(activeScenarioId);
  const [rightCompareId, setRightCompareId] = useState<string>(
    scenarios[1]?.id ?? activeScenarioId
  );
  const [expandedScenarioIds, setExpandedScenarioIds] = useState<string[]>([]);

  const toggleExpandScenario = (id: string) =>
    setExpandedScenarioIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );

  const evaluated = useMemo(
    () =>
      scenarios.map((sc) => ({
        scenario: sc,
        kpis: computeScenarioKPIs(
          site,
          sc.buildings,
          sc.requirements,
          sc.unitMix,
          sc.financialAssumptions,
          sc.surfaces ?? [],
          sc.terrainPads ?? [],
          sc.treeLines ?? []
        ),
      })),
    [site, scenarios]
  );

  if (activeModal !== 'compare') return null;

  const filtered = evaluated.filter(({ scenario, kpis }) => {
    if (onlyChecked && compareScenarioIds.length > 0 && !compareScenarioIds.includes(scenario.id)) {
      return false;
    }
    if (kpis.far < minFar) return false;
    if (kpis.maxBuildingHeightM > maxHeightFilter) return false;
    if (kpis.totalUnits < minUnits) return false;
    if (onlyCompliant && kpis.compliance.score < 100) return false;
    return true;
  });

  const maxGfa = Math.max(1, ...evaluated.map((e) => e.kpis.totalGfaSqm));
  const maxUnits = Math.max(1, ...evaluated.map((e) => e.kpis.totalUnits));
  const effectiveRefId = evaluated.some((e) => e.scenario.id === referenceId)
    ? referenceId
    : activeScenarioId;
  const effectiveRightId =
    evaluated.some((e) => e.scenario.id === rightCompareId && e.scenario.id !== effectiveRefId)
      ? rightCompareId
      : (evaluated.find((e) => e.scenario.id !== effectiveRefId)?.scenario.id ?? effectiveRefId);
  const refEntry = evaluated.find((e) => e.scenario.id === effectiveRefId) ?? evaluated[0];
  const fmtSigned = (delta: number, suffix = '', decimals = 0) => {
    if (Math.abs(delta) < (decimals > 0 ? 0.05 : 1)) return null;
    const sign = delta > 0 ? '+' : '';
    const val = decimals > 0 ? delta.toFixed(decimals) : Math.round(delta).toLocaleString();
    return `${sign}${val}${suffix}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Columns3 className="h-5 w-5 text-indigo-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Scenario Comparison Matrix · MLP, SBDG, Daylight, AVA Wind & Pro-Forma
              </h2>
              <p className="text-xs text-slate-500">
                Side-by-side statutory compliance, environmental metrics, and financial returns on{' '}
                <strong>{site.name}</strong>.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                onClick={() => setViewMode('matrix')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  viewMode === 'matrix' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Matrix &amp; Cards
              </button>
              <button
                onClick={() => setViewMode('split3d')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  viewMode === 'split3d' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Dual 3D Sync
              </button>
            </div>
            <button
              onClick={() => runEnvForAllScenarios()}
              className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
              title="Batch-run Daylight (Sun/SVF/VDF%) and AVA Wind on all scenarios"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Compute Daylight & Wind for All
            </button>
            <button
              onClick={() => createScenario(undefined, true)}
              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-3.5 w-3.5" /> Clone Active
            </button>
            <button
              onClick={() => setActiveModal(null)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Comparison Body: Synchronized Dual 3D View OR Filter + Cards + Matrix */}
        {viewMode === 'split3d' ? (
          <Compare3DSplitView
            site={site}
            evaluated={evaluated}
            leftId={effectiveRefId}
            rightId={effectiveRightId}
            onChangeLeft={setReferenceId}
            onChangeRight={setRightCompareId}
          />
        ) : (
        <>
        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-5 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-600">Min FAR:</span>
            <input
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={minFar}
              onChange={(e) => setMinFar(parseFloat(e.target.value))}
              className="w-24 accent-indigo-600"
            />
            <span className="font-mono-num font-semibold">{minFar.toFixed(1)}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-600">Max Height:</span>
            <input
              type="range"
              min={15}
              max={200}
              step={5}
              value={maxHeightFilter}
              onChange={(e) => setMaxHeightFilter(Number(e.target.value))}
              className="w-24 accent-indigo-600"
            />
            <span className="font-mono-num font-semibold">{maxHeightFilter}m</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-600">Min Units:</span>
            <input
              type="number"
              min={0}
              step={10}
              value={minUnits}
              onChange={(e) => setMinUnits(Math.max(0, Number(e.target.value) || 0))}
              className="w-18 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono-num text-xs"
            />
          </div>
          <label className="flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={onlyCompliant}
              onChange={(e) => setOnlyCompliant(e.target.checked)}
              className="accent-emerald-600"
            />
            <span>100% Compliant Only</span>
          </label>
          <label className="flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={onlyChecked}
              onChange={(e) => setOnlyChecked(e.target.checked)}
              className="accent-indigo-600"
            />
            <span>Checked Subset ({compareScenarioIds.length})</span>
          </label>
          <span className="ml-auto font-mono-num text-[11px] text-slate-500">
            Showing {filtered.length} of {scenarios.length} scenarios
          </span>
        </div>

        {/* Comparison Grid + Full Matrix Table */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {filtered.map(({ scenario, kpis }) => {
              const isActive = scenario.id === activeScenarioId;
              const sym = kpis.finance.currencySymbol;
              return (
                <div
                  key={scenario.id}
                  className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                    isActive
                      ? 'border-emerald-500 bg-emerald-50/30 ring-1 ring-emerald-500/30'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <div className="truncate text-sm font-bold text-slate-900">
                            {scenario.name}
                          </div>
                          <button
                            onClick={() => setReferenceId(scenario.id)}
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold transition ${
                              refEntry?.scenario.id === scenario.id
                                ? 'bg-indigo-600 text-white'
                                : 'border border-slate-200 bg-white text-slate-500 hover:bg-slate-100'
                            }`}
                            title="Use as Reference baseline for +/- deltas"
                          >
                            {refEntry?.scenario.id === scenario.id ? 'Reference ✓' : 'Set Ref'}
                          </button>
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                          {scenario.description}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span
                          className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-mono-num text-[10px] font-bold ${
                            kpis.compliance.score === 100
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {kpis.compliance.score === 100 ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          {kpis.compliance.score}%
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${
                            kpis.sbdg.overallPassed
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                              : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                          }`}
                        >
                          <ShieldCheck className="h-2.5 w-2.5" />
                          SBDG {kpis.sbdg.overallPassed ? 'PASS' : 'CHK'}
                        </span>
                      </div>
                    </div>

                    {/* Mini 2D Site Plan Thumbnail */}
                    <div className="mt-2.5">
                      <ScenarioMiniPlan site={site} scenario={scenario} />
                    </div>

                    {/* Visual Bars */}
                    <div className="mt-3 space-y-2 text-xs">
                      <div>
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-500">Total GFA</span>
                          <span className="font-mono-num font-bold">
                            {fmtArea(kpis.totalGfaSqm, unitSystem)}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100">
                          <div
                            className="h-1.5 rounded-full bg-slate-900"
                            style={{ width: `${(kpis.totalGfaSqm / maxGfa) * 100}%` }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-500">Total Units</span>
                          <span className="font-mono-num font-bold text-emerald-700">
                            {kpis.totalUnits.toLocaleString()}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100">
                          <div
                            className="h-1.5 rounded-full bg-emerald-500"
                            style={{ width: `${(kpis.totalUnits / maxUnits) * 100}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Statutory & Env Grid */}
                    <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-lg border border-slate-100 bg-slate-50 p-2 text-center">
                      <div>
                        <div className="text-[9.5px] text-slate-500">FAR</div>
                        <div className="font-mono-num text-xs font-bold">{kpis.far.toFixed(2)}</div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-slate-500">Pod / Twr SC</div>
                        <div className="font-mono-num text-[11px] font-bold text-slate-800">
                          {kpis.podiumCoveragePct.toFixed(0)}% / {kpis.towerCoveragePct.toFixed(0)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-slate-500">VDF / FAR_θ</div>
                        <div className="font-mono-num text-[11px] font-bold text-sky-700">
                          {scenario.daylight ? `${scenario.daylight.avgVdfPct.toFixed(0)}%` : '—'} ·{' '}
                          {scenario.wind ? scenario.wind.frontalAreaRatio.toFixed(2) : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Financial Strip */}
                    <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50/40 p-2 text-center">
                      <div>
                        <div className="text-[9.5px] text-slate-500">Net Profit</div>
                        <div
                          className={`font-mono-num text-[11px] font-bold ${
                            kpis.finance.netProfitM >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {fmtMoneyShort(kpis.finance.netProfitM, sym)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-slate-500">PoC %</div>
                        <div className="font-mono-num text-[11px] font-bold text-slate-900">
                          {kpis.finance.profitOnCostPct.toFixed(1)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[9.5px] text-slate-500">RLV</div>
                        <div className="font-mono-num text-[11px] font-bold text-indigo-700">
                          {fmtMoneyShort(kpis.finance.residualLandValueM, sym)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3.5 flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        setActiveScenario(scenario.id);
                        setActiveModal(null);
                      }}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-semibold ${
                        isActive
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-900 text-white hover:bg-slate-800'
                      }`}
                    >
                      {isActive ? 'Active in 3D' : 'Open in 3D'}
                    </button>
                    <button
                      onClick={() => {
                        setActiveScenario(scenario.id);
                        createScenario(`${scenario.name} Copy`, true);
                      }}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                      title="Duplicate Scenario"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    {scenarios.length > 1 && (
                      <button
                        onClick={() => deleteScenario(scenario.id)}
                        className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                        title="Delete Scenario"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Full Side-by-Side Matrix Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10.5px] font-semibold text-slate-600 uppercase">
                <tr>
                  <th className="px-2.5 py-2.5">Scenario</th>
                  <th className="px-2 py-2.5">SBDG</th>
                  <th className="px-2 py-2.5">Total GFA</th>
                  <th className="px-2 py-2.5">GIA / NIA</th>
                  <th className="px-2 py-2.5">FAR</th>
                  <th className="px-2 py-2.5">Pod / Twr SC</th>
                  <th className="px-2 py-2.5">Max H</th>
                  <th className="px-2 py-2.5">Units / Cores</th>
                  <th className="px-2 py-2.5">Cut / Fill</th>
                  <th className="px-2 py-2.5">Sun / VDF / VSC</th>
                  <th className="px-2 py-2.5">Wind FAR_θ</th>
                  <th className="px-2 py-2.5">Carbon / PV</th>
                  <th className="px-2 py-2.5">Net Profit</th>
                  <th className="px-2 py-2.5">PoC %</th>
                  <th className="px-2 py-2.5">RLV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono-num text-[11px]">
                {filtered.map(({ scenario, kpis }) => {
                  const sym = kpis.finance.currencySymbol;
                  const isRef = refEntry?.scenario.id === scenario.id;
                  const refK = refEntry?.kpis;
                  const isExpanded = expandedScenarioIds.includes(scenario.id);
                  const dGfa = !isRef && refK ? fmtSigned(kpis.totalGfaSqm - refK.totalGfaSqm) : null;
                  const dFar = !isRef && refK ? fmtSigned(kpis.far - refK.far, '', 2) : null;
                  const dUnits = !isRef && refK ? fmtSigned(kpis.totalUnits - refK.totalUnits) : null;
                  const dProf =
                    !isRef && refK
                      ? fmtSigned(kpis.finance.netProfitM - refK.finance.netProfitM, 'M', 1)
                      : null;

                  return (
                    <React.Fragment key={scenario.id}>
                      <tr
                        className={
                          isRef
                            ? 'bg-indigo-50/40'
                            : scenario.id === activeScenarioId
                              ? 'bg-emerald-50/50'
                              : 'hover:bg-slate-50'
                        }
                      >
                        <td className="px-2.5 py-2 font-sans font-semibold text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => toggleExpandScenario(scenario.id)}
                              className="rounded border border-slate-200 bg-white px-1 text-[10px] font-bold text-slate-600 hover:bg-slate-100"
                              title="Expand per-building breakdown"
                            >
                              {isExpanded ? '▾' : '▸'}
                            </button>
                            <span className="truncate">{scenario.name}</span>
                            {isRef && (
                              <span className="rounded bg-indigo-600 px-1 py-0.5 text-[9px] font-bold text-white">
                                REF
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <span
                            className={`rounded-full px-1.5 py-0.5 font-sans text-[10px] font-bold ${
                              kpis.sbdg.overallPassed
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {kpis.sbdg.overallPassed ? 'PASS' : 'CHK'}
                          </span>
                        </td>
                        <td className="px-2 py-2">
                          <div>{fmtArea(kpis.totalGfaSqm, unitSystem)}</div>
                          {dGfa && (
                            <div
                              className={`text-[9.5px] font-bold ${
                                kpis.totalGfaSqm >= (refK?.totalGfaSqm ?? 0)
                                  ? 'text-emerald-600'
                                  : 'text-rose-600'
                              }`}
                            >
                              {dGfa} m²
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-[10px]">
                          {Math.round(kpis.giaSqm).toLocaleString()} /{' '}
                          {Math.round(kpis.totalNfaSqm).toLocaleString()}
                        </td>
                        <td className="px-2 py-2 font-semibold">
                          <div>{kpis.far.toFixed(2)}</div>
                          {dFar && (
                            <div
                              className={`text-[9.5px] ${
                                kpis.far >= (refK?.far ?? 0) ? 'text-emerald-600' : 'text-rose-600'
                              }`}
                            >
                              {dFar}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          {kpis.podiumCoveragePct.toFixed(0)}% / {kpis.towerCoveragePct.toFixed(0)}%
                        </td>
                        <td className="px-2 py-2">{fmtLen(kpis.maxBuildingHeightM, unitSystem)}</td>
                        <td className="px-2 py-2 font-semibold text-emerald-700">
                          <div>
                            {kpis.totalUnits} / {kpis.circulationCores}
                          </div>
                          {dUnits && (
                            <div
                              className={`text-[9.5px] ${
                                kpis.totalUnits >= (refK?.totalUnits ?? 0)
                                  ? 'text-emerald-600'
                                  : 'text-rose-600'
                              }`}
                            >
                              {dUnits} units
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-[10px] text-slate-600">
                          {kpis.cutVolumeBcm.toLocaleString()} / {kpis.fillVolumeCcm.toLocaleString()}
                        </td>
                        <td className="px-2 py-2">
                          {scenario.daylight
                            ? `${scenario.daylight.avgCourtyardSunHours}h / ${scenario.daylight.avgVdfPct.toFixed(0)}% / ${(scenario.daylight.avgVscPct ?? 0).toFixed(0)}%`
                            : '—'}
                        </td>
                        <td className="px-2 py-2">
                          {scenario.wind ? (
                            <span
                              className={`font-semibold ${
                                scenario.wind.frontalAreaStatus === 'good'
                                  ? 'text-emerald-700'
                                  : scenario.wind.frontalAreaStatus === 'moderate'
                                    ? 'text-amber-700'
                                    : 'text-rose-600'
                              }`}
                            >
                              {scenario.wind.frontalAreaRatio.toFixed(2)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-2 py-2 text-[10px]">
                          <div className="font-semibold text-emerald-700">
                            {kpis.carbon.embodiedIntensityKgPerSqm} kg/m²
                          </div>
                          <div className="text-[9.5px] text-slate-500">
                            {kpis.carbon.annualPvMwh.toFixed(0)} MWh · {kpis.carbon.beamPlusGrade}
                          </div>
                        </td>
                        <td
                          className={`px-2 py-2 font-semibold ${
                            kpis.finance.netProfitM >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          <div>{fmtMoneyShort(kpis.finance.netProfitM, sym)}</div>
                          {dProf && <div className="text-[9.5px] opacity-85">{dProf}</div>}
                        </td>
                        <td className="px-2 py-2">{kpis.finance.profitOnCostPct.toFixed(1)}%</td>
                        <td className="px-2 py-2 font-semibold text-indigo-700">
                          {fmtMoneyShort(kpis.finance.residualLandValueM, sym)}
                        </td>
                      </tr>
                      {isExpanded && kpis.buildingMetrics.map((bm) => (
                        <tr key={`${scenario.id}-${bm.id}`} className="bg-slate-50/90 text-[10px] text-slate-600">
                          <td className="px-2.5 py-1 pl-7 font-sans font-medium text-slate-700">
                            ↳ {bm.name}
                          </td>
                          <td className="px-2 py-1">{bm.overlapsOther ? 'OVL' : bm.exceedsMaxHeight ? 'H!' : 'OK'}</td>
                          <td className="px-2 py-1">{Math.round(bm.gfaSqm).toLocaleString()} m²</td>
                          <td className="px-2 py-1">
                            {Math.round(bm.gfaSqm * 0.94).toLocaleString()} / {Math.round(bm.nfaSqm).toLocaleString()}
                          </td>
                          <td className="px-2 py-1">{(bm.gfaSqm / Math.max(1, kpis.siteAreaSqm)).toFixed(2)}</td>
                          <td className="px-2 py-1">{Math.round(bm.footprintSqm).toLocaleString()} m² fp</td>
                          <td className="px-2 py-1">{bm.totalHeightM.toFixed(1)} m</td>
                          <td className="px-2 py-1">{bm.unitCount} u</td>
                          <td colSpan={7} className="px-2 py-1 text-slate-400">
                            Dom {Math.round(bm.domesticGfaSqm).toLocaleString()} m² · Non-Dom {Math.round(bm.nonDomesticGfaSqm).toLocaleString()} m²
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
};
