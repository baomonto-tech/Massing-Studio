import React, { useMemo } from 'react';
import {
  Compass,
  Eye,
  Layers,
  Pause,
  Play,
  Plus,
  Scissors,
  Sun,
  Trash2,
  Wind,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { getSunDirection } from '../../engine/daylight';
import { compassLabelFromDeg } from '../../engine/wind';
import { evaluateViewCorridors } from '../../engine/carbon';
import type { Scenario, ScenarioKPIs } from '../../types/studio';
import { fmtLen } from './KpiMlpTab';

const MONTHS = [
  { m: 1, name: 'Jan', days: 31 },
  { m: 2, name: 'Feb', days: 28 },
  { m: 3, name: 'Mar', days: 31 },
  { m: 4, name: 'Apr', days: 30 },
  { m: 5, name: 'May', days: 31 },
  { m: 6, name: 'Jun', days: 30 },
  { m: 7, name: 'Jul', days: 31 },
  { m: 8, name: 'Aug', days: 31 },
  { m: 9, name: 'Sep', days: 30 },
  { m: 10, name: 'Oct', days: 31 },
  { m: 11, name: 'Nov', days: 30 },
  { m: 12, name: 'Dec', days: 31 },
];

function fmtHour(h: number): string {
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return `${String(whole).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

interface EnvironmentTabProps {
  scenario: Scenario;
  kpis: ScenarioKPIs;
}

export const EnvironmentTab: React.FC<EnvironmentTabProps> = ({ scenario, kpis }) => {
  const site = useStudioStore((s) => s.site);
  const sun = useStudioStore((s) => s.sun);
  const windMode = useStudioStore((s) => s.windMode);
  const sectionCut = useStudioStore((s) => s.sectionCut);
  const layers = useStudioStore((s) => s.layers);
  const colorMode = useStudioStore((s) => s.colorMode);
  const unitSystem = useStudioStore((s) => s.unitSystem);

  const updateSun = useStudioStore((s) => s.updateSun);
  const setWindMode = useStudioStore((s) => s.setWindMode);
  const updateSectionCut = useStudioStore((s) => s.updateSectionCut);
  const updateLayers = useStudioStore((s) => s.updateLayers);
  const setColorMode = useStudioStore((s) => s.setColorMode);
  const setInspectorTab = useStudioStore((s) => s.setInspectorTab);
  const runDaylightAnalysis = useStudioStore((s) => s.runDaylightAnalysis);
  const runWindAnalysis = useStudioStore((s) => s.runWindAnalysis);
  const addViewCorridor = useStudioStore((s) => s.addViewCorridor);
  const updateViewCorridor = useStudioStore((s) => s.updateViewCorridor);
  const deleteViewCorridor = useStudioStore((s) => s.deleteViewCorridor);

  const viewCorridors = scenario.viewCorridors ?? [];
  const corridorEval = useMemo(
    () => evaluateViewCorridors(scenario.buildings, viewCorridors),
    [scenario.buildings, viewCorridors]
  );

  const sunInfo = useMemo(
    () => getSunDirection(site.center, sun.month, sun.day, sun.hour, site.timezoneOffsetHours),
    [site.center, site.timezoneOffsetHours, sun.month, sun.day, sun.hour]
  );

  const monthMeta = MONTHS.find((x) => x.m === sun.month) || MONTHS[5];

  const sectionMin = sectionCut.axis === 'y' ? 0 : -90;
  const sectionMax =
    sectionCut.axis === 'y' ? Math.max(100, Math.ceil(kpis.maxBuildingHeightM + 10)) : 90;

  return (
    <div className="space-y-4">
      {/* 1. Sun & Shadow Study + Full Month/Day Calendar + Solar Path Arc */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Sun className="h-3.5 w-3.5 text-amber-500" />
            <span>Heliodon & Shadow Study</span>
          </div>
          <button
            onClick={() => updateSun({ playing: !sun.playing })}
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
              sun.playing
                ? 'border-amber-400 bg-amber-50 text-amber-900'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {sun.playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {sun.playing ? 'Pause' : 'Animate'}
          </button>
        </div>

        {/* Solstice / Equinox Presets */}
        <div className="grid grid-cols-4 gap-1">
          {[
            { label: 'Winter', m: 12, d: 21 },
            { label: 'Spring', m: 3, d: 21 },
            { label: 'Summer', m: 6, d: 21 },
            { label: 'Autumn', m: 9, d: 22 },
          ].map((p) => (
            <button
              key={p.label}
              onClick={() => updateSun({ month: p.m, day: p.d })}
              className={`rounded-lg border py-1 text-[10px] font-medium ${
                sun.month === p.m && sun.day === p.d
                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Full Month / Day Calendar Selector */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] font-medium text-slate-500">Month</label>
            <select
              value={sun.month}
              onChange={(e) => {
                const m = Number(e.target.value);
                const maxD = MONTHS.find((x) => x.m === m)?.days ?? 30;
                updateSun({ month: m, day: Math.min(sun.day, maxD) });
              }}
              className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
            >
              {MONTHS.map((m) => (
                <option key={m.m} value={m.m}>
                  {m.name} ({String(m.m).padStart(2, '0')})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-medium text-slate-500">
              Day (1–{monthMeta.days})
            </label>
            <input
              type="number"
              min={1}
              max={monthMeta.days}
              value={sun.day}
              onChange={(e) => {
                const d = Math.max(1, Math.min(monthMeta.days, Number(e.target.value) || 1));
                updateSun({ day: d });
              }}
              className="mt-0.5 w-full rounded-md border border-slate-200 px-2 py-1 font-mono-num text-xs text-slate-900"
            />
          </div>
        </div>

        {/* Solar Time Slider + 09/12/15/18h Quick Presets */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="text-slate-600">
              Local Solar Time (UTC{site.timezoneOffsetHours >= 0 ? '+' : ''}
              {site.timezoneOffsetHours})
            </span>
            <span className="font-mono-num font-semibold text-slate-900">
              {fmtHour(sun.hour)}
            </span>
          </div>
          <input
            type="range"
            min={5.5}
            max={20}
            step={0.25}
            value={sun.hour}
            onChange={(e) => updateSun({ hour: parseFloat(e.target.value) })}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-amber-500"
          />
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {[9, 12, 15, 18].map((hr) => (
              <button
                key={hr}
                onClick={() => updateSun({ hour: hr })}
                className={`rounded-md border py-0.5 font-mono-num text-[10px] font-semibold ${
                  Math.abs(sun.hour - hr) < 0.2
                    ? 'border-amber-500 bg-amber-50 text-amber-900'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {String(hr).padStart(2, '0')}:00
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-between font-mono-num text-[10px] text-slate-500">
            <span>Alt: {sunInfo.altitudeDeg.toFixed(1)}°</span>
            <span>Az: {sunInfo.azimuthDeg.toFixed(0)}°</span>
            <span>{sunInfo.isDaytime ? 'Daylight' : 'Below Horizon'}</span>
          </div>
        </div>

        <div className="space-y-1.5 border-t border-slate-100 pt-2">
          <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
            <span>Real-Time 3D Cast Shadows</span>
            <input
              type="checkbox"
              checked={sun.showShadows}
              onChange={(e) => updateSun({ showShadows: e.target.checked })}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
            <span>Show 3D Solar Path Arc (Heliodon)</span>
            <input
              type="checkbox"
              checked={sun.showSolarArc}
              onChange={(e) => updateSun({ showSolarArc: e.target.checked })}
              className="h-4 w-4 accent-amber-500"
            />
          </label>
        </div>
      </div>

      {/* 2. Daylight (Sun-Hours, Time Window, Histograms & BRE VSC / APP-130 VDF%) */}
      <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
        <div className="text-xs font-bold text-amber-950">
          Daylight: Direct Sun, SVF, VDF% &amp; BRE VSC%
        </div>
        <p className="text-[11px] leading-snug text-slate-600">
          Ray-casts solar hours across your chosen time range, hemispherical SVF, CIE VDF% (≥8% / ≥4%), and BRE 209 VSC% (≥27%).
        </p>

        {/* Custom Time Range Start–End (00:00–24:00) */}
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-amber-200/70 bg-white px-2.5 py-1.5 text-[11px]">
          <label className="flex items-center justify-between gap-1">
            <span className="text-slate-500">From</span>
            <input
              type="number"
              min={0}
              max={23}
              step={1}
              value={sun.sunStartHour ?? 6}
              onChange={(e) =>
                updateSun({ sunStartHour: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })
              }
              className="w-12 rounded border border-slate-200 px-1 py-0.5 text-center font-mono-num"
            />
          </label>
          <label className="flex items-center justify-between gap-1">
            <span className="text-slate-500">To</span>
            <input
              type="number"
              min={1}
              max={24}
              step={1}
              value={sun.sunEndHour ?? 18}
              onChange={(e) =>
                updateSun({ sunEndHour: Math.max(1, Math.min(24, Number(e.target.value) || 18)) })
              }
              className="w-12 rounded border border-slate-200 px-1 py-0.5 text-center font-mono-num"
            />
          </label>
        </div>

        <button
          onClick={runDaylightAnalysis}
          className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-slate-950 shadow-xs transition hover:bg-amber-400"
        >
          Compute Daylight &amp; VSC ({String(sun.sunStartHour ?? 6).padStart(2, '0')}–
          {String(sun.sunEndHour ?? 18).padStart(2, '0')}h)
        </button>

        {scenario.daylight && (
          <div className="space-y-2.5 pt-1">
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg border border-amber-200/70 bg-white p-2">
                <div className="text-[9.5px] text-slate-500">Avg Sun</div>
                <div className="font-mono-num text-sm font-bold text-amber-700">
                  {scenario.daylight.avgCourtyardSunHours}h
                </div>
              </div>
              <div className="rounded-lg border border-amber-200/70 bg-white p-2">
                <div className="text-[9.5px] text-slate-500">Avg SVF</div>
                <div className="font-mono-num text-sm font-bold text-sky-700">
                  {Math.round(scenario.daylight.avgCourtyardSvf * 100)}%
                </div>
              </div>
              <div className="rounded-lg border border-amber-200/70 bg-white p-2">
                <div className="text-[9.5px] text-slate-500">Mean VDF</div>
                <div className="font-mono-num text-sm font-bold text-emerald-700">
                  {scenario.daylight.avgVdfPct.toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg border border-emerald-200 bg-white px-1.5 py-1.5">
                <div className="text-[9px] text-slate-500">≥8% VDF (Hab.)</div>
                <div className="font-mono-num text-xs font-bold text-emerald-700">
                  {scenario.daylight.pctFacadesMeeting8Vdf}%
                </div>
              </div>
              <div className="rounded-lg border border-sky-200 bg-white px-1.5 py-1.5">
                <div className="text-[9px] text-slate-500">≥4% VDF (Kit.)</div>
                <div className="font-mono-num text-xs font-bold text-sky-700">
                  {scenario.daylight.pctFacadesMeeting4Vdf}%
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-white px-1.5 py-1.5">
                <div className="text-[9px] text-slate-500">BRE VSC (≥27%)</div>
                <div className="font-mono-num text-xs font-bold text-amber-700">
                  {(scenario.daylight.avgVscPct ?? 0).toFixed(1)}% ·{' '}
                  {scenario.daylight.pctFacadesMeeting27Vsc ?? 0}%
                </div>
              </div>
            </div>

            {/* Facade Distribution Histograms (Hektar Direct Sun Hours & VSC) */}
            {scenario.daylight.sunFacadeHistogram && (
              <div className="rounded-lg border border-slate-200 bg-white p-2">
                <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold text-slate-600">
                  <span>Facade Sun Distribution [h]</span>
                  <button
                    onClick={() => setColorMode(colorMode === 'daylight' ? 'program' : 'daylight')}
                    className="text-amber-700 hover:underline"
                  >
                    {colorMode === 'daylight' ? 'Reset Color' : 'Shade 3D Sun'}
                  </button>
                </div>
                <div className="flex h-12 items-end gap-0.5">
                  {scenario.daylight.sunFacadeHistogram.slice(0, 12).map((b) => (
                    <div
                      key={b.binLabel}
                      className="flex flex-1 flex-col items-center"
                      title={`${b.binLabel}: ${b.pct}% · ${b.areaSqm.toLocaleString()} m²`}
                    >
                      <div
                        className="w-full rounded-t bg-amber-400"
                        style={{ height: `${Math.max(3, Math.min(40, b.pct * 1.1))}px` }}
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-1 flex justify-between font-mono-num text-[9px] text-slate-400">
                  <span>0h</span>
                  <span>6h</span>
                  <span>11h+</span>
                </div>
              </div>
            )}

            {scenario.daylight.vscFacadeHistogram && (
              <div className="rounded-lg border border-slate-200 bg-white p-2">
                <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold text-slate-600">
                  <span>BRE VSC Facade Distribution [%]</span>
                  <button
                    onClick={() => setColorMode(colorMode === 'vsc' ? 'program' : 'vsc')}
                    className="text-sky-700 hover:underline"
                  >
                    {colorMode === 'vsc' ? 'Reset Color' : 'Shade 3D VSC'}
                  </button>
                </div>
                <div className="grid grid-cols-5 gap-1 text-center">
                  {scenario.daylight.vscFacadeHistogram.map((b) => (
                    <div
                      key={b.binLabel}
                      className="rounded bg-slate-50 px-1 py-1 text-[9.5px]"
                      title={`${b.binLabel}: ${b.areaSqm.toLocaleString()} m²`}
                    >
                      <div className="font-mono-num font-bold text-sky-900">{b.pct}%</div>
                      <div className="text-[8.5px] text-slate-400">{b.binLabel}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Threshold Filters */}
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10.5px]">
              <label className="flex items-center justify-between gap-1">
                <span className="text-slate-500">Min Sun [h]</span>
                <input
                  type="number"
                  min={0}
                  max={12}
                  step={0.5}
                  value={sun.filterSunRange?.[0] ?? 0}
                  onChange={(e) =>
                    updateSun({
                      filterSunRange: [
                        Math.max(0, Number(e.target.value) || 0),
                        sun.filterSunRange?.[1] ?? 24,
                      ],
                    })
                  }
                  className="w-11 rounded border border-slate-200 px-1 py-0.5 text-center font-mono-num"
                />
              </label>
              <label className="flex items-center justify-between gap-1">
                <span className="text-slate-500">Min VSC [%]</span>
                <input
                  type="number"
                  min={0}
                  max={40}
                  step={1}
                  value={sun.filterVscRange?.[0] ?? 0}
                  onChange={(e) =>
                    updateSun({
                      filterVscRange: [
                        Math.max(0, Number(e.target.value) || 0),
                        sun.filterVscRange?.[1] ?? 100,
                      ],
                    })
                  }
                  className="w-11 rounded border border-slate-200 px-1 py-0.5 text-center font-mono-num"
                />
              </label>
            </div>

            <div className="flex items-center justify-between font-mono-num text-[10px] text-slate-600">
              <span>Courtyard ≥2h: {scenario.daylight.pctMeeting2h}% · ≥4h: {scenario.daylight.pctMeeting4h}%</span>
              <button
                onClick={() => {
                  updateSun({ showHeatmap: false, filterSunRange: undefined, filterVscRange: undefined });
                  if (colorMode === 'daylight' || colorMode === 'vsc' || colorMode === 'vdf') {
                    setColorMode('program');
                  }
                }}
                className="font-sans font-semibold text-rose-600 hover:underline"
              >
                Reset View
              </button>
            </div>
          </div>
        )}

        {/* Heatmap Toggle + Metric Switcher */}
        <div className="space-y-2 border-t border-amber-200/70 pt-2">
          <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
            <span className="font-medium">Show Ground Analysis Heatmap</span>
            <input
              type="checkbox"
              checked={sun.showHeatmap}
              onChange={(e) => updateSun({ showHeatmap: e.target.checked })}
              className="h-4 w-4 accent-amber-500"
            />
          </label>

          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'sun-hours', label: 'Sun Hours' },
                { id: 'svf', label: 'SVF %' },
                { id: 'wind', label: 'Wind VR' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => updateSun({ heatmapMetric: m.id, showHeatmap: true })}
                className={`rounded-md border py-1 text-[10px] font-semibold transition ${
                  sun.heatmapMetric === m.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3. AVA Wind Ventilation */}
      <div className="space-y-2.5 rounded-xl border border-sky-200 bg-sky-50/40 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-sky-950">
            <Wind className="h-3.5 w-3.5 text-sky-600" />
            <span>AVA Wind Ventilation</span>
          </div>
          <span className="flex items-center gap-1 font-mono-num text-[10px] text-sky-800">
            <Compass className="h-3 w-3" />
            {windMode === 'summer'
              ? `${compassLabelFromDeg(site.summerWindDeg)} ${site.summerWindDeg}°`
              : `${compassLabelFromDeg(site.prevailingWindDeg)} ${site.prevailingWindDeg}°`}
          </span>
        </div>

        {/* Annual Prevailing vs Summer Weak-Wind Switcher */}
        <div className="grid grid-cols-2 gap-1">
          <button
            onClick={() => setWindMode('annual')}
            className={`rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              windMode === 'annual'
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Annual ({compassLabelFromDeg(site.prevailingWindDeg)})
          </button>
          <button
            onClick={() => setWindMode('summer')}
            className={`rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              windMode === 'summer'
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Summer ({compassLabelFromDeg(site.summerWindDeg)})
          </button>
        </div>

        <button
          onClick={() => runWindAnalysis(windMode)}
          className="w-full rounded-lg bg-sky-600 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-700"
        >
          Compute AVA Wind & Streamlines
        </button>

        {scenario.wind && (
          <div className="space-y-2.5 pt-1">
            {/* Frontal Area Ratio Badge + Key Wind Metrics */}
            <div className="flex items-center justify-between rounded-lg border border-sky-200 bg-white px-2.5 py-2">
              <div>
                <div className="text-[10px] text-slate-500">Frontal Area Ratio (FAR_θ)</div>
                <div className="font-mono-num text-base font-bold text-slate-900">
                  {scenario.wind.frontalAreaRatio.toFixed(2)}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${
                  scenario.wind.frontalAreaStatus === 'good'
                    ? 'bg-emerald-100 text-emerald-800'
                    : scenario.wind.frontalAreaStatus === 'moderate'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-rose-100 text-rose-700'
                }`}
              >
                {scenario.wind.frontalAreaStatus === 'good'
                  ? 'Good'
                  : scenario.wind.frontalAreaStatus === 'moderate'
                    ? 'Moderate'
                    : 'Wall Effect'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg border border-sky-200/70 bg-white p-1.5">
                <div className="text-[9.5px] text-slate-500">Podium Perm</div>
                <div className="font-mono-num text-xs font-bold text-sky-800">
                  {scenario.wind.podiumPermeabilityPct}%
                </div>
              </div>
              <div className="rounded-lg border border-sky-200/70 bg-white p-1.5">
                <div className="text-[9.5px] text-slate-500">Breezeway</div>
                <div className="font-mono-num text-xs font-bold text-slate-900">
                  {fmtLen(scenario.wind.breezewayClearWidthM, unitSystem, 1)}
                </div>
              </div>
              <div className="rounded-lg border border-sky-200/70 bg-white p-1.5">
                <div className="text-[9.5px] text-slate-500">Avg VR</div>
                <div className="font-mono-num text-xs font-bold text-emerald-700">
                  {scenario.wind.avgPedestrianVr.toFixed(2)}
                </div>
              </div>
            </div>

            {/* Compact SVG 8-Direction Wind Rose FAR_theta Polar Chart */}
            <WindRosePolarChart
              directionalFar={scenario.wind.directionalFar}
              activeDeg={scenario.wind.windDirectionDeg}
            />
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between border-t border-sky-200/70 pt-2 text-xs text-slate-700">
          <span className="font-medium">Show 3D Wind Streamlines</span>
          <input
            type="checkbox"
            checked={layers.windStreamlines}
            onChange={(e) => updateLayers({ windStreamlines: e.target.checked })}
            className="h-4 w-4 accent-sky-600"
          />
        </label>
      </div>

      {/* 4. 3D Section Cut Controls */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Scissors className="h-3.5 w-3.5 text-indigo-600" />
            <span>3D Section Cut (Shortcut: X)</span>
          </div>
          <input
            type="checkbox"
            checked={sectionCut.enabled}
            onChange={(e) => updateSectionCut({ enabled: e.target.checked })}
            className="h-4 w-4 accent-indigo-600"
          />
        </div>

        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'y', label: 'Horizontal Y' },
              { id: 'x', label: 'Cross X' },
              { id: 'z', label: 'Cross Z' },
            ] as const
          ).map((ax) => (
            <button
              key={ax.id}
              onClick={() =>
                updateSectionCut({
                  axis: ax.id,
                  position: ax.id === 'y' ? Math.max(0, Math.min(40, sectionCut.position)) : 0,
                  enabled: true,
                })
              }
              className={`rounded-lg border py-1 text-[10px] font-semibold transition ${
                sectionCut.axis === ax.id
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {ax.label}
            </button>
          ))}
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="text-slate-600">Slice Position</span>
            <span className="font-mono-num font-semibold text-slate-900">
              {fmtLen(sectionCut.position, unitSystem)}
            </span>
          </div>
          <input
            type="range"
            min={sectionMin}
            max={sectionMax}
            step={0.5}
            value={Math.max(sectionMin, Math.min(sectionMax, sectionCut.position))}
            onChange={(e) =>
              updateSectionCut({ position: parseFloat(e.target.value), enabled: true })
            }
            className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-indigo-600"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
          <span>Invert Cut Side</span>
          <input
            type="checkbox"
            checked={sectionCut.invert}
            onChange={(e) => updateSectionCut({ invert: e.target.checked })}
            className="h-4 w-4 accent-indigo-600"
          />
        </label>
      </div>

      {/* 5. Environmental Overlays (Full Scene & HK GIS Layers live in the Layers tab) */}
      <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-1 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Layers className="h-3.5 w-3.5 text-sky-600" />
            <span>Environmental Overlays</span>
          </div>
          <button
            onClick={() => setInspectorTab('layers')}
            className="text-[10.5px] font-semibold text-emerald-700 hover:underline"
          >
            All GIS &amp; Scene Layers →
          </button>
        </div>
        {(
          [
            { key: 'windStreamlines', label: '3D Wind Streamlines' },
            { key: 'floodRisk', label: 'Stormwater / Flood Risk Overlay' },
            { key: 'noiseBuffer', label: 'Road Traffic Noise Buffers' },
            { key: 'statutoryEnvelope3d', label: '3D Max-Height Setback Envelope' },
            { key: 'viewCorridors3d', label: '3D View-Corridor Sightlines' },
          ] as const
        ).map((item) => (
          <label
            key={item.key}
            className="flex cursor-pointer items-center justify-between py-0.5 text-xs text-slate-700"
          >
            <span>{item.label}</span>
            <input
              type="checkbox"
              checked={Boolean(layers[item.key])}
              onChange={(e) => updateLayers({ [item.key]: e.target.checked })}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>
        ))}
      </div>

      {/* 6. View-Corridor & Ridgeline Sightline Planes */}
      <div className="space-y-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950">
            <Eye className="h-3.5 w-3.5 text-indigo-600" />
            <span>View-Corridor Sightlines ({viewCorridors.length})</span>
          </div>
          <button
            onClick={() => addViewCorridor()}
            className="flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-3 w-3" /> Add
          </button>
        </div>

        {viewCorridors.length === 0 ? (
          <div className="text-[11px] text-slate-500">
            Add a harbour or ridgeline vantage corridor to test height-plane piercing live in 3D.
          </div>
        ) : (
          <div className="space-y-2">
            {viewCorridors.map((vc) => {
              const check = corridorEval.results.find((r) => r.corridorId === vc.id);
              const passed = check?.passed ?? true;
              return (
                <div
                  key={vc.id}
                  className="space-y-1.5 rounded-lg border border-indigo-200/80 bg-white p-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <input
                      value={vc.name}
                      onChange={(e) => updateViewCorridor(vc.id, { name: e.target.value })}
                      className="min-w-0 flex-1 truncate font-semibold text-slate-800 focus:outline-none"
                    />
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${
                        !vc.enabled
                          ? 'bg-slate-100 text-slate-500'
                          : passed
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {!vc.enabled ? 'OFF' : passed ? 'CLEAR' : `PIERCED +${check?.maxExceedanceM}m`}
                    </span>
                    <button
                      onClick={() => deleteViewCorridor(vc.id)}
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-slate-500">Max Pitch: {vc.maxAngleDeg}°</span>
                    <input
                      type="range"
                      min={5}
                      max={45}
                      step={1}
                      value={vc.maxAngleDeg}
                      onChange={(e) =>
                        updateViewCorridor(vc.id, { maxAngleDeg: Number(e.target.value) })
                      }
                      className="h-1.5 w-28 accent-indigo-600"
                    />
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

/* ============================================================================
 * 8-DIRECTION WIND ROSE FAR_THETA POLAR CHART
 * ========================================================================== */
const WindRosePolarChart: React.FC<{
  directionalFar: Array<{ angleDeg: number; label: string; far: number }>;
  activeDeg: number;
}> = ({ directionalFar, activeDeg }) => {
  const cx = 100;
  const cy = 92;
  const maxR = 66;
  const maxScale = Math.max(0.8, ...directionalFar.map((d) => d.far));

  const toXY = (deg: number, r: number): [number, number] => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
  };

  const polyPoints = directionalFar
    .map((d) => {
      const r = (Math.min(maxScale, d.far) / maxScale) * maxR;
      const [x, y] = toXY(d.angleDeg, r);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const rGood = (0.35 / maxScale) * maxR;
  const rWall = (0.55 / maxScale) * maxR;
  const [actX, actY] = toXY(activeDeg, maxR + 4);

  return (
    <div className="rounded-lg border border-sky-200/80 bg-white p-2">
      <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-slate-600">
        <span>8-Direction Wind Rose (FAR_θ)</span>
        <span className="font-mono-num text-[9px] text-slate-400">
          Rings: 0.35 / 0.55
        </span>
      </div>
      <svg viewBox="0 0 200 184" className="mx-auto h-40 w-44 select-none">
        {/* Outer guide ring */}
        <circle cx={cx} cy={cy} r={maxR} fill="#f8fafc" stroke="#e2e8f0" strokeWidth={1} />
        {/* Good threshold 0.35 */}
        <circle
          cx={cx}
          cy={cy}
          r={rGood}
          fill="none"
          stroke="#10b981"
          strokeWidth={0.9}
          strokeDasharray="2 2"
        />
        {/* Wall-effect threshold 0.55 */}
        <circle
          cx={cx}
          cy={cy}
          r={rWall}
          fill="none"
          stroke="#f43f5e"
          strokeWidth={0.9}
          strokeDasharray="2 2"
        />

        {/* Spokes & Labels */}
        {directionalFar.map((d) => {
          const [ex, ey] = toXY(d.angleDeg, maxR);
          const [lx, ly] = toXY(d.angleDeg, maxR + 14);
          return (
            <g key={d.label}>
              <line x1={cx} y1={cy} x2={ex} y2={ey} stroke="#e2e8f0" strokeWidth={0.8} />
              <text
                x={lx}
                y={ly + 3}
                textAnchor="middle"
                fontSize="8.5"
                fontWeight="600"
                fill="#475569"
              >
                {d.label}
              </text>
            </g>
          );
        })}

        {/* Active Wind Axis Highlight */}
        <line
          x1={cx}
          y1={cy}
          x2={actX}
          y2={actY}
          stroke="#0284c7"
          strokeWidth={1.6}
          strokeDasharray="3 2"
        />

        {/* FAR_theta Polygon */}
        {polyPoints && (
          <polygon
            points={polyPoints}
            fill="#0ea5e9"
            fillOpacity={0.28}
            stroke="#0284c7"
            strokeWidth={1.8}
          />
        )}

        {/* Vertices with tooltips */}
        {directionalFar.map((d) => {
          const r = (Math.min(maxScale, d.far) / maxScale) * maxR;
          const [px, py] = toXY(d.angleDeg, r);
          const color = d.far <= 0.35 ? '#10b981' : d.far <= 0.55 ? '#f59e0b' : '#f43f5e';
          return (
            <circle key={d.label} cx={px} cy={py} r={3} fill={color} stroke="#fff" strokeWidth={0.8}>
              <title>{`${d.label} (${d.angleDeg}°): FAR_θ = ${d.far.toFixed(2)}`}</title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
};
