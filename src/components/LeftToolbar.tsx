import React from 'react';
import {
  Box,
  Building,
  Compass,
  CornerDownRight,
  LayoutGrid,
  Magnet,
  Maximize2,
  MousePointer2,
  PenTool,
  RectangleHorizontal,
  Ruler,
  Scissors,
  Square,
  SquareDashed,
  Waypoints,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type { ToolMode } from '../types/studio';

const TOOLS: Array<{ id: ToolMode; label: string; shortcut: string; icon: React.ReactNode }> = [
  { id: 'select', label: 'Select / Push-Pull / Move', shortcut: 'V', icon: <MousePointer2 className="h-4 w-4" /> },
  { id: 'edit-vertices', label: 'Edit Footprint Vertices', shortcut: 'E', icon: <Waypoints className="h-4 w-4" /> },
  { id: 'measure', label: 'Distance Measure Tape', shortcut: 'M', icon: <Ruler className="h-4 w-4" /> },
  { id: 'draw-rect', label: 'Draw Rectangle Volume', shortcut: 'R', icon: <Square className="h-4 w-4" /> },
  { id: 'draw-polygon', label: 'Draw Custom Polygon', shortcut: 'P', icon: <PenTool className="h-4 w-4" /> },
  { id: 'place-courtyard', label: 'Stamp Courtyard Block', shortcut: 'C', icon: <SquareDashed className="h-4 w-4" /> },
  { id: 'place-slab', label: 'Stamp Linear Slab', shortcut: 'S', icon: <RectangleHorizontal className="h-4 w-4" /> },
  { id: 'place-tower', label: 'Stamp Point Tower', shortcut: 'T', icon: <Building className="h-4 w-4" /> },
  { id: 'place-lshape', label: 'Stamp L-Shape Block', shortcut: 'L', icon: <CornerDownRight className="h-4 w-4" /> },
];

const SNAP_STEPS = [0.5, 1, 2, 5] as const;

export const LeftToolbar: React.FC = () => {
  const toolMode = useStudioStore((s) => s.toolMode);
  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const snapStepM = useStudioStore((s) => s.snapStepM);
  const sectionCut = useStudioStore((s) => s.sectionCut);
  const isOrthoPlan = useStudioStore((s) => s.isOrthoPlan);

  const setToolMode = useStudioStore((s) => s.setToolMode);
  const setSnapEnabled = useStudioStore((s) => s.setSnapEnabled);
  const setSnapStepM = useStudioStore((s) => s.setSnapStepM);
  const updateSectionCut = useStudioStore((s) => s.updateSectionCut);
  const triggerCamera = useStudioStore((s) => s.triggerCamera);

  return (
    <aside className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-slate-200 bg-white py-2">
      {/* Drawing, Editing & Massing Tools */}
      <div className="flex flex-col items-center gap-1">
        {TOOLS.map((t) => {
          const active = toolMode === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setToolMode(t.id)}
              title={`${t.label} (${t.shortcut})`}
              className={`group relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
                active
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.icon}
              <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
                {t.label} <span className="ml-1 text-slate-400">[{t.shortcut}]</span>
              </span>
            </button>
          );
        })}

        <div className="my-1 h-px w-8 bg-slate-200" />

        {/* Snap Grid Toggle + Compact Step Selector */}
        <button
          onClick={() => setSnapEnabled(!snapEnabled)}
          title={snapEnabled ? `Snap to ${snapStepM}m grid: ON` : `Snap to ${snapStepM}m grid: OFF`}
          className={`group relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
            snapEnabled
              ? 'bg-sky-50 text-sky-700 ring-1 ring-sky-200'
              : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
          }`}
        >
          <Magnet className="h-4 w-4" />
          <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
            Grid Snap: {snapEnabled ? `${snapStepM}m ON` : 'OFF'}
          </span>
        </button>

        <select
          aria-label="Snap grid step"
          value={snapStepM}
          onChange={(e) => {
            const val = parseFloat(e.target.value);
            if (!Number.isNaN(val)) {
              setSnapStepM(val);
              if (!snapEnabled) setSnapEnabled(true);
            }
          }}
          title="Snap Grid Step (m)"
          className={`h-5 w-11 cursor-pointer rounded border text-center font-mono-num text-[10px] font-semibold outline-none transition ${
            snapEnabled
              ? 'border-sky-200 bg-sky-50/70 text-sky-800 hover:border-sky-300'
              : 'border-slate-200 bg-slate-50 text-slate-400 hover:border-slate-300'
          }`}
        >
          {SNAP_STEPS.map((step) => (
            <option key={step} value={step}>
              {step}m
            </option>
          ))}
        </select>

        {/* Quick 3D Section Cut Toggle */}
        <button
          onClick={() => updateSectionCut({ enabled: !sectionCut.enabled })}
          title={`3D Section Cut (${sectionCut.enabled ? 'ON' : 'OFF'}) [X]`}
          className={`group relative mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg transition ${
            sectionCut.enabled
              ? 'bg-cyan-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Scissors className="h-4 w-4" />
          <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
            3D Section Cut {sectionCut.enabled ? '(Active)' : ''}{' '}
            <span className="ml-1 text-slate-400">[X]</span>
          </span>
        </button>
      </div>

      {/* Camera Preset Views */}
      <div className="flex flex-col items-center gap-1">
        <div className="mb-0.5 h-px w-8 bg-slate-200" />
        <button
          onClick={() => triggerCamera('perspective')}
          title="3D Perspective View"
          className={`group relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
            !isOrthoPlan
              ? 'bg-slate-100 text-slate-900'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Box className="h-4 w-4" />
          <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
            3D Perspective
          </span>
        </button>
        <button
          onClick={() => triggerCamera('top')}
          title="2D Top Plan [Orthographic]"
          className={`group relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
            isOrthoPlan
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
          <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
            Top Plan [Orthographic]
          </span>
        </button>
        <button
          onClick={() => triggerCamera('iso')}
          title="Isometric View"
          className="group relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <Compass className="h-4 w-4" />
          <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
            Isometric View
          </span>
        </button>
        <button
          onClick={() => triggerCamera('fit')}
          title="Zoom to Fit Site"
          className="group relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <Maximize2 className="h-4 w-4" />
          <span className="pointer-events-none absolute left-11 z-30 hidden whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
            Fit Site
          </span>
        </button>
      </div>
    </aside>
  );
};
