import React, { useState } from 'react';
import {
  Box,
  Building,
  Building2,
  Car,
  ChevronUp,
  CornerDownRight,
  Layers,
  Magnet,
  MousePointer2,
  Mountain,
  PenTool,
  RectangleHorizontal,
  RotateCw,
  Ruler,
  Scissors,
  Square,
  SquareDashed,
  Trees,
  Waypoints,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type { ParkingKind, ToolMode } from '../types/studio';

type DockGroup = 'selection' | 'buildings' | 'surfaces' | 'terrain' | 'treeline';

const SNAP_STEPS = [0.5, 1, 2, 5] as const;

export const BottomDock: React.FC = () => {
  const toolMode = useStudioStore((s) => s.toolMode);
  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const snapStepM = useStudioStore((s) => s.snapStepM);
  const sectionCut = useStudioStore((s) => s.sectionCut);
  const detailedSpineWidthM = useStudioStore((s) => s.detailedSpineWidthM);
  const detailedSpineAlign = useStudioStore((s) => s.detailedSpineAlign);
  const roadToolWidthM = useStudioStore((s) => s.roadToolWidthM);
  const treeLineSpacingM = useStudioStore((s) => s.treeLineSpacingM);
  const treeLineHeightM = useStudioStore((s) => s.treeLineHeightM);
  const terrainPadElevationM = useStudioStore((s) => s.terrainPadElevationM);
  const parkingToolKind = useStudioStore((s) => s.parkingToolKind);
  const parkingToolLevels = useStudioStore((s) => s.parkingToolLevels);

  const setToolMode = useStudioStore((s) => s.setToolMode);
  const setSnapEnabled = useStudioStore((s) => s.setSnapEnabled);
  const setSnapStepM = useStudioStore((s) => s.setSnapStepM);
  const updateSectionCut = useStudioStore((s) => s.updateSectionCut);
  const setDrawingPreset = useStudioStore((s) => s.setDrawingPreset);
  const showToast = useStudioStore((s) => s.showToast);

  const [openMenu, setOpenMenu] = useState<DockGroup | null>(null);

  const chooseTool = (mode: ToolMode, closeMenu = true) => {
    setToolMode(mode);
    if (closeMenu) setOpenMenu(null);
  };

  const isSelectionGroupActive =
    toolMode === 'select' ||
    toolMode === 'rotate' ||
    toolMode === 'edit-vertices' ||
    toolMode === 'measure';

  const isBuildingGroupActive =
    toolMode === 'draw-detailed-building' ||
    toolMode === 'draw-rect' ||
    toolMode === 'draw-polygon' ||
    toolMode === 'draw-context-building' ||
    toolMode.startsWith('place-');

  const isSurfaceGroupActive =
    toolMode === 'draw-park' ||
    toolMode === 'draw-road' ||
    toolMode === 'draw-parking' ||
    toolMode === 'draw-gen-zone' ||
    toolMode === 'draw-stat-zone' ||
    toolMode === 'draw-site-boundary';

  return (
    <div className="pointer-events-auto absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2">
      {/* Popover Menus */}
      {openMenu === 'selection' && (
        <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-white/95 p-1.5 shadow-xl backdrop-blur-md">
          <ToolPill
            active={toolMode === 'select'}
            onClick={() => chooseTool('select')}
            icon={<MousePointer2 className="h-3.5 w-3.5" />}
            label="Select / Drag"
            shortcut="V"
          />
          <ToolPill
            active={toolMode === 'rotate'}
            onClick={() => chooseTool('rotate')}
            icon={<RotateCw className="h-3.5 w-3.5" />}
            label="Rotate"
            shortcut="O"
          />
          <ToolPill
            active={toolMode === 'edit-vertices'}
            onClick={() => chooseTool('edit-vertices')}
            icon={<Waypoints className="h-3.5 w-3.5" />}
            label="Edit Corners"
            shortcut="E"
          />
          <ToolPill
            active={toolMode === 'measure'}
            onClick={() => chooseTool('measure')}
            icon={<Ruler className="h-3.5 w-3.5" />}
            label="Measure"
            shortcut="M"
          />
          <ToolPill
            active={sectionCut.enabled}
            onClick={() => {
              const next = !sectionCut.enabled;
              updateSectionCut({ enabled: next });
              showToast(next ? '3D Section Cut enabled (X)' : '3D Section Cut disabled');
              setOpenMenu(null);
            }}
            icon={<Scissors className="h-3.5 w-3.5" />}
            label="Section"
            shortcut="X"
          />
        </div>
      )}

      {openMenu === 'buildings' && (
        <div className="w-[460px] max-w-[92vw] rounded-2xl border border-slate-200 bg-white/95 p-2.5 shadow-xl backdrop-blur-md">
          <div className="mb-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
            Buildings &amp; Massing Tools
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <ToolPill
              active={toolMode === 'draw-detailed-building'}
              onClick={() => chooseTool('draw-detailed-building', false)}
              icon={<Building2 className="h-3.5 w-3.5" />}
              label="Detailed Spine Building"
              shortcut="B"
            />
            <ToolPill
              active={toolMode === 'draw-rect'}
              onClick={() => chooseTool('draw-rect')}
              icon={<Square className="h-3.5 w-3.5" />}
              label="Basic Rectangle"
              shortcut="R"
            />
            <ToolPill
              active={toolMode === 'draw-polygon'}
              onClick={() => chooseTool('draw-polygon')}
              icon={<PenTool className="h-3.5 w-3.5" />}
              label="Custom Polygon"
              shortcut="P"
            />
            <ToolPill
              active={toolMode === 'place-courtyard'}
              onClick={() => chooseTool('place-courtyard')}
              icon={<SquareDashed className="h-3.5 w-3.5" />}
              label="Stamp Courtyard"
              shortcut="C"
            />
            <ToolPill
              active={toolMode === 'place-slab'}
              onClick={() => chooseTool('place-slab')}
              icon={<RectangleHorizontal className="h-3.5 w-3.5" />}
              label="Stamp Linear Slab"
              shortcut="S"
            />
            <ToolPill
              active={toolMode === 'place-tower'}
              onClick={() => chooseTool('place-tower')}
              icon={<Building className="h-3.5 w-3.5" />}
              label="Stamp Point Tower"
              shortcut="T"
            />
            <ToolPill
              active={toolMode === 'place-lshape'}
              onClick={() => chooseTool('place-lshape')}
              icon={<CornerDownRight className="h-3.5 w-3.5" />}
              label="Stamp L-Block"
              shortcut="L"
            />
            <ToolPill
              active={toolMode === 'draw-context-building'}
              onClick={() => chooseTool('draw-context-building')}
              icon={<Box className="h-3.5 w-3.5" />}
              label="Context Building"
            />
          </div>

          {/* Spine Controls when Detailed Building is active or highlighted */}
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-2.5 py-1.5 text-[11px]">
            <span className="font-semibold text-slate-600">Spine Width [m]:</span>
            <input
              type="number"
              min={8}
              max={48}
              step={1}
              value={detailedSpineWidthM}
              onChange={(e) =>
                setDrawingPreset({ detailedSpineWidthM: Math.max(8, Number(e.target.value) || 16) })
              }
              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-center font-mono-num"
            />
            <span className="font-semibold text-slate-600">Align:</span>
            <div className="flex rounded-md border border-slate-200 bg-white p-0.5">
              {(['left', 'center', 'right'] as const).map((al) => (
                <button
                  key={al}
                  onClick={() => setDrawingPreset({ detailedSpineAlign: al })}
                  className={`rounded px-1.5 py-0.5 capitalize ${
                    detailedSpineAlign === al
                      ? 'bg-emerald-700 font-semibold text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {al}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {openMenu === 'surfaces' && (
        <div className="w-[380px] max-w-[92vw] rounded-2xl border border-slate-200 bg-white/95 p-2.5 shadow-xl backdrop-blur-md">
          <div className="mb-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
            Zones &amp; Site Surfaces (Draw Polygon)
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <ToolPill
              active={toolMode === 'draw-site-boundary'}
              onClick={() => chooseTool('draw-site-boundary')}
              icon={<Square className="h-3.5 w-3.5 text-emerald-700" />}
              label="Site Boundary"
            />
            <ToolPill
              active={toolMode === 'draw-park'}
              onClick={() => chooseTool('draw-park')}
              icon={<Trees className="h-3.5 w-3.5 text-emerald-600" />}
              label="Park / Green"
            />
            <ToolPill
              active={toolMode === 'draw-road'}
              onClick={() => chooseTool('draw-road', false)}
              icon={<RectangleHorizontal className="h-3.5 w-3.5 text-slate-600" />}
              label="Road Centerline"
            />
            <ToolPill
              active={toolMode === 'draw-parking'}
              onClick={() => chooseTool('draw-parking', false)}
              icon={<Car className="h-3.5 w-3.5 text-sky-600" />}
              label="Parking Lot"
            />
            <ToolPill
              active={toolMode === 'draw-gen-zone'}
              onClick={() => chooseTool('draw-gen-zone')}
              icon={<SquareDashed className="h-3.5 w-3.5 text-violet-600" />}
              label="Generative Zone"
            />
            <ToolPill
              active={toolMode === 'draw-stat-zone'}
              onClick={() => chooseTool('draw-stat-zone')}
              icon={<Layers className="h-3.5 w-3.5 text-cyan-600" />}
              label="Statistics Zone"
            />
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-2.5 py-1.5 text-[11px]">
            <span className="font-semibold text-slate-600">Road W [m]:</span>
            <input
              type="number"
              min={3}
              max={30}
              step={0.5}
              value={roadToolWidthM}
              onChange={(e) =>
                setDrawingPreset({ roadToolWidthM: Math.max(3, Number(e.target.value) || 12) })
              }
              className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono-num"
            />
            <span className="font-semibold text-slate-600">Pkg:</span>
            <select
              value={parkingToolKind}
              onChange={(e) => setDrawingPreset({ parkingToolKind: e.target.value as ParkingKind })}
              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px]"
            >
              <option value="surface">Surface</option>
              <option value="underground">Underground</option>
              <option value="multi-storey">Multi-storey</option>
              <option value="elevated-courtyard">Elevated courtyard</option>
            </select>
            <input
              type="number"
              min={1}
              max={8}
              title="Parking levels"
              value={parkingToolLevels}
              onChange={(e) =>
                setDrawingPreset({ parkingToolLevels: Math.max(1, Number(e.target.value) || 1) })
              }
              className="w-9 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono-num"
            />
          </div>
        </div>
      )}

      {openMenu === 'terrain' && (
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
          <span className="font-semibold text-slate-700">Grading Pad Elevation [m]:</span>
          <input
            type="number"
            step={0.5}
            min={-15}
            max={25}
            value={terrainPadElevationM}
            onChange={(e) =>
              setDrawingPreset({ terrainPadElevationM: Number(e.target.value) || 0 })
            }
            className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center font-mono-num"
          />
          <button
            onClick={() => chooseTool('draw-terrain-pad')}
            className="rounded-lg bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800"
          >
            Draw Pad
          </button>
        </div>
      )}

      {openMenu === 'treeline' && (
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
          <label className="flex items-center gap-1.5 text-slate-700">
            <span className="font-semibold">Spacing [m]</span>
            <input
              type="number"
              min={3}
              max={30}
              step={0.5}
              value={treeLineSpacingM}
              onChange={(e) =>
                setDrawingPreset({ treeLineSpacingM: Math.max(3, Number(e.target.value) || 8) })
              }
              className="w-14 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-center font-mono-num"
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-700">
            <span className="font-semibold">Height [m]</span>
            <input
              type="number"
              min={3}
              max={25}
              step={0.5}
              value={treeLineHeightM}
              onChange={(e) =>
                setDrawingPreset({ treeLineHeightM: Math.max(3, Number(e.target.value) || 8) })
              }
              className="w-14 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-center font-mono-num"
            />
          </label>
          <button
            onClick={() => chooseTool('draw-tree-line')}
            className={`rounded-lg px-2.5 py-1 font-semibold transition ${
              toolMode === 'draw-tree-line'
                ? 'bg-emerald-700 text-white'
                : 'border border-emerald-700 text-emerald-800 hover:bg-emerald-50'
            }`}
          >
            Tree Line
          </button>
          <button
            onClick={() => chooseTool('plant-single-tree')}
            className={`rounded-lg px-2.5 py-1 font-semibold transition ${
              toolMode === 'plant-single-tree'
                ? 'bg-emerald-700 text-white'
                : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Single Tree
          </button>
        </div>
      )}

      {/* Main Bottom Floating Pill Bar */}
      <div className="flex items-center gap-1 rounded-2xl border border-slate-200/95 bg-white/95 p-1.5 shadow-lg backdrop-blur-md">
        <DockButton
          active={isSelectionGroupActive}
          open={openMenu === 'selection'}
          onClick={() => {
            if (toolMode !== 'select') setToolMode('select');
            setOpenMenu(openMenu === 'selection' ? null : 'selection');
          }}
          icon={<MousePointer2 className="h-4 w-4" />}
          label="Select"
        />
        <DockButton
          active={isBuildingGroupActive}
          open={openMenu === 'buildings'}
          onClick={() => setOpenMenu(openMenu === 'buildings' ? null : 'buildings')}
          icon={<Building2 className="h-4 w-4" />}
          label="Buildings"
        />
        <DockButton
          active={isSurfaceGroupActive}
          open={openMenu === 'surfaces'}
          onClick={() => setOpenMenu(openMenu === 'surfaces' ? null : 'surfaces')}
          icon={<Layers className="h-4 w-4" />}
          label="Surfaces"
        />
        <DockButton
          active={toolMode === 'draw-terrain-pad'}
          open={openMenu === 'terrain'}
          onClick={() => {
            setToolMode('draw-terrain-pad');
            setOpenMenu(openMenu === 'terrain' ? null : 'terrain');
          }}
          icon={<Mountain className="h-4 w-4" />}
          label="Terrain"
        />
        <DockButton
          active={toolMode === 'draw-tree-line' || toolMode === 'plant-single-tree'}
          open={openMenu === 'treeline'}
          onClick={() => {
            if (toolMode !== 'plant-single-tree') setToolMode('draw-tree-line');
            setOpenMenu(openMenu === 'treeline' ? null : 'treeline');
          }}
          icon={<Trees className="h-4 w-4" />}
          label="Trees"
        />

        <div className="mx-1 h-5 w-px bg-slate-200" />

        <button
          onClick={() => setSnapEnabled(!snapEnabled)}
          title={`Grid snap: ${snapEnabled ? `${snapStepM}m ON` : 'OFF'}`}
          className={`flex items-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-semibold transition ${
            snapEnabled ? 'bg-sky-50 text-sky-700' : 'text-slate-400 hover:bg-slate-100'
          }`}
        >
          <Magnet className="h-3.5 w-3.5" />
          <span>{snapStepM}m</span>
        </button>

        <select
          aria-label="Snap step"
          value={snapStepM}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (!Number.isNaN(v)) {
              setSnapStepM(v);
              setSnapEnabled(true);
            }
          }}
          className="rounded-lg border border-slate-200 bg-slate-50 px-1 py-1 text-[10px] font-semibold text-slate-600"
        >
          {SNAP_STEPS.map((st) => (
            <option key={st} value={st}>
              {st}m
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

const DockButton: React.FC<{
  active: boolean;
  open: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}> = ({ active, open, onClick, icon, label }) => (
  <button
    onClick={onClick}
    title={label}
    className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
      active
        ? 'bg-emerald-900 text-white shadow-xs'
        : open
          ? 'bg-slate-100 text-slate-900'
          : 'text-slate-700 hover:bg-slate-100'
    }`}
  >
    {icon}
    <span className="hidden sm:inline">{label}</span>
    <ChevronUp className={`h-3 w-3 opacity-60 transition ${open ? 'rotate-180' : ''}`} />
  </button>
);

const ToolPill: React.FC<{
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
}> = ({ active, onClick, icon, label, shortcut }) => (
  <button
    onClick={onClick}
    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
      active
        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
    }`}
  >
    <span className="flex items-center gap-1.5 truncate">
      {icon}
      <span className="truncate">{label}</span>
    </span>
    {shortcut && (
      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-500">
        {shortcut}
      </span>
    )}
  </button>
);
