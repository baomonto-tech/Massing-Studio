import React from 'react';
import { Camera, Compass, Download, ImageIcon, Layers, Sparkles, Trash2 } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { PHOTOREAL_PRESETS } from '../../engine/photorealRenderer';
import type { PhotorealStylePreset, Scenario } from '../../types/studio';

export const RendersTab: React.FC<{ scenario: Scenario }> = ({ scenario }) => {
  const photorealConfig = useStudioStore((s) => s.photorealConfig);
  const updatePhotorealConfig = useStudioStore((s) => s.updatePhotorealConfig);
  const triggerRenderPack = useStudioStore((s) => s.triggerRenderPack);
  const deleteRenderSnapshot = useStudioStore((s) => s.deleteRenderSnapshot);

  const renders = scenario.renders ?? [];

  const downloadImg = (dataUrl: string, title: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-slate-900">Studio Render Capture</div>
            <div className="text-[11px] text-slate-600">
              Capture the live 3D view or export synchronized AI passes.
            </div>
          </div>
          <button
            onClick={() => triggerRenderPack('studio-gallery')}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Render</span>
          </button>
        </div>

        <div className="mt-2.5">
          <label className="mb-1 block text-[10px] font-bold text-slate-500 uppercase">
            Photoreal Style Preset ({photorealConfig.provider})
          </label>
          <select
            value={photorealConfig.stylePreset}
            onChange={(e) =>
              updatePhotorealConfig({ stylePreset: e.target.value as PhotorealStylePreset })
            }
            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800"
          >
            {(Object.keys(PHOTOREAL_PRESETS) as PhotorealStylePreset[]).map((pid) => (
              <option key={pid} value={pid}>
                {PHOTOREAL_PRESETS[pid].label}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            onClick={() => triggerRenderPack('ai-passes')}
            className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Layers className="h-3.5 w-3.5 text-violet-600" />
            <span>AI Multi-Pass Pack</span>
          </button>
          <button
            onClick={() => triggerRenderPack('4-corner-pack')}
            className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Compass className="h-3.5 w-3.5 text-sky-600" />
            <span>4-Corner Aerials</span>
          </button>
        </div>
      </div>

      {renders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center">
          <ImageIcon className="mx-auto h-7 w-7 text-slate-300" />
          <div className="mt-2 text-xs font-semibold text-slate-700">No renders captured yet</div>
          <p className="mt-1 text-[11px] text-slate-500">
            Click <strong>Capture</strong> above or ask the Studio AI Agent to &quot;Render my
            scenario&quot;.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {renders.map((snap) => (
            <div
              key={snap.id}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs"
            >
              <img src={snap.dataUrl} alt={snap.title} className="h-36 w-full object-cover" />
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-slate-800">{snap.title}</div>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                    <Sparkles className="h-2.5 w-2.5 text-emerald-600" />
                    <span>{snap.cameraLabel}</span>
                    <span>·</span>
                    <span>{new Date(snap.createdAt).toLocaleTimeString()}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => downloadImg(snap.dataUrl, snap.title)}
                    className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                    title="Download PNG"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => deleteRenderSnapshot(snap.id)}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Delete render"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
