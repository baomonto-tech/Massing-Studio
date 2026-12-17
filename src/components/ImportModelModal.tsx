import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  FileUp,
  Layers,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { polygonAreaWithHole, polygonCentroid } from '../engine/geo';
import {
  parseIfcToMassing,
  parseObjToMassing,
  parseRhino3dmToMassing,
  type ImportedMassingResult,
} from '../engine/modelImporter';
import { parseDxfToPolygons } from '../engine/dxf';
import type { ProposedBuilding } from '../types/studio';

export const ImportModelModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const site = useStudioStore((s) => s.site);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const importModelBuildings = useStudioStore((s) => s.importModelBuildings);
  const showToast = useStudioStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importTarget, setImportTarget] = useState<'proposed' | 'context'>('proposed');
  const [mergeMode, setMergeMode] = useState<'append' | 'replace'>('append');
  const [objZUp, setObjZUp] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [filename, setFilename] = useState<string>('');
  const [preview, setPreview] = useState<ImportedMassingResult | null>(null);

  if (activeModal !== 'import-model') return null;

  const siteCenter = polygonCentroid(site.boundary);

  const handleFile = async (file: File) => {
    setParsing(true);
    setFilename(file.name);
    try {
      const lower = file.name.toLowerCase();
      const asCtx = importTarget === 'context';

      if (lower.endsWith('.3dm')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await parseRhino3dmToMassing(bytes, {
          importAsContext: asCtx,
          targetCenter: siteCenter,
        });
        setPreview(res);
      } else if (lower.endsWith('.obj')) {
        const text = await file.text();
        const res = parseObjToMassing(text, {
          importAsContext: asCtx,
          zUp: objZUp,
          targetCenter: siteCenter,
        });
        setPreview(res);
      } else if (lower.endsWith('.ifc')) {
        const text = await file.text();
        const res = parseIfcToMassing(text, {
          importAsContext: asCtx,
          targetCenter: siteCenter,
        });
        setPreview(res);
      } else if (lower.endsWith('.dxf')) {
        const text = await file.text();
        const dxf = parseDxfToPolygons(text);
        const buildings: ProposedBuilding[] = dxf.polygons.slice(0, 60).map((p, idx) => ({
          id: `b-dxf-${Math.random().toString(36).slice(2, 7)}`,
          name: `${p.layer || 'DXF_Block'}_${idx + 1}`,
          typology: 'custom',
          footprint: p.points,
          floors: 6,
          floorHeight: 3.3,
          groundFloorHeight: 4.5,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'flat',
          coreRatio: 0.19,
          locked: false,
          baseElevation: 0,
        }));
        setPreview({
          buildings: asCtx ? [] : buildings,
          contextBuildings: asCtx
            ? buildings.map((b, idx) => ({
                id: `ctx-dxf-${idx}`,
                name: b.name,
                footprint: b.footprint,
                height: 20,
              }))
            : [],
          warnings:
            buildings.length > 0
              ? ['2D DXF polygons imported as 6-storey massing templates — adjust heights in Edit Inspector.']
              : ['No closed LWPOLYLINE polygons found in DXF.'],
        });
      } else {
        showToast('Unsupported format. Use .3dm, .obj, .ifc, or .dxf');
      }
    } catch (err) {
      setPreview({
        buildings: [],
        contextBuildings: [],
        warnings: [err instanceof Error ? err.message : 'Failed to parse 3D file.'],
      });
    } finally {
      setParsing(false);
    }
  };

  const totalPreviewGfa = (preview?.buildings ?? []).reduce(
    (s, b) => s + polygonAreaWithHole(b.footprint, b.hole) * b.floors,
    0
  );

  const handleConfirm = () => {
    if (!preview) return;
    if (preview.buildings.length === 0 && preview.contextBuildings.length === 0) {
      showToast('Nothing valid to import yet');
      return;
    }
    importModelBuildings(preview.buildings, preview.contextBuildings, mergeMode);
    setPreview(null);
    setActiveModal(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Box className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Import 3D Massing (.3dm · .obj · .ifc · .dxf)
              </h2>
              <p className="text-xs text-slate-500">
                Reconstruct Rhino, BIM IFC4 &amp; OBJ volumes into editable Studio massing blocks.
              </p>
            </div>
          </div>
          <button
            onClick={() => setActiveModal(null)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Options */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
              <div className="mb-1 text-[10px] font-bold text-slate-500 uppercase">Import As</div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  onClick={() => setImportTarget('proposed')}
                  className={`rounded-md py-1 text-[11px] font-semibold ${
                    importTarget === 'proposed'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Proposed
                </button>
                <button
                  onClick={() => setImportTarget('context')}
                  className={`rounded-md py-1 text-[11px] font-semibold ${
                    importTarget === 'context'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Context
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
              <div className="mb-1 text-[10px] font-bold text-slate-500 uppercase">Scenario Mode</div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  onClick={() => setMergeMode('append')}
                  className={`rounded-md py-1 text-[11px] font-semibold ${
                    mergeMode === 'append'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Append
                </button>
                <button
                  onClick={() => setMergeMode('replace')}
                  className={`rounded-md py-1 text-[11px] font-semibold ${
                    mergeMode === 'replace'
                      ? 'bg-rose-700 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Replace Unlocked
                </button>
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-700">
              Wavefront <code className="font-mono">.obj</code> uses Z-Up coordinates (Rhino default)
            </span>
            <input
              type="checkbox"
              checked={objZUp}
              onChange={(e) => setObjZUp(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          {/* File Dropzone */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".3dm,.obj,.ifc,.dxf"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={parsing}
            className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/80 py-7 text-center transition hover:border-emerald-500 hover:bg-emerald-50/40"
          >
            <FileUp className="h-7 w-7 text-emerald-600" />
            <div className="text-xs font-bold text-slate-800">
              {parsing ? 'Parsing 3D Geometry…' : filename || 'Click to Upload .3dm, .obj, .ifc or .dxf'}
            </div>
            <div className="text-[11px] text-slate-500">
              Supports Rhino meshes/breps, IFC4 Extruded Solids + Voids, and Hektar/Blender OBJ groups
            </div>
          </button>

          {/* Preview Summary */}
          {preview && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-900">
                  {preview.buildings.length + preview.contextBuildings.length > 0 ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                  )}
                  Parsed Result ({filename})
                </span>
                <span className="font-mono-num text-[11px] font-semibold text-emerald-700">
                  {preview.buildings.length} Proposed · {preview.contextBuildings.length} Context
                </span>
              </div>

              {preview.buildings.length > 0 && (
                <div className="space-y-1">
                  <div className="flex justify-between font-mono-num text-[11px] text-slate-600">
                    <span>Estimated Imported GFA</span>
                    <strong>{Math.round(totalPreviewGfa).toLocaleString()} m²</strong>
                  </div>
                  <div className="max-h-28 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5">
                    {preview.buildings.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between border-b border-slate-100 py-0.5 text-[10.5px] last:border-0"
                      >
                        <span className="flex items-center gap-1 truncate font-medium text-slate-800">
                          <Layers className="h-3 w-3 text-slate-400" />
                          {b.name}
                        </span>
                        <span className="shrink-0 font-mono-num text-slate-500">
                          {b.floors}F · {Math.round(polygonAreaWithHole(b.footprint, b.hole) * b.floors).toLocaleString()} m²
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {preview.warnings.length > 0 && (
                <div className="space-y-0.5 text-[10.5px] text-amber-700">
                  {preview.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              onClick={() => setActiveModal(null)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={!preview || preview.buildings.length + preview.contextBuildings.length === 0}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-45"
            >
              Import into Active Scenario
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
