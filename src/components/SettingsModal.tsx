import React, { useState } from 'react';
import {
  RotateCcw,
  Scale,
  Settings,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type {
  BuildingUse,
  JurisdictionPreset,
  LLMConfig,
  ProjectRequirements,
  Scenario,
  SiteDefinition,
} from '../types/studio';

const JURISDICTION_PRESETS: Array<{
  id: JurisdictionPreset;
  label: string;
  subtitle: string;
  patch: Partial<ProjectRequirements>;
}> = [
  {
    id: 'hk-bpr',
    label: 'HK B(P)R + SBDG',
    subtitle: 'Cap. 123F 1st Schedule · APP-151/152 · HKPSG',
    patch: {
      jurisdiction: 'hk-bpr',
      maxPodiumCoveragePct: 85,
      maxTowerCoveragePct: 40,
      minGreenPct: 20,
      minPrimaryGreenPct: 10,
      includeGfaConcessions: true,
    },
  },
  {
    id: 'sg-ura',
    label: 'Singapore URA',
    subtitle: 'LUSH Greenery · Sky Terrace · GPR',
    patch: {
      jurisdiction: 'sg-ura',
      maxPodiumCoveragePct: 55,
      maxTowerCoveragePct: 40,
      minGreenPct: 35,
      minPrimaryGreenPct: 15,
      includeGfaConcessions: true,
    },
  },
  {
    id: 'uk-bre',
    label: 'UK BRE',
    subtitle: 'BRE 209 Daylight & Sunlight · Mid-Rise',
    patch: {
      jurisdiction: 'uk-bre',
      maxPodiumCoveragePct: 65,
      maxTowerCoveragePct: 45,
      minGreenPct: 25,
      minPrimaryGreenPct: 12,
      includeGfaConcessions: false,
    },
  },
  {
    id: 'generic',
    label: 'Generic',
    subtitle: 'Standard international FAR & coverage',
    patch: {
      jurisdiction: 'generic',
      maxPodiumCoveragePct: 65,
      maxTowerCoveragePct: 45,
      minGreenPct: 25,
      minPrimaryGreenPct: 12,
      includeGfaConcessions: false,
    },
  },
];

export const SettingsModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);
  const programStyles = useStudioStore((s) => s.programStyles);
  const photorealConfig = useStudioStore((s) => s.photorealConfig);

  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const updateLLMConfig = useStudioStore((s) => s.updateLLMConfig);
  const updatePhotorealConfig = useStudioStore((s) => s.updatePhotorealConfig);
  const updateRequirements = useStudioStore((s) => s.updateRequirements);
  const updateUnitMix = useStudioStore((s) => s.updateUnitMix);
  const updateProgramStyle = useStudioStore((s) => s.updateProgramStyle);
  const importProjectJSON = useStudioStore((s) => s.importProjectJSON);
  const resetWorkspace = useStudioStore((s) => s.resetWorkspace);
  const showToast = useStudioStore((s) => s.showToast);

  const [confirmReset, setConfirmReset] = useState(false);

  if (activeModal !== 'settings') return null;

  const activeScenario = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];
  const currentJurisdiction = activeScenario?.requirements.jurisdiction ?? 'hk-bpr';

  const handleImportProject = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)) as {
          site?: SiteDefinition;
          scenarios?: Scenario[];
        };
        if (data.site && Array.isArray(data.scenarios) && data.scenarios.length > 0) {
          importProjectJSON(data.site, data.scenarios);
        } else {
          showToast('Invalid Massing Studio project file');
        }
      } catch {
        showToast('Could not parse JSON file');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings className="h-4.5 w-4.5 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">
              Jurisdiction, AI Engine & Workspace Settings
            </h2>
          </div>
          <button
            onClick={() => {
              setConfirmReset(false);
              setActiveModal(null);
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Jurisdiction Preset Switcher */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <Scale className="h-3.5 w-3.5 text-indigo-600" />
              <span>Planning Jurisdiction Preset</span>
            </div>
            <p className="text-[11px] text-slate-500">
              Applies statutory coverage, greenery, and GFA concession rules to the active scenario.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {JURISDICTION_PRESETS.map((jp) => {
                const active = currentJurisdiction === jp.id;
                return (
                  <button
                    key={jp.id}
                    onClick={() => {
                      updateRequirements(jp.patch);
                      showToast(`Switched jurisdiction preset to ${jp.label}`);
                    }}
                    className={`rounded-lg border p-2 text-left transition ${
                      active
                        ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold">{jp.label}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">{jp.subtitle}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Building Program Functions & Unit Bounds (Hektar Project Settings Parity) */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
            <div className="text-xs font-bold text-slate-900">
              Building Programs &amp; Unit Area Bounds
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(programStyles) as BuildingUse[]).map((useKey) => {
                const ps = programStyles[useKey];
                return (
                  <div
                    key={useKey}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2 py-1 text-[11px]"
                  >
                    <input
                      type="color"
                      value={ps.color}
                      onChange={(e) => updateProgramStyle(useKey, { color: e.target.value })}
                      className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-800">
                      {ps.label}
                    </span>
                    <input
                      type="number"
                      step={0.1}
                      min={2.6}
                      max={8}
                      value={ps.defaultFloorHeight}
                      onChange={(e) =>
                        updateProgramStyle(useKey, {
                          defaultFloorHeight: parseFloat(e.target.value) || 3.15,
                        })
                      }
                      className="w-11 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono-num text-[10px]"
                      title="Default floor-to-floor height (m)"
                    />
                  </div>
                );
              })}
            </div>

            {activeScenario && (
              <div className="space-y-1 pt-1">
                <div className="text-[10px] font-bold text-slate-400 uppercase">
                  Unit Types — Min / Avg / Max Size [m²]
                </div>
                {activeScenario.unitMix.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-100 bg-slate-50 px-2 py-1 text-[11px]"
                  >
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: u.color }} />
                    <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">
                      {u.name}
                    </span>
                    <input
                      type="number"
                      min={15}
                      max={250}
                      value={u.minAreaSqm ?? Math.max(18, Math.round(u.areaSqm * 0.85))}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 20;
                        updateUnitMix(
                          activeScenario.unitMix.map((item) =>
                            item.id === u.id ? { ...item, minAreaSqm: val } : item
                          )
                        );
                      }}
                      className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono-num text-[10px]"
                      title="Min m²"
                    />
                    <span className="text-slate-400">–</span>
                    <input
                      type="number"
                      min={20}
                      max={350}
                      value={u.maxAreaSqm ?? Math.round(u.areaSqm * 1.15)}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 40;
                        updateUnitMix(
                          activeScenario.unitMix.map((item) =>
                            item.id === u.id ? { ...item, maxAreaSqm: val } : item
                          )
                        );
                      }}
                      className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono-num text-[10px]"
                      title="Max m²"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* AI Provider Section */}
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
              <span>Generative Prompt Engine</span>
            </div>
            <p className="text-[11px] text-slate-500">
              By default, Massing Studio runs a 100% local parametric brief solver and 24-scheme
              Pareto optimizer. Optionally connect Ollama, OpenAI, or Gemini for LLM-driven
              massing synthesis.
            </p>

            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'local', label: 'Built-in Local' },
                  { id: 'ollama', label: 'Ollama' },
                  { id: 'openai', label: 'OpenAI' },
                  { id: 'gemini', label: 'Gemini' },
                ] as Array<{ id: LLMConfig['provider']; label: string }>
              ).map((p) => (
                <button
                  key={p.id}
                  onClick={() => updateLLMConfig({ provider: p.id })}
                  className={`rounded-lg border py-1.5 text-xs font-medium ${
                    llmConfig.provider === p.id
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {llmConfig.provider !== 'local' && (
              <div className="space-y-2 pt-1">
                {llmConfig.provider !== 'ollama' && (
                  <div>
                    <label className="text-[11px] font-medium text-slate-600">API Key</label>
                    <input
                      type="password"
                      value={llmConfig.apiKey}
                      onChange={(e) => updateLLMConfig({ apiKey: e.target.value })}
                      placeholder="Stored in memory for this session only"
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
                {llmConfig.provider !== 'gemini' && (
                  <div>
                    <label className="text-[11px] font-medium text-slate-600">
                      Base URL (optional)
                    </label>
                    <input
                      value={llmConfig.baseUrl}
                      onChange={(e) => updateLLMConfig({ baseUrl: e.target.value })}
                      placeholder={
                        llmConfig.provider === 'ollama'
                          ? 'http://127.0.0.1:11434/v1'
                          : 'https://api.openai.com/v1'
                      }
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Model Name</label>
                  <input
                    value={llmConfig.model}
                    onChange={(e) => updateLLMConfig({ model: e.target.value })}
                    placeholder={
                      llmConfig.provider === 'gemini'
                        ? 'gemini-2.0-flash'
                        : llmConfig.provider === 'ollama'
                          ? 'llama3.1'
                          : 'gpt-4o-mini'
                    }
                    className="mt-0.5 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Photoreal Render Pipeline Bridge (Local Stylizer / Gemini Image / ComfyUI) */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
            <div className="text-xs font-bold text-slate-900">
              1-Click Photoreal Render Engine
            </div>
            <p className="text-[11px] text-slate-500">
              Defaults to built-in Local Stylizer (zero credits). Optionally connect Gemini Image
              or local ComfyUI/SD ControlNet on your server.
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'local-stylized', label: 'Local Stylizer' },
                  { id: 'gemini-image', label: 'Gemini Image' },
                  { id: 'comfyui', label: 'ComfyUI / SD' },
                ] as const
              ).map((rp) => (
                <button
                  key={rp.id}
                  onClick={() => updatePhotorealConfig({ provider: rp.id })}
                  className={`rounded-lg border py-1.5 text-xs font-medium ${
                    photorealConfig.provider === rp.id
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {rp.label}
                </button>
              ))}
            </div>
            {photorealConfig.provider === 'gemini-image' && (
              <input
                type="password"
                value={photorealConfig.apiKey}
                onChange={(e) => updatePhotorealConfig({ apiKey: e.target.value })}
                placeholder="Gemini API Key (in-memory only)"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            )}
            {photorealConfig.provider === 'comfyui' && (
              <input
                value={photorealConfig.endpointUrl}
                onChange={(e) => updatePhotorealConfig({ endpointUrl: e.target.value })}
                placeholder="http://127.0.0.1:7860/sdapi/v1/img2img or /api/render"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            )}
          </div>

          {/* Project Backup / Restore */}
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div>
              <div className="text-xs font-bold text-slate-900">Import Saved Project (.json)</div>
              <div className="text-[11px] text-slate-500">
                Restore a site & all its scenarios from a local JSON backup.
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
              <Upload className="h-3.5 w-3.5" /> Import JSON
              <input
                type="file"
                accept=".json"
                onChange={handleImportProject}
                className="hidden"
              />
            </label>
          </div>

          {/* Reset Workspace to Kai Tak Preset */}
          <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
            <div>
              <div className="text-xs font-bold text-rose-950">Reset Workspace</div>
              <div className="text-[11px] text-rose-700/80">
                Clear localStorage and restore the default Kai Tak HK MLP preset.
              </div>
            </div>
            {!confirmReset ? (
              <button
                onClick={() => setConfirmReset(true)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset to Kai Tak
              </button>
            ) : (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  onClick={() => setConfirmReset(false)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    setConfirmReset(false);
                    resetWorkspace();
                  }}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Confirm Reset
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
