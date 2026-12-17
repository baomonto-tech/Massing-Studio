import React, { useMemo, useState } from 'react';
import {
  Box,
  Camera,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  Layers,
  PenTool,
  Presentation,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { computeScenarioKPIs } from '../engine/kpi';
import {
  exportA3CompetitionBoardPdf,
  exportArchitectural2DPlanDXF,
  exportCompetitionPptx,
  exportFeasibilityReport,
  exportOnePagePdfReport,
  exportProjectJSON,
  exportToCSV,
  exportToDXF,
  exportToExcelXlsx,
  exportToGeoJSON,
  exportToGLB,
  exportToIFC4,
  exportToOBJ,
  exportToRhino3DM,
} from '../engine/exporters';

export const ExportModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);
  const lastRenderDataUrl = useStudioStore((s) => s.lastRenderDataUrl);

  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const setLastRenderDataUrl = useStudioStore((s) => s.setLastRenderDataUrl);
  const triggerCamera = useStudioStore((s) => s.triggerCamera);
  const triggerRenderPack = useStudioStore((s) => s.triggerRenderPack);
  const triggerTurntableRecord = useStudioStore((s) => s.triggerTurntableRecord);
  const showToast = useStudioStore((s) => s.showToast);

  const [includeContext, setIncludeContext] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const scenario = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];
  const kpis = useMemo(
    () =>
      computeScenarioKPIs(
        site,
        scenario.buildings,
        scenario.requirements,
        scenario.unitMix,
        scenario.financialAssumptions,
        scenario.surfaces ?? [],
        scenario.terrainPads ?? [],
        scenario.treeLines ?? []
      ),
    [
      site,
      scenario.buildings,
      scenario.requirements,
      scenario.unitMix,
      scenario.financialAssumptions,
      scenario.surfaces,
      scenario.terrainPads,
      scenario.treeLines,
    ]
  );

  if (activeModal !== 'export') return null;

  const getSnapshotForExport = (): string | null => {
    if (lastRenderDataUrl) return lastRenderDataUrl;
    try {
      const canvas = document.querySelector('main canvas') as HTMLCanvasElement | null;
      if (canvas) {
        const url = canvas.toDataURL('image/png');
        if (url && url.length > 64) {
          setLastRenderDataUrl(url);
          return url;
        }
      }
    } catch {
      // ignore headless/tainted canvas
    }
    return null;
  };

  const run = async (id: string, label: string, fn: () => void | Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
      showToast(`Exported ${label}`);
    } catch (err) {
      console.error(err);
      showToast(`Export failed: ${label}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Download className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Export CAD / BIM Models & Board-Ready MLP Dossier
              </h2>
              <p className="text-xs text-slate-500">
                Active: <strong>{site.name}</strong> · {scenario.name} (FAR {kpis.far.toFixed(2)})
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
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-medium text-slate-700">
              Include surrounding context buildings, parks, roads &amp; terrain pads (.3dm / .obj / .glb)
            </span>
            <input
              type="checkbox"
              checked={includeContext}
              onChange={(e) => setIncludeContext(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          {/* CAD & BIM Formats */}
          <div>
            <div className="mb-2 text-[11px] font-semibold text-slate-500 uppercase">
              CAD, 3D Architectural & BIM Exports
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <ExportCard
                icon={<PenTool className="h-4 w-4 text-cyan-600" />}
                title="AutoCAD DXF 2D/3D (.dxf)"
                badge="MASSING"
                desc="Layered R2000 CAD: Site, Setback, Podium/Tower, Voids, 3DFACE massing & annotations."
                busy={busyId === 'dxf'}
                onClick={() => run('dxf', 'AutoCAD .dxf', () => exportToDXF(site, scenario, kpis))}
              />
              <ExportCard
                icon={<PenTool className="h-4 w-4 text-teal-600" />}
                title="2D Floorplan & Parking (.dxf)"
                badge="FLOORPLAN"
                desc="Layered A-CORE, A-CORRIDOR, A-UNIT, A-BALCONY & A-PARK-BAY polylines in meters."
                busy={busyId === 'dxf2d'}
                onClick={() =>
                  run('dxf2d', '2D Floorplan .dxf', () =>
                    exportArchitectural2DPlanDXF(site, scenario, kpis)
                  )
                }
              />
              <ExportCard
                icon={<Layers className="h-4 w-4 text-indigo-600" />}
                title="BIM IFC4 (.ifc)"
                badge="WITHVOIDS"
                desc="ISO-10303-21 IFC4 with courtyard voids, georeferenced IFCSITE & Pset_HK_MLPCompliance."
                busy={busyId === 'ifc'}
                onClick={() => run('ifc', 'IFC4 .ifc', () => exportToIFC4(site, scenario, kpis))}
              />
              <ExportCard
                icon={<Box className="h-4 w-4 text-emerald-600" />}
                title="Rhino 3D (.3dm)"
                badge="CURVES + META"
                desc="OpenNURBS layered meshes, site/setback polylines & per-floor user strings in meters."
                busy={busyId === '3dm'}
                onClick={() =>
                  run('3dm', 'Rhino .3dm', () => exportToRhino3DM(site, scenario, includeContext))
                }
              />
              <ExportCard
                icon={<Box className="h-4 w-4 text-violet-600" />}
                title="glTF Binary (.glb)"
                desc="Floor-by-floor PBR 3D asset for Blender, Unreal, Twinmotion & web viewers."
                busy={busyId === 'glb'}
                onClick={() =>
                  run('glb', 'GLB .glb', () => exportToGLB(site, scenario, includeContext))
                }
              />
              <ExportCard
                icon={<FileCode2 className="h-4 w-4 text-sky-600" />}
                title="Wavefront OBJ (.obj)"
                desc="Universal 3D mesh for SketchUp, Blender, 3ds Max & Maya."
                busy={busyId === 'obj'}
                onClick={() =>
                  run('obj', 'OBJ .obj', () => exportToOBJ(site, scenario, includeContext))
                }
              />
              <ExportCard
                icon={<FileJson className="h-4 w-4 text-amber-600" />}
                title="Georeferenced GeoJSON"
                desc="RFC-7946 WGS84 polygons with courtyard rings, height, floors & GFA for QGIS/ArcGIS."
                busy={busyId === 'geo'}
                onClick={() =>
                  run('geo', 'GeoJSON', () => exportToGeoJSON(site, scenario, kpis))
                }
              />
            </div>
          </div>

          {/* Board Dossier, Schedules & Renders */}
          <div>
            <div className="mb-2 text-[11px] font-semibold text-slate-500 uppercase">
              MLP Feasibility Dossier, Schedules & Renders
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <ExportCard
                icon={<Presentation className="h-4 w-4 text-orange-600" />}
                title="Competition Slide Deck (.pptx)"
                badge="6 SLIDES"
                desc="Editable OpenXML 16:9 PowerPoint: Statutory, Comparison Matrix, Phasing/QS, Brief & Carbon."
                busy={busyId === 'pptx'}
                onClick={() =>
                  run('pptx', 'Competition Deck .pptx', () =>
                    exportCompetitionPptx(site, scenarios, activeScenarioId, getSnapshotForExport())
                  )
                }
              />
              <ExportCard
                icon={<FileText className="h-4 w-4 text-indigo-700" />}
                title="A3 Competition Board (.pdf)"
                badge="2-PG A3"
                desc="Vector Master Layout Plan with cores, Unfolded Elevation, Render & Full Schedules."
                busy={busyId === 'a3pdf'}
                onClick={() =>
                  run('a3pdf', 'A3 Competition Board .pdf', () =>
                    exportA3CompetitionBoardPdf(site, scenario, kpis, getSnapshotForExport())
                  )
                }
              />
              <ExportCard
                icon={<FileSpreadsheet className="h-4 w-4 text-emerald-700" />}
                title="Excel Workbook (.xlsx)"
                badge="HEKTAR PARITY"
                desc="5-sheet OpenXML workbook: KPIs, Building Register, Phasing/QS, Units & Cut/Fill."
                busy={busyId === 'xlsx'}
                onClick={() => run('xlsx', 'Excel .xlsx', () => exportToExcelXlsx(site, scenario, kpis))}
              />
              <ExportCard
                icon={<FileText className="h-4 w-4 text-rose-700" />}
                title="1-Page Executive Report (.pdf)"
                badge="PDF"
                desc="Clean one-page A4 executive PDF with KPIs, statutory checks, Cut/Fill & render."
                busy={busyId === 'pdf'}
                onClick={() =>
                  run('pdf', 'Executive 1-Page .pdf', () =>
                    exportOnePagePdfReport(site, scenario, kpis, getSnapshotForExport())
                  )
                }
              />
              <ExportCard
                icon={<FileText className="h-4 w-4 text-rose-600" />}
                title="Board-Ready MLP Dossier (.html/Print)"
                badge="SVG PLAN"
                desc="Print-ready report with embedded SVG Master Layout Plan, SBDG/APP-152, AVA Wind & Pro-Forma."
                busy={busyId === 'rep'}
                onClick={() =>
                  run('rep', 'MLP Feasibility Dossier', () =>
                    exportFeasibilityReport(site, scenario, kpis, getSnapshotForExport())
                  )
                }
              />
              <ExportCard
                icon={<FileSpreadsheet className="h-4 w-4 text-emerald-700" />}
                title="KPI, SBDG & Finance Schedule (.csv)"
                desc="Excel-ready schedule of GFA, Dom/Non-Dom PR, SBDG, units & development pro-forma."
                busy={busyId === 'csv'}
                onClick={() => run('csv', 'CSV Schedule', () => exportToCSV(site, scenario, kpis))}
              />
              <ExportCard
                icon={<Camera className="h-4 w-4 text-slate-700" />}
                title="High-Res 3D Render (.png)"
                desc="Captures current viewport camera view as PNG snapshot."
                busy={false}
                onClick={() => {
                  triggerCamera('render');
                  setActiveModal(null);
                }}
              />
              <ExportCard
                icon={<Layers className="h-4 w-4 text-rose-700" />}
                title="AI Multi-Pass Pack (3 PNGs)"
                badge="GEMINI / ENSCAPE"
                desc="Synchronized Beauty/Clay + Linear Depth + Material-ID passes for AI rendering."
                busy={false}
                onClick={() => {
                  triggerRenderPack('ai-passes');
                  setActiveModal(null);
                }}
              />
              <ExportCard
                icon={<Camera className="h-4 w-4 text-indigo-700" />}
                title="4-Corner Aerial Pack (4 PNGs)"
                badge="NE / NW / SE / SW"
                desc="Batch captures all 4 canonical bird's-eye corners matching MLP presentation decks."
                busy={false}
                onClick={() => {
                  triggerRenderPack('4-corner-pack');
                  setActiveModal(null);
                }}
              />
              <ExportCard
                icon={<Film className="h-4 w-4 text-fuchsia-600" />}
                title="360° Turntable Video (.webm)"
                badge="6 SEC VIDEO"
                desc="Records a smooth 360-degree architectural orbit directly from the 3D viewport."
                busy={false}
                onClick={() => {
                  triggerTurntableRecord(6);
                  setActiveModal(null);
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 pt-3">
            <span className="text-[11px] text-slate-500">
              All exports are generated 100% locally in your browser.
            </span>
            <button
              onClick={() =>
                run('proj', 'Project JSON Backup', () => exportProjectJSON(site, scenarios))
              }
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Backup Full Project (.json)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const ExportCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  badge?: string;
  desc: string;
  busy: boolean;
  onClick: () => void;
}> = ({ icon, title, badge, desc, busy, onClick }) => (
  <button
    onClick={onClick}
    disabled={busy}
    className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-emerald-400 hover:bg-emerald-50/30 disabled:opacity-50"
  >
    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100">
      {icon}
    </div>
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        <span className="truncate text-xs font-bold text-slate-900">
          {busy ? 'Generating…' : title}
        </span>
        {badge && (
          <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800">
            {badge}
          </span>
        )}
      </div>
      <div className="mt-0.5 text-[10.5px] leading-snug text-slate-500">{desc}</div>
    </div>
  </button>
);
