import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FolderKanban,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { polygonBounds } from '../engine/geo';
import { SITE_PRESETS } from '../engine/presets';
import { exportProjectJSON } from '../engine/exporters';
import type { Point2D, Scenario, SiteDefinition } from '../types/studio';

const ProjectThumbnail: React.FC<{
  boundary: Point2D[];
  buildings: Point2D[][];
}> = ({ boundary, buildings }) => {
  const b = polygonBounds(boundary.length >= 3 ? boundary : [[-40, -30], [40, -30], [40, 30], [-40, 30]]);
  const pad = Math.max(b.width, b.depth) * 0.14 + 6;
  const minX = b.minX - pad;
  const minZ = b.minZ - pad;
  const w = Math.max(20, b.width + pad * 2);
  const h = Math.max(20, b.depth + pad * 2);
  const toPts = (pts: Point2D[]) => pts.map(([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`${minX} ${minZ} ${w} ${h}`}
      className="h-24 w-full rounded-lg border border-slate-200 bg-slate-50"
      preserveAspectRatio="xMidYMid meet"
    >
      {boundary.length >= 3 && (
        <polygon
          points={toPts(boundary)}
          fill="#ecfdf5"
          stroke="#059669"
          strokeWidth={Math.max(0.8, w * 0.01)}
        />
      )}
      {buildings.map((fp, i) => (
        <polygon
          key={i}
          points={toPts(fp)}
          fill="#1e293b"
          fillOpacity={0.8}
          stroke="#ffffff"
          strokeWidth={Math.max(0.4, w * 0.005)}
        />
      ))}
    </svg>
  );
};

export const ProjectsModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const projectId = useStudioStore((s) => s.projectId);
  const savedProjects = useStudioStore((s) => s.savedProjects);
  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);

  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const createNewProject = useStudioStore((s) => s.createNewProject);
  const duplicateSavedProject = useStudioStore((s) => s.duplicateSavedProject);
  const loadSavedProject = useStudioStore((s) => s.loadSavedProject);
  const deleteSavedProject = useStudioStore((s) => s.deleteSavedProject);
  const importProjectJSON = useStudioStore((s) => s.importProjectJSON);
  const showToast = useStudioStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'area' | 'scenarios'>('recent');
  const [newPresetId, setNewPresetId] = useState<string>(SITE_PRESETS[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return savedProjects
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.city.toLowerCase().includes(q)
      )
      .slice()
      .sort((a, b) => {
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        if (sortBy === 'area') return b.siteAreaSqm - a.siteAreaSqm;
        if (sortBy === 'scenarios') return b.scenarioCount - a.scenarioCount;
        return b.updatedAt - a.updatedAt;
      });
  }, [savedProjects, query, sortBy]);

  if (activeModal !== 'projects') return null;

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        site?: SiteDefinition;
        scenarios?: Scenario[];
      };
      if (parsed.site && Array.isArray(parsed.scenarios) && parsed.scenarios.length > 0) {
        importProjectJSON(parsed.site, parsed.scenarios);
      } else {
        showToast('Invalid project JSON backup');
      }
    } catch {
      showToast('Failed to read project JSON');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FolderKanban className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Workspace Projects Vault ({savedProjects.length} unlimited local)
              </h2>
              <p className="text-xs text-slate-500">
                Switch, duplicate, or archive multi-site architectural feasibility studies offline.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json"
              onChange={handleImportJson}
              className="hidden"
            />
            <button
              onClick={() => importInputRef.current?.click()}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-3.5 w-3.5 text-sky-600" /> Import .json
            </button>
            <button
              onClick={() => exportProjectJSON(site, scenarios)}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-emerald-600" /> Export Active
            </button>
            <button
              onClick={() => setActiveModal(null)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Create New Project Bar + Filter/Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New project name (optional)..."
              className="w-44 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
            />
            <select
              value={newPresetId}
              onChange={(e) => setNewPresetId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
            >
              {SITE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.city})
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                createNewProject(newPresetId, newName);
                setNewName('');
              }}
              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-700"
            >
              <Plus className="h-3.5 w-3.5" /> New Project
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter projects..."
                className="w-40 rounded-lg border border-slate-200 bg-white py-1 pr-2 pl-7 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
            >
              <option value="recent">Sort: Recent</option>
              <option value="name">Sort: Name</option>
              <option value="area">Sort: Site Area</option>
              <option value="scenarios">Sort: Scenarios</option>
            </select>
          </div>
        </div>

        {/* Project Cards Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => {
              const isCurrent = p.id === projectId;
              return (
                <div
                  key={p.id}
                  className={`flex flex-col rounded-xl border p-3 transition ${
                    isCurrent
                      ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-500/30'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <ProjectThumbnail
                    boundary={p.boundaryPreview}
                    buildings={p.buildingsPreview}
                  />
                  <div className="mt-2.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900">{p.name}</div>
                      <div className="text-[10.5px] text-slate-500">
                        {p.city} · {p.siteAreaSqm.toLocaleString()} m² · {p.scenarioCount} option(s)
                      </div>
                    </div>
                    {isCurrent && (
                      <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[9.5px] font-bold text-white">
                        Active
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[10px] text-slate-400">
                    Updated {new Date(p.updatedAt).toLocaleString()}
                  </div>

                  <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-2.5">
                    {!isCurrent && (
                      <button
                        onClick={() => loadSavedProject(p.id)}
                        className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-slate-900 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                      >
                        <FolderOpen className="h-3 w-3" /> Open
                      </button>
                    )}
                    <button
                      onClick={() => duplicateSavedProject(p.id)}
                      className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      title="Duplicate project"
                    >
                      <Copy className="h-3 w-3" />
                      {isCurrent ? 'Duplicate' : ''}
                    </button>
                    {savedProjects.length > 1 && (
                      <button
                        onClick={() => deleteSavedProject(p.id)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete project"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
