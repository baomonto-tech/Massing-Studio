import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  DollarSign,
  FileUp,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { DEFAULT_HK_FINANCE, DEFAULT_INTL_FINANCE } from '../../engine/presets';
import {
  parseClientBriefCsv,
  parseClientBriefXlsx,
  PRESET_CAMPUS_MLP_BRIEF,
  PRESET_COMMERCIAL_MLP_BRIEF,
  reconcileBriefWithBuildings,
} from '../../engine/briefSync';
import type { BuildingUse, DevelopmentPhase, Scenario, ScenarioKPIs } from '../../types/studio';
import { fmtArea } from './KpiMlpTab';

const SQM_TO_SQFT = 10.7639104;

interface TabProps {
  scenario: Scenario;
  kpis: ScenarioKPIs;
}

/* ============================================================================
 * UNITS TAB
 * ========================================================================== */
export const UnitsTab: React.FC<TabProps> = ({ scenario, kpis }) => {
  const unitSystem = useStudioStore((s) => s.unitSystem);
  const updateUnitMix = useStudioStore((s) => s.updateUnitMix);

  const targetShareSum = scenario.unitMix.reduce((a, u) => a + u.targetShare, 0);

  return (
    <div className="space-y-3.5">
      {/* Summary Header */}
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
        <div>
          <div className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
            Total Residential Yield
          </div>
          <div className="font-mono-num text-lg font-bold text-slate-900">
            {kpis.totalUnits.toLocaleString()} units
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-600">
          <div className="font-mono-num font-semibold text-slate-800">
            Res NFA: {fmtArea(kpis.residentialNfaSqm, unitSystem)}
          </div>
          <div>Est. {kpis.estimatedResidents.toLocaleString()} residents</div>
        </div>
      </div>

      {/* Live Unit Distribution Bar */}
      <div>
        <div className="mb-1 flex justify-between text-[11px] text-slate-500">
          <span>Live Unit Share</span>
          <span
            className={`font-mono-num font-semibold ${
              Math.abs(targetShareSum - 100) <= 1 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            Target Sum: {targetShareSum}%
          </span>
        </div>
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
          {scenario.unitMix.map((u) => {
            const count = kpis.unitBreakdown[u.id] || 0;
            const pct = kpis.totalUnits > 0 ? (count / kpis.totalUnits) * 100 : 0;
            return (
              <div
                key={u.id}
                style={{ width: `${pct}%`, backgroundColor: u.color }}
                title={`${u.name} (${u.rooms}): ${count} units (${pct.toFixed(1)}%)`}
              />
            );
          })}
        </div>
      </div>

      {/* Editable Unit Templates (Name, Rooms, Color, Area, Share, Delete) */}
      <div className="space-y-2">
        {scenario.unitMix.map((tpl, idx) => {
          const count = kpis.unitBreakdown[tpl.id] || 0;
          const pct = kpis.totalUnits > 0 ? (count / kpis.totalUnits) * 100 : 0;
          return (
            <div key={tpl.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <input
                    type="color"
                    value={tpl.color}
                    onChange={(e) => {
                      const color = e.target.value;
                      updateUnitMix(
                        scenario.unitMix.map((u, i) => (i === idx ? { ...u, color } : u))
                      );
                    }}
                    className="h-5 w-5 shrink-0 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
                    title="Unit type color"
                  />
                  <input
                    value={tpl.name}
                    onChange={(e) => {
                      const name = e.target.value;
                      updateUnitMix(
                        scenario.unitMix.map((u, i) => (i === idx ? { ...u, name } : u))
                      );
                    }}
                    className="w-24 min-w-0 rounded border border-transparent px-1 py-0.5 text-xs font-semibold text-slate-800 hover:border-slate-200 focus:border-emerald-500 focus:outline-none"
                  />
                  <input
                    value={tpl.rooms}
                    onChange={(e) => {
                      const rooms = e.target.value;
                      updateUnitMix(
                        scenario.unitMix.map((u, i) => (i === idx ? { ...u, rooms } : u))
                      );
                    }}
                    placeholder="2R"
                    title="Room designation (e.g. 1R, 2R, 3R)"
                    className="w-11 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-center font-mono-num text-[10px] font-semibold text-slate-600 focus:border-emerald-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono-num text-[11px] font-bold text-slate-900">
                    {count} <span className="text-[9px] font-normal text-slate-500">({pct.toFixed(0)}%)</span>
                  </span>
                  {scenario.unitMix.length > 1 && (
                    <button
                      onClick={() =>
                        updateUnitMix(scenario.unitMix.filter((_, i) => i !== idx))
                      }
                      className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                      title="Delete unit type"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <label className="text-slate-500">
                    Net Area ({unitSystem === 'imperial' ? 'ft² · stored m²' : 'm²'})
                  </label>
                  <div className="mt-0.5 flex items-center gap-1">
                    <input
                      type="number"
                      min={18}
                      max={300}
                      value={tpl.areaSqm}
                      onChange={(e) => {
                        const val = Math.max(18, Number(e.target.value) || 30);
                        updateUnitMix(
                          scenario.unitMix.map((u, i) => (i === idx ? { ...u, areaSqm: val } : u))
                        );
                      }}
                      className="w-full rounded-md border border-slate-200 px-2 py-1 font-mono-num text-xs"
                    />
                    {unitSystem === 'imperial' && (
                      <span className="shrink-0 font-mono-num text-[10px] text-slate-400">
                        {Math.round(tpl.areaSqm * SQM_TO_SQFT)}ft²
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <label className="text-slate-500">Target Share (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={tpl.targetShare}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      updateUnitMix(
                        scenario.unitMix.map((u, i) =>
                          i === idx ? { ...u, targetShare: val } : u
                        )
                      );
                    }}
                    className="mt-0.5 w-full rounded-md border border-slate-200 px-2 py-1 font-mono-num text-xs"
                  />
                </div>
              </div>
            </div>
          );
        })}

        <button
          onClick={() =>
            updateUnitMix([
              ...scenario.unitMix,
              {
                id: `u-${Math.random().toString(36).slice(2, 6)}`,
                name: 'Penthouse',
                rooms: '5R',
                areaSqm: 138,
                targetShare: 10,
                color: '#a855f7',
              },
            ])
          }
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 py-2 text-xs font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-700"
        >
          <Plus className="h-3.5 w-3.5" /> Add Unit Type
        </button>
      </div>

      {/* Per-Building Unit Yield */}
      <div className="rounded-xl border border-slate-200 p-3">
        <div className="mb-2 text-xs font-semibold text-slate-800">Per-Building Unit Yield</div>
        <div className="space-y-1.5 text-xs">
          {kpis.buildingMetrics.map((bm) => (
            <div
              key={bm.id}
              className="flex items-center justify-between border-b border-slate-100 pb-1 last:border-0"
            >
              <span className="truncate pr-2 text-slate-700">{bm.name}</span>
              <span className="shrink-0 font-mono-num font-semibold text-slate-900">
                {bm.unitCount} u{' '}
                <span className="text-[10px] font-normal text-slate-400">
                  ({fmtArea(bm.residentialNfaSqm, unitSystem)})
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * FINANCE TAB (DEVELOPMENT PRO-FORMA)
 * ========================================================================== */
function fmtMoneyM(valM: number, sym: string): string {
  const sign = valM < 0 ? '-' : '';
  const abs = Math.abs(valM);
  if (abs >= 1000) {
    return `${sign}${sym}${(abs / 1000).toFixed(2)}B`;
  }
  return `${sign}${sym}${abs.toFixed(1)}M`;
}

export const FinanceTab: React.FC<TabProps> = ({ scenario, kpis }) => {
  const unitSystem = useStudioStore((s) => s.unitSystem);
  const updateFinancialAssumptions = useStudioStore((s) => s.updateFinancialAssumptions);
  const showToast = useStudioStore((s) => s.showToast);

  const [assumptionsOpen, setAssumptionsOpen] = useState(true);

  const fa = scenario.financialAssumptions;
  const fin = kpis.finance;
  const sym = fin.currencySymbol;

  const isProfitable = fin.netProfitM >= 0;
  const meetsTargetPoc = fin.profitOnCostPct >= fa.targetProfitOnCostPct;

  const avPerDisplayUnit =
    unitSystem === 'imperial'
      ? Math.round(fin.accommodationValuePerSqm / SQM_TO_SQFT)
      : Math.round(fin.accommodationValuePerSqm);
  const avUnitLabel = unitSystem === 'imperial' ? '/ft² GFA' : '/m² GFA';

  const totalGdv = Math.max(0.001, fin.totalGdvM);
  const gdvSlices = [
    { label: 'Residential', val: fin.gdvResidentialM, color: 'bg-emerald-500', dot: '#10b981' },
    { label: 'Commercial', val: fin.gdvCommercialM, color: 'bg-amber-500', dot: '#f59e0b' },
    { label: 'Office', val: fin.gdvOfficeM, color: 'bg-sky-500', dot: '#0ea5e9' },
    { label: 'Carpark', val: fin.gdvCarparkM, color: 'bg-slate-400', dot: '#94a3b8' },
  ];

  const totalCost = Math.max(0.001, fin.totalDevCostM);
  const costSlices = [
    { label: 'Land', val: fin.landCostM, color: 'bg-indigo-600', dot: '#4f46e5' },
    { label: 'Hard Const.', val: fin.hardConstructionM, color: 'bg-slate-800', dot: '#1e293b' },
    { label: 'Basement', val: fin.basementCostM, color: 'bg-slate-500', dot: '#64748b' },
    { label: 'Soft & Mktg', val: fin.softAndMarketingM, color: 'bg-amber-500', dot: '#f59e0b' },
    { label: 'Conting.', val: fin.contingencyM, color: 'bg-orange-400', dot: '#fb923c' },
    { label: 'Finance', val: fin.financeCostM, color: 'bg-rose-500', dot: '#f43f5e' },
  ];

  return (
    <div className="space-y-3.5">
      {/* Top Pro-Forma Hero Banner */}
      <div
        className={`rounded-xl border p-3 ${
          isProfitable
            ? 'border-emerald-200 bg-emerald-50/60'
            : 'border-rose-200 bg-rose-50/70'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1 text-[10px] font-bold tracking-wider text-slate-600 uppercase">
              <TrendingUp className="h-3 w-3 text-emerald-600" />
              <span>Net Development Profit</span>
            </div>
            <div
              className={`mt-0.5 font-mono-num text-xl font-bold ${
                isProfitable ? 'text-emerald-900' : 'text-rose-800'
              }`}
            >
              {fmtMoneyM(fin.netProfitM, sym)}
            </div>
          </div>
          <div className="text-right">
            <span
              className={`inline-block rounded-full px-2 py-0.5 font-mono-num text-[11px] font-bold ${
                meetsTargetPoc
                  ? 'bg-emerald-600 text-white'
                  : isProfitable
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-rose-600 text-white'
              }`}
            >
              PoC {fin.profitOnCostPct.toFixed(1)}%
            </span>
            <div className="mt-1 font-mono-num text-[10px] text-slate-600">
              PoGDV {fin.profitOnGdvPct.toFixed(1)}% · Tgt {fa.targetProfitOnCostPct}%
            </div>
          </div>
        </div>
      </div>

      {/* Key Financial Metric Cards */}
      <div className="grid grid-cols-2 gap-2">
        <FinCard
          label="Total GDV"
          value={fmtMoneyM(fin.totalGdvM, sym)}
          sub="Gross Development Value"
        />
        <FinCard
          label="Total Dev Cost (TDC)"
          value={fmtMoneyM(fin.totalDevCostM, sym)}
          sub={`Land + Const + Fees + Int`}
        />
        <FinCard
          label="Residual Land Value"
          value={fmtMoneyM(fin.residualLandValueM, sym)}
          sub={`At ${fa.targetProfitOnCostPct}% target PoC`}
          highlight="emerald"
        />
        <FinCard
          label="Accommodation Value"
          value={`${sym}${avPerDisplayUnit.toLocaleString()}`}
          sub={`RLV ${avUnitLabel}`}
          highlight="indigo"
        />
      </div>

      {/* Revenue (GDV) Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
          <span>Revenue (GDV) Breakdown</span>
          <span className="font-mono-num text-[11px] text-slate-600">
            {fmtMoneyM(fin.totalGdvM, sym)}
          </span>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          {gdvSlices.map((s) =>
            s.val > 0 ? (
              <div
                key={s.label}
                style={{ width: `${(s.val / totalGdv) * 100}%` }}
                className={s.color}
                title={`${s.label}: ${fmtMoneyM(s.val, sym)}`}
              />
            ) : null
          )}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
          {gdvSlices.map((s) => (
            <div key={s.label} className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-slate-600">
                <span
                  className="inline-block h-2 w-2 rounded-xs"
                  style={{ backgroundColor: s.dot }}
                />
                {s.label}
              </span>
              <span className="font-mono-num font-semibold text-slate-900">
                {fmtMoneyM(s.val, sym)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Cost (TDC) Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
          <span>Development Cost (TDC)</span>
          <span className="font-mono-num text-[11px] text-slate-600">
            {fmtMoneyM(fin.totalDevCostM, sym)}
          </span>
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          {costSlices.map((s) =>
            s.val > 0 ? (
              <div
                key={s.label}
                style={{ width: `${(s.val / totalCost) * 100}%` }}
                className={s.color}
                title={`${s.label}: ${fmtMoneyM(s.val, sym)}`}
              />
            ) : null
          )}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
          {costSlices.map((s) => (
            <div key={s.label} className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-slate-600">
                <span
                  className="inline-block h-2 w-2 rounded-xs"
                  style={{ backgroundColor: s.dot }}
                />
                {s.label}
              </span>
              <span className="font-mono-num font-semibold text-slate-900">
                {fmtMoneyM(s.val, sym)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Editable Financial Assumptions */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <button
          onClick={() => setAssumptionsOpen((v) => !v)}
          className="flex w-full items-center justify-between bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100/80"
        >
          <span className="flex items-center gap-1.5">
            {assumptionsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
            )}
            <DollarSign className="h-3.5 w-3.5 text-emerald-600" />
            Financial Assumptions
          </span>
          <span className="font-mono-num text-[10px] text-slate-500">
            {fa.currencySymbol} · {fa.constructionMonths}mo
          </span>
        </button>

        {assumptionsOpen && (
          <div className="space-y-2.5 border-t border-slate-200 p-3">
            {/* Quick Benchmark Presets */}
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-semibold text-slate-500 uppercase">
                Market Presets
              </span>
              <div className="flex gap-1">
                <button
                  onClick={() => {
                    updateFinancialAssumptions({ ...DEFAULT_HK_FINANCE });
                    showToast('Applied Hong Kong HK$ development benchmarks');
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                >
                  HK (HK$)
                </button>
                <button
                  onClick={() => {
                    updateFinancialAssumptions({ ...DEFAULT_INTL_FINANCE });
                    showToast('Applied International USD$ benchmarks');
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                >
                  Intl ($)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-slate-500">Currency Symbol</label>
                <select
                  value={fa.currencySymbol}
                  onChange={(e) => updateFinancialAssumptions({ currencySymbol: e.target.value })}
                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold"
                >
                  <option value="HK$">HK$ (Hong Kong)</option>
                  <option value="$">$ (USD)</option>
                  <option value="S$">S$ (SGD)</option>
                  <option value="£">£ (GBP)</option>
                  <option value="€">€ (EUR)</option>
                </select>
              </div>
              <NumInput
                label={`Land Cost (${sym}M)`}
                value={fa.landCostTotalM}
                step={10}
                onChange={(v) => updateFinancialAssumptions({ landCostTotalM: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <NumInput
                label={`Res Sale (${sym}/m² NFA)`}
                value={fa.resSalePricePerSqm}
                step={1000}
                onChange={(v) => updateFinancialAssumptions({ resSalePricePerSqm: v })}
              />
              <NumInput
                label={`Com Value (${sym}/m² NFA)`}
                value={fa.comValuePerSqm}
                step={1000}
                onChange={(v) => updateFinancialAssumptions({ comValuePerSqm: v })}
              />
              <NumInput
                label={`Office (${sym}/m² NFA)`}
                value={fa.officeValuePerSqm}
                step={1000}
                onChange={(v) => updateFinancialAssumptions({ officeValuePerSqm: v })}
              />
              <NumInput
                label={`Carpark (${sym}/bay)`}
                value={fa.carparkPricePerBay}
                step={50000}
                onChange={(v) => updateFinancialAssumptions({ carparkPricePerBay: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2">
              <NumInput
                label={`Tower Const (${sym}/m²)`}
                value={fa.towerConstructionPerSqm}
                step={500}
                onChange={(v) => updateFinancialAssumptions({ towerConstructionPerSqm: v })}
              />
              <NumInput
                label={`Podium Const (${sym}/m²)`}
                value={fa.podiumConstructionPerSqm}
                step={500}
                onChange={(v) => updateFinancialAssumptions({ podiumConstructionPerSqm: v })}
              />
              <NumInput
                label={`Basement (${sym}/bay)`}
                value={fa.basementCostPerBay}
                step={25000}
                onChange={(v) => updateFinancialAssumptions({ basementCostPerBay: v })}
              />
              <NumInput
                label="Construction (months)"
                value={fa.constructionMonths}
                step={3}
                onChange={(v) => updateFinancialAssumptions({ constructionMonths: Math.max(6, v) })}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2">
              <NumInput
                label="Prof. Fees (%)"
                value={fa.professionalFeesPct}
                step={0.5}
                onChange={(v) => updateFinancialAssumptions({ professionalFeesPct: v })}
              />
              <NumInput
                label="Marketing (% GDV)"
                value={fa.marketingPct}
                step={0.5}
                onChange={(v) => updateFinancialAssumptions({ marketingPct: v })}
              />
              <NumInput
                label="Contingency (%)"
                value={fa.contingencyPct}
                step={0.5}
                onChange={(v) => updateFinancialAssumptions({ contingencyPct: v })}
              />
              <NumInput
                label="Finance Rate (%/yr)"
                value={fa.financeRatePct}
                step={0.25}
                onChange={(v) => updateFinancialAssumptions({ financeRatePct: v })}
              />
              <NumInput
                label="Target PoC (% for RLV)"
                value={fa.targetProfitOnCostPct}
                step={1}
                onChange={(v) => updateFinancialAssumptions({ targetProfitOnCostPct: v })}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const FinCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  highlight?: 'emerald' | 'indigo';
}> = ({ label, value, sub, highlight }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
    <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">{label}</div>
    <div
      className={`mt-0.5 font-mono-num text-[15px] font-bold ${
        highlight === 'emerald'
          ? 'text-emerald-700'
          : highlight === 'indigo'
            ? 'text-indigo-700'
            : 'text-slate-900'
      }`}
    >
      {value}
    </div>
    <div className="mt-0.5 truncate text-[10px] text-slate-500">{sub}</div>
  </div>
);

/* ============================================================================
 * CLIENT BRIEF SYNC TAB (AREA SCHEDULE DEFICIT GAUGE + AUTO-FIT SOLVER)
 * ========================================================================== */
export const ClientBriefTab: React.FC<TabProps> = ({ scenario }) => {
  const unitSystem = useStudioStore((s) => s.unitSystem);
  const setClientBrief = useStudioStore((s) => s.setClientBrief);
  const autoFitMassingToClientBrief = useStudioStore((s) => s.autoFitMassingToClientBrief);
  const showToast = useStudioStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const brief = scenario.clientBrief ?? [];

  const reconciliation = useMemo(
    () => reconcileBriefWithBuildings(scenario.buildings, scenario.requirements, brief),
    [scenario.buildings, scenario.requirements, brief]
  );

  const handleUploadBrief = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      let items;
      if (file.name.toLowerCase().endsWith('.xlsx')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        items = await parseClientBriefXlsx(bytes);
      } else {
        const text = await file.text();
        items = parseClientBriefCsv(text);
      }
      if (items.length === 0) {
        showToast('No department schedule rows recognized (need Code/Name & GFA columns)');
      } else {
        setClientBrief(items);
        showToast(`Loaded ${items.length} department targets from ${file.name}`);
      }
    } catch {
      showToast('Failed to read client schedule file');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-3">
      {/* Header Summary */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
            <ClipboardCheck className="h-4 w-4 text-emerald-700" />
            <span>Client Area Schedule Sync</span>
          </div>
          <span className="font-mono-num text-[11px] font-bold text-slate-700">
            {reconciliation.overallFulfillmentPct.toFixed(0)}% Match
          </span>
        </div>

        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
          <div>
            <div className="text-[10px] text-slate-500">Target Client GFA</div>
            <div className="font-mono-num font-bold text-slate-900">
              {fmtArea(reconciliation.totalTargetGfaSqm, unitSystem)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] text-slate-500">Matched Massing GFA</div>
            <div
              className={`font-mono-num font-bold ${
                reconciliation.overallDeltaGfaSqm >= -500 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {fmtArea(reconciliation.totalDesignedGfaSqm, unitSystem)} (
              {reconciliation.overallDeltaGfaSqm >= 0 ? '+' : ''}
              {Math.round(reconciliation.overallDeltaGfaSqm).toLocaleString()} m²)
            </div>
          </div>
        </div>
      </div>

      {/* Upload & Presets */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx"
        onChange={handleUploadBrief}
        className="hidden"
      />
      <div className="grid grid-cols-3 gap-1 text-[10.5px]">
        <button
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-semibold text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/40"
        >
          <FileUp className="h-3 w-3 text-emerald-600" />
          .xlsx / .csv
        </button>
        <button
          onClick={() => {
            setClientBrief(structuredClone(PRESET_CAMPUS_MLP_BRIEF));
            showToast('Loaded Institutional Campus Brief (FENG/FCMS/FCE/Hostel)');
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
        >
          Campus Brief
        </button>
        <button
          onClick={() => {
            setClientBrief(structuredClone(PRESET_COMMERCIAL_MLP_BRIEF));
            showToast('Loaded Mixed-Use Commercial Brief');
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
        >
          Mixed-Use
        </button>
      </div>

      {/* 1-Click Auto-Fit Solver */}
      {brief.length > 0 && (
        <button
          onClick={() => autoFitMassingToClientBrief()}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-800"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Auto-Fit Massing to Client Brief
        </button>
      )}

      {/* Department Rows */}
      <div className="space-y-2">
        {reconciliation.rows.map(({ item, designedGfaSqm, deltaGfaSqm, fulfillmentPct, status }) => (
          <div key={item.id} className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-2.5 text-xs">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <input
                  value={item.code}
                  onChange={(e) =>
                    setClientBrief(
                      brief.map((b) =>
                        b.id === item.id ? { ...b, code: e.target.value.toUpperCase() } : b
                      )
                    )
                  }
                  className="w-16 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-slate-800"
                />
                <input
                  value={item.name}
                  onChange={(e) =>
                    setClientBrief(
                      brief.map((b) => (b.id === item.id ? { ...b, name: e.target.value } : b))
                    )
                  }
                  className="min-w-0 flex-1 truncate rounded border border-transparent px-1 py-0.5 text-[11px] font-semibold text-slate-800 hover:border-slate-200"
                />
              </div>
              <button
                onClick={() => setClientBrief(brief.filter((b) => b.id !== item.id))}
                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                title="Remove department"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-[10px]">
              <select
                value={item.phase}
                onChange={(e) =>
                  setClientBrief(
                    brief.map((b) =>
                      b.id === item.id ? { ...b, phase: e.target.value as DevelopmentPhase } : b
                    )
                  )
                }
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-semibold text-slate-700"
              >
                <option value="1A">Ph 1A</option>
                <option value="1B">Ph 1B</option>
                <option value="2">Ph 2</option>
                <option value="future">Future</option>
              </select>
              <select
                value={item.use}
                onChange={(e) =>
                  setClientBrief(
                    brief.map((b) =>
                      b.id === item.id ? { ...b, use: e.target.value as BuildingUse } : b
                    )
                  )
                }
                className="rounded border border-slate-200 bg-white px-1.5 py-1 font-semibold text-slate-700"
              >
                <option value="residential">Residential</option>
                <option value="commercial">Commercial</option>
                <option value="office">Office</option>
                <option value="civic">Academic/Civic</option>
                <option value="mixed">Mixed</option>
              </select>
              <input
                type="number"
                step={500}
                min={200}
                value={item.targetGfaSqm}
                onChange={(e) => {
                  const val = Math.max(100, Number(e.target.value) || 0);
                  setClientBrief(
                    brief.map((b) =>
                      b.id === item.id
                        ? { ...b, targetGfaSqm: val, targetNofaSqm: Math.round(val * 0.72) }
                        : b
                    )
                  );
                }}
                title="Target GFA (m²)"
                className="rounded border border-slate-200 px-1.5 py-1 text-right font-mono-num font-bold text-slate-900"
              />
            </div>

            {/* Deficit / Surplus Progress Bar */}
            <div>
              <div className="mb-0.5 flex items-center justify-between font-mono-num text-[10px]">
                <span className="text-slate-500">
                  Designed {designedGfaSqm.toLocaleString()} / {item.targetGfaSqm.toLocaleString()} m²
                </span>
                <span
                  className={`font-bold ${
                    status === 'matched'
                      ? 'text-emerald-700'
                      : status === 'deficit'
                        ? 'text-rose-600'
                        : 'text-amber-700'
                  }`}
                >
                  {deltaGfaSqm >= 0 ? '+' : ''}
                  {deltaGfaSqm.toLocaleString()} m² ({fulfillmentPct.toFixed(0)}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full ${
                    status === 'matched'
                      ? 'bg-emerald-500'
                      : status === 'deficit'
                        ? 'bg-rose-500'
                        : 'bg-amber-500'
                  }`}
                  style={{ width: `${Math.min(100, fulfillmentPct)}%` }}
                />
              </div>
            </div>
          </div>
        ))}

        <button
          onClick={() =>
            setClientBrief([
              ...brief,
              {
                id: `br-${Math.random().toString(36).slice(2, 7)}`,
                code: `DEPT-${brief.length + 1}`,
                name: 'New Department / Wing',
                phase: '1A',
                use: 'office',
                targetNofaSqm: 7200,
                targetGfaSqm: 10000,
              },
            ])
          }
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 py-2 text-xs font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-700"
        >
          <Plus className="h-3.5 w-3.5" /> Add Department Target
        </button>
      </div>
    </div>
  );
};

const NumInput: React.FC<{
  label: string;
  value: number;
  step?: number;
  onChange: (v: number) => void;
}> = ({ label, value, step = 1, onChange }) => (
  <div>
    <label className="block truncate text-[10px] text-slate-500">{label}</label>
    <input
      type="number"
      step={step}
      min={0}
      value={value}
      onChange={(e) => {
        const n = parseFloat(e.target.value);
        onChange(Number.isFinite(n) ? Math.max(0, n) : 0);
      }}
      className="mt-0.5 w-full rounded-md border border-slate-200 px-2 py-1 font-mono-num text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
    />
  </div>
);
