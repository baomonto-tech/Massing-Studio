import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Lock,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { computeScenarioKPIs } from '../../engine/kpi';
import {
  generateAllOptions,
  generateFromPrompt,
  generateParetoFrontier,
  type GeneratedOption,
  type ParetoCandidate,
} from '../../engine/generator';
import type { Scenario } from '../../types/studio';
import { fmtArea, fmtLen } from './KpiMlpTab';

const BRIEF_EXAMPLES = [
  'High-density mixed-use podium with twin residential towers, target FAR 5.5',
  '6-story perimeter courtyard block with ground retail and sunny central garden',
  'Solar-stepped east-west residential slabs stepping down southward for daylight',
  'Slender point towers in a green park, low coverage under 35%',
];

const ITERATIVE_EDITS = [
  'Raise Tower 1 by 4 floors',
  'Add sky garden to towers',
  'Rotate towers 15 degrees',
  'Increase roof greenery to 65%',
];

type AxisPresetId = 'far-env' | 'far-rlv' | 'wind-daylight';

const AXIS_PRESETS: Array<{
  id: AxisPresetId;
  label: string;
  xLabel: string;
  yLabel: string;
  getX: (c: ParetoCandidate) => number;
  getY: (c: ParetoCandidate) => number;
  fmtX: (v: number) => string;
  fmtY: (v: number) => string;
}> = [
  {
    id: 'far-env',
    label: 'FAR vs Env Score',
    xLabel: 'FAR / Plot Ratio',
    yLabel: 'Env Score',
    getX: (c) => c.far,
    getY: (c) => c.environmentalScore,
    fmtX: (v) => v.toFixed(1),
    fmtY: (v) => `${Math.round(v)}`,
  },
  {
    id: 'far-rlv',
    label: 'FAR vs RLV',
    xLabel: 'FAR / Plot Ratio',
    yLabel: 'RLV (M)',
    getX: (c) => c.far,
    getY: (c) => c.rlvM,
    fmtX: (v) => v.toFixed(1),
    fmtY: (v) => `${Math.round(v)}M`,
  },
  {
    id: 'wind-daylight',
    label: 'Wind FAR_θ vs Daylight',
    xLabel: 'Wind FAR_θ (lower better)',
    yLabel: 'Daylight Score',
    getX: (c) => c.windFar,
    getY: (c) => c.daylightProxyScore,
    fmtX: (v) => v.toFixed(2),
    fmtY: (v) => `${Math.round(v)}`,
  },
];

interface GenerateParetoTabProps {
  scenario: Scenario;
}

export const GenerateParetoTab: React.FC<GenerateParetoTabProps> = ({ scenario }) => {
  const site = useStudioStore((s) => s.site);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const unitSystem = useStudioStore((s) => s.unitSystem);

  const replaceBuildings = useStudioStore((s) => s.replaceBuildings);
  const createScenarioFromOption = useStudioStore((s) => s.createScenarioFromOption);
  const showToast = useStudioStore((s) => s.showToast);

  const [promptText, setPromptText] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [paretoCandidates, setParetoCandidates] = useState<ParetoCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [axisPreset, setAxisPreset] = useState<AxisPresetId>('far-env');
  const [galleryOptions, setGalleryOptions] = useState<GeneratedOption[]>([]);

  const lockedCount = scenario.buildings.filter((b) => b.locked).length;
  const currency = scenario.financialAssumptions.currencySymbol;

  const handlePromptGenerate = async () => {
    if (!promptText.trim()) return;
    setIsGenerating(true);
    try {
      const opt = await generateFromPrompt(
        promptText,
        site,
        scenario.requirements,
        scenario.buildings,
        llmConfig
      );
      replaceBuildings(opt.buildings, promptText);
      showToast(opt.summary);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRunPareto = () => {
    const results = generateParetoFrontier(
      site,
      scenario.requirements,
      scenario.unitMix,
      scenario.buildings,
      scenario.financialAssumptions
    );
    setParetoCandidates(results);
    const firstOpt = results.find((c) => c.isParetoOptimal) ?? results[0] ?? null;
    setSelectedCandidateId(firstOpt?.id ?? null);
    const optCount = results.filter((c) => c.isParetoOptimal).length;
    showToast(`Evaluated ${results.length} schemes · ${optCount} Pareto-optimal winners found`);
  };

  const handleGenerateGallery = () => {
    const opts = generateAllOptions(site, scenario.requirements, scenario.buildings);
    setGalleryOptions(opts);
  };

  const activeAxis = AXIS_PRESETS.find((a) => a.id === axisPreset) || AXIS_PRESETS[0];
  const selectedCandidate =
    paretoCandidates.find((c) => c.id === selectedCandidateId) || paretoCandidates[0] || null;
  const paretoOptimalCount = useMemo(
    () => paretoCandidates.filter((c) => c.isParetoOptimal).length,
    [paretoCandidates]
  );

  // SVG Scatter geometry
  const plotData = useMemo(() => {
    if (paretoCandidates.length === 0) return null;
    const xs = paretoCandidates.map((c) => activeAxis.getX(c));
    const ys = paretoCandidates.map((c) => activeAxis.getY(c));
    const rawMinX = Math.min(...xs);
    const rawMaxX = Math.max(...xs);
    const rawMinY = Math.min(...ys);
    const rawMaxY = Math.max(...ys);

    const padX = Math.max(0.05, (rawMaxX - rawMinX) * 0.12);
    const padY = Math.max(1, (rawMaxY - rawMinY) * 0.14);
    const minX = Math.max(0, rawMinX - padX);
    const maxX = rawMaxX + padX;
    const minY = Math.max(0, rawMinY - padY);
    const maxY = rawMaxY + padY;

    const W = 310;
    const H = 185;
    const mL = 36;
    const mR = 12;
    const mT = 12;
    const mB = 26;
    const plotW = W - mL - mR;
    const plotH = H - mT - mB;

    const mapX = (v: number) => mL + ((v - minX) / Math.max(1e-6, maxX - minX)) * plotW;
    const mapY = (v: number) => mT + plotH - ((v - minY) / Math.max(1e-6, maxY - minY)) * plotH;

    const pts = paretoCandidates.map((c) => ({
      c,
      sx: mapX(activeAxis.getX(c)),
      sy: mapY(activeAxis.getY(c)),
    }));

    const frontierLine = pts
      .filter((p) => p.c.isParetoOptimal)
      .sort((a, b) => a.sx - b.sx)
      .map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`)
      .join(' ');

    return { W, H, mL, mR, mT, mB, plotW, plotH, minX, maxX, minY, maxY, pts, frontierLine };
  }, [paretoCandidates, activeAxis]);

  return (
    <div className="space-y-4">
      {/* 1. Natural-Language Brief & Iterative Refinement */}
      <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-950">
            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
            <span>Brief & Iterative Refinement</span>
          </div>
          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600">
            {llmConfig.provider === 'local' ? 'Local Engine' : llmConfig.provider.toUpperCase()}
          </span>
        </div>

        <textarea
          rows={3}
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          placeholder='Full brief ("twin towers target FAR 5.5") OR iterative edit ("raise Tower 1 by 4 floors", "add sky garden")...'
          className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
        />

        {lockedCount > 0 && (
          <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
            <Lock className="h-3 w-3 shrink-0" />
            <span>
              {lockedCount} locked building{lockedCount > 1 ? 's' : ''} will stay untouched.
            </span>
          </div>
        )}

        <button
          onClick={handlePromptGenerate}
          disabled={isGenerating || !promptText.trim()}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
        >
          <Wand2 className="h-3.5 w-3.5" />
          <span>{isGenerating ? 'Synthesizing…' : 'Run Brief / Apply Edit'}</span>
        </button>

        {/* Iterative Edit Chips */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold text-slate-500 uppercase">
            Quick Iterative Edits
          </div>
          <div className="flex flex-wrap gap-1">
            {ITERATIVE_EDITS.map((cmd) => (
              <button
                key={cmd}
                onClick={() => setPromptText(cmd)}
                className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100/70"
              >
                {cmd}
              </button>
            ))}
          </div>
        </div>

        {/* Full Brief Presets */}
        <div className="space-y-1">
          <div className="text-[10px] font-semibold text-slate-500 uppercase">
            Full-Site Brief Presets
          </div>
          {BRIEF_EXAMPLES.map((ex, i) => (
            <button
              key={i}
              onClick={() => setPromptText(ex)}
              className="block w-full truncate rounded-md border border-slate-200/70 bg-white/80 px-2 py-1 text-left text-[11px] text-slate-600 hover:bg-white hover:text-emerald-700"
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      {/* 2. Multi-Objective Pareto Optimizer */}
      <div className="space-y-2.5 rounded-xl border border-indigo-200 bg-indigo-50/30 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950">
            <Cpu className="h-3.5 w-3.5 text-indigo-600" />
            <span>Multi-Objective Pareto Optimizer</span>
          </div>
          {paretoCandidates.length > 0 && (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono-num text-[10px] font-bold text-emerald-800">
              {paretoOptimalCount} Optimal / {paretoCandidates.length}
            </span>
          )}
        </div>

        <p className="text-[11px] leading-snug text-slate-600">
          Sweeps 24 morphological variants across all 6 strategies to discover non-dominated
          trade-offs across Yield (FAR), Environment (Daylight + AVA Wind), and Financial RLV.
        </p>

        <button
          onClick={handleRunPareto}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Run 24-Scheme Pareto Optimizer</span>
        </button>

        {plotData && selectedCandidate && (
          <div className="space-y-2.5 pt-1">
            {/* Axis Selector */}
            <div className="grid grid-cols-3 gap-1">
              {AXIS_PRESETS.map((ap) => (
                <button
                  key={ap.id}
                  onClick={() => setAxisPreset(ap.id)}
                  className={`rounded-md border px-1 py-1 text-[10px] font-semibold transition ${
                    axisPreset === ap.id
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {ap.label}
                </button>
              ))}
            </div>

            {/* Interactive SVG 2D Scatter Plot */}
            <div className="rounded-lg border border-slate-200 bg-white p-2">
              <svg
                viewBox={`0 0 ${plotData.W} ${plotData.H}`}
                className="h-auto w-full select-none"
                role="img"
                aria-label="Pareto Frontier Scatter Plot"
              >
                {/* Gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = plotData.mT + plotData.plotH * (1 - t);
                  const x = plotData.mL + plotData.plotW * t;
                  return (
                    <g key={t}>
                      <line
                        x1={plotData.mL}
                        y1={y}
                        x2={plotData.mL + plotData.plotW}
                        y2={y}
                        stroke="#f1f5f9"
                        strokeWidth={1}
                      />
                      <line
                        x1={x}
                        y1={plotData.mT}
                        x2={x}
                        y2={plotData.mT + plotData.plotH}
                        stroke="#f1f5f9"
                        strokeWidth={1}
                      />
                    </g>
                  );
                })}

                {/* Axes */}
                <line
                  x1={plotData.mL}
                  y1={plotData.mT}
                  x2={plotData.mL}
                  y2={plotData.mT + plotData.plotH}
                  stroke="#cbd5e1"
                  strokeWidth={1}
                />
                <line
                  x1={plotData.mL}
                  y1={plotData.mT + plotData.plotH}
                  x2={plotData.mL + plotData.plotW}
                  y2={plotData.mT + plotData.plotH}
                  stroke="#cbd5e1"
                  strokeWidth={1}
                />

                {/* Axis Tick Labels */}
                <text
                  x={plotData.mL - 4}
                  y={plotData.mT + 6}
                  textAnchor="end"
                  fontSize="8.5"
                  fill="#64748b"
                  className="font-mono-num"
                >
                  {activeAxis.fmtY(plotData.maxY)}
                </text>
                <text
                  x={plotData.mL - 4}
                  y={plotData.mT + plotData.plotH}
                  textAnchor="end"
                  fontSize="8.5"
                  fill="#64748b"
                  className="font-mono-num"
                >
                  {activeAxis.fmtY(plotData.minY)}
                </text>
                <text
                  x={plotData.mL}
                  y={plotData.H - 12}
                  textAnchor="start"
                  fontSize="8.5"
                  fill="#64748b"
                  className="font-mono-num"
                >
                  {activeAxis.fmtX(plotData.minX)}
                </text>
                <text
                  x={plotData.mL + plotData.plotW}
                  y={plotData.H - 12}
                  textAnchor="end"
                  fontSize="8.5"
                  fill="#64748b"
                  className="font-mono-num"
                >
                  {activeAxis.fmtX(plotData.maxX)}
                </text>

                {/* Axis Titles */}
                <text
                  x={plotData.mL + plotData.plotW / 2}
                  y={plotData.H - 2}
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="600"
                  fill="#475569"
                >
                  {activeAxis.xLabel}
                </text>
                <text
                  x={10}
                  y={plotData.mT + plotData.plotH / 2}
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="600"
                  fill="#475569"
                  transform={`rotate(-90 10 ${plotData.mT + plotData.plotH / 2})`}
                >
                  {activeAxis.yLabel}
                </text>

                {/* Pareto Frontier Polyline */}
                {plotData.frontierLine && (
                  <polyline
                    points={plotData.frontierLine}
                    fill="none"
                    stroke="#10b981"
                    strokeWidth={1.25}
                    strokeDasharray="3 2"
                    opacity={0.65}
                  />
                )}

                {/* Dominated points first, then Pareto optimal on top */}
                {plotData.pts
                  .filter((p) => !p.c.isParetoOptimal)
                  .map(({ c, sx, sy }) => {
                    const isSel = c.id === selectedCandidate.id;
                    return (
                      <g
                        key={c.id}
                        onClick={() => setSelectedCandidateId(c.id)}
                        className="cursor-pointer"
                      >
                        {isSel && (
                          <circle
                            cx={sx}
                            cy={sy}
                            r={8}
                            fill="#6366f1"
                            fillOpacity={0.22}
                            stroke="#4f46e5"
                            strokeWidth={1.5}
                          />
                        )}
                        <circle
                          cx={sx}
                          cy={sy}
                          r={isSel ? 4.8 : 3.6}
                          fill="#94a3b8"
                          stroke="#ffffff"
                          strokeWidth={1}
                        >
                          <title>{`${c.title} | FAR ${c.far} | Env ${c.environmentalScore} | RLV ${currency}${c.rlvM}M`}</title>
                        </circle>
                      </g>
                    );
                  })}

                {plotData.pts
                  .filter((p) => p.c.isParetoOptimal)
                  .map(({ c, sx, sy }) => {
                    const isSel = c.id === selectedCandidate.id;
                    return (
                      <g
                        key={c.id}
                        onClick={() => setSelectedCandidateId(c.id)}
                        className="cursor-pointer"
                      >
                        {isSel && (
                          <circle
                            cx={sx}
                            cy={sy}
                            r={9}
                            fill="#10b981"
                            fillOpacity={0.25}
                            stroke="#059669"
                            strokeWidth={1.5}
                          />
                        )}
                        <circle
                          cx={sx}
                          cy={sy}
                          r={isSel ? 5.5 : 4.5}
                          fill="#10b981"
                          stroke="#ffffff"
                          strokeWidth={1.3}
                        >
                          <title>{`★ PARETO: ${c.title} | FAR ${c.far} | Env ${c.environmentalScore} | RLV ${currency}${c.rlvM}M`}</title>
                        </circle>
                      </g>
                    );
                  })}
              </svg>

              <div className="mt-1 flex items-center justify-between px-1 text-[10px] text-slate-500">
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    Pareto Optimal
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-2 w-2 rounded-full bg-slate-400" />
                    Dominated
                  </span>
                </div>
                <span>Click any dot to inspect</span>
              </div>
            </div>

            {/* Selected Candidate Preview Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-slate-900">
                      {selectedCandidate.title}
                    </span>
                    {selectedCandidate.isParetoOptimal && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800">
                        <CheckCircle2 className="h-2.5 w-2.5" /> Pareto
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    {selectedCandidate.summary}
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-slate-800">
                  {selectedCandidate.complianceScore}% OK
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-50 p-2 text-center font-mono-num text-[10px]">
                <div>
                  <div className="text-[9px] text-slate-500">FAR / Units</div>
                  <div className="font-bold text-slate-900">
                    {selectedCandidate.far.toFixed(2)} · {selectedCandidate.totalUnits}u
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">Env / Wind</div>
                  <div className="font-bold text-emerald-700">
                    {selectedCandidate.environmentalScore} · {selectedCandidate.windFar.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">PoC / RLV</div>
                  <div className="font-bold text-indigo-700">
                    {selectedCandidate.profitOnCostPct}% · {currency}
                    {selectedCandidate.rlvM}M
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between font-mono-num text-[10px] text-slate-500">
                <span>GFA {fmtArea(selectedCandidate.totalGfaSqm, unitSystem)}</span>
                <span>H {fmtLen(selectedCandidate.maxHeightM, unitSystem)}</span>
                <span>SBDG Perm {selectedCandidate.sbdgPermeabilityPct}%</span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => {
                    replaceBuildings(selectedCandidate.buildings, selectedCandidate.title);
                    showToast(`Applied ${selectedCandidate.title}`);
                  }}
                  className="rounded-lg border border-slate-200 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Apply Here
                </button>
                <button
                  onClick={() =>
                    createScenarioFromOption(selectedCandidate, selectedCandidate.title)
                  }
                  className="rounded-lg bg-emerald-600 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                >
                  + Save as Scenario
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Instant 6-Option Parametric Gallery */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-800">Instant 6-Option Gallery</span>
          <button
            onClick={handleGenerateGallery}
            className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
          >
            Generate 6 Options
          </button>
        </div>

        {galleryOptions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-3.5 text-center text-xs text-slate-500">
            Click <strong>Generate 6 Options</strong> to synthesize Courtyard, Solar Slabs,
            Podium+Towers, Urban L-Blocks, Point Towers, and Stepped Terraces tailored to your exact
            site polygon.
          </div>
        ) : (
          <div className="space-y-2">
            {galleryOptions.map((opt) => {
              const optKpi = computeScenarioKPIs(
                site,
                opt.buildings,
                scenario.requirements,
                scenario.unitMix,
                scenario.financialAssumptions
              );
              return (
                <div
                  key={opt.id}
                  className="rounded-xl border border-slate-200 bg-white p-2.5 transition hover:border-emerald-300"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{opt.title}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">{opt.summary}</div>
                    </div>
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-slate-700">
                      FAR {optKpi.far.toFixed(2)}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-3 font-mono-num text-[11px] text-slate-600">
                    <span>{fmtArea(optKpi.totalGfaSqm, unitSystem)}</span>
                    <span>{optKpi.totalUnits} u</span>
                    <span>{fmtLen(optKpi.maxBuildingHeightM, unitSystem, 0)}</span>
                    <span
                      className={
                        optKpi.sbdg.overallPassed
                          ? 'font-semibold text-emerald-700'
                          : 'text-amber-700'
                      }
                    >
                      SBDG {optKpi.sbdg.overallPassed ? 'OK' : 'Chk'}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => {
                        replaceBuildings(opt.buildings, opt.title);
                        showToast(`Applied ${opt.title}`);
                      }}
                      className="rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Apply Here
                    </button>
                    <button
                      onClick={() => createScenarioFromOption(opt, opt.title)}
                      className="rounded-lg bg-emerald-600 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                    >
                      + New Scenario
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
