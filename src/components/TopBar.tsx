import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Bot,
  Building2,
  Camera,
  ChevronDown,
  Columns3,
  Download,
  FileUp,
  FolderKanban,
  Globe,
  ImagePlus,
  MapPin,
  Plus,
  Redo2,
  RefreshCw,
  Settings,
  Share2,
  Undo2,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { computeScenarioKPIs } from '../engine/kpi';
import { loadReferenceFileAsOverlay } from '../engine/modelImporter';

export const TopBar: React.FC = () => {
  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);
  const savedProjects = useStudioStore((s) => s.savedProjects);
  const unitSystem = useStudioStore((s) => s.unitSystem);
  const undoStack = useStudioStore((s) => s.undoStack);
  const redoStack = useStudioStore((s) => s.redoStack);
  const isFetchingContext = useStudioStore((s) => s.isFetchingContext);
  const agentOpen = useStudioStore((s) => s.agentOpen);
  const compareScenarioIds = useStudioStore((s) => s.compareScenarioIds);

  const setActiveScenario = useStudioStore((s) => s.setActiveScenario);
  const createScenario = useStudioStore((s) => s.createScenario);
  const renameScenario = useStudioStore((s) => s.renameScenario);
  const renameProject = useStudioStore((s) => s.renameProject);
  const sortScenariosBy = useStudioStore((s) => s.sortScenariosBy);
  const toggleCompareScenario = useStudioStore((s) => s.toggleCompareScenario);
  const setUnitSystem = useStudioStore((s) => s.setUnitSystem);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const triggerCamera = useStudioStore((s) => s.triggerCamera);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const refreshOsmContext = useStudioStore((s) => s.refreshOsmContext);
  const setAgentOpen = useStudioStore((s) => s.setAgentOpen);
  const addReferenceOverlay = useStudioStore((s) => s.addReferenceOverlay);

  const [editingScenarioId, setEditingScenarioId] = useState<string | null>(null);
  const [editingProject, setEditingProject] = useState(false);
  const [projectDraft, setProjectDraft] = useState('');
  const [editDraft, setEditDraft] = useState('');
  const [scenariosDrawerOpen, setScenariosDrawerOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'name' | 'gfa' | 'gia' | 'nia' | 'units' | 'cores'>('name');
  const uploadRefInput = useRef<HTMLInputElement | null>(null);

  const scenarioSummaries = useMemo(
    () =>
      scenarios.map((sc) => ({
        sc,
        kpis: computeScenarioKPIs(
          site,
          sc.buildings,
          sc.requirements,
          sc.unitMix,
          sc.financialAssumptions,
          sc.surfaces ?? [],
          sc.terrainPads ?? [],
          sc.treeLines ?? []
        ),
      })),
    [scenarios, site]
  );

  const handleUploadReference = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const loaded = await loadReferenceFileAsOverlay(file);
      if (!loaded.dataUrl) return;
      addReferenceOverlay({
        id: `ov-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        dataUrl: loaded.dataUrl,
        center: [0, 0],
        widthM: loaded.widthM,
        heightM: loaded.heightM,
        rotationDeg: 0,
        opacity: 0.72,
        visible: true,
      });
    } finally {
      e.target.value = '';
    }
  };

  const startRename = (id: string, currentName: string) => {
    setEditingScenarioId(id);
    setEditDraft(currentName);
  };

  const commitRename = () => {
    if (editingScenarioId && editDraft.trim()) {
      renameScenario(editingScenarioId, editDraft.trim());
    }
    setEditingScenarioId(null);
  };

  return (
    <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3 shadow-2xs">
      {/* Left: Brand + Site Picker + OSM Context */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 pr-1.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-emerald-400 shadow-xs">
            <Building2 className="h-4.5 w-4.5" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-slate-900">Massing Studio</div>
            <div className="text-[10px] font-medium text-slate-500">MLP Feasibility &amp; 3D Volume</div>
          </div>
        </div>

        <button
          onClick={() => setActiveModal('projects')}
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          title="Workspace Projects Vault (Switch, Duplicate, New Project)"
        >
          <FolderKanban className="h-3.5 w-3.5 text-emerald-600" />
          <span className="hidden xl:inline">Projects</span>
          <span className="rounded bg-slate-100 px-1 font-mono-num text-[10px] text-slate-600">
            {savedProjects.length}
          </span>
        </button>

        <button
          onClick={() => setAgentOpen(!agentOpen)}
          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
            agentOpen
              ? 'border-emerald-700 bg-emerald-950 text-emerald-200'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
          title="Toggle Studio AI Agent (Q)"
        >
          <Bot className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Agent</span>
        </button>

        <div className="h-6 w-px bg-slate-200" />

        {editingProject ? (
          <input
            autoFocus
            value={projectDraft}
            onChange={(e) => setProjectDraft(e.target.value)}
            onBlur={() => {
              renameProject(projectDraft);
              setEditingProject(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                renameProject(projectDraft);
                setEditingProject(false);
              }
              if (e.key === 'Escape') setEditingProject(false);
            }}
            className="w-40 rounded-lg border border-emerald-500 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none"
          />
        ) : (
          <div className="flex items-center gap-1">
            <button
              onClick={() => setActiveModal('site-finder')}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition hover:border-emerald-400 hover:bg-emerald-50/60"
              title="Open Site Finder, DXF/GeoJSON Import & Parcel Editor"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setProjectDraft(site.name);
                  setEditingProject(true);
                }}
                className="max-w-[140px] truncate font-semibold"
                title="Double-click to rename project"
              >
                {site.name}
              </span>
              <span className="hidden rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-600 md:inline">
                {site.city}
              </span>
            </button>
          </div>
        )}

        <input
          ref={uploadRefInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
          onChange={handleUploadReference}
          className="hidden"
        />
        <button
          onClick={() => uploadRefInput.current?.click()}
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          title="Upload reference site plan overlay (PNG / JPEG / PDF)"
        >
          <ImagePlus className="h-3.5 w-3.5 text-emerald-600" />
        </button>
        <button
          onClick={() => setActiveModal('import-model')}
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          title="Import 3D Massing (.3dm / .obj / .ifc / .dxf)"
        >
          <FileUp className="h-3.5 w-3.5 text-indigo-600" />
          <span className="hidden xl:inline">Import 3D</span>
        </button>

        <button
          onClick={() => refreshOsmContext()}
          disabled={isFetchingContext}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          title="Fetch real surrounding 3D buildings & roads from OpenStreetMap Overpass API"
        >
          {isFetchingContext ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600" />
          ) : (
            <Globe className="h-3.5 w-3.5 text-sky-600" />
          )}
          <span className="hidden xl:inline">
            {site.contextSource === 'osm' ? 'OSM Live' : 'Load OSM 3D'}
          </span>
        </button>
      </div>

      {/* Center: Scenario Tabs + Hektar Scenarios Drawer (Sort & Multi-Select Compare) */}
      <div className="relative mx-2 flex items-center gap-1">
        <button
          onClick={() => setScenariosDrawerOpen(!scenariosDrawerOpen)}
          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          title="Scenarios Drawer (Sort by GFA/GIA/NIA/Units/Cores & Compare)"
        >
          <ChevronDown className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Scenarios</span>
        </button>

        {scenariosDrawerOpen && (
          <div className="absolute top-11 left-0 z-40 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">Scenarios ({scenarios.length})</span>
              <div className="flex items-center gap-1 text-[11px]">
                <ArrowUpDown className="h-3 w-3 text-slate-400" />
                <select
                  aria-label="Sort scenarios by"
                  value={sortBy}
                  onChange={(e) => {
                    const key = e.target.value as typeof sortBy;
                    setSortBy(key);
                    sortScenariosBy(key);
                  }}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium"
                >
                  <option value="name">Sort: Name</option>
                  <option value="gfa">Sort: GFA</option>
                  <option value="gia">Sort: GIA</option>
                  <option value="nia">Sort: NIA</option>
                  <option value="units">Sort: Units</option>
                  <option value="cores">Sort: Cores</option>
                </select>
              </div>
            </div>

            <div className="max-h-60 space-y-1.5 overflow-y-auto">
              {scenarioSummaries.map(({ sc, kpis }) => {
                const isActive = sc.id === activeScenarioId;
                const isChecked = compareScenarioIds.includes(sc.id);
                return (
                  <div
                    key={sc.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-2 text-xs ${
                      isActive
                        ? 'border-emerald-400 bg-emerald-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleCompareScenario(sc.id)}
                      title="Select for comparison"
                      className="h-3.5 w-3.5 accent-indigo-600"
                    />
                    <button
                      onClick={() => {
                        setActiveScenario(sc.id);
                        setScenariosDrawerOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-semibold text-slate-900">{sc.name}</div>
                      <div className="font-mono-num text-[10px] text-slate-500">
                        GFA {Math.round(kpis.totalGfaSqm).toLocaleString()} · NIA{' '}
                        {Math.round(kpis.totalNfaSqm).toLocaleString()} · {kpis.totalUnits} units ·{' '}
                        {kpis.circulationCores} cores
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <button
                onClick={() => {
                  createScenario(undefined, true);
                  setScenariosDrawerOpen(false);
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                + Copy Active
              </button>
              <button
                onClick={() => {
                  setScenariosDrawerOpen(false);
                  setActiveModal('compare');
                }}
                className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
              >
                Compare Selected ({compareScenarioIds.length})
              </button>
            </div>
          </div>
        )}

        <div className="flex max-w-[26vw] items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
        {scenarios.map((scen) => {
          const active = scen.id === activeScenarioId;
          const isEditing = editingScenarioId === scen.id;

          if (isEditing) {
            return (
              <input
                key={scen.id}
                autoFocus
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') setEditingScenarioId(null);
                }}
                className="w-36 shrink-0 rounded-md border border-emerald-500 bg-white px-2 py-1 text-xs font-semibold text-slate-900 shadow-xs focus:outline-none"
              />
            );
          }

          return (
            <button
              key={scen.id}
              onClick={() => setActiveScenario(scen.id)}
              onDoubleClick={() => startRename(scen.id, scen.name)}
              title="Click to switch · Double-click to rename"
              className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
              }`}
            >
              {scen.name}
            </button>
          );
        })}
        <button
          onClick={() => createScenario(undefined, true)}
          className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100/70"
          title="Clone current scenario as a new option"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New</span>
        </button>
      </div>
      </div>

      {/* Right: Unit Toggle, Undo/Redo, Compare, Render, Export, Settings */}
      <div className="flex items-center gap-1.5">
        {/* Metric (m²) / Imperial (ft²) Unit Pill */}
        <div
          className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold"
          title="Switch display units between Metric (m²) and Imperial (ft²)"
        >
          <button
            onClick={() => setUnitSystem('metric')}
            className={`rounded-md px-2 py-1 transition ${
              unitSystem === 'metric'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            m²
          </button>
          <button
            onClick={() => setUnitSystem('imperial')}
            className={`rounded-md px-2 py-1 transition ${
              unitSystem === 'imperial'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            ft²
          </button>
        </div>

        <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
          <button
            onClick={undo}
            disabled={undoStack.length === 0}
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={redo}
            disabled={redoStack.length === 0}
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          onClick={() => setActiveModal('compare')}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          title="Compare Scenarios Side by Side (KPIs, SBDG, Daylight, Wind, Finance)"
        >
          <Columns3 className="h-3.5 w-3.5 text-indigo-600" />
          <span className="hidden md:inline">Compare</span>
          <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-indigo-700">
            {scenarios.length}
          </span>
        </button>

        <button
          onClick={() => triggerCamera('render')}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          title="One-Click High-Res PNG Render Snapshot"
        >
          <Camera className="h-3.5 w-3.5 text-amber-600" />
          <span className="hidden xl:inline">Render</span>
        </button>

        <button
          onClick={() => setActiveModal('export')}
          className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800"
          title="Export to DXF, Rhino (.3dm), IFC4, OBJ, GLB, GeoJSON, CSV, or MLP Dossier"
        >
          <Download className="h-3.5 w-3.5 text-emerald-400" />
          <span>Export</span>
        </button>

        <button
          onClick={() => setActiveModal('share')}
          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          title="Share Project Link & Studio Server Sync"
        >
          <Share2 className="h-4 w-4 text-emerald-700" />
        </button>

        <button
          onClick={() => setActiveModal('settings')}
          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          title="Jurisdiction, AI Provider & Project Settings"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
};
