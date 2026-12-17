import React, { useRef, useState } from 'react';
import {
  Building2,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Map,
  Mountain,
  Trash2,
  Trees,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import type { Scenario } from '../../types/studio';

export const ObjectsLayersTab: React.FC<{ scenario: Scenario }> = ({ scenario }) => {
  const [subTab, setSubTab] = useState<'layers' | 'objects'>('layers');
  const [layerCat, setLayerCat] = useState<'all' | 'admin' | 'topo' | 'scene'>('all');

  const site = useStudioStore((s) => s.site);
  const layers = useStudioStore((s) => s.layers);
  const layerOpacities = useStudioStore((s) => s.layerOpacities);
  const selectedObjectRef = useStudioStore((s) => s.selectedObjectRef);
  const terrainGrid = useStudioStore((s) => s.terrainGrid);
  const hkLots = useStudioStore((s) => s.hkLots);

  const updateLayers = useStudioStore((s) => s.updateLayers);
  const setLayerOpacity = useStudioStore((s) => s.setLayerOpacity);
  const updateContextBuilding = useStudioStore((s) => s.updateContextBuilding);
  const loadRealDemTerrain = useStudioStore((s) => s.loadRealDemTerrain);
  const refreshHkGisLayers = useStudioStore((s) => s.refreshHkGisLayers);
  const adoptHkLotAsSite = useStudioStore((s) => s.adoptHkLotAsSite);
  const selectBuilding = useStudioStore((s) => s.selectBuilding);
  const selectObject = useStudioStore((s) => s.selectObject);
  const deleteBuilding = useStudioStore((s) => s.deleteBuilding);
  const deleteSurface = useStudioStore((s) => s.deleteSurface);
  const deleteTerrainPad = useStudioStore((s) => s.deleteTerrainPad);
  const deleteTreeLine = useStudioStore((s) => s.deleteTreeLine);
  const addReferenceOverlay = useStudioStore((s) => s.addReferenceOverlay);
  const updateReferenceOverlay = useStudioStore((s) => s.updateReferenceOverlay);
  const deleteReferenceOverlay = useStudioStore((s) => s.deleteReferenceOverlay);

  const hiddenCtxCount = site.contextBuildings.filter((c) => c.hidden).length;

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const surfaces = scenario.surfaces ?? [];
  const pads = scenario.terrainPads ?? [];
  const treeLines = scenario.treeLines ?? [];
  const overlays = scenario.referenceOverlays ?? [];

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      addReferenceOverlay({
        id: `ov-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        dataUrl,
        center: [0, 0],
        widthM: 180,
        heightM: 140,
        rotationDeg: 0,
        opacity: 0.72,
        visible: true,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-3">
      {/* Sub-tab Pill Switcher */}
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
        <button
          onClick={() => setSubTab('layers')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
            subTab === 'layers'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Layers &amp; GIS</span>
        </button>
        <button
          onClick={() => setSubTab('objects')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
            subTab === 'objects'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Building2 className="h-3.5 w-3.5" />
          <span>
            Objects (
            {scenario.buildings.length + surfaces.length + pads.length + treeLines.length})
          </span>
        </button>
      </div>

      {subTab === 'layers' ? (
        <div className="space-y-3">
          {/* Upload Reference Overlay */}
          <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/50 p-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleUploadImage}
              className="hidden"
            />
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-900">Reference Plan Image</div>
                <div className="text-[11px] text-slate-500">
                  Drape PNG / JPEG site plan on ground
                </div>
              </div>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>Upload</span>
              </button>
            </div>
          </div>

          {/* Layer Category Pills */}
          <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 text-[10.5px] font-semibold">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'admin', label: 'Admin' },
                { id: 'topo', label: 'Topo' },
                { id: 'scene', label: '3D Scene' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                onClick={() => setLayerCat(cat.id)}
                className={`rounded-md py-1 transition ${
                  layerCat === cat.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* GIS & Planning Map Layers (Hektar Parity with Opacity Sliders) */}
          {(layerCat === 'all' || layerCat === 'admin' || layerCat === 'topo') && (
          <div className="space-y-1.5 rounded-xl border border-slate-200 p-3">
            <div className="mb-1 flex items-center justify-between gap-1.5 text-xs font-bold text-slate-900">
              <span className="flex items-center gap-1.5">
                <Map className="h-3.5 w-3.5 text-emerald-600" />
                <span>3D Terrain &amp; HK GIS Layers</span>
              </span>
              <button
                onClick={() => void refreshHkGisLayers()}
                className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-200"
              >
                Sync HK GIS
              </button>
            </div>

            {(layerCat === 'all' || layerCat === 'topo') && (
              <>
                <LayerToggleRow
                  label={`3D Sculpted Topography (${terrainGrid.source})`}
                  checked={layers.terrain3d}
                  onChange={(v) => updateLayers({ terrain3d: v })}
                />
                <button
                  onClick={() => void loadRealDemTerrain()}
                  className="mb-1 w-full rounded-lg border border-emerald-200 bg-emerald-50/70 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Fetch Live 3D DEM Topography (Terrarium)
                </button>
                <LayerToggleRow
                  label="Height Curves (2m Contours)"
                  checked={layers.contours2m}
                  onChange={(v) => updateLayers({ contours2m: v })}
                  opacity={layerOpacities.contours2m ?? 0.55}
                  onOpacity={(op) => setLayerOpacity('contours2m', op)}
                />
                <LayerToggleRow
                  label="Satellite Imagery"
                  checked={layers.satelliteImagery}
                  onChange={(v) => updateLayers({ satelliteImagery: v })}
                  opacity={layerOpacities.satelliteImagery ?? 0.72}
                  onOpacity={(op) => setLayerOpacity('satelliteImagery', op)}
                />
                <LayerToggleRow
                  label="Street Map Ground Tiles (OSM)"
                  checked={layers.mapTiles}
                  onChange={(v) => updateLayers({ mapTiles: v })}
                />
              </>
            )}

            {(layerCat === 'all' || layerCat === 'admin') && (
              <>
                <LayerToggleRow
                  label="Hong Kong Outline Zoning Plans (OZP)"
                  checked={layers.hkOzp}
                  onChange={(v) => updateLayers({ hkOzp: v })}
                  opacity={layerOpacities.hkOzp ?? 0.28}
                  onOpacity={(op) => setLayerOpacity('hkOzp', op)}
                />
                <LayerToggleRow
                  label="CSDI Cadastral Lots (Click Lot in 3D)"
                  checked={layers.hkCsdiLots}
                  onChange={(v) => updateLayers({ hkCsdiLots: v })}
                  opacity={layerOpacities.hkCsdiLots ?? 0.22}
                  onOpacity={(op) => setLayerOpacity('hkCsdiLots', op)}
                />
                {layers.hkCsdiLots && hkLots.length > 0 && (
                  <div className="space-y-1 rounded-lg bg-sky-50/70 p-2 text-[10.5px]">
                    <div className="font-bold text-sky-900">Click Lot to Adopt as Site:</div>
                    {hkLots.slice(0, 5).map((lot) => (
                      <button
                        key={lot.id}
                        onClick={() => adoptHkLotAsSite(lot.id)}
                        className="flex w-full items-center justify-between rounded bg-white px-2 py-1 text-left text-slate-700 hover:bg-sky-100"
                      >
                        <span className="truncate font-medium">{lot.lotNumber}</span>
                        <span className="font-mono-num text-[10px] text-slate-500">
                          {lot.areaSqm.toLocaleString()} m²
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          )}

          {/* 3D Studio Layers */}
          {(layerCat === 'all' || layerCat === 'scene') && (
          <div className="space-y-1.5 rounded-xl border border-slate-200 p-3">
            <div className="mb-1 text-xs font-bold text-slate-900">3D Scene Visibility</div>
            <LayerToggleRow
              label="Floorplan Units & Corridors (2D / Unit Mix)"
              checked={layers.floorplanUnits}
              onChange={(v) => updateLayers({ floorplanUnits: v })}
            />
            <LayerToggleRow
              label="Site Boundary & Setback"
              checked={layers.siteBoundary}
              onChange={(v) => updateLayers({ siteBoundary: v, setbackEnvelope: v })}
            />
            <LayerToggleRow
              label="3D Max-Height Statutory Envelope"
              checked={Boolean(layers.statutoryEnvelope3d)}
              onChange={(v) => updateLayers({ statutoryEnvelope3d: v })}
            />
            <LayerToggleRow
              label="3D View-Corridor Sightlines"
              checked={Boolean(layers.viewCorridors3d)}
              onChange={(v) => updateLayers({ viewCorridors3d: v })}
            />
            <LayerToggleRow
              label="Site Surfaces & Tree Lines"
              checked={layers.siteSurfaces}
              onChange={(v) => updateLayers({ siteSurfaces: v })}
            />
            <LayerToggleRow
              label="Reference Overlays"
              checked={layers.referenceOverlays}
              onChange={(v) => updateLayers({ referenceOverlays: v })}
            />
            <LayerToggleRow
              label="Circulation Cores"
              checked={layers.circulationCores}
              onChange={(v) => updateLayers({ circulationCores: v })}
            />
            <LayerToggleRow
              label={`Context Buildings (${site.contextBuildings.length})`}
              checked={layers.contextBuildings}
              onChange={(v) => updateLayers({ contextBuildings: v })}
            />
            <LayerToggleRow
              label="Context Trees (Surrounding)"
              checked={layers.contextTrees}
              onChange={(v) => updateLayers({ contextTrees: v })}
            />
            <LayerToggleRow
              label="Floor Split Lines"
              checked={layers.floorLines}
              onChange={(v) => updateLayers({ floorLines: v })}
            />
            <LayerToggleRow
              label="Floating Block Labels"
              checked={layers.buildingLabels}
              onChange={(v) => updateLayers({ buildingLabels: v })}
            />
            <LayerToggleRow
              label="3D Reference Grid"
              checked={layers.grid}
              onChange={(v) => updateLayers({ grid: v })}
            />
          </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Site Boundary Quick Inspect */}
          <button
            onClick={() => selectObject({ kind: 'site-boundary', id: 'site' })}
            className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              selectedObjectRef?.kind === 'site-boundary'
                ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <span>Site Boundary &amp; Setback Offset</span>
            <span className="text-[10.5px] text-emerald-700">Edit Properties →</span>
          </button>
          {/* Proposed Buildings */}
          <ObjectGroup title={`Proposed Buildings (${scenario.buildings.length})`}>
            {scenario.buildings.length === 0 ? (
              <div className="text-[11px] text-slate-400">No proposed buildings yet.</div>
            ) : (
              scenario.buildings.map((b) => (
                <ObjectListRow
                  key={b.id}
                  label={b.name}
                  meta={`${b.floors}F · ${b.upperFloorsUse}`}
                  selected={
                    selectedObjectRef?.kind === 'building' && selectedObjectRef.id === b.id
                  }
                  onSelect={() => selectBuilding(b.id)}
                  onDelete={() => deleteBuilding(b.id)}
                />
              ))
            )}
          </ObjectGroup>

          {/* Site Surfaces & Zones */}
          <ObjectGroup title={`Zones & Site Surfaces (${surfaces.length})`}>
            {surfaces.length === 0 ? (
              <div className="text-[11px] text-slate-400">
                Use bottom Surfaces tool to add Park, Road, Parking, Gen or Stat zones.
              </div>
            ) : (
              surfaces.map((s) => (
                <ObjectListRow
                  key={s.id}
                  label={s.name}
                  meta={s.kind}
                  selected={
                    selectedObjectRef?.kind === 'surface' && selectedObjectRef.id === s.id
                  }
                  onSelect={() => selectObject({ kind: 'surface', id: s.id })}
                  onDelete={() => deleteSurface(s.id)}
                />
              ))
            )}
          </ObjectGroup>

          {/* Terrain Pads & Tree Lines */}
          <ObjectGroup
            title={`Terrain Pads (${pads.length}) & Tree Lines (${treeLines.length})`}
          >
            {pads.length === 0 && treeLines.length === 0 ? (
              <div className="text-[11px] text-slate-400">No grading pads or tree lines.</div>
            ) : (
              <>
                {pads.map((p) => (
                  <ObjectListRow
                    key={p.id}
                    icon={<Mountain className="h-3 w-3 text-amber-600" />}
                    label={p.name}
                    meta={`${p.targetElevationM >= 0 ? '+' : ''}${p.targetElevationM.toFixed(1)}m`}
                    selected={
                      selectedObjectRef?.kind === 'terrain' && selectedObjectRef.id === p.id
                    }
                    onSelect={() => selectObject({ kind: 'terrain', id: p.id })}
                    onDelete={() => deleteTerrainPad(p.id)}
                  />
                ))}
                {treeLines.map((tl) => (
                  <ObjectListRow
                    key={tl.id}
                    icon={<Trees className="h-3 w-3 text-emerald-600" />}
                    label={tl.name}
                    meta={`${tl.spacingM}m spacing`}
                    selected={
                      selectedObjectRef?.kind === 'tree-line' && selectedObjectRef.id === tl.id
                    }
                    onSelect={() => selectObject({ kind: 'tree-line', id: tl.id })}
                    onDelete={() => deleteTreeLine(tl.id)}
                  />
                ))}
              </>
            )}
          </ObjectGroup>

          {/* Reference Images */}
          <ObjectGroup title={`Reference Images (${overlays.length})`}>
            {overlays.length === 0 ? (
              <div className="text-[11px] text-slate-400">No uploaded overlays.</div>
            ) : (
              overlays.map((ov) => (
                <div
                  key={ov.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2 py-1.5 text-xs"
                >
                  <button
                    onClick={() => selectObject({ kind: 'overlay', id: ov.id })}
                    className="min-w-0 flex-1 truncate text-left font-medium text-slate-800 hover:text-emerald-700"
                  >
                    {ov.name}
                  </button>
                  <button
                    onClick={() => updateReferenceOverlay(ov.id, { visible: !ov.visible })}
                    className="rounded p-1 text-slate-500 hover:bg-slate-200"
                    title={ov.visible ? 'Hide overlay' : 'Show overlay'}
                  >
                    {ov.visible ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    onClick={() => deleteReferenceOverlay(ov.id)}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </ObjectGroup>

          {/* Project References Summary + Individual Context Buildings */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600">
            <div className="flex items-center justify-between font-bold text-slate-800">
              <span>Context Buildings ({site.contextBuildings.length})</span>
              {hiddenCtxCount > 0 && (
                <button
                  onClick={() =>
                    site.contextBuildings.forEach((cb) => {
                      if (cb.hidden) updateContextBuilding(cb.id, { hidden: false });
                    })
                  }
                  className="text-[10px] font-semibold text-emerald-700 hover:underline"
                >
                  Restore {hiddenCtxCount} Hidden
                </button>
              )}
            </div>
            <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
              {site.contextBuildings.slice(0, 15).map((cb, idx) => (
                <div
                  key={cb.id}
                  className="flex items-center justify-between gap-1 rounded bg-white px-2 py-1 text-[10.5px]"
                >
                  <button
                    onClick={() => selectObject({ kind: 'context-building', id: cb.id })}
                    className={`min-w-0 flex-1 truncate text-left font-medium ${
                      cb.hidden ? 'text-slate-400 line-through' : 'text-slate-700 hover:text-emerald-700'
                    }`}
                  >
                    {cb.name || `Context ${idx + 1}`} · {cb.height.toFixed(0)}m
                  </button>
                  <button
                    onClick={() => updateContextBuilding(cb.id, { hidden: !cb.hidden })}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    title={cb.hidden ? 'Show context building' : 'Hide context building'}
                  >
                    {cb.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </div>
              ))}
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1 text-[10.5px]">
              <span>Context Trees (Procedural)</span>
              <span className="font-mono-num font-semibold">160</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const LayerToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  opacity?: number;
  onOpacity?: (val: number) => void;
}> = ({ label, checked, onChange, opacity, onOpacity }) => (
  <div className="rounded-lg px-1.5 py-1 hover:bg-slate-50">
    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-slate-700">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-emerald-700"
      />
    </label>
    {checked && onOpacity && typeof opacity === 'number' && (
      <div className="mt-1 flex items-center gap-2 pl-1">
        <span className="text-[9.5px] text-slate-400">Opacity</span>
        <input
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={opacity}
          onChange={(e) => onOpacity(parseFloat(e.target.value))}
          className="h-1 flex-1 accent-emerald-700"
        />
        <span className="font-mono-num text-[9.5px] text-slate-500">
          {Math.round(opacity * 100)}%
        </span>
      </div>
    )}
  </div>
);

const ObjectGroup: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <div className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
    <div className="text-[11px] font-bold text-slate-800">{title}</div>
    <div className="space-y-1">{children}</div>
  </div>
);

const ObjectListRow: React.FC<{
  label: string;
  meta: string;
  selected: boolean;
  icon?: React.ReactNode;
  onSelect: () => void;
  onDelete: () => void;
}> = ({ label, meta, selected, icon, onSelect, onDelete }) => (
  <div
    className={`flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-xs ${
      selected ? 'border-emerald-400 bg-emerald-50/70' : 'border-slate-100 bg-slate-50/60'
    }`}
  >
    <button
      onClick={onSelect}
      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
    >
      {icon}
      <span className="truncate font-semibold text-slate-800">{label}</span>
      <span className="shrink-0 text-[10px] text-slate-400">{meta}</span>
    </button>
    <button
      onClick={onDelete}
      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
      title="Delete object"
    >
      <Trash2 className="h-3 w-3" />
    </button>
  </div>
);
