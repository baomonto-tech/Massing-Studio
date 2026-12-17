import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  Leaf,
  Lock,
  RotateCw,
  Settings,
  ShieldAlert,
  SplitSquareHorizontal,
  SquareDashedBottom,
  Trash2,
  Trees,
  Unlock,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { computeBuildingTotalHeight, getBuildingFloorStack } from '../../engine/kpi';
import {
  makeRectPolygon,
  orientedBoundingBox,
  polygonArea,
  polygonPerimeter,
  scalePolygon,
} from '../../engine/geo';
import type {
  BuildingUse,
  DevelopmentPhase,
  GenerativeZoneStrategy,
  ParkingKind,
  ParkingLayoutParams,
  RoofStyle,
  Scenario,
  ScenarioKPIs,
  TypePlanMode,
  TypePlanSettings,
} from '../../types/studio';
import {
  buildSpineFootprint,
  computeCutAndFill,
  computeParkingBays,
  sampleTreeLinePositions,
} from '../../engine/siteObjects';
import { DEFAULT_TYPE_PLAN_SETTINGS, solveBuildingFloorplan } from '../../engine/floorplanSolver';
import { DEFAULT_PARKING_PARAMS, solveParkingLayout } from '../../engine/parkingSolver';
import { fmtArea, fmtLen } from './KpiMlpTab';

interface PropertiesTabProps {
  scenario: Scenario;
  kpis: ScenarioKPIs;
}

export const PropertiesTab: React.FC<PropertiesTabProps> = ({ scenario, kpis }) => {
  const site = useStudioStore((s) => s.site);
  const selectedBuildingId = useStudioStore((s) => s.selectedBuildingId);
  const selectedBuildingIds = useStudioStore((s) => s.selectedBuildingIds);
  const selectedObjectRef = useStudioStore((s) => s.selectedObjectRef);
  const toolMode = useStudioStore((s) => s.toolMode);
  const unitSystem = useStudioStore((s) => s.unitSystem);
  const showProceduralFacade = useStudioStore((s) => s.showProceduralFacade);

  const commitUndoSnapshot = useStudioStore((s) => s.commitUndoSnapshot);
  const updateBuilding = useStudioStore((s) => s.updateBuilding);
  const updateBuildingsBatch = useStudioStore((s) => s.updateBuildingsBatch);
  const deleteBuildings = useStudioStore((s) => s.deleteBuildings);
  const generateInsideZone = useStudioStore((s) => s.generateInsideZone);
  const subdivideZone = useStudioStore((s) => s.subdivideZone);
  const clearZoneBuildings = useStudioStore((s) => s.clearZoneBuildings);
  const pushPullBuildingEdge = useStudioStore((s) => s.pushPullBuildingEdge);
  const rotateBuildingBy = useStudioStore((s) => s.rotateBuildingBy);
  const scaleBuildingBy = useStudioStore((s) => s.scaleBuildingBy);
  const duplicateBuilding = useStudioStore((s) => s.duplicateBuilding);
  const deleteBuilding = useStudioStore((s) => s.deleteBuilding);
  const toggleLockBuilding = useStudioStore((s) => s.toggleLockBuilding);
  const updateSurface = useStudioStore((s) => s.updateSurface);
  const deleteSurface = useStudioStore((s) => s.deleteSurface);
  const updateTerrainPad = useStudioStore((s) => s.updateTerrainPad);
  const deleteTerrainPad = useStudioStore((s) => s.deleteTerrainPad);
  const updateTreeLine = useStudioStore((s) => s.updateTreeLine);
  const deleteTreeLine = useStudioStore((s) => s.deleteTreeLine);
  const updateReferenceOverlay = useStudioStore((s) => s.updateReferenceOverlay);
  const deleteReferenceOverlay = useStudioStore((s) => s.deleteReferenceOverlay);
  const updateContextBuilding = useStudioStore((s) => s.updateContextBuilding);
  const deleteContextBuilding = useStudioStore((s) => s.deleteContextBuilding);
  const updateRequirements = useStudioStore((s) => s.updateRequirements);
  const setToolMode = useStudioStore((s) => s.setToolMode);
  const setShowProceduralFacade = useStudioStore((s) => s.setShowProceduralFacade);
  const setInspectorTab = useStudioStore((s) => s.setInspectorTab);
  const showToast = useStudioStore((s) => s.showToast);

  const [subdivideOpen, setSubdivideOpen] = useState(false);
  const [typoGearOpen, setTypoGearOpen] = useState(false);
  const [floorStackOpen, setFloorStackOpen] = useState(false);
  const [typePlanOpen, setTypePlanOpen] = useState(true);
  const [calMeasuredM, setCalMeasuredM] = useState(50);
  const [calTargetM, setCalTargetM] = useState(50);

  const selectedBuilding = scenario.buildings.find((b) => b.id === selectedBuildingId) || null;
  const selectedSurface =
    selectedObjectRef?.kind === 'surface'
      ? (scenario.surfaces ?? []).find((s) => s.id === selectedObjectRef.id) ?? null
      : null;
  const selectedPad =
    selectedObjectRef?.kind === 'terrain'
      ? (scenario.terrainPads ?? []).find((p) => p.id === selectedObjectRef.id) ?? null
      : null;
  const selectedTreeLine =
    selectedObjectRef?.kind === 'tree-line'
      ? (scenario.treeLines ?? []).find((tl) => tl.id === selectedObjectRef.id) ?? null
      : null;
  const selectedOverlay =
    selectedObjectRef?.kind === 'overlay'
      ? (scenario.referenceOverlays ?? []).find((ov) => ov.id === selectedObjectRef.id) ?? null
      : null;
  const selectedContextBld =
    selectedObjectRef?.kind === 'context-building'
      ? site.contextBuildings.find((c) => c.id === selectedObjectRef.id) ?? null
      : null;
  const isSiteBoundarySelected = selectedObjectRef?.kind === 'site-boundary';

  if (selectedBuildingIds.length > 1) {
    const selectedGroup = scenario.buildings.filter((b) => selectedBuildingIds.includes(b.id));
    return (
      <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
        <div className="text-xs font-bold text-emerald-950">
          Multi-Selection ({selectedGroup.length} Buildings)
        </div>
        <p className="text-[11px] text-slate-600">
          Drag any selected block in 3D to move all {selectedGroup.length} together, or apply batch
          edits below:
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {(['1A', '1B', '2'] as DevelopmentPhase[]).map((ph) => (
            <button
              key={ph}
              onClick={() => updateBuildingsBatch(selectedBuildingIds, { phase: ph })}
              className="rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Set Ph {ph}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => updateBuildingsBatch(selectedBuildingIds, { locked: true })}
            className="rounded-lg border border-amber-200 bg-amber-50 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
          >
            Lock All
          </button>
          <button
            onClick={() => updateBuildingsBatch(selectedBuildingIds, { locked: false })}
            className="rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Unlock All
          </button>
        </div>
        <button
          onClick={() => deleteBuildings(selectedBuildingIds)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedGroup.length})
        </button>
      </div>
    );
  }

  if (isSiteBoundarySelected) {
    const sbArea = polygonArea(site.boundary);
    const sbPerim = polygonPerimeter(site.boundary);
    return (
      <div className="space-y-3 rounded-xl border border-emerald-200 p-3.5">
        <div className="text-[10px] font-bold text-emerald-700 uppercase">Site Boundary</div>
        <div className="text-sm font-bold text-slate-900">{site.name}</div>
        <UndoSafeSlider
          label="Perimeter Setback Offset [m]"
          value={scenario.requirements.setbackM}
          display={`${scenario.requirements.setbackM.toFixed(1)} m`}
          min={0}
          max={50}
          step={0.5}
          onStart={() => {}}
          onChange={(v) => updateRequirements({ setbackM: v })}
        />
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 text-xs">
          <div>
            Area: <strong className="font-mono-num">{fmtArea(sbArea, unitSystem)}</strong>
          </div>
          <div>
            Perimeter: <strong className="font-mono-num">{fmtLen(sbPerim, unitSystem)}</strong>
          </div>
        </div>
        <button
          onClick={() => setToolMode('draw-site-boundary')}
          className="w-full rounded-lg border border-emerald-300 bg-emerald-50 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
        >
          Redraw Site Boundary Polygon
        </button>
      </div>
    );
  }

  if (selectedContextBld) {
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold text-slate-400 uppercase">Context Building</span>
          <button
            onClick={() =>
              updateContextBuilding(selectedContextBld.id, { hidden: !selectedContextBld.hidden })
            }
            className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            {selectedContextBld.hidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            {selectedContextBld.hidden ? 'Show' : 'Hide'}
          </button>
        </div>
        <div className="text-sm font-semibold text-slate-900">
          {selectedContextBld.name || 'Map Context Building'}
        </div>
        <UndoSafeSlider
          label="Context Height [m]"
          value={selectedContextBld.height}
          display={`${selectedContextBld.height.toFixed(1)} m`}
          min={3}
          max={150}
          step={1}
          onStart={() => {}}
          onChange={(v) => updateContextBuilding(selectedContextBld.id, { height: v })}
        />
        <div className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-500">
          Context buildings are excluded from GFA statistics and act as shading/wind obstacles unless hidden.
        </div>
        <button
          onClick={() => deleteContextBuilding(selectedContextBld.id)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" /> Demolish / Remove Obstacle
        </button>
      </div>
    );
  }

  if (selectedSurface) {
    const areaSqm = polygonArea(selectedSurface.polygon);
    const perimM = polygonPerimeter(selectedSurface.polygon);
    const parkingLayout =
      selectedSurface.kind === 'parking' ? solveParkingLayout(selectedSurface) : null;
    const pkgP: ParkingLayoutParams = { ...DEFAULT_PARKING_PARAMS, ...selectedSurface.parkingParams };
    const gp = {
      strategy: 'urban-blocks' as GenerativeZoneStrategy,
      targetFar: scenario.requirements.targetFar,
      maxFloors: 10,
      buildingDepthM: 16,
      spacingM: 12,
      rotationOffsetDeg: 0,
      enabledTypologies: ['slab', 'l-shaped'] as NonNullable<
        NonNullable<typeof selectedSurface.genParams>['enabledTypologies']
      >,
      allowedWidthsM: [12, 13, 16],
      rangeMode: 'floors' as 'floors' | 'scr',
      minScr: 0.25,
      maxScr: 0.6,
      minFloors: 4,
      priority: 'targets' as 'targets' | 'targets-svf' | 'targets-sun',
      parkingModes: ['underground', 'podium'] as Array<'underground' | 'podium' | 'surface'>,
      parkingRatioPerApt: 0.3,
      maxHeightM: scenario.requirements.maxHeightM,
      floorHeightM: 3.2,
      firstFloorHeightM: 4.0,
      subdivideGapM: 15,
      subdivideMinGridM: 60,
      subdivideMaxGridM: 120,
      ...(selectedSurface.genParams ?? {}),
    };

    const roadObb = selectedSurface.kind === 'road' ? orientedBoundingBox(selectedSurface.polygon) : null;
    const roadWidthVal = selectedSurface.roadWidthM ?? Math.round((roadObb?.depth ?? 12) * 10) / 10;

    return (
      <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
        <div className="text-[10px] font-bold text-slate-400 uppercase">
          Site Surface ({selectedSurface.kind})
        </div>
        <input
          value={selectedSurface.name}
          onChange={(e) => updateSurface(selectedSurface.id, { name: e.target.value }, false)}
          className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-semibold text-slate-900"
        />
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
          <div>
            Area: <strong className="font-mono-num">{fmtArea(areaSqm, unitSystem)}</strong>
          </div>
          <div>
            Perim: <strong className="font-mono-num">{fmtLen(perimM, unitSystem)}</strong>
          </div>
        </div>

        {selectedSurface.kind === 'road' && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <UndoSafeSlider
              label="Road Width [m]"
              value={Math.max(3, Math.min(30, roadWidthVal))}
              display={`${roadWidthVal.toFixed(1)} m`}
              min={3}
              max={25}
              step={0.5}
              onStart={() => {}}
              onChange={(w) => {
                if (selectedSurface.centerline && selectedSurface.centerline.length >= 2) {
                  updateSurface(
                    selectedSurface.id,
                    {
                      roadWidthM: w,
                      polygon: buildSpineFootprint(selectedSurface.centerline, w, 'center'),
                    },
                    false
                  );
                } else if (roadObb) {
                  updateSurface(
                    selectedSurface.id,
                    {
                      roadWidthM: w,
                      polygon: makeRectPolygon(roadObb.cx, roadObb.cz, roadObb.width, w, roadObb.angleRad),
                    },
                    false
                  );
                }
              }}
            />
            <div className="text-[11px] text-slate-600">
              Centerline Length: <strong className="font-mono-num">{fmtLen(roadObb?.width ?? 0, unitSystem)}</strong>
            </div>
          </div>
        )}

        {selectedSurface.kind === 'generative-zone' && (
          <div className="space-y-2.5 rounded-xl border border-violet-200 bg-violet-50/40 p-2.5">
            {areaSqm > 15000 && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10.5px] font-medium text-amber-900">
                <span>Large generative zone. Consider subdividing.</span>
                <button
                  onClick={() => setSubdivideOpen(true)}
                  className="shrink-0 font-bold underline"
                >
                  Open
                </button>
              </div>
            )}

            {/* Subdivide Parcel Accordion */}
            <div className="rounded-lg border border-violet-200/80 bg-white p-2">
              <div className="flex items-center justify-between">
                <button
                  onClick={() => subdivideZone(selectedSurface.id)}
                  className="flex items-center gap-1.5 text-[11px] font-bold text-violet-900 hover:text-violet-700"
                >
                  <SplitSquareHorizontal className="h-3.5 w-3.5" />
                  <span>Subdivide Zone</span>
                </button>
                <button
                  onClick={() => setSubdivideOpen(!subdivideOpen)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100"
                >
                  {subdivideOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
              </div>
              {subdivideOpen && (
                <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                  <UndoSafeSlider
                    label="Division Gap [m]"
                    value={gp.subdivideGapM}
                    display={`${gp.subdivideGapM.toFixed(1)} m`}
                    min={2}
                    max={40}
                    step={0.5}
                    onStart={() => {}}
                    onChange={(v) =>
                      updateSurface(selectedSurface.id, { genParams: { ...gp, subdivideGapM: v } }, false)
                    }
                  />
                  <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                    <label className="flex items-center justify-between rounded border border-slate-200 px-2 py-1">
                      <span className="text-slate-500">Min Grid</span>
                      <input
                        type="number"
                        min={40}
                        max={200}
                        step={10}
                        value={gp.subdivideMinGridM}
                        onChange={(e) =>
                          updateSurface(selectedSurface.id, {
                            genParams: { ...gp, subdivideMinGridM: Number(e.target.value) || 60 },
                          })
                        }
                        className="w-12 text-right font-mono-num font-bold"
                      />
                    </label>
                    <label className="flex items-center justify-between rounded border border-slate-200 px-2 py-1">
                      <span className="text-slate-500">Max Grid</span>
                      <input
                        type="number"
                        min={40}
                        max={200}
                        step={10}
                        value={gp.subdivideMaxGridM}
                        onChange={(e) =>
                          updateSurface(selectedSurface.id, {
                            genParams: { ...gp, subdivideMaxGridM: Number(e.target.value) || 120 },
                          })
                        }
                        className="w-12 text-right font-mono-num font-bold"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Multi-select Typologies + Width Settings Gear */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[10.5px] font-bold text-violet-950">
                <span>Allowed Typologies</span>
                <button
                  onClick={() => setTypoGearOpen(!typoGearOpen)}
                  className="rounded p-0.5 text-slate-500 hover:bg-violet-100"
                  title="Configure wing widths"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1 text-[10.5px]">
                {(
                  [
                    { id: 'point', label: 'Point' },
                    { id: 'slab', label: 'Slab' },
                    { id: 'l-shaped', label: 'L-shape' },
                    { id: 'u-shaped', label: 'U-shape' },
                    { id: 'o-shaped', label: 'O-shape' },
                  ] as const
                ).map((t) => {
                  const checked = gp.enabledTypologies.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`flex cursor-pointer items-center gap-1 rounded border px-1.5 py-1 ${
                        checked
                          ? 'border-violet-500 bg-white font-semibold text-violet-900'
                          : 'border-slate-200 bg-white/60 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = checked
                            ? gp.enabledTypologies.filter((x) => x !== t.id)
                            : [...gp.enabledTypologies, t.id];
                          updateSurface(selectedSurface.id, {
                            genParams: { ...gp, enabledTypologies: next },
                          });
                        }}
                        className="h-3 w-3 accent-violet-700"
                      />
                      <span>{t.label}</span>
                    </label>
                  );
                })}
              </div>
              {typoGearOpen && (
                <div className="mt-1.5 flex items-center justify-between gap-1 rounded-lg border border-violet-200 bg-white px-2 py-1.5 text-[10px]">
                  <span className="font-semibold text-slate-600">Widths:</span>
                  {[11, 12, 13, 16].map((w) => {
                    const activeW = gp.allowedWidthsM.includes(w);
                    return (
                      <button
                        key={w}
                        onClick={() => {
                          const nextW = activeW
                            ? gp.allowedWidthsM.filter((x) => x !== w)
                            : [...gp.allowedWidthsM, w];
                          updateSurface(selectedSurface.id, {
                            genParams: { ...gp, allowedWidthsM: nextW.length ? nextW : [w] },
                          });
                        }}
                        className={`rounded px-1.5 py-0.5 font-mono-num font-bold ${
                          activeW ? 'bg-violet-700 text-white' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {w}m
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Target Metrics: FAR + Floors vs SCR Range */}
            <UndoSafeSlider
              label="Target PR (FAR)"
              value={gp.targetFar}
              display={gp.targetFar.toFixed(1)}
              min={0.5}
              max={12}
              step={0.5}
              onStart={() => {}}
              onChange={(v) =>
                updateSurface(selectedSurface.id, { genParams: { ...gp, targetFar: v } }, false)
              }
            />
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-white p-0.5 text-[10.5px] font-semibold">
              <button
                onClick={() =>
                  updateSurface(selectedSurface.id, { genParams: { ...gp, rangeMode: 'floors' } })
                }
                className={`rounded py-1 ${
                  gp.rangeMode === 'floors' ? 'bg-violet-700 text-white' : 'text-slate-600'
                }`}
              >
                Floors Range
              </button>
              <button
                onClick={() =>
                  updateSurface(selectedSurface.id, { genParams: { ...gp, rangeMode: 'scr' } })
                }
                className={`rounded py-1 ${
                  gp.rangeMode === 'scr' ? 'bg-violet-700 text-white' : 'text-slate-600'
                }`}
              >
                SCR Coverage Range
              </button>
            </div>
            {gp.rangeMode === 'floors' ? (
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                <label className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1">
                  <span className="text-slate-500">Min Flr</span>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={gp.minFloors}
                    onChange={(e) =>
                      updateSurface(selectedSurface.id, {
                        genParams: { ...gp, minFloors: Math.max(1, Number(e.target.value) || 2) },
                      })
                    }
                    className="w-10 text-right font-mono-num font-bold"
                  />
                </label>
                <label className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1">
                  <span className="text-slate-500">Max Flr</span>
                  <input
                    type="number"
                    min={2}
                    max={55}
                    value={gp.maxFloors}
                    onChange={(e) =>
                      updateSurface(selectedSurface.id, {
                        genParams: { ...gp, maxFloors: Math.max(2, Number(e.target.value) || 10) },
                      })
                    }
                    className="w-10 text-right font-mono-num font-bold"
                  />
                </label>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                <label className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1">
                  <span className="text-slate-500">Min SCR</span>
                  <input
                    type="number"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={gp.minScr}
                    onChange={(e) =>
                      updateSurface(selectedSurface.id, {
                        genParams: { ...gp, minScr: Math.max(0.1, Number(e.target.value) || 0.25) },
                      })
                    }
                    className="w-12 text-right font-mono-num font-bold"
                  />
                </label>
                <label className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1">
                  <span className="text-slate-500">Max SCR</span>
                  <input
                    type="number"
                    min={0.15}
                    max={1.0}
                    step={0.05}
                    value={gp.maxScr}
                    onChange={(e) =>
                      updateSurface(selectedSurface.id, {
                        genParams: { ...gp, maxScr: Math.max(0.15, Number(e.target.value) || 0.6) },
                      })
                    }
                    className="w-12 text-right font-mono-num font-bold"
                  />
                </label>
              </div>
            )}

            {/* Optimization Priorities */}
            <div className="space-y-1 rounded-lg bg-white p-2 text-[10.5px]">
              <div className="font-bold text-slate-700">Priorities</div>
              {(
                [
                  { id: 'targets', label: 'Targets (FAR / Coverage)' },
                  { id: 'targets-svf', label: 'Targets + Sky View Factor (SVF)' },
                  { id: 'targets-sun', label: 'Targets + Direct Sun Hours' },
                ] as const
              ).map((pr) => (
                <label key={pr.id} className="flex cursor-pointer items-center gap-1.5 text-slate-700">
                  <input
                    type="radio"
                    name={`prio-${selectedSurface.id}`}
                    checked={gp.priority === pr.id}
                    onChange={() =>
                      updateSurface(selectedSurface.id, { genParams: { ...gp, priority: pr.id } })
                    }
                    className="accent-violet-700"
                  />
                  <span>{pr.label}</span>
                </label>
              ))}
            </div>

            {/* Integrated Zone Parking & Levels */}
            <div className="space-y-1.5 rounded-lg bg-white p-2 text-[10.5px]">
              <div className="flex items-center justify-between font-bold text-slate-700">
                <span>Auto Parking</span>
                <div className="flex gap-1">
                  {(['underground', 'podium', 'surface'] as const).map((pm) => {
                    const active = gp.parkingModes.includes(pm);
                    return (
                      <button
                        key={pm}
                        onClick={() => {
                          const next = active
                            ? gp.parkingModes.filter((x) => x !== pm)
                            : [...gp.parkingModes, pm];
                          updateSurface(selectedSurface.id, {
                            genParams: { ...gp, parkingModes: next },
                          });
                        }}
                        className={`rounded px-1.5 py-0.5 font-bold uppercase ${
                          active ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-400'
                        }`}
                      >
                        {pm === 'underground' ? 'UG' : pm === 'podium' ? 'POD' : 'SRF'}
                      </button>
                    );
                  })}
                </div>
              </div>
              <UndoSafeSlider
                label="Parking Ratio [spots/apt]"
                value={gp.parkingRatioPerApt}
                display={gp.parkingRatioPerApt.toFixed(2)}
                min={0}
                max={1.0}
                step={0.05}
                onStart={() => {}}
                onChange={(v) =>
                  updateSurface(
                    selectedSurface.id,
                    { genParams: { ...gp, parkingRatioPerApt: v } },
                    false
                  )
                }
              />
            </div>

            <div className="flex gap-1.5">
              <button
                onClick={() => generateInsideZone(selectedSurface.id)}
                className="flex-1 rounded-lg bg-violet-700 py-2 text-xs font-semibold text-white hover:bg-violet-800"
              >
                Generate Massing
              </button>
              <button
                onClick={() => clearZoneBuildings(selectedSurface.id)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                title="Clear unlocked buildings in this zone"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {selectedSurface.kind === 'parking' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-500">Typology</label>
                <select
                  value={selectedSurface.parkingKind ?? 'surface'}
                  onChange={(e) =>
                    updateSurface(selectedSurface.id, {
                      parkingKind: e.target.value as ParkingKind,
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                >
                  <option value="surface">Surface</option>
                  <option value="underground">Underground</option>
                  <option value="multi-storey">Multi-Storey</option>
                  <option value="elevated-courtyard">Elevated Courtyard</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-500">Deck Levels</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={selectedSurface.levels ?? 1}
                  onChange={(e) =>
                    updateSurface(selectedSurface.id, {
                      levels: Math.max(1, parseInt(e.target.value, 10) || 1),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono-num text-xs"
                />
              </div>
            </div>

            {/* Layout Tabs (Double rows | Perimeter) + Spot Angle */}
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Layout Mode</label>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                {(
                  [
                    { id: 'double-rows', label: 'Double rows' },
                    { id: 'perimeter', label: 'Perimeter' },
                  ] as const
                ).map((lm) => (
                  <button
                    key={lm.id}
                    onClick={() =>
                      updateSurface(selectedSurface.id, {
                        parkingParams: { ...pkgP, layout: lm.id },
                      })
                    }
                    className={`rounded-md py-1 transition ${
                      pkgP.layout === lm.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                    }`}
                  >
                    {lm.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Spot Angle [°]</label>
              <div className="grid grid-cols-5 gap-1">
                {([90, 75, 60, 45, 30] as const).map((ang) => (
                  <button
                    key={ang}
                    onClick={() =>
                      updateSurface(selectedSurface.id, {
                        parkingParams: { ...pkgP, spotAngleDeg: ang },
                      })
                    }
                    className={`rounded-md border py-1 font-mono-num text-[10.5px] font-semibold ${
                      pkgP.spotAngleDeg === ang
                        ? 'border-sky-600 bg-sky-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {ang}°
                  </button>
                ))}
              </div>
            </div>

            <UndoSafeSlider
              label="Drive Aisle Width [m]"
              value={pkgP.aisleWidthM}
              display={`${pkgP.aisleWidthM.toFixed(1)} m`}
              min={6.0}
              max={10.0}
              step={0.1}
              onStart={() => {}}
              onChange={(v) =>
                updateSurface(selectedSurface.id, { parkingParams: { ...pkgP, aisleWidthM: v } }, false)
              }
            />
            <div className="grid grid-cols-2 gap-2 text-[10.5px]">
              <label className="flex items-center justify-between rounded border border-slate-200 px-2 py-1">
                <span className="text-slate-500">Spot W</span>
                <input
                  type="number"
                  min={2}
                  max={4}
                  step={0.1}
                  value={pkgP.spotWidthM}
                  onChange={(e) =>
                    updateSurface(selectedSurface.id, {
                      parkingParams: { ...pkgP, spotWidthM: parseFloat(e.target.value) || 2.5 },
                    })
                  }
                  className="w-11 text-right font-mono-num font-bold"
                />
              </label>
              <label className="flex items-center justify-between rounded border border-slate-200 px-2 py-1">
                <span className="text-slate-500">Spot D</span>
                <input
                  type="number"
                  min={4}
                  max={7}
                  step={0.1}
                  value={pkgP.spotDepthM}
                  onChange={(e) =>
                    updateSurface(selectedSurface.id, {
                      parkingParams: { ...pkgP, spotDepthM: parseFloat(e.target.value) || 5.0 },
                    })
                  }
                  className="w-11 text-right font-mono-num font-bold"
                />
              </label>
            </div>
            <UndoSafeSlider
              label="Max Spots per Row (0 = no limit)"
              value={pkgP.maxSpotsPerRow}
              display={pkgP.maxSpotsPerRow === 0 ? 'Unlimited' : `${pkgP.maxSpotsPerRow} bays`}
              min={0}
              max={40}
              step={1}
              onStart={() => {}}
              onChange={(v) =>
                updateSurface(selectedSurface.id, { parkingParams: { ...pkgP, maxSpotsPerRow: v } }, false)
              }
            />

            <div className="space-y-0.5 rounded-lg bg-sky-50 px-3 py-1.5 text-xs text-sky-900">
              <div>
                Geometric Stalls ({pkgP.spotAngleDeg}°):{' '}
                <strong>
                  {parkingLayout?.totalBays ?? 0} bays ({parkingLayout?.baysPerLevel ?? 0}/lvl)
                </strong>
              </div>
              <div className="text-[10.5px] text-sky-700">
                Gross Est. Capacity: {computeParkingBays(selectedSurface)} bays
              </div>
            </div>
          </div>
        )}
        <button
          onClick={() => deleteSurface(selectedSurface.id)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete Surface
        </button>
      </div>
    );
  }

  if (selectedPad) {
    const cf = computeCutAndFill(site, [selectedPad]).padDetails[0];
    const modeVal = selectedPad.gradingMode ?? 'cut-and-fill';
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
        <div className="text-[10px] font-bold text-slate-400 uppercase">Terrain Grading Pad</div>
        <input
          value={selectedPad.name}
          onChange={(e) => updateTerrainPad(selectedPad.id, { name: e.target.value }, false)}
          className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-semibold text-slate-900"
        />
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5 text-[10.5px] font-semibold">
          {(
            [
              { id: 'cut-only', label: 'Cut' },
              { id: 'cut-and-fill', label: 'Cut & Fill' },
              { id: 'fill-only', label: 'Fill' },
            ] as const
          ).map((gm) => (
            <button
              key={gm.id}
              onClick={() => updateTerrainPad(selectedPad.id, { gradingMode: gm.id })}
              className={`rounded-md py-1 transition ${
                modeVal === gm.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
              }`}
            >
              {gm.label}
            </button>
          ))}
        </div>
        <UndoSafeSlider
          label="Elevation [m]"
          value={selectedPad.targetElevationM}
          display={`${selectedPad.targetElevationM >= 0 ? '+' : ''}${selectedPad.targetElevationM.toFixed(1)} m`}
          min={-27}
          max={45}
          step={0.5}
          onStart={() => commitUndoSnapshot()}
          onChange={(v) => updateTerrainPad(selectedPad.id, { targetElevationM: v }, false)}
        />
        <UndoSafeSlider
          label="Inclination / Batter [%]"
          value={selectedPad.inclinationPct ?? 67}
          display={`${selectedPad.inclinationPct ?? 67}%`}
          min={10}
          max={200}
          step={2}
          onStart={() => commitUndoSnapshot()}
          onChange={(v) => updateTerrainPad(selectedPad.id, { inclinationPct: v }, false)}
        />
        <UndoSafeSlider
          label="Corner Radius [m]"
          value={selectedPad.cornerRadiusM ?? 0}
          display={`${(selectedPad.cornerRadiusM ?? 0).toFixed(1)} m`}
          min={0}
          max={50}
          step={0.5}
          onStart={() => commitUndoSnapshot()}
          onChange={(v) => updateTerrainPad(selectedPad.id, { cornerRadiusM: v }, false)}
        />
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 text-xs">
          <div>
            Cut: <strong className="font-mono-num text-amber-700">{cf?.cutBcm ?? 0} BCM</strong>
          </div>
          <div>
            Fill: <strong className="font-mono-num text-emerald-700">{cf?.fillCcm ?? 0} CCM</strong>
          </div>
        </div>
        <button
          onClick={() => deleteTerrainPad(selectedPad.id)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete Grading Pad
        </button>
      </div>
    );
  }

  if (selectedTreeLine) {
    const isSingleTree = selectedTreeLine.points.length <= 1;
    const count = sampleTreeLinePositions(selectedTreeLine).length;
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
        <div className="text-[10px] font-bold text-slate-400 uppercase">
          {isSingleTree ? 'Single Tree' : `Tree Line (${count} trees)`}
        </div>
        <input
          value={selectedTreeLine.name}
          onChange={(e) => updateTreeLine(selectedTreeLine.id, { name: e.target.value }, false)}
          className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-semibold text-slate-900"
        />
        {!isSingleTree && (
          <UndoSafeSlider
            label="Spacing [m]"
            value={selectedTreeLine.spacingM}
            display={`${selectedTreeLine.spacingM.toFixed(1)} m`}
            min={2}
            max={50}
            step={0.5}
            onStart={() => commitUndoSnapshot()}
            onChange={(v) => updateTreeLine(selectedTreeLine.id, { spacingM: v }, false)}
          />
        )}
        <UndoSafeSlider
          label="Canopy Height [m]"
          value={selectedTreeLine.heightM}
          display={`${selectedTreeLine.heightM.toFixed(1)} m`}
          min={1}
          max={40}
          step={0.5}
          onStart={() => commitUndoSnapshot()}
          onChange={(v) => updateTreeLine(selectedTreeLine.id, { heightM: v }, false)}
        />
        <button
          onClick={() => deleteTreeLine(selectedTreeLine.id)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete {isSingleTree ? 'Tree' : 'Tree Line'}
        </button>
      </div>
    );
  }

  if (selectedOverlay) {
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
        <div className="text-[10px] font-bold text-slate-400 uppercase">Reference Image Overlay</div>
        <div className="text-sm font-semibold text-slate-900">{selectedOverlay.name}</div>
        <UndoSafeSlider
          label="Width [m]"
          value={selectedOverlay.widthM}
          display={`${selectedOverlay.widthM} m`}
          min={30}
          max={800}
          step={5}
          onStart={() => {}}
          onChange={(v) => updateReferenceOverlay(selectedOverlay.id, { widthM: v })}
        />
        <UndoSafeSlider
          label="Depth [m]"
          value={selectedOverlay.heightM}
          display={`${selectedOverlay.heightM} m`}
          min={30}
          max={800}
          step={5}
          onStart={() => {}}
          onChange={(v) => updateReferenceOverlay(selectedOverlay.id, { heightM: v })}
        />
        <UndoSafeSlider
          label="Rotation"
          value={selectedOverlay.rotationDeg}
          display={`${selectedOverlay.rotationDeg}°`}
          min={-180}
          max={180}
          step={1}
          onStart={() => {}}
          onChange={(v) => updateReferenceOverlay(selectedOverlay.id, { rotationDeg: v })}
        />
        <UndoSafeSlider
          label="Opacity"
          value={selectedOverlay.opacity}
          display={`${Math.round(selectedOverlay.opacity * 100)}%`}
          min={0.1}
          max={1}
          step={0.05}
          onStart={() => {}}
          onChange={(v) => updateReferenceOverlay(selectedOverlay.id, { opacity: v })}
        />
        {/* 2-Point Proportional Scale Calibration */}
        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2 text-[10.5px]">
          <div className="font-bold text-slate-700">Scale Calibration</div>
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1">
              <span className="text-slate-500">Current</span>
              <input
                type="number"
                min={1}
                value={calMeasuredM}
                onChange={(e) => setCalMeasuredM(Math.max(1, Number(e.target.value) || 50))}
                className="w-11 text-right font-mono-num font-bold"
              />
            </label>
            <label className="flex items-center justify-between rounded border border-slate-200 bg-white px-2 py-1">
              <span className="text-slate-500">Target</span>
              <input
                type="number"
                min={1}
                value={calTargetM}
                onChange={(e) => setCalTargetM(Math.max(1, Number(e.target.value) || 50))}
                className="w-11 text-right font-mono-num font-bold"
              />
            </label>
          </div>
          <button
            onClick={() => {
              const k = calTargetM / Math.max(1, calMeasuredM);
              updateReferenceOverlay(selectedOverlay.id, {
                widthM: Math.round(selectedOverlay.widthM * k),
                heightM: Math.round(selectedOverlay.heightM * k),
              });
              showToast(`Calibrated reference scale ×${k.toFixed(2)}`);
            }}
            className="w-full rounded bg-slate-800 py-1 font-semibold text-white hover:bg-slate-900"
          >
            Apply Scale Factor
          </button>
        </div>
        <button
          onClick={() => deleteReferenceOverlay(selectedOverlay.id)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <Trash2 className="h-3.5 w-3.5" /> Remove Reference Overlay
        </button>
      </div>
    );
  }

  if (!selectedBuilding) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
        Click any building, surface, grading pad, or tree line in the 3D viewport to edit its
        properties, push/pull walls, rotate, or adjust parameters.
      </div>
    );
  }

  const bm = kpis.buildingMetrics.find((m) => m.id === selectedBuilding.id);
  const isEditingVertices = toolMode === 'edit-vertices';
  const hasHole = Boolean(selectedBuilding.hole && selectedBuilding.hole.length >= 3);

  const handleToggleCourtyardHole = () => {
    if (selectedBuilding.locked) {
      showToast('Unlock this building first to modify its courtyard cutout');
      return;
    }
    if (hasHole) {
      updateBuilding(selectedBuilding.id, { hole: undefined }, true);
      showToast(`Removed courtyard cutout from ${selectedBuilding.name}`);
      return;
    }

    const obb = orientedBoundingBox(selectedBuilding.footprint);
    if (obb.width < 16 || obb.depth < 16) {
      showToast('Footprint is too small for a central courtyard cutout (min ~16m × 16m)');
      return;
    }

    // Create a clean inner courtyard cutout aligned to the footprint OBB (or scaled copy for polygons)
    const hole =
      selectedBuilding.footprint.length === 4
        ? makeRectPolygon(obb.cx, obb.cz, obb.width * 0.48, obb.depth * 0.48, obb.angleRad)
        : scalePolygon(selectedBuilding.footprint, 0.48, 0.48);

    updateBuilding(selectedBuilding.id, { hole }, true);
    showToast(`Added central courtyard cutout to ${selectedBuilding.name}`);
  };

  return (
    <div className="space-y-3.5">
      {/* Name + Lock */}
      <div className="flex items-center justify-between gap-2">
        <input
          value={selectedBuilding.name}
          onFocus={() => commitUndoSnapshot()}
          onChange={(e) =>
            updateBuilding(selectedBuilding.id, { name: e.target.value }, false)
          }
          className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
        />
        <button
          onClick={() => toggleLockBuilding(selectedBuilding.id)}
          className={`flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
            selectedBuilding.locked
              ? 'border-amber-300 bg-amber-50 text-amber-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          {selectedBuilding.locked ? (
            <>
              <Lock className="h-3.5 w-3.5" /> Locked
            </>
          ) : (
            <>
              <Unlock className="h-3.5 w-3.5" /> Lock
            </>
          )}
        </button>
      </div>

      {/* Diagnostic Badges (Setback, Height, Overlap, Refuge Floors) */}
      {(bm?.encroachesSetback ||
        bm?.exceedsMaxHeight ||
        bm?.overlapsOther ||
        (bm?.refugeFloorsNeeded ?? 0) > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {bm?.encroachesSetback && (
            <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
              <ShieldAlert className="h-3 w-3" /> Setback Encroachment
            </span>
          )}
          {bm?.exceedsMaxHeight && (
            <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
              <AlertTriangle className="h-3 w-3" /> Exceeds Height Limit
            </span>
          )}
          {bm?.overlapsOther && (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              <AlertTriangle className="h-3 w-3" /> Overlaps Volume
            </span>
          )}
          {(bm?.refugeFloorsNeeded ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono-num text-[10px] font-semibold text-indigo-800">
              {bm?.refugeFloorsNeeded} Refuge Floor{(bm?.refugeFloorsNeeded ?? 0) > 1 ? 's' : ''}{' '}
              Req (&gt;25F)
            </span>
          )}
        </div>
      )}

      {/* Live Summary for Selected Volume */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div>
            <div className="text-[10px] text-slate-500">Top Height</div>
            <div className="font-mono-num text-xs font-bold text-slate-900">
              {fmtLen(computeBuildingTotalHeight(selectedBuilding), unitSystem)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Total GFA</div>
            <div className="font-mono-num text-xs font-bold text-slate-900">
              {fmtArea(bm?.gfaSqm ?? 0, unitSystem)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Units</div>
            <div className="font-mono-num text-xs font-bold text-emerald-700">
              {bm?.unitCount ?? 0}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5 border-t border-slate-200/80 pt-2 text-[10px]">
          <div className="flex items-center justify-between rounded-md bg-white px-2 py-1 border border-slate-200/70">
            <span className="text-slate-500">Domestic GFA</span>
            <strong className="font-mono-num text-emerald-700">
              {fmtArea(bm?.domesticGfaSqm ?? 0, unitSystem)}
            </strong>
          </div>
          <div className="flex items-center justify-between rounded-md bg-white px-2 py-1 border border-slate-200/70">
            <span className="text-slate-500">Non-Dom GFA</span>
            <strong className="font-mono-num text-amber-700">
              {fmtArea(bm?.nonDomesticGfaSqm ?? 0, unitSystem)}
            </strong>
          </div>
        </div>
      </div>

      {/* Geometry & Storeys (Undo-safe sliders: commitUndoSnapshot on pointerDown, recordUndo=false on change) */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
        <div className="text-xs font-semibold text-slate-800">Geometry & Storeys</div>
        <UndoSafeSlider
          label="Floors"
          value={selectedBuilding.floors}
          display={`${selectedBuilding.floors} F`}
          min={1}
          max={55}
          step={1}
          onStart={commitUndoSnapshot}
          onChange={(v) => updateBuilding(selectedBuilding.id, { floors: v }, false)}
        />
        <UndoSafeSlider
          label="Typical Floor Height"
          value={selectedBuilding.floorHeight}
          display={fmtLen(selectedBuilding.floorHeight, unitSystem, 2)}
          min={2.6}
          max={5.0}
          step={0.05}
          onStart={commitUndoSnapshot}
          onChange={(v) => updateBuilding(selectedBuilding.id, { floorHeight: v }, false)}
        />
        <UndoSafeSlider
          label="Ground Floor Height"
          value={selectedBuilding.groundFloorHeight}
          display={fmtLen(selectedBuilding.groundFloorHeight, unitSystem, 1)}
          min={2.8}
          max={7.5}
          step={0.1}
          onStart={commitUndoSnapshot}
          onChange={(v) => updateBuilding(selectedBuilding.id, { groundFloorHeight: v }, false)}
        />
        <UndoSafeSlider
          label="Base Elevation (Podium Deck)"
          value={selectedBuilding.baseElevation}
          display={fmtLen(selectedBuilding.baseElevation, unitSystem, 1)}
          min={0}
          max={30}
          step={0.5}
          onStart={commitUndoSnapshot}
          onChange={(v) => updateBuilding(selectedBuilding.id, { baseElevation: v }, false)}
        />
        <UndoSafeSlider
          label="Core / Circulation Loss"
          value={Math.round(selectedBuilding.coreRatio * 100)}
          display={`${Math.round(selectedBuilding.coreRatio * 100)}%`}
          min={10}
          max={38}
          step={1}
          onStart={commitUndoSnapshot}
          onChange={(v) => updateBuilding(selectedBuilding.id, { coreRatio: v / 100 }, false)}
        />
      </div>

      {/* SBDG Greenery, Sky Garden & Courtyard Cutout */}
      <div className="space-y-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-950">
          <Leaf className="h-3.5 w-3.5 text-emerald-600" />
          <span>SBDG Greenery, Sky Garden & Void</span>
        </div>

        <UndoSafeSlider
          label="Roof / Podium Greenery"
          value={selectedBuilding.roofGreenPct ?? 25}
          display={`${selectedBuilding.roofGreenPct ?? 25}%`}
          min={0}
          max={100}
          step={5}
          onStart={commitUndoSnapshot}
          onChange={(v) => updateBuilding(selectedBuilding.id, { roofGreenPct: v }, false)}
        />

        <label className="flex cursor-pointer items-center justify-between rounded-lg border border-emerald-200/70 bg-white px-2.5 py-2 text-xs">
          <div className="flex items-center gap-1.5">
            <Trees className="h-3.5 w-3.5 text-emerald-600" />
            <div>
              <div className="font-medium text-slate-800">Sky Garden / Communal Podium</div>
              <div className="text-[10px] text-slate-500">
                Uncapped APP-151 exemption + SBDG permeability credit
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(selectedBuilding.hasSkyGarden)}
            onChange={(e) =>
              updateBuilding(selectedBuilding.id, { hasSkyGarden: e.target.checked }, true)
            }
            className="h-4 w-4 accent-emerald-600"
          />
        </label>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={handleToggleCourtyardHole}
            className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              hasHole
                ? 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SquareDashedBottom className="h-3.5 w-3.5" />
            {hasHole ? 'Remove Courtyard' : '+ Courtyard Hole'}
          </button>

          <button
            onClick={() => setToolMode(isEditingVertices ? 'select' : 'edit-vertices')}
            className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-[11px] font-semibold transition ${
              isEditingVertices
                ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700'
            }`}
            title="Drag polygon corners or insert/remove vertices in 3D (Shortcut: E)"
          >
            <Edit3 className="h-3.5 w-3.5" />
            {isEditingVertices ? 'Editing (E)' : 'Edit Vertices (E)'}
          </button>
        </div>
      </div>

      {/* Program & Roof */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
        <div className="text-xs font-semibold text-slate-800">Program & Roof</div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11px] text-slate-500">Ground Floor Use</label>
            <select
              value={selectedBuilding.groundFloorUse}
              onChange={(e) =>
                updateBuilding(selectedBuilding.id, {
                  groundFloorUse: e.target.value as BuildingUse,
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
            >
              <option value="commercial">Commercial / Retail</option>
              <option value="residential">Residential</option>
              <option value="office">Office</option>
              <option value="mixed">Mixed-Use</option>
              <option value="civic">Civic / Community</option>
              <option value="parking">Parking</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-500">Upper Floors Use</label>
            <select
              value={selectedBuilding.upperFloorsUse}
              onChange={(e) =>
                updateBuilding(selectedBuilding.id, {
                  upperFloorsUse: e.target.value as BuildingUse,
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
            >
              <option value="residential">Residential</option>
              <option value="office">Office</option>
              <option value="commercial">Commercial</option>
              <option value="mixed">Mixed-Use</option>
              <option value="civic">Civic</option>
              <option value="parking">Parking</option>
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">Roof Profile</label>
          <div className="grid grid-cols-4 gap-1">
            {(['flat', 'stepped', 'gabled', 'mono-pitch'] as RoofStyle[]).map((rs) => (
              <button
                key={rs}
                onClick={() => updateBuilding(selectedBuilding.id, { roofStyle: rs })}
                className={`rounded-lg border py-1.5 text-[11px] font-medium capitalize ${
                  selectedBuilding.roofStyle === rs
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {rs === 'mono-pitch' ? 'Mono' : rs}
              </button>
            ))}
          </div>
        </div>

        {/* MLP Phasing, Vertical Expansion & Faculty Tag */}
        <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2">
          <div>
            <label className="mb-1 block text-[11px] text-slate-500">Development Phase</label>
            <select
              value={selectedBuilding.phase ?? '1A'}
              onChange={(e) =>
                updateBuilding(selectedBuilding.id, {
                  phase: e.target.value as DevelopmentPhase,
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
            >
              <option value="1A">Phase 1A (Initial)</option>
              <option value="1B">Phase 1B (Near-Term)</option>
              <option value="2">Phase 2 (Expansion)</option>
              <option value="future">Future Reserve</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-500">Future Overbuild (+F)</label>
            <input
              type="number"
              min={0}
              max={30}
              value={selectedBuilding.futureExtraFloors ?? 0}
              onChange={(e) =>
                updateBuilding(selectedBuilding.id, {
                  futureExtraFloors: Math.max(0, parseInt(e.target.value, 10) || 0),
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono-num text-xs"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            value={selectedBuilding.facultyTag ?? ''}
            onFocus={() => commitUndoSnapshot()}
            onChange={(e) =>
              updateBuilding(selectedBuilding.id, { facultyTag: e.target.value }, false)
            }
            placeholder="Faculty / Zone Tag (e.g. FENG, FCMS, Global Academy)"
            className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none"
          />
          <button
            onClick={() => setShowProceduralFacade(!showProceduralFacade)}
            className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
              showProceduralFacade
                ? 'border-rose-700 bg-rose-800 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Facade
          </button>
        </div>
      </div>

      {/* Per-Floor Section & Underground Basements (Hektar Level Stack) */}
      <div className="rounded-xl border border-slate-200 p-3">
        <button
          onClick={() => setFloorStackOpen(!floorStackOpen)}
          className="flex w-full items-center justify-between text-xs font-semibold text-slate-800"
        >
          <span className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-slate-500" />
            <span>
              Building Section ({selectedBuilding.basementFloors ?? 0} UG · {selectedBuilding.floors}F)
            </span>
          </span>
          {floorStackOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          )}
        </button>

        {floorStackOpen && (
          <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2">
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                <span className="text-slate-600">Basements</span>
                <input
                  type="number"
                  min={0}
                  max={6}
                  value={selectedBuilding.basementFloors ?? 0}
                  onChange={(e) =>
                    updateBuilding(selectedBuilding.id, {
                      basementFloors: Math.max(0, Math.min(6, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-10 text-right font-mono-num font-bold"
                />
              </label>
              <select
                value={selectedBuilding.basementUse ?? 'parking'}
                onChange={(e) =>
                  updateBuilding(selectedBuilding.id, {
                    basementUse: e.target.value as BuildingUse,
                  })
                }
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px]"
              >
                <option value="parking">UG Parking</option>
                <option value="commercial">UG Commercial</option>
                <option value="civic">UG Civic</option>
              </select>
            </div>

            <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5 text-[10.5px]">
              {getBuildingFloorStack(selectedBuilding)
                .slice()
                .reverse()
                .map((lv) => (
                  <div
                    key={lv.levelLabel}
                    className={`flex items-center gap-1.5 rounded border px-2 py-1 ${
                      lv.isBasement
                        ? 'border-slate-200 bg-slate-100/80 text-slate-600'
                        : 'border-slate-100 bg-slate-50'
                    }`}
                  >
                    <span className="w-16 shrink-0 font-mono-num font-semibold text-slate-700">
                      {lv.levelLabel}
                    </span>
                    <span className="w-12 shrink-0 font-mono-num text-[9.5px] text-slate-400">
                      {lv.elevationM >= 0 ? '+' : ''}
                      {lv.elevationM.toFixed(1)}
                    </span>
                    {!lv.isBasement && (
                      <>
                        <input
                          type="number"
                          min={2.4}
                          max={8.0}
                          step={0.1}
                          value={lv.heightM}
                          onChange={(e) => {
                            const nextH = Math.max(2.4, Number(e.target.value) || lv.heightM);
                            const existing = selectedBuilding.floorOverrides ?? [];
                            const nextOvs = existing.filter((o) => o.floorIndex !== lv.floorIndex);
                            nextOvs.push({
                              floorIndex: lv.floorIndex,
                              heightM: nextH,
                              use: lv.use,
                            });
                            updateBuilding(selectedBuilding.id, { floorOverrides: nextOvs }, false);
                          }}
                          className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-center font-mono-num"
                        />
                        <select
                          value={lv.use}
                          onChange={(e) => {
                            const nextUse = e.target.value as BuildingUse;
                            const existing = selectedBuilding.floorOverrides ?? [];
                            const nextOvs = existing.filter((o) => o.floorIndex !== lv.floorIndex);
                            nextOvs.push({
                              floorIndex: lv.floorIndex,
                              heightM: lv.heightM,
                              use: nextUse,
                            });
                            updateBuilding(selectedBuilding.id, { floorOverrides: nextOvs });
                          }}
                          className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px]"
                        >
                          <option value="residential">Res</option>
                          <option value="commercial">Com</option>
                          <option value="office">Off</option>
                          <option value="mixed">Mix</option>
                          <option value="civic">Civic</option>
                          <option value="parking">Pkg</option>
                        </select>
                      </>
                    )}
                    {lv.isBasement && (
                      <span className="ml-auto text-[10px] capitalize text-slate-500">
                        {lv.heightM.toFixed(1)}m · {lv.use}
                      </span>
                    )}
                  </div>
                ))}
            </div>
            {(selectedBuilding.floorOverrides?.length ?? 0) > 0 && (
              <button
                onClick={() => updateBuilding(selectedBuilding.id, { floorOverrides: undefined })}
                className="w-full rounded border border-slate-200 py-1 text-[10.5px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Reset Per-Floor Overrides
              </button>
            )}
          </div>
        )}
      </div>

      {/* Geometric Type Plan Settings (Hektar 3-Mode Layout + Live Unit Distribution) */}
      {(() => {
        const fp = solveBuildingFloorplan(selectedBuilding, scenario.unitMix);
        const tp: TypePlanSettings = { ...DEFAULT_TYPE_PLAN_SETTINGS, ...selectedBuilding.typePlan };
        const siteAngleDeg = (orientedBoundingBox(site.boundary).angleRad * 180) / Math.PI;
        const bldAngleDeg = (orientedBoundingBox(selectedBuilding.footprint).angleRad * 180) / Math.PI;
        const patchTp = (patch: Partial<TypePlanSettings>) =>
          updateBuilding(selectedBuilding.id, { typePlan: { ...tp, ...patch } }, false);

        return (
          <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 text-[11px]">
            <div className="flex items-center justify-between font-bold text-indigo-950">
              <button
                onClick={() => setTypePlanOpen(!typePlanOpen)}
                className="flex items-center gap-1"
              >
                {typePlanOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                <span>Type Plan ({fp.effectiveMode})</span>
              </button>
              <button
                onClick={() => rotateBuildingBy(selectedBuilding.id, siteAngleDeg - bldAngleDeg)}
                className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50"
                title="Align building parallel to site boundary principal axis"
              >
                Align to Site
              </button>
            </div>

            <div className="flex justify-between text-slate-600">
              <span>
                Cores: <strong className="font-mono-num">{fp.cores.length}</strong> · Units/Flr:{' '}
                <strong className="font-mono-num">{fp.unitsPerFloor.length}</strong>
              </span>
              <span>
                Geom Units:{' '}
                <strong className="font-mono-num text-emerald-700">{fp.totalGeometricUnits}</strong>
              </span>
            </div>

            {typePlanOpen && (
              <div className="space-y-2 border-t border-indigo-200/70 pt-2">
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-white p-0.5 text-[10px] font-semibold">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'sectional', label: 'Section' },
                      { id: 'corridor', label: 'Corridor' },
                      { id: 'gallery', label: 'Gallery' },
                    ] as Array<{ id: TypePlanMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      onClick={() =>
                        updateBuilding(selectedBuilding.id, { typePlan: { ...tp, mode: m.id } })
                      }
                      className={`rounded py-1 transition ${
                        tp.mode === m.id ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="text-[9.5px] text-slate-500">
                  Depth {fp.widthSuitability.obbDepthM}m · Rec:{' '}
                  {fp.widthSuitability.galleryOk
                    ? 'Gallery (7–13m)'
                    : fp.widthSuitability.sectionalOk
                      ? 'Sectional (11–19m)'
                      : 'Corridor (14–22m)'}
                </div>

                {/* Live Unit Distribution Current % vs Target % */}
                <div className="rounded-lg border border-indigo-100 bg-white p-2">
                  <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-slate-600">
                    <span>Unit Distribution [%]</span>
                    <button
                      onClick={() => setInspectorTab('units')}
                      className="text-indigo-700 hover:underline"
                    >
                      Edit Targets
                    </button>
                  </div>
                  <div className="space-y-0.5 text-[10px]">
                    {fp.unitDistribution.map((row) => (
                      <div key={row.unitTypeId} className="flex items-center justify-between font-mono-num">
                        <span className="font-sans text-slate-700">{row.name}</span>
                        <span>
                          {row.currentPct}%{' '}
                          <span
                            className={`font-bold ${
                              row.deltaPct === 0
                                ? 'text-slate-400'
                                : row.deltaPct > 0
                                  ? 'text-emerald-600'
                                  : 'text-amber-600'
                            }`}
                          >
                            {row.deltaPct >= 0 ? `+${row.deltaPct}` : row.deltaPct}
                          </span>{' '}
                          / {row.targetPct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {fp.effectiveMode !== 'sectional' && (
                  <div className="space-y-1.5 rounded-lg border border-indigo-100 bg-white p-2 text-[10px]">
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="flex items-center justify-between">
                        <span className="text-slate-500">CC Dist [m]</span>
                        <input
                          type="number"
                          min={4}
                          max={16}
                          step={0.5}
                          value={tp.ccDistanceM}
                          onChange={(e) => patchTp({ ccDistanceM: parseFloat(e.target.value) || 7.2 })}
                          className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right font-mono-num"
                        />
                      </label>
                      <label className="flex items-center justify-between">
                        <span className="text-slate-500">Double Exit</span>
                        <input
                          type="number"
                          min={15}
                          max={60}
                          step={2}
                          value={tp.doubleExitDistM}
                          onChange={(e) => patchTp({ doubleExitDistM: parseFloat(e.target.value) || 30 })}
                          className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right font-mono-num"
                        />
                      </label>
                      <label className="flex items-center justify-between">
                        <span className="text-slate-500">Core Pos</span>
                        <select
                          value={tp.corePlacement}
                          onChange={(e) =>
                            patchTp({ corePlacement: e.target.value as TypePlanSettings['corePlacement'] })
                          }
                          className="rounded border border-slate-200 px-1 py-0.5 text-[10px]"
                        >
                          <option value="distributed">Auto</option>
                          <option value="start">Start</option>
                          <option value="end">End</option>
                        </select>
                      </label>
                      <label className="flex items-center justify-between">
                        <span className="text-slate-500">Corr W [m]</span>
                        <input
                          type="number"
                          min={1.2}
                          max={4.0}
                          step={0.1}
                          value={tp.corridorWidthM}
                          onChange={(e) => patchTp({ corridorWidthM: parseFloat(e.target.value) || 1.8 })}
                          className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right font-mono-num"
                        />
                      </label>
                    </div>
                    {fp.effectiveMode === 'gallery' && (
                      <div className="grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-1">
                        <label className="flex items-center justify-between">
                          <span className="text-slate-500">Balcony [m]</span>
                          <input
                            type="number"
                            min={0.5}
                            max={4.0}
                            step={0.2}
                            value={tp.balconyWidthM}
                            onChange={(e) => patchTp({ balconyWidthM: parseFloat(e.target.value) || 1.5 })}
                            className="w-12 rounded border border-slate-200 px-1 py-0.5 text-right font-mono-num"
                          />
                        </label>
                        <label className="flex items-center justify-between">
                          <span className="text-slate-500">Side</span>
                          <select
                            value={tp.balconySide}
                            onChange={(e) =>
                              patchTp({ balconySide: e.target.value as 'left' | 'right' })
                            }
                            className="rounded border border-slate-200 px-1 py-0.5 text-[10px]"
                          >
                            <option value="left">Left</option>
                            <option value="right">Right</option>
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Transform & Actions */}
      <div className="space-y-2 rounded-xl border border-slate-200 p-3">
        <div className="text-xs font-semibold text-slate-800">Transform Footprint</div>
        <div className="grid grid-cols-4 gap-1.5">
          <button
            onClick={() => rotateBuildingBy(selectedBuilding.id, -15)}
            className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-1.5 text-xs hover:bg-slate-50"
          >
            <RotateCw className="h-3 w-3 -scale-x-100" /> -15°
          </button>
          <button
            onClick={() => rotateBuildingBy(selectedBuilding.id, 15)}
            className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-1.5 text-xs hover:bg-slate-50"
          >
            <RotateCw className="h-3 w-3" /> +15°
          </button>
          <button
            onClick={() => scaleBuildingBy(selectedBuilding.id, 0.9, 0.9)}
            className="rounded-lg border border-slate-200 py-1.5 text-xs hover:bg-slate-50"
          >
            -10%
          </button>
          <button
            onClick={() => scaleBuildingBy(selectedBuilding.id, 1.1, 1.1)}
            className="rounded-lg border border-slate-200 py-1.5 text-xs hover:bg-slate-50"
          >
            +10%
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => pushPullBuildingEdge(selectedBuilding.id, 0, 2, true)}
            className="rounded-lg border border-amber-200 bg-amber-50/70 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
          >
            Push Front Wall +2m
          </button>
          <button
            onClick={() => pushPullBuildingEdge(selectedBuilding.id, 0, -2, true)}
            className="rounded-lg border border-slate-200 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            Pull Front Wall -2m
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            onClick={() => duplicateBuilding(selectedBuilding.id)}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Copy className="h-3.5 w-3.5" /> Duplicate
          </button>
          <button
            onClick={() => deleteBuilding(selectedBuilding.id)}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      </div>
    </div>
  );
};

const UndoSafeSlider: React.FC<{
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onStart: () => void;
  onChange: (v: number) => void;
}> = ({ label, value, display, min, max, step, onStart, onChange }) => (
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
      onPointerDown={onStart}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-emerald-600"
    />
  </div>
);
