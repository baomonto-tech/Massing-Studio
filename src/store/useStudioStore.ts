import { create } from 'zustand';
import type {
  AgentMessage,
  AgentMode,
  BriefDepartmentItem,
  BuildingUse,
  ContextBuilding,
  FinancialAssumptions,
  HkCadastralLot,
  HkOzpZone,
  LLMConfig,
  LayerVisibility,
  ParkingKind,
  PhaseDisplayMode,
  PhotorealConfig,
  Point2D,
  ProgramStyleConfig,
  ProjectRequirements,
  ProposedBuilding,
  ReferenceOverlay,
  RenderSnapshot,
  SavedProjectRecord,
  SavedProjectSummary,
  Scenario,
  SectionCutSettings,
  SiteDefinition,
  SiteSurface,
  SunSettings,
  TerrainGridData,
  TerrainPad,
  ToolMode,
  TreeLine,
  UnitTemplate,
  ViewCorridor,
  ViewportColorMode,
} from '../types/studio';
import {
  buildSiteFromPreset,
  DEFAULT_HK_FINANCE,
  DEFAULT_INTL_FINANCE,
  DEFAULT_UNIT_MIX,
  SITE_PRESETS,
  type SitePreset,
} from '../engine/presets';
import {
  generateMassingByStrategy,
  generateZoneWithSurfaces,
  subdivideGenerativeZone,
  type GeneratedOption,
} from '../engine/generator';
import {
  fetchOsmContext,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
  rotatePolygon,
  scalePolygon,
  translatePolygon,
} from '../engine/geo';
import { autoFitBuildingsToBrief } from '../engine/briefSync';
import { createDefaultViewCorridor } from '../engine/carbon';
import { computeSunHoursAnalysis } from '../engine/daylight';
import { computeWindAnalysis } from '../engine/wind';
import { rebalanceBuildingsToTarget } from '../engine/phasing';
import { computeScenarioKPIs } from '../engine/kpi';
import { runStudioAgentCommand } from '../engine/aiAgent';
import {
  computeParkingBays,
  pushPullPolygonEdge,
  type SpineAlignment,
} from '../engine/siteObjects';
import { buildProceduralTerrainGrid, fetchTerrariumTerrainGrid } from '../engine/terrain';
import {
  buildFallbackHkLots,
  buildFallbackHkOzpZones,
  fetchHkCsdiLotsAround,
  fetchHkOzpZonesAround,
} from '../engine/hkGis';
import { DEFAULT_PHOTOREAL_CONFIG } from '../engine/photorealRenderer';

const STORAGE_KEY = 'massing-studio-state-v2';
const PROJECTS_VAULT_KEY = 'massing-studio-projects-v1';

export const DEFAULT_PROGRAM_STYLES: ProgramStyleConfig = {
  residential: { label: 'Residential', color: '#f4f1ea', defaultFloorHeight: 3.15, coreRatio: 0.19 },
  commercial: { label: 'Commercial / Retail', color: '#f59e0b', defaultFloorHeight: 4.5, coreRatio: 0.16 },
  office: { label: 'Office / Workplace', color: '#60a5fa', defaultFloorHeight: 3.9, coreRatio: 0.21 },
  mixed: { label: 'Mixed-Use', color: '#2dd4bf', defaultFloorHeight: 3.5, coreRatio: 0.2 },
  civic: { label: 'Academic / Civic', color: '#a78bfa', defaultFloorHeight: 4.2, coreRatio: 0.22 },
  parking: { label: 'Structured Parking', color: '#94a3b8', defaultFloorHeight: 3.2, coreRatio: 0.1 },
};

export type SelectedObjectRef =
  | { kind: 'building'; id: string }
  | { kind: 'surface'; id: string }
  | { kind: 'terrain'; id: string }
  | { kind: 'tree-line'; id: string }
  | { kind: 'overlay'; id: string }
  | { kind: 'context-building'; id: string }
  | { kind: 'site-boundary'; id: 'site' };

interface HistoryEntry {
  scenarioId: string;
  buildings: ProposedBuilding[];
  surfaces: SiteSurface[];
  terrainPads: TerrainPad[];
  treeLines: TreeLine[];
}

export interface StudioState {
  site: SiteDefinition;
  scenarios: Scenario[];
  activeScenarioId: string;
  selectedBuildingId: string | null;
  selectedBuildingIds: string[];
  selectedObjectRef: SelectedObjectRef | null;
  terrainGrid: TerrainGridData;
  hkLots: HkCadastralLot[];
  hkOzpZones: HkOzpZone[];
  photorealConfig: PhotorealConfig;
  toolMode: ToolMode;
  colorMode: ViewportColorMode;
  unitSystem: 'metric' | 'imperial';
  snapEnabled: boolean;
  snapStepM: number;
  cameraCommand: { type: 'perspective' | 'top' | 'iso' | 'fit' | 'render'; seq: number };
  renderPackCommand: { type: 'ai-passes' | '4-corner-pack' | 'studio-gallery'; seq: number };
  turntableRecordCommand: { durationSec: number; seq: number };
  projectId: string;
  savedProjects: SavedProjectSummary[];
  phaseDisplayMode: PhaseDisplayMode;
  showProceduralFacade: boolean;
  isOrthoPlan: boolean;
  lastRenderDataUrl: string | null;

  // Drawing tool presets (Hektar bottom toolbar controls)
  detailedSpineWidthM: number;
  detailedSpineAlign: SpineAlignment;
  roadToolWidthM: number;
  treeLineSpacingM: number;
  treeLineHeightM: number;
  terrainPadElevationM: number;
  parkingToolKind: ParkingKind;
  parkingToolLevels: number;
  turntablePlaying: boolean;
  eyeLevelPose: { position: [number, number, number]; target: [number, number, number] } | null;
  clipboardBuildings: ProposedBuilding[];
  lastDrawingTool: ToolMode;
  layerOpacities: Record<string, number>;
  activeStatZoneIds: string[];

  // AI Agent & Program Styles
  agentOpen: boolean;
  agentDock: 'left' | 'right';
  agentMode: AgentMode;
  agentMessages: AgentMessage[];
  agentBusy: boolean;
  agentRenderPending: boolean;
  programStyles: ProgramStyleConfig;
  compareScenarioIds: string[];

  sun: SunSettings;
  windMode: 'annual' | 'summer';
  sectionCut: SectionCutSettings;
  layers: LayerVisibility;
  llmConfig: LLMConfig;

  inspectorTab: 'kpi' | 'properties' | 'layers' | 'program' | 'pareto' | 'environment' | 'renders';
  programSubTab: 'units' | 'brief' | 'finance';
  activeModal:
    | null
    | 'site-finder'
    | 'compare'
    | 'export'
    | 'settings'
    | 'shortcuts'
    | 'share'
    | 'projects'
    | 'import-model';
  isFetchingContext: boolean;
  toastMessage: string | null;

  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];

  // Getters
  getActiveScenario: () => Scenario;

  // UI Actions
  setToolMode: (mode: ToolMode) => void;
  setColorMode: (mode: ViewportColorMode) => void;
  setUnitSystem: (u: 'metric' | 'imperial') => void;
  setSnapEnabled: (enabled: boolean) => void;
  setSnapStepM: (step: number) => void;
  setInspectorTab: (
    tab: StudioState['inspectorTab'] | 'units' | 'finance' | 'generate'
  ) => void;
  setProgramSubTab: (sub: 'units' | 'brief' | 'finance') => void;
  setActiveModal: (modal: StudioState['activeModal']) => void;
  triggerCamera: (type: StudioState['cameraCommand']['type']) => void;
  triggerRenderPack: (type: StudioState['renderPackCommand']['type']) => void;
  triggerTurntableRecord: (durationSec?: number) => void;

  // Multi-Project Workspace Vault & Beyond-Hektar Feature Actions
  createNewProject: (presetId?: string, customName?: string) => void;
  duplicateSavedProject: (id: string) => void;
  loadSavedProject: (id: string) => void;
  deleteSavedProject: (id: string) => void;
  importModelBuildings: (
    buildings: ProposedBuilding[],
    contextBuildings: ContextBuilding[],
    mode: 'append' | 'replace'
  ) => void;
  setClientBrief: (items: BriefDepartmentItem[]) => void;
  autoFitMassingToClientBrief: () => void;
  addViewCorridor: (corridor?: Partial<ViewCorridor>) => void;
  updateViewCorridor: (id: string, patch: Partial<ViewCorridor>) => void;
  deleteViewCorridor: (id: string) => void;
  setPhaseDisplayMode: (mode: PhaseDisplayMode) => void;
  setShowProceduralFacade: (show: boolean) => void;
  rebalanceActiveScenarioToTarget: () => void;
  setLastRenderDataUrl: (url: string | null) => void;
  showToast: (msg: string) => void;
  setDrawingPreset: (patch: {
    detailedSpineWidthM?: number;
    detailedSpineAlign?: SpineAlignment;
    roadToolWidthM?: number;
    treeLineSpacingM?: number;
    treeLineHeightM?: number;
    terrainPadElevationM?: number;
    parkingToolKind?: ParkingKind;
    parkingToolLevels?: number;
  }) => void;
  setTurntablePlaying: (playing: boolean) => void;
  setEyeLevelPose: (
    pose: { position: [number, number, number]; target: [number, number, number] } | null
  ) => void;
  setLayerOpacity: (layerKey: string, opacity: number) => void;
  setActiveStatZoneIds: (ids: string[]) => void;
  renameProject: (name: string) => void;
  updateProgramStyle: (
    use: BuildingUse,
    patch: Partial<ProgramStyleConfig[BuildingUse]>
  ) => void;

  // AI Agent Actions
  setAgentOpen: (open: boolean) => void;
  setAgentDock: (dock: 'left' | 'right') => void;
  setAgentMode: (mode: AgentMode) => void;
  sendAgentPrompt: (prompt: string) => Promise<void>;
  applyAgentProposal: (messageId: string) => void;
  discardAgentProposal: (messageId: string) => void;
  clearAgentChat: () => void;
  attachAgentRenderSnapshot: (snap: RenderSnapshot) => void;

  // Selection & Building CRUD
  selectBuilding: (id: string | null, additive?: boolean) => void;
  selectObject: (ref: SelectedObjectRef | null) => void;
  moveBuildings: (ids: string[], dx: number, dz: number, recordUndo?: boolean) => void;
  deleteBuildings: (ids: string[]) => void;
  updateBuildingsBatch: (ids: string[], patch: Partial<ProposedBuilding>) => void;
  copySelectedBuildings: () => void;
  pasteClipboardBuildings: () => void;
  selectAllBuildings: () => void;
  generateInsideZone: (surfaceId: string) => void;
  subdivideZone: (surfaceId: string) => void;
  clearZoneBuildings: (surfaceId: string) => void;
  loadRealDemTerrain: () => Promise<void>;
  refreshHkGisLayers: () => Promise<void>;
  adoptHkLotAsSite: (lotId: string) => void;
  updatePhotorealConfig: (patch: Partial<PhotorealConfig>) => void;
  commitUndoSnapshot: () => void;
  addBuilding: (building: ProposedBuilding) => void;
  updateBuilding: (id: string, patch: Partial<ProposedBuilding>, recordUndo?: boolean) => void;
  updateBuildingVertex: (
    id: string,
    vertexIndex: number,
    newPos: Point2D,
    isHole?: boolean,
    recordUndo?: boolean
  ) => void;
  insertBuildingVertex: (id: string, afterIndex: number, newPos: Point2D, isHole?: boolean) => void;
  deleteBuildingVertex: (id: string, vertexIndex: number, isHole?: boolean) => void;
  moveBuilding: (id: string, dx: number, dz: number, recordUndo?: boolean) => void;
  pushPullBuildingEdge: (
    id: string,
    edgeIndex: number,
    deltaM: number,
    recordUndo?: boolean
  ) => void;
  rotateBuildingBy: (id: string, deg: number, recordUndo?: boolean) => void;
  scaleBuildingBy: (id: string, sx: number, sz: number) => void;
  duplicateBuilding: (id: string) => void;
  deleteBuilding: (id: string) => void;
  toggleLockBuilding: (id: string) => void;
  replaceBuildings: (buildings: ProposedBuilding[], promptUsed?: string) => void;

  // Site Surfaces, Terrain Pads, Tree Lines, Context & Overlays
  addSurface: (surface: SiteSurface) => void;
  updateSurface: (id: string, patch: Partial<SiteSurface>, recordUndo?: boolean) => void;
  deleteSurface: (id: string) => void;
  addTerrainPad: (pad: TerrainPad) => void;
  updateTerrainPad: (id: string, patch: Partial<TerrainPad>, recordUndo?: boolean) => void;
  deleteTerrainPad: (id: string) => void;
  addTreeLine: (treeLine: TreeLine) => void;
  updateTreeLine: (id: string, patch: Partial<TreeLine>, recordUndo?: boolean) => void;
  deleteTreeLine: (id: string) => void;
  addContextBuilding: (cb: ContextBuilding) => void;
  updateContextBuilding: (id: string, patch: Partial<ContextBuilding>) => void;
  deleteContextBuilding: (id: string) => void;
  addReferenceOverlay: (overlay: ReferenceOverlay) => void;
  updateReferenceOverlay: (id: string, patch: Partial<ReferenceOverlay>) => void;
  deleteReferenceOverlay: (id: string) => void;
  addRenderSnapshot: (snap: RenderSnapshot) => void;
  deleteRenderSnapshot: (id: string) => void;

  // Undo/Redo
  undo: () => void;
  redo: () => void;

  // Scenarios
  setActiveScenario: (id: string) => void;
  createScenario: (name?: string, cloneCurrent?: boolean) => void;
  createScenarioFromOption: (option: GeneratedOption, promptUsed?: string) => void;
  renameScenario: (id: string, name: string) => void;
  deleteScenario: (id: string) => void;
  sortScenariosBy: (key: 'name' | 'gfa' | 'gia' | 'nia' | 'units' | 'cores') => void;
  toggleCompareScenario: (id: string) => void;
  updateRequirements: (patch: Partial<ProjectRequirements>) => void;
  updateUnitMix: (mix: UnitTemplate[]) => void;
  updateFinancialAssumptions: (patch: Partial<FinancialAssumptions>) => void;

  // Sun, Wind, Section Cut & Layers
  updateSun: (patch: Partial<SunSettings>) => void;
  setWindMode: (mode: 'annual' | 'summer') => void;
  updateSectionCut: (patch: Partial<SectionCutSettings>) => void;
  updateLayers: (patch: Partial<LayerVisibility>) => void;
  runDaylightAnalysis: () => void;
  runWindAnalysis: (mode?: 'annual' | 'summer') => void;
  runEnvForAllScenarios: () => void;

  // Site & OSM
  loadPresetSite: (preset: SitePreset) => void;
  loadCustomSite: (
    site: SiteDefinition,
    defaultRequirements?: ProjectRequirements,
    starterBuildings?: ProposedBuilding[],
    defaultFinance?: FinancialAssumptions
  ) => void;
  updateSiteBoundary: (boundary: Point2D[]) => void;
  refreshOsmContext: () => Promise<void>;
  resetWorkspace: () => void;

  // LLM & Import
  updateLLMConfig: (patch: Partial<LLMConfig>) => void;
  importProjectJSON: (site: SiteDefinition, scenarios: Scenario[]) => void;
}

function hydrateSite(raw: Partial<SiteDefinition>): SiteDefinition {
  const fallback = buildSiteFromPreset(SITE_PRESETS[0]);
  return {
    ...fallback,
    ...raw,
    timezoneOffsetHours:
      typeof raw.timezoneOffsetHours === 'number'
        ? raw.timezoneOffsetHours
        : Math.round(((raw.center?.[0] ?? fallback.center[0]) / 15)),
    prevailingWindDeg: typeof raw.prevailingWindDeg === 'number' ? raw.prevailingWindDeg : 75,
    summerWindDeg: typeof raw.summerWindDeg === 'number' ? raw.summerWindDeg : 225,
    siteFormationMpd: typeof raw.siteFormationMpd === 'number' ? raw.siteFormationMpd : undefined,
  };
}

function hydrateScenario(raw: Partial<Scenario>, fallbackReq: ProjectRequirements): Scenario {
  return {
    id: raw.id || `scen-${Math.random().toString(36).slice(2, 8)}`,
    name: raw.name || 'Study Option',
    description: raw.description || '',
    createdAt: raw.createdAt || Date.now(),
    buildings: Array.isArray(raw.buildings) ? raw.buildings : [],
    requirements: { ...fallbackReq, ...(raw.requirements || {}) },
    unitMix:
      Array.isArray(raw.unitMix) && raw.unitMix.length > 0
        ? raw.unitMix
        : DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
    financialAssumptions: {
      ...DEFAULT_HK_FINANCE,
      ...(raw.financialAssumptions || {}),
    },
    surfaces: Array.isArray(raw.surfaces) ? raw.surfaces : [],
    terrainPads: Array.isArray(raw.terrainPads) ? raw.terrainPads : [],
    treeLines: Array.isArray(raw.treeLines) ? raw.treeLines : [],
    referenceOverlays: Array.isArray(raw.referenceOverlays) ? raw.referenceOverlays : [],
    renders: Array.isArray(raw.renders) ? raw.renders : [],
    daylight: raw.daylight,
    wind: raw.wind,
    clientBrief: Array.isArray(raw.clientBrief) ? raw.clientBrief : undefined,
    viewCorridors: Array.isArray(raw.viewCorridors) ? raw.viewCorridors : undefined,
    promptUsed: raw.promptUsed,
  };
}

function buildFreshInitialData(): {
  site: SiteDefinition;
  scenarios: Scenario[];
  activeScenarioId: string;
} {
  const preset = SITE_PRESETS[0]; // Hong Kong Kai Tak Waterfront (NKIL)
  const site = buildSiteFromPreset(preset);
  const req = preset.defaultRequirements;
  const fin = preset.defaultFinance;

  const optSlabs = generateMassingByStrategy(site, req, [], 'solar-slabs');
  const optCourt = generateMassingByStrategy(site, req, [], 'courtyard');

  const scenarios: Scenario[] = [
    {
      id: 'scen-1',
      name: 'Option A · Podium + Towers',
      description: 'Waterfront mixed-use podium with twin residential towers and harbour low-rise.',
      createdAt: Date.now() - 120000,
      buildings: preset.starterBuildings,
      requirements: { ...req },
      unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
      financialAssumptions: { ...fin },
    },
    {
      id: 'scen-2',
      name: 'Option B · Solar Slabs',
      description: optSlabs.summary,
      createdAt: Date.now() - 60000,
      buildings: optSlabs.buildings,
      requirements: { ...req },
      unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
      financialAssumptions: { ...fin },
    },
    {
      id: 'scen-3',
      name: 'Option C · Perimeter Courtyard',
      description: optCourt.summary,
      createdAt: Date.now(),
      buildings: optCourt.buildings,
      requirements: { ...req },
      unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
      financialAssumptions: { ...fin },
    },
  ];

  return { site, scenarios, activeScenarioId: scenarios[0].id };
}

function readVaultMap(): Record<string, SavedProjectRecord> {
  try {
    const raw = localStorage.getItem(PROJECTS_VAULT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedProjectRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function summarizeVaultMap(vault: Record<string, SavedProjectRecord>): SavedProjectSummary[] {
  return Object.values(vault)
    .map((rec) => {
      const activeScen =
        rec.scenarios.find((s) => s.id === rec.activeScenarioId) ?? rec.scenarios[0];
      return {
        id: rec.id,
        name: rec.site.name,
        city: rec.site.city,
        updatedAt: rec.updatedAt,
        siteAreaSqm: Math.round(polygonArea(rec.site.boundary)),
        scenarioCount: rec.scenarios.length,
        boundaryPreview: rec.site.boundary.slice(0, 60),
        buildingsPreview: (activeScen?.buildings ?? [])
          .slice(0, 24)
          .map((b) => b.footprint.slice(0, 24)),
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function persistVaultRecord(rec: SavedProjectRecord): SavedProjectSummary[] {
  const vault = readVaultMap();
  vault[rec.id] = rec;
  try {
    localStorage.setItem(PROJECTS_VAULT_KEY, JSON.stringify(vault));
  } catch {
    // ignore storage quota errors
  }
  return summarizeVaultMap(vault);
}

function createInitialData(): {
  projectId: string;
  site: SiteDefinition;
  scenarios: Scenario[];
  activeScenarioId: string;
  savedProjects: SavedProjectSummary[];
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        projectId?: string;
        site?: Partial<SiteDefinition>;
        scenarios?: Partial<Scenario>[];
        activeScenarioId?: string;
      };
      if (parsed.site && parsed.scenarios && parsed.scenarios.length > 0) {
        const site = hydrateSite(parsed.site);
        const defaultReq = SITE_PRESETS[0].defaultRequirements;
        const scenarios = parsed.scenarios.map((s) => hydrateScenario(s, defaultReq));
        const activeId = scenarios.some((s) => s.id === parsed.activeScenarioId)
          ? (parsed.activeScenarioId as string)
          : scenarios[0].id;
        const projectId = parsed.projectId || `proj-${site.id}`;
        const savedProjects = persistVaultRecord({
          id: projectId,
          updatedAt: Date.now(),
          site,
          scenarios,
          activeScenarioId: activeId,
        });
        return { projectId, site, scenarios, activeScenarioId: activeId, savedProjects };
      }
    }
  } catch {
    // ignore storage errors
  }

  const fresh = buildFreshInitialData();
  const projectId = `proj-${fresh.site.id}`;
  const savedProjects = persistVaultRecord({
    id: projectId,
    updatedAt: Date.now(),
    site: fresh.site,
    scenarios: fresh.scenarios,
    activeScenarioId: fresh.activeScenarioId,
  });
  return { projectId, ...fresh, savedProjects };
}

function persistState(
  site: SiteDefinition,
  scenarios: Scenario[],
  activeScenarioId: string,
  projectId = `proj-${site.id}`
): SavedProjectSummary[] {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ projectId, site, scenarios, activeScenarioId })
    );
  } catch {
    // ignore quota errors
  }
  return persistVaultRecord({
    id: projectId,
    updatedAt: Date.now(),
    site,
    scenarios,
    activeScenarioId,
  });
}

const initial = createInitialData();

export const useStudioStore = create<StudioState>((set, get) => {
  const pushUndo = () => {
    const st = get();
    const scen = st.scenarios.find((s) => s.id === st.activeScenarioId);
    if (!scen) return;
    const snapshot: HistoryEntry = {
      scenarioId: scen.id,
      buildings: structuredClone(scen.buildings),
      surfaces: structuredClone(scen.surfaces ?? []),
      terrainPads: structuredClone(scen.terrainPads ?? []),
      treeLines: structuredClone(scen.treeLines ?? []),
    };
    set((s) => ({
      undoStack: [...s.undoStack.slice(-29), snapshot],
      redoStack: [],
    }));
  };

  const updateActiveScenario = (updater: (s: Scenario) => Scenario) => {
    set((state) => {
      const scenarios = state.scenarios.map((s) =>
        s.id === state.activeScenarioId ? updater(s) : s
      );
      const savedProjects = persistState(
        state.site,
        scenarios,
        state.activeScenarioId,
        state.projectId
      );
      return { scenarios, savedProjects };
    });
  };

  return {
    site: initial.site,
    scenarios: initial.scenarios,
    activeScenarioId: initial.activeScenarioId,
    projectId: initial.projectId,
    savedProjects: initial.savedProjects,
    selectedBuildingId: initial.scenarios[0]?.buildings[0]?.id ?? null,
    selectedBuildingIds: initial.scenarios[0]?.buildings[0]
      ? [initial.scenarios[0].buildings[0].id]
      : [],
    selectedObjectRef: initial.scenarios[0]?.buildings[0]
      ? { kind: 'building', id: initial.scenarios[0].buildings[0].id }
      : null,
    terrainGrid: buildProceduralTerrainGrid(initial.site),
    hkLots: buildFallbackHkLots(initial.site),
    hkOzpZones: buildFallbackHkOzpZones(initial.site),
    photorealConfig: { ...DEFAULT_PHOTOREAL_CONFIG },
    toolMode: 'select',
    colorMode: 'program',
    unitSystem: 'metric',
    snapEnabled: true,
    snapStepM: 1,
    cameraCommand: { type: 'perspective', seq: 0 },
    renderPackCommand: { type: 'ai-passes', seq: 0 },
    turntableRecordCommand: { durationSec: 6, seq: 0 },
    phaseDisplayMode: 'all',
    showProceduralFacade: false,
    isOrthoPlan: false,
    lastRenderDataUrl: null,

    detailedSpineWidthM: 16,
    detailedSpineAlign: 'center',
    roadToolWidthM: 12,
    treeLineSpacingM: 8,
    treeLineHeightM: 8,
    terrainPadElevationM: 1.5,
    parkingToolKind: 'surface',
    parkingToolLevels: 1,
    turntablePlaying: false,
    eyeLevelPose: null,
    clipboardBuildings: [],
    lastDrawingTool: 'draw-detailed-building',
    layerOpacities: {
      mapTiles: 0.88,
      satelliteImagery: 0.72,
      hkOzp: 0.28,
      hkCsdiLots: 0.22,
      contours2m: 0.55,
    },
    activeStatZoneIds: [],

    agentOpen: true,
    agentDock: 'left',
    agentMode: 'ask-approval',
    agentMessages: [],
    agentBusy: false,
    agentRenderPending: false,
    programStyles: structuredClone(DEFAULT_PROGRAM_STYLES),
    compareScenarioIds: initial.scenarios.map((s) => s.id),

    sun: {
      month: 6,
      day: 21,
      hour: 10.5,
      playing: false,
      showShadows: true,
      showHeatmap: false,
      showSolarArc: false,
      heatmapMetric: 'sun-hours',
    },
    windMode: 'annual',
    sectionCut: {
      enabled: false,
      axis: 'y',
      position: 24,
      invert: false,
    },
    layers: {
      contextBuildings: true,
      contextTrees: true,
      terrain3d: true,
      floorplanUnits: true,
      mapTiles: true,
      satelliteImagery: false,
      hkOzp: false,
      hkCsdiLots: false,
      contours2m: false,
      siteBoundary: true,
      setbackEnvelope: true,
      siteSurfaces: true,
      referenceOverlays: true,
      circulationCores: false,
      floodRisk: false,
      noiseBuffer: false,
      floorLines: true,
      grid: false,
      windStreamlines: false,
      buildingLabels: true,
      statutoryEnvelope3d: false,
      viewCorridors3d: true,
    },
    llmConfig: {
      provider: 'local',
      apiKey: '',
      baseUrl: '',
      model: '',
    },

    inspectorTab: 'kpi',
    programSubTab: 'units',
    activeModal: null,
    isFetchingContext: false,
    toastMessage: null,
    undoStack: [],
    redoStack: [],

    getActiveScenario: () => {
      const st = get();
      return st.scenarios.find((s) => s.id === st.activeScenarioId) || st.scenarios[0];
    },

    setToolMode: (toolMode) =>
      set((s) => ({
        toolMode,
        lastDrawingTool:
          toolMode !== 'select' && toolMode !== 'rotate' && toolMode !== 'edit-vertices' && toolMode !== 'measure' && toolMode !== 'place-eye-camera'
            ? toolMode
            : s.lastDrawingTool,
      })),
    setColorMode: (colorMode) => set({ colorMode }),
    setUnitSystem: (unitSystem) => set({ unitSystem }),
    setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
    setSnapStepM: (snapStepM) => set({ snapStepM }),
    setInspectorTab: (tab) => {
      if (tab === 'units') set({ inspectorTab: 'program', programSubTab: 'units' });
      else if (tab === 'finance') set({ inspectorTab: 'program', programSubTab: 'finance' });
      else if (tab === 'generate') set({ inspectorTab: 'pareto' });
      else set({ inspectorTab: tab });
    },
    setProgramSubTab: (programSubTab) => set({ programSubTab }),
    setActiveModal: (activeModal) => set({ activeModal }),
    triggerCamera: (type) =>
      set((s) => ({
        cameraCommand: { type, seq: s.cameraCommand.seq + 1 },
        isOrthoPlan: type === 'top' ? true : type === 'perspective' || type === 'iso' ? false : s.isOrthoPlan,
      })),
    triggerRenderPack: (type) =>
      set((s) => ({
        renderPackCommand: { type, seq: s.renderPackCommand.seq + 1 },
      })),
    triggerTurntableRecord: (durationSec = 6) =>
      set((s) => ({
        turntableRecordCommand: {
          durationSec: Math.max(3, Math.min(15, durationSec)),
          seq: s.turntableRecordCommand.seq + 1,
        },
      })),

    createNewProject: (presetId, customName) => {
      const preset =
        SITE_PRESETS.find((p) => p.id === presetId) ?? SITE_PRESETS[0];
      const baseSite = buildSiteFromPreset(preset);
      const pid = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const site: SiteDefinition = {
        ...baseSite,
        id: pid,
        name: customName?.trim() || `${baseSite.name} (${Object.keys(readVaultMap()).length + 1})`,
      };
      const req = { ...preset.defaultRequirements };
      const fin = { ...preset.defaultFinance };
      const scenarios: Scenario[] = [
        {
          id: `scen-${Math.random().toString(36).slice(2, 8)}`,
          name: 'Option A · Baseline',
          description: 'Initial study massing.',
          createdAt: Date.now(),
          buildings: preset.starterBuildings,
          requirements: req,
          unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
          financialAssumptions: fin,
        },
      ];
      const savedProjects = persistState(site, scenarios, scenarios[0].id, pid);
      set({
        projectId: pid,
        savedProjects,
        site,
        scenarios,
        activeScenarioId: scenarios[0].id,
        selectedBuildingId: scenarios[0].buildings[0]?.id ?? null,
        selectedBuildingIds: scenarios[0].buildings[0] ? [scenarios[0].buildings[0].id] : [],
        compareScenarioIds: scenarios.map((s) => s.id),
        terrainGrid: buildProceduralTerrainGrid(site),
        hkLots: buildFallbackHkLots(site),
        hkOzpZones: buildFallbackHkOzpZones(site),
        undoStack: [],
        redoStack: [],
        activeModal: null,
      });
      get().triggerCamera('fit');
      get().showToast(`Created project: ${site.name}`);
    },

    duplicateSavedProject: (id) => {
      const vault = readVaultMap();
      const src = vault[id];
      if (!src) return;
      const pid = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const clonedSite: SiteDefinition = {
        ...structuredClone(src.site),
        id: pid,
        name: `${src.site.name} (Copy)`,
      };
      const clonedScenarios = structuredClone(src.scenarios);
      const savedProjects = persistVaultRecord({
        id: pid,
        updatedAt: Date.now(),
        site: clonedSite,
        scenarios: clonedScenarios,
        activeScenarioId: clonedScenarios[0]?.id ?? src.activeScenarioId,
      });
      set({ savedProjects });
      get().showToast(`Duplicated project: ${clonedSite.name}`);
    },

    loadSavedProject: (id) => {
      const vault = readVaultMap();
      const rec = vault[id];
      if (!rec) return;
      const site = hydrateSite(rec.site);
      const scenarios = rec.scenarios.map((sc) =>
        hydrateScenario(sc, SITE_PRESETS[0].defaultRequirements)
      );
      const activeId = scenarios.some((s) => s.id === rec.activeScenarioId)
        ? rec.activeScenarioId
        : scenarios[0].id;
      const savedProjects = persistState(site, scenarios, activeId, rec.id);
      set({
        projectId: rec.id,
        savedProjects,
        site,
        scenarios,
        activeScenarioId: activeId,
        selectedBuildingId: scenarios[0]?.buildings[0]?.id ?? null,
        selectedBuildingIds: scenarios[0]?.buildings[0] ? [scenarios[0].buildings[0].id] : [],
        compareScenarioIds: scenarios.map((s) => s.id),
        terrainGrid: buildProceduralTerrainGrid(site),
        hkLots: buildFallbackHkLots(site),
        hkOzpZones: buildFallbackHkOzpZones(site),
        undoStack: [],
        redoStack: [],
        activeModal: null,
      });
      get().triggerCamera('fit');
      get().showToast(`Opened project: ${site.name}`);
    },

    deleteSavedProject: (id) => {
      const st = get();
      const vault = readVaultMap();
      const ids = Object.keys(vault);
      if (ids.length <= 1) {
        st.showToast('Cannot delete the only remaining workspace project');
        return;
      }
      delete vault[id];
      try {
        localStorage.setItem(PROJECTS_VAULT_KEY, JSON.stringify(vault));
      } catch {
        // ignore
      }
      const savedProjects = summarizeVaultMap(vault);
      set({ savedProjects });
      if (st.projectId === id && savedProjects.length > 0) {
        get().loadSavedProject(savedProjects[0].id);
      } else {
        st.showToast('Deleted saved project from vault');
      }
    },

    importModelBuildings: (buildings, contextBuildings, mode) => {
      const st = get();
      pushUndo();
      if (buildings.length > 0) {
        updateActiveScenario((s) => ({
          ...s,
          buildings:
            mode === 'replace'
              ? [...s.buildings.filter((b) => b.locked), ...buildings]
              : [...s.buildings, ...buildings],
          daylight: undefined,
          wind: undefined,
        }));
      }
      if (contextBuildings.length > 0) {
        const updatedSite: SiteDefinition = {
          ...st.site,
          contextBuildings: [...st.site.contextBuildings, ...contextBuildings],
        };
        const savedProjects = persistState(
          updatedSite,
          get().scenarios,
          get().activeScenarioId,
          get().projectId
        );
        set({ site: updatedSite, savedProjects });
      }
      if (buildings[0]) {
        set({
          selectedBuildingId: buildings[0].id,
          selectedBuildingIds: [buildings[0].id],
          selectedObjectRef: { kind: 'building', id: buildings[0].id },
        });
      }
      get().triggerCamera('fit');
      get().showToast(
        `Imported ${buildings.length} proposed & ${contextBuildings.length} context volume(s)`
      );
    },

    setClientBrief: (items) => {
      updateActiveScenario((s) => ({ ...s, clientBrief: items }));
    },

    autoFitMassingToClientBrief: () => {
      const st = get();
      const scen = st.getActiveScenario();
      const brief = scen.clientBrief ?? [];
      if (brief.length === 0) {
        st.showToast('Load a Client Area Schedule or preset brief first');
        return;
      }
      pushUndo();
      const fitted = autoFitBuildingsToBrief(st.site, scen.buildings, scen.requirements, brief);
      updateActiveScenario((s) => ({
        ...s,
        buildings: fitted,
        daylight: undefined,
        wind: undefined,
      }));
      st.showToast(`Auto-fitted ${fitted.length} volumes to client Area Schedule`);
    },

    addViewCorridor: (corridor) => {
      const st = get();
      const scen = st.getActiveScenario();
      const existing = scen.viewCorridors ?? [];
      const created: ViewCorridor = {
        ...createDefaultViewCorridor(st.site, existing.length),
        ...(corridor || {}),
      };
      updateActiveScenario((s) => ({
        ...s,
        viewCorridors: [...(s.viewCorridors ?? []), created],
      }));
      set((s) => ({ layers: { ...s.layers, viewCorridors3d: true } }));
      st.showToast(`Added view corridor: ${created.name}`);
    },

    updateViewCorridor: (id, patch) => {
      updateActiveScenario((s) => ({
        ...s,
        viewCorridors: (s.viewCorridors ?? []).map((vc) =>
          vc.id === id ? { ...vc, ...patch } : vc
        ),
      }));
    },

    deleteViewCorridor: (id) => {
      updateActiveScenario((s) => ({
        ...s,
        viewCorridors: (s.viewCorridors ?? []).filter((vc) => vc.id !== id),
      }));
    },
    setPhaseDisplayMode: (phaseDisplayMode) => set({ phaseDisplayMode }),
    setShowProceduralFacade: (showProceduralFacade) => set({ showProceduralFacade }),
    rebalanceActiveScenarioToTarget: () => {
      const st = get();
      const scen = st.getActiveScenario();
      const res = rebalanceBuildingsToTarget(st.site, scen.buildings, scen.requirements);
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: res.buildings,
        daylight: undefined,
        wind: undefined,
      }));
      st.showToast(res.summary);
    },
    setLastRenderDataUrl: (lastRenderDataUrl) => set({ lastRenderDataUrl }),
    showToast: (toastMessage) => {
      set({ toastMessage });
      setTimeout(() => {
        if (get().toastMessage === toastMessage) set({ toastMessage: null });
      }, 3400);
    },

    setDrawingPreset: (patch) => set(patch),
    setTurntablePlaying: (turntablePlaying) => set({ turntablePlaying }),
    setEyeLevelPose: (eyeLevelPose) => set({ eyeLevelPose }),
    setLayerOpacity: (layerKey, opacity) =>
      set((s) => ({
        layerOpacities: { ...s.layerOpacities, [layerKey]: Math.max(0.05, Math.min(1, opacity)) },
      })),
    setActiveStatZoneIds: (activeStatZoneIds) => set({ activeStatZoneIds }),

    renameProject: (name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const st = get();
      const site: SiteDefinition = { ...st.site, name: trimmed };
      const savedProjects = persistState(site, st.scenarios, st.activeScenarioId, st.projectId);
      set({ site, savedProjects });
    },

    updateProgramStyle: (use, patch) =>
      set((s) => ({
        programStyles: {
          ...s.programStyles,
          [use]: { ...s.programStyles[use], ...patch },
        },
      })),

    setAgentOpen: (agentOpen) => set({ agentOpen }),
    setAgentDock: (agentDock) => set({ agentDock }),
    setAgentMode: (agentMode) => set({ agentMode }),
    clearAgentChat: () => set({ agentMessages: [], agentBusy: false, agentRenderPending: false }),

    attachAgentRenderSnapshot: (snap) => {
      const st = get();
      updateActiveScenario((s) => ({
        ...s,
        renders: [snap, ...(s.renders ?? [])].slice(0, 24),
      }));
      if (st.agentRenderPending) {
        const msgId = `am-${Math.random().toString(36).slice(2, 8)}`;
        set((s) => ({
          agentRenderPending: false,
          agentMessages: [
            ...s.agentMessages,
            {
              id: msgId,
              role: 'assistant',
              text: `Captured **${snap.title}** (${snap.cameraLabel}) and saved it to your Renders gallery.`,
              timestamp: Date.now(),
              renderSnapshotId: snap.id,
            },
          ],
        }));
      }
    },

    applyAgentProposal: (messageId) => {
      const st = get();
      const msg = st.agentMessages.find((m) => m.id === messageId);
      if (!msg?.proposal || msg.proposal.status === 'applied') return;
      const { patch } = msg.proposal;
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: patch.buildings ? structuredClone(patch.buildings) : s.buildings,
        surfaces: patch.surfaces ? structuredClone(patch.surfaces) : s.surfaces ?? [],
        terrainPads: patch.terrainPads ? structuredClone(patch.terrainPads) : s.terrainPads ?? [],
        treeLines: patch.treeLines ? structuredClone(patch.treeLines) : s.treeLines ?? [],
        requirements: patch.requirementsPatch
          ? { ...s.requirements, ...patch.requirementsPatch }
          : s.requirements,
        daylight: undefined,
        wind: undefined,
      }));
      set((s) => ({
        agentMessages: s.agentMessages.map((m) =>
          m.id === messageId && m.proposal
            ? { ...m, proposal: { ...m.proposal, status: 'applied' } }
            : m
        ),
        selectedBuildingId: patch.buildings?.[0]?.id ?? s.selectedBuildingId,
      }));
      st.showToast(`Applied agent proposal: ${msg.proposal.title}`);
    },

    discardAgentProposal: (messageId) => {
      set((s) => ({
        agentMessages: s.agentMessages.map((m) =>
          m.id === messageId && m.proposal
            ? { ...m, proposal: { ...m.proposal, status: 'discarded' } }
            : m
        ),
      }));
    },

    sendAgentPrompt: async (prompt) => {
      const trimmed = prompt.trim();
      if (!trimmed) return;
      const st = get();
      const scen = st.getActiveScenario();
      const userMsg: AgentMessage = {
        id: `um-${Math.random().toString(36).slice(2, 8)}`,
        role: 'user',
        text: trimmed,
        timestamp: Date.now(),
      };
      set((s) => ({
        agentBusy: true,
        agentOpen: true,
        agentMessages: [...s.agentMessages, userMsg],
      }));

      try {
        const res = await runStudioAgentCommand(trimmed, {
          site: st.site,
          buildings: scen.buildings,
          surfaces: scen.surfaces ?? [],
          terrainPads: scen.terrainPads ?? [],
          treeLines: scen.treeLines ?? [],
          requirements: scen.requirements,
          unitMix: scen.unitMix,
          financialAssumptions: scen.financialAssumptions,
          selectedBuildingId: st.selectedBuildingId,
          llmConfig: st.llmConfig,
          mode: st.agentMode,
        });

        const assistantMsg: AgentMessage = {
          id: `am-${Math.random().toString(36).slice(2, 8)}`,
          role: 'assistant',
          text: res.text,
          timestamp: Date.now(),
          proposal: res.proposal,
          toolSteps: res.toolSteps,
          referencedBuildingIds: res.referencedBuildingIds,
        };

        set((s) => ({
          agentBusy: false,
          agentMessages: [...s.agentMessages, assistantMsg],
        }));

        if (res.triggerRender) {
          set({ agentRenderPending: true });
          get().triggerRenderPack('studio-gallery');
          return;
        }

        if (res.proposal && res.autoApply && res.proposal.patch) {
          pushUndo();
          const { patch } = res.proposal;
          updateActiveScenario((s) => ({
            ...s,
            buildings: patch.buildings ? structuredClone(patch.buildings) : s.buildings,
            surfaces: patch.surfaces ? structuredClone(patch.surfaces) : s.surfaces ?? [],
            terrainPads: patch.terrainPads
              ? structuredClone(patch.terrainPads)
              : s.terrainPads ?? [],
            treeLines: patch.treeLines ? structuredClone(patch.treeLines) : s.treeLines ?? [],
            requirements: patch.requirementsPatch
              ? { ...s.requirements, ...patch.requirementsPatch }
              : s.requirements,
            daylight: undefined,
            wind: undefined,
          }));
          set((s) => ({
            selectedBuildingId: patch.buildings?.[0]?.id ?? s.selectedBuildingId,
          }));
          get().showToast(`Agent applied: ${res.proposal.title}`);
        }
      } catch (err) {
        console.error(err);
        set((s) => ({
          agentBusy: false,
          agentMessages: [
            ...s.agentMessages,
            {
              id: `am-${Math.random().toString(36).slice(2, 8)}`,
              role: 'assistant',
              text: 'Unable to process that request cleanly. Try a simpler massing or analysis prompt.',
              timestamp: Date.now(),
            },
          ],
        }));
      }
    },

    selectBuilding: (id, additive = false) =>
      set((s) => {
        if (!id) {
          return { selectedBuildingId: null, selectedBuildingIds: [], selectedObjectRef: null };
        }
        let nextIds: string[];
        if (additive) {
          nextIds = s.selectedBuildingIds.includes(id)
            ? s.selectedBuildingIds.filter((x) => x !== id)
            : [...s.selectedBuildingIds, id];
        } else {
          nextIds = [id];
        }
        const primary = nextIds[nextIds.length - 1] ?? null;
        return {
          selectedBuildingId: primary,
          selectedBuildingIds: nextIds,
          selectedObjectRef: primary ? { kind: 'building', id: primary } : null,
          inspectorTab: primary ? 'properties' : s.inspectorTab,
        };
      }),

    selectObject: (ref) =>
      set((s) => ({
        selectedObjectRef: ref,
        selectedBuildingId: ref?.kind === 'building' ? ref.id : null,
        selectedBuildingIds: ref?.kind === 'building' ? [ref.id] : [],
        inspectorTab: ref ? 'properties' : s.inspectorTab,
      })),

    moveBuildings: (ids, dx, dz, recordUndo = false) => {
      if (ids.length === 0) return;
      if (recordUndo) pushUndo();
      const idSet = new Set(ids);
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (!idSet.has(b.id) || b.locked) return b;
          return {
            ...b,
            footprint: translatePolygon(b.footprint, dx, dz),
            hole: b.hole ? translatePolygon(b.hole, dx, dz) : undefined,
          };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    deleteBuildings: (ids) => {
      if (ids.length === 0) return;
      pushUndo();
      const idSet = new Set(ids);
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.filter((b) => !idSet.has(b.id)),
        daylight: undefined,
        wind: undefined,
      }));
      set({ selectedBuildingId: null, selectedBuildingIds: [], selectedObjectRef: null });
    },

    updateBuildingsBatch: (ids, patch) => {
      if (ids.length === 0) return;
      pushUndo();
      const idSet = new Set(ids);
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => (idSet.has(b.id) && !b.locked ? { ...b, ...patch } : b)),
        daylight: undefined,
        wind: undefined,
      }));
    },

    copySelectedBuildings: () => {
      const st = get();
      const scen = st.getActiveScenario();
      const ids =
        st.selectedBuildingIds.length > 0
          ? st.selectedBuildingIds
          : st.selectedBuildingId
            ? [st.selectedBuildingId]
            : [];
      const copied = scen.buildings.filter((b) => ids.includes(b.id));
      if (copied.length === 0) return;
      set({ clipboardBuildings: structuredClone(copied) });
      st.showToast(`Copied ${copied.length} building${copied.length > 1 ? 's' : ''} to clipboard`);
    },

    pasteClipboardBuildings: () => {
      const st = get();
      if (st.clipboardBuildings.length === 0) return;
      pushUndo();
      const pasted: ProposedBuilding[] = st.clipboardBuildings.map((orig) => ({
        ...structuredClone(orig),
        id: `b-${Math.random().toString(36).slice(2, 8)}`,
        name: `${orig.name} Copy`,
        locked: false,
        footprint: translatePolygon(orig.footprint, 10, 10),
        hole: orig.hole ? translatePolygon(orig.hole, 10, 10) : undefined,
      }));
      updateActiveScenario((s) => ({
        ...s,
        buildings: [...s.buildings, ...pasted],
        daylight: undefined,
        wind: undefined,
      }));
      const pastedIds = pasted.map((b) => b.id);
      set({
        selectedBuildingId: pastedIds[pastedIds.length - 1] ?? null,
        selectedBuildingIds: pastedIds,
        selectedObjectRef: pastedIds[0] ? { kind: 'building', id: pastedIds[0] } : null,
      });
      st.showToast(`Pasted ${pasted.length} building${pasted.length > 1 ? 's' : ''}`);
    },

    selectAllBuildings: () => {
      const st = get();
      const scen = st.getActiveScenario();
      if (scen.buildings.length === 0) return;
      const ids = scen.buildings.map((b) => b.id);
      set({
        selectedBuildingIds: ids,
        selectedBuildingId: ids[0],
        selectedObjectRef: { kind: 'building', id: ids[0] },
        inspectorTab: 'properties',
      });
      st.showToast(`Selected all ${ids.length} buildings`);
    },

    generateInsideZone: (surfaceId) => {
      const st = get();
      const scen = st.getActiveScenario();
      const zone = (scen.surfaces ?? []).find((s) => s.id === surfaceId && s.kind === 'generative-zone');
      if (!zone) return;
      const opt = generateZoneWithSurfaces(
        st.site,
        zone,
        scen.requirements,
        scen.buildings,
        scen.surfaces ?? []
      );
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: opt.buildings,
        surfaces: opt.nextSurfaces,
        daylight: undefined,
        wind: undefined,
      }));
      st.showToast(opt.summary);
    },

    subdivideZone: (surfaceId) => {
      const st = get();
      const scen = st.getActiveScenario();
      const zone = (scen.surfaces ?? []).find((s) => s.id === surfaceId && s.kind === 'generative-zone');
      if (!zone) return;
      const gp = zone.genParams;
      const { subZones, accessRoads } = subdivideGenerativeZone(
        zone,
        gp?.subdivideGapM ?? 15,
        gp?.subdivideMinGridM ?? 60,
        gp?.subdivideMaxGridM ?? 120
      );
      if (subZones.length <= 1) {
        st.showToast('Zone already smaller than target subdivision grid');
        return;
      }
      pushUndo();
      const others = (scen.surfaces ?? []).filter((s) => s.id !== surfaceId);
      updateActiveScenario((s) => ({
        ...s,
        surfaces: [...others, ...subZones, ...accessRoads],
      }));
      set({
        selectedObjectRef: { kind: 'surface', id: subZones[0].id },
      });
      st.showToast(`Subdivided ${zone.name} into ${subZones.length} parcels + ${accessRoads.length} access roads`);
    },

    clearZoneBuildings: (surfaceId) => {
      const st = get();
      const scen = st.getActiveScenario();
      const zone = (scen.surfaces ?? []).find((s) => s.id === surfaceId && s.kind === 'generative-zone');
      if (!zone) return;
      const remaining = scen.buildings.filter(
        (b) => b.locked || !pointInPolygon(polygonCentroid(b.footprint), zone.polygon)
      );
      const autoTag = `auto-pkg-${zone.id}`;
      const nextSurfaces = (scen.surfaces ?? []).filter((s) => s.id !== autoTag);
      const removedCount = scen.buildings.length - remaining.length;
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: remaining,
        surfaces: nextSurfaces,
        daylight: undefined,
        wind: undefined,
      }));
      st.showToast(`Cleared ${removedCount} generated block(s) inside ${zone.name}`);
    },

    loadRealDemTerrain: async () => {
      const st = get();
      const grid = await fetchTerrariumTerrainGrid(st.site, 48);
      set({ terrainGrid: grid });
      st.showToast(
        grid.source === 'dem-terrarium'
          ? 'Loaded real 3D DEM topography from AWS Terrarium tiles'
          : 'Using sculpted local 3D topography mesh'
      );
    },

    refreshHkGisLayers: async () => {
      const st = get();
      const [lots, ozp] = await Promise.all([
        fetchHkCsdiLotsAround(st.site),
        fetchHkOzpZonesAround(st.site),
      ]);
      set({ hkLots: lots, hkOzpZones: ozp });
      st.showToast(`Loaded ${lots.length} HK CSDI lots & ${ozp.length} OZP zoning polygons`);
    },

    adoptHkLotAsSite: (lotId) => {
      const st = get();
      const lot = st.hkLots.find((l) => l.id === lotId);
      if (!lot || lot.polygon.length < 3) return;
      const updatedSite: SiteDefinition = {
        ...st.site,
        name: lot.lotNumber,
        boundary: lot.polygon,
      };
      const savedProjects = persistState(
        updatedSite,
        st.scenarios,
        st.activeScenarioId,
        st.projectId
      );
      set({
        site: updatedSite,
        savedProjects,
        terrainGrid: buildProceduralTerrainGrid(updatedSite),
      });
      st.triggerCamera('fit');
      st.showToast(`Adopted lot ${lot.lotNumber} (${lot.areaSqm.toLocaleString()} m²) as site boundary`);
    },

    updatePhotorealConfig: (patch) =>
      set((s) => ({ photorealConfig: { ...s.photorealConfig, ...patch } })),

    commitUndoSnapshot: () => pushUndo(),

    addBuilding: (building) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: [...s.buildings, building],
        daylight: undefined,
        wind: undefined,
      }));
      set({
        selectedBuildingId: building.id,
        selectedObjectRef: { kind: 'building', id: building.id },
        inspectorTab: 'properties',
        toolMode: 'select',
      });
    },

    updateBuilding: (id, patch, recordUndo = true) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        daylight: undefined,
        wind: undefined,
      }));
    },

    updateBuildingVertex: (id, vertexIndex, newPos, isHole = false, recordUndo = false) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          if (isHole && b.hole) {
            const nextHole = b.hole.map((pt, idx) => (idx === vertexIndex ? newPos : pt));
            return { ...b, hole: nextHole };
          }
          const nextFp = b.footprint.map((pt, idx) => (idx === vertexIndex ? newPos : pt));
          return { ...b, footprint: nextFp };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    insertBuildingVertex: (id, afterIndex, newPos, isHole = false) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          if (isHole && b.hole) {
            const next = [...b.hole];
            next.splice(afterIndex + 1, 0, newPos);
            return { ...b, hole: next };
          }
          const next = [...b.footprint];
          next.splice(afterIndex + 1, 0, newPos);
          return { ...b, footprint: next };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    deleteBuildingVertex: (id, vertexIndex, isHole = false) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          if (isHole && b.hole) {
            if (b.hole.length <= 3) return b;
            return { ...b, hole: b.hole.filter((_, idx) => idx !== vertexIndex) };
          }
          if (b.footprint.length <= 3) return b;
          return { ...b, footprint: b.footprint.filter((_, idx) => idx !== vertexIndex) };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    moveBuilding: (id, dx, dz, recordUndo = false) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          return {
            ...b,
            footprint: translatePolygon(b.footprint, dx, dz),
            hole: b.hole ? translatePolygon(b.hole, dx, dz) : undefined,
          };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    pushPullBuildingEdge: (id, edgeIndex, deltaM, recordUndo = false) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          const nextFp = pushPullPolygonEdge(b.footprint, edgeIndex, deltaM);
          if (nextFp === b.footprint) return b;
          return { ...b, footprint: nextFp };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    rotateBuildingBy: (id, deg, recordUndo = true) => {
      if (recordUndo) pushUndo();
      const rad = (deg * Math.PI) / 180;
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          return {
            ...b,
            footprint: rotatePolygon(b.footprint, rad),
            hole: b.hole ? rotatePolygon(b.hole, rad) : undefined,
          };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    scaleBuildingBy: (id, sx, sz) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => {
          if (b.id !== id || b.locked) return b;
          return {
            ...b,
            footprint: scalePolygon(b.footprint, sx, sz),
            hole: b.hole ? scalePolygon(b.hole, sx, sz) : undefined,
          };
        }),
        daylight: undefined,
        wind: undefined,
      }));
    },

    duplicateBuilding: (id) => {
      const scen = get().getActiveScenario();
      const orig = scen.buildings.find((b) => b.id === id);
      if (!orig) return;
      pushUndo();
      const copy: ProposedBuilding = {
        ...structuredClone(orig),
        id: `b-${Math.random().toString(36).slice(2, 8)}`,
        name: `${orig.name} Copy`,
        locked: false,
        footprint: translatePolygon(orig.footprint, 8, 8),
        hole: orig.hole ? translatePolygon(orig.hole, 8, 8) : undefined,
      };
      updateActiveScenario((s) => ({
        ...s,
        buildings: [...s.buildings, copy],
        daylight: undefined,
        wind: undefined,
      }));
      set({ selectedBuildingId: copy.id });
    },

    deleteBuilding: (id) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.filter((b) => b.id !== id),
        daylight: undefined,
        wind: undefined,
      }));
      if (get().selectedBuildingId === id) {
        set({ selectedBuildingId: null, selectedObjectRef: null });
      }
    },

    toggleLockBuilding: (id) => {
      updateActiveScenario((s) => ({
        ...s,
        buildings: s.buildings.map((b) => (b.id === id ? { ...b, locked: !b.locked } : b)),
      }));
    },

    replaceBuildings: (buildings, promptUsed) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        buildings,
        promptUsed: promptUsed ?? s.promptUsed,
        daylight: undefined,
        wind: undefined,
      }));
      set({
        selectedBuildingId: buildings[0]?.id ?? null,
        selectedObjectRef: buildings[0] ? { kind: 'building', id: buildings[0].id } : null,
      });
    },

    addSurface: (surface) => {
      pushUndo();
      const withBays: SiteSurface =
        surface.kind === 'parking'
          ? { ...surface, baysEstimate: computeParkingBays(surface) }
          : surface;
      updateActiveScenario((s) => ({
        ...s,
        surfaces: [...(s.surfaces ?? []), withBays],
      }));
      set({
        selectedBuildingId: null,
        selectedObjectRef: { kind: 'surface', id: withBays.id },
        inspectorTab: 'properties',
        toolMode: 'select',
      });
    },

    updateSurface: (id, patch, recordUndo = true) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        surfaces: (s.surfaces ?? []).map((item) => {
          if (item.id !== id) return item;
          const next = { ...item, ...patch };
          return next.kind === 'parking'
            ? { ...next, baysEstimate: computeParkingBays(next) }
            : next;
        }),
      }));
    },

    deleteSurface: (id) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        surfaces: (s.surfaces ?? []).filter((item) => item.id !== id),
      }));
      if (get().selectedObjectRef?.id === id) {
        set({ selectedObjectRef: null });
      }
    },

    addTerrainPad: (pad) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        terrainPads: [...(s.terrainPads ?? []), pad],
      }));
      set({
        selectedBuildingId: null,
        selectedObjectRef: { kind: 'terrain', id: pad.id },
        inspectorTab: 'properties',
        toolMode: 'select',
      });
    },

    updateTerrainPad: (id, patch, recordUndo = true) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        terrainPads: (s.terrainPads ?? []).map((p) => (p.id === id ? { ...p, ...patch } : p)),
      }));
    },

    deleteTerrainPad: (id) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        terrainPads: (s.terrainPads ?? []).filter((p) => p.id !== id),
      }));
      if (get().selectedObjectRef?.id === id) {
        set({ selectedObjectRef: null });
      }
    },

    addTreeLine: (treeLine) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        treeLines: [...(s.treeLines ?? []), treeLine],
      }));
      set({
        selectedBuildingId: null,
        selectedObjectRef: { kind: 'tree-line', id: treeLine.id },
        inspectorTab: 'properties',
        toolMode: 'select',
      });
    },

    updateTreeLine: (id, patch, recordUndo = true) => {
      if (recordUndo) pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        treeLines: (s.treeLines ?? []).map((tl) => (tl.id === id ? { ...tl, ...patch } : tl)),
      }));
    },

    deleteTreeLine: (id) => {
      pushUndo();
      updateActiveScenario((s) => ({
        ...s,
        treeLines: (s.treeLines ?? []).filter((tl) => tl.id !== id),
      }));
      if (get().selectedObjectRef?.id === id) {
        set({ selectedObjectRef: null });
      }
    },

    addContextBuilding: (cb) => {
      const st = get();
      const updatedSite: SiteDefinition = {
        ...st.site,
        contextBuildings: [...st.site.contextBuildings, cb],
      };
      const savedProjects = persistState(
        updatedSite,
        st.scenarios,
        st.activeScenarioId,
        st.projectId
      );
      set({ site: updatedSite, savedProjects, toolMode: 'select' });
      st.showToast(`Added context building (${cb.height.toFixed(1)}m)`);
    },

    updateContextBuilding: (id, patch) => {
      const st = get();
      const updatedSite: SiteDefinition = {
        ...st.site,
        contextBuildings: st.site.contextBuildings.map((b) =>
          b.id === id ? { ...b, ...patch } : b
        ),
      };
      const savedProjects = persistState(
        updatedSite,
        st.scenarios,
        st.activeScenarioId,
        st.projectId
      );
      set({ site: updatedSite, savedProjects });
    },

    deleteContextBuilding: (id) => {
      const st = get();
      const updatedSite: SiteDefinition = {
        ...st.site,
        contextBuildings: st.site.contextBuildings.filter((b) => b.id !== id),
      };
      const savedProjects = persistState(
        updatedSite,
        st.scenarios,
        st.activeScenarioId,
        st.projectId
      );
      set({ site: updatedSite, savedProjects });
    },

    addReferenceOverlay: (overlay) => {
      updateActiveScenario((s) => ({
        ...s,
        referenceOverlays: [...(s.referenceOverlays ?? []), overlay],
      }));
      set((s) => ({
        layers: { ...s.layers, referenceOverlays: true },
        selectedBuildingId: null,
        selectedObjectRef: { kind: 'overlay', id: overlay.id },
        inspectorTab: 'properties',
      }));
      get().showToast(`Placed reference image: ${overlay.name}`);
    },

    updateReferenceOverlay: (id, patch) => {
      updateActiveScenario((s) => ({
        ...s,
        referenceOverlays: (s.referenceOverlays ?? []).map((ov) =>
          ov.id === id ? { ...ov, ...patch } : ov
        ),
      }));
    },

    deleteReferenceOverlay: (id) => {
      updateActiveScenario((s) => ({
        ...s,
        referenceOverlays: (s.referenceOverlays ?? []).filter((ov) => ov.id !== id),
      }));
      if (get().selectedObjectRef?.id === id) {
        set({ selectedObjectRef: null });
      }
    },

    addRenderSnapshot: (snap) => {
      updateActiveScenario((s) => ({
        ...s,
        renders: [snap, ...(s.renders ?? [])].slice(0, 24),
      }));
    },

    deleteRenderSnapshot: (id) => {
      updateActiveScenario((s) => ({
        ...s,
        renders: (s.renders ?? []).filter((r) => r.id !== id),
      }));
    },

    undo: () => {
      const st = get();
      const entry = st.undoStack[st.undoStack.length - 1];
      if (!entry) return;
      const scen = st.scenarios.find((s) => s.id === entry.scenarioId);
      if (!scen) return;
      const redoSnap: HistoryEntry = {
        scenarioId: scen.id,
        buildings: structuredClone(scen.buildings),
        surfaces: structuredClone(scen.surfaces ?? []),
        terrainPads: structuredClone(scen.terrainPads ?? []),
        treeLines: structuredClone(scen.treeLines ?? []),
      };
      const scenarios = st.scenarios.map((s) =>
        s.id === entry.scenarioId
          ? {
              ...s,
              buildings: entry.buildings,
              surfaces: entry.surfaces,
              terrainPads: entry.terrainPads,
              treeLines: entry.treeLines,
              daylight: undefined,
              wind: undefined,
            }
          : s
      );
      const savedProjects = persistState(st.site, scenarios, st.activeScenarioId, st.projectId);
      set({
        scenarios,
        savedProjects,
        activeScenarioId: entry.scenarioId,
        undoStack: st.undoStack.slice(0, -1),
        redoStack: [...st.redoStack, redoSnap],
      });
    },

    redo: () => {
      const st = get();
      const entry = st.redoStack[st.redoStack.length - 1];
      if (!entry) return;
      const scen = st.scenarios.find((s) => s.id === entry.scenarioId);
      if (!scen) return;
      const undoSnap: HistoryEntry = {
        scenarioId: scen.id,
        buildings: structuredClone(scen.buildings),
        surfaces: structuredClone(scen.surfaces ?? []),
        terrainPads: structuredClone(scen.terrainPads ?? []),
        treeLines: structuredClone(scen.treeLines ?? []),
      };
      const scenarios = st.scenarios.map((s) =>
        s.id === entry.scenarioId
          ? {
              ...s,
              buildings: entry.buildings,
              surfaces: entry.surfaces,
              terrainPads: entry.terrainPads,
              treeLines: entry.treeLines,
              daylight: undefined,
              wind: undefined,
            }
          : s
      );
      const savedProjects = persistState(st.site, scenarios, st.activeScenarioId, st.projectId);
      set({
        scenarios,
        savedProjects,
        activeScenarioId: entry.scenarioId,
        redoStack: st.redoStack.slice(0, -1),
        undoStack: [...st.undoStack, undoSnap],
      });
    },

    setActiveScenario: (activeScenarioId) => {
      const st = get();
      const scen = st.scenarios.find((s) => s.id === activeScenarioId);
      const savedProjects = persistState(st.site, st.scenarios, activeScenarioId, st.projectId);
      set({
        activeScenarioId,
        savedProjects,
        selectedBuildingId: scen?.buildings[0]?.id ?? null,
      });
    },

    createScenario: (name, cloneCurrent = true) => {
      const st = get();
      const curr = st.getActiveScenario();
      const nextNum = st.scenarios.length + 1;
      const newScen: Scenario = {
        id: `scen-${Math.random().toString(36).slice(2, 8)}`,
        name: name || `Option ${String.fromCharCode(64 + nextNum)} · Study`,
        description: cloneCurrent ? `Cloned from ${curr.name}` : 'Empty study scenario',
        createdAt: Date.now(),
        buildings: cloneCurrent ? structuredClone(curr.buildings) : [],
        surfaces: cloneCurrent ? structuredClone(curr.surfaces ?? []) : [],
        terrainPads: cloneCurrent ? structuredClone(curr.terrainPads ?? []) : [],
        treeLines: cloneCurrent ? structuredClone(curr.treeLines ?? []) : [],
        referenceOverlays: cloneCurrent ? structuredClone(curr.referenceOverlays ?? []) : [],
        requirements: { ...curr.requirements },
        unitMix: curr.unitMix.map((u) => ({ ...u })),
        financialAssumptions: { ...curr.financialAssumptions },
      };
      const scenarios = [...st.scenarios, newScen];
      const savedProjects = persistState(st.site, scenarios, newScen.id, st.projectId);
      set({
        scenarios,
        savedProjects,
        activeScenarioId: newScen.id,
        selectedBuildingId: newScen.buildings[0]?.id ?? null,
        selectedObjectRef: newScen.buildings[0]
          ? { kind: 'building', id: newScen.buildings[0].id }
          : null,
      });
    },

    createScenarioFromOption: (option, promptUsed) => {
      const st = get();
      const curr = st.getActiveScenario();
      const newScen: Scenario = {
        id: `scen-${Math.random().toString(36).slice(2, 8)}`,
        name: option.title,
        description: option.summary,
        createdAt: Date.now(),
        buildings: structuredClone(option.buildings),
        requirements: { ...curr.requirements },
        unitMix: curr.unitMix.map((u) => ({ ...u })),
        financialAssumptions: { ...curr.financialAssumptions },
        promptUsed,
      };
      const scenarios = [...st.scenarios, newScen];
      const savedProjects = persistState(st.site, scenarios, newScen.id, st.projectId);
      set({
        scenarios,
        savedProjects,
        activeScenarioId: newScen.id,
        selectedBuildingId: newScen.buildings[0]?.id ?? null,
      });
      get().showToast(`Saved "${option.title}" as new scenario`);
    },

    renameScenario: (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      set((st) => {
        const scenarios = st.scenarios.map((s) => (s.id === id ? { ...s, name: trimmed } : s));
        const savedProjects = persistState(st.site, scenarios, st.activeScenarioId, st.projectId);
        return { scenarios, savedProjects };
      });
    },

    deleteScenario: (id) => {
      const st = get();
      if (st.scenarios.length <= 1) return;
      const scenarios = st.scenarios.filter((s) => s.id !== id);
      const activeScenarioId =
        st.activeScenarioId === id ? scenarios[0].id : st.activeScenarioId;
      const savedProjects = persistState(st.site, scenarios, activeScenarioId, st.projectId);
      set({
        scenarios,
        savedProjects,
        activeScenarioId,
        compareScenarioIds: st.compareScenarioIds.filter((cid) => cid !== id),
      });
    },

    sortScenariosBy: (key) => {
      const st = get();
      const kpisMap = new Map(
        st.scenarios.map((sc) => [
          sc.id,
          computeScenarioKPIs(
            st.site,
            sc.buildings,
            sc.requirements,
            sc.unitMix,
            sc.financialAssumptions,
            sc.surfaces ?? [],
            sc.terrainPads ?? [],
            sc.treeLines ?? []
          ),
        ])
      );
      const sorted = [...st.scenarios].sort((a, b) => {
        if (key === 'name') return a.name.localeCompare(b.name);
        const ka = kpisMap.get(a.id)!;
        const kb = kpisMap.get(b.id)!;
        if (key === 'gfa') return kb.totalGfaSqm - ka.totalGfaSqm;
        if (key === 'gia') return kb.giaSqm - ka.giaSqm;
        if (key === 'nia') return kb.totalNfaSqm - ka.totalNfaSqm;
        if (key === 'units') return kb.totalUnits - ka.totalUnits;
        return kb.circulationCores - ka.circulationCores;
      });
      const savedProjects = persistState(st.site, sorted, st.activeScenarioId, st.projectId);
      set({ scenarios: sorted, savedProjects });
    },

    toggleCompareScenario: (id) =>
      set((s) => ({
        compareScenarioIds: s.compareScenarioIds.includes(id)
          ? s.compareScenarioIds.filter((cid) => cid !== id)
          : [...s.compareScenarioIds, id],
      })),

    updateRequirements: (patch) => {
      updateActiveScenario((s) => ({
        ...s,
        requirements: { ...s.requirements, ...patch },
      }));
    },

    updateUnitMix: (unitMix) => {
      updateActiveScenario((s) => ({ ...s, unitMix }));
    },

    updateFinancialAssumptions: (patch) => {
      updateActiveScenario((s) => ({
        ...s,
        financialAssumptions: { ...s.financialAssumptions, ...patch },
      }));
    },

    updateSun: (patch) => set((s) => ({ sun: { ...s.sun, ...patch } })),
    setWindMode: (windMode) => set({ windMode }),
    updateSectionCut: (patch) => set((s) => ({ sectionCut: { ...s.sectionCut, ...patch } })),
    updateLayers: (patch) => set((s) => ({ layers: { ...s.layers, ...patch } })),

    runDaylightAnalysis: () => {
      const st = get();
      const scen = st.getActiveScenario();
      const result = computeSunHoursAnalysis(
        st.site,
        scen.buildings,
        st.sun.month,
        st.sun.day,
        st.sun.sunStartHour ?? 6,
        st.sun.sunEndHour ?? 18
      );
      updateActiveScenario((s) => ({ ...s, daylight: result }));
      set((s) => ({
        sun: {
          ...s.sun,
          showHeatmap: true,
          heatmapMetric: s.sun.heatmapMetric === 'wind' ? 'sun-hours' : s.sun.heatmapMetric,
        },
      }));
      st.showToast(
        `Daylight (${result.sunWindowLabel ?? '06:00–18:00'}): avg ${result.avgCourtyardSunHours}h sun · SVF ${Math.round(result.avgCourtyardSvf * 100)}% · VSC ${(result.avgVscPct ?? 0).toFixed(1)}%`
      );
    },

    runWindAnalysis: (mode) => {
      const st = get();
      const useMode = mode ?? st.windMode;
      const scen = st.getActiveScenario();
      const dir = useMode === 'summer' ? st.site.summerWindDeg : st.site.prevailingWindDeg;
      const label = useMode === 'summer' ? 'Summer Weak-Wind' : 'Annual Prevailing';
      const result = computeWindAnalysis(st.site, scen.buildings, dir, label);
      updateActiveScenario((s) => ({ ...s, wind: result }));
      set((s) => ({
        windMode: useMode,
        layers: { ...s.layers, windStreamlines: true },
        sun: { ...s.sun, showHeatmap: true, heatmapMetric: 'wind' },
      }));
      st.showToast(
        `AVA Wind (${result.windLabel}): FAR_θ ${result.frontalAreaRatio} (${result.frontalAreaStatus}) · Podium Perm ${result.podiumPermeabilityPct}%`
      );
    },

    runEnvForAllScenarios: () => {
      const st = get();
      const dir =
        st.windMode === 'summer' ? st.site.summerWindDeg : st.site.prevailingWindDeg;
      const label = st.windMode === 'summer' ? 'Summer Weak-Wind' : 'Annual Prevailing';
      const scenarios = st.scenarios.map((sc) => ({
        ...sc,
        daylight: computeSunHoursAnalysis(st.site, sc.buildings, st.sun.month, st.sun.day),
        wind: computeWindAnalysis(st.site, sc.buildings, dir, label),
      }));
      const savedProjects = persistState(st.site, scenarios, st.activeScenarioId, st.projectId);
      set({ scenarios, savedProjects });
      st.showToast(`Computed Daylight (SVF/VDF) & AVA Wind for all ${scenarios.length} scenarios`);
    },

    loadPresetSite: (preset) => {
      const site = buildSiteFromPreset(preset);
      get().loadCustomSite(
        site,
        preset.defaultRequirements,
        preset.starterBuildings,
        preset.defaultFinance
      );
    },

    loadCustomSite: (site, defaultRequirements, starterBuildings, defaultFinance) => {
      const req: ProjectRequirements = defaultRequirements ?? {
        jurisdiction: 'hk-bpr',
        siteClass: 'B',
        maxHeightM: 60,
        targetFar: 4.0,
        maxFar: 5.0,
        maxCoveragePct: 55,
        maxPodiumCoveragePct: 75,
        maxTowerCoveragePct: 40,
        minGreenPct: 20,
        minPrimaryGreenPct: 10,
        setbackM: 5,
        parkingPerUnit: 0.4,
        nearMtr500m: true,
        efficiencyRatio: 0.8,
        includeGfaConcessions: true,
      };
      const fin: FinancialAssumptions = defaultFinance ?? { ...DEFAULT_INTL_FINANCE };

      const opt1 = starterBuildings
        ? {
            title: 'Option A · Starter Concept',
            summary: 'Initial site massing proposal.',
            buildings: starterBuildings,
          }
        : generateMassingByStrategy(site, req, [], 'urban-blocks');
      const opt2 = generateMassingByStrategy(site, req, [], 'courtyard');
      const opt3 = generateMassingByStrategy(site, req, [], 'solar-slabs');

      const scenarios: Scenario[] = [
        {
          id: `scen-${Math.random().toString(36).slice(2, 8)}`,
          name: opt1.title,
          description: opt1.summary,
          createdAt: Date.now() - 2000,
          buildings: opt1.buildings,
          requirements: { ...req },
          unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
          financialAssumptions: { ...fin },
        },
        {
          id: `scen-${Math.random().toString(36).slice(2, 8)}`,
          name: 'Option B · Perimeter Courtyard',
          description: opt2.summary,
          createdAt: Date.now() - 1000,
          buildings: opt2.buildings,
          requirements: { ...req },
          unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
          financialAssumptions: { ...fin },
        },
        {
          id: `scen-${Math.random().toString(36).slice(2, 8)}`,
          name: 'Option C · Solar Slabs',
          description: opt3.summary,
          createdAt: Date.now(),
          buildings: opt3.buildings,
          requirements: { ...req },
          unitMix: DEFAULT_UNIT_MIX.map((u) => ({ ...u })),
          financialAssumptions: { ...fin },
        },
      ];

      const nextProjectId = `proj-${site.id}`;
      const savedProjects = persistState(site, scenarios, scenarios[0].id, nextProjectId);
      set({
        projectId: nextProjectId,
        savedProjects,
        site,
        scenarios,
        activeScenarioId: scenarios[0].id,
        selectedBuildingId: scenarios[0].buildings[0]?.id ?? null,
        selectedBuildingIds: scenarios[0].buildings[0] ? [scenarios[0].buildings[0].id] : [],
        compareScenarioIds: scenarios.map((s) => s.id),
        terrainGrid: buildProceduralTerrainGrid(site),
        hkLots: buildFallbackHkLots(site),
        hkOzpZones: buildFallbackHkOzpZones(site),
        undoStack: [],
        redoStack: [],
        activeModal: null,
      });
      get().triggerCamera('fit');
      get().showToast(`Loaded site: ${site.name} (${site.city})`);
    },

    updateSiteBoundary: (boundary) => {
      if (boundary.length < 3) return;
      const st = get();
      const updatedSite: SiteDefinition = { ...st.site, boundary };
      const savedProjects = persistState(
        updatedSite,
        st.scenarios,
        st.activeScenarioId,
        st.projectId
      );
      set({ site: updatedSite, savedProjects, activeModal: null });
      get().triggerCamera('fit');
      get().showToast('Updated site parcel boundary (existing scenarios preserved)');
    },

    refreshOsmContext: async () => {
      const st = get();
      set({ isFetchingContext: true });
      const res = await fetchOsmContext(st.site.center, st.site.contextRadius, st.site.boundary);
      const updatedSite: SiteDefinition = {
        ...st.site,
        contextBuildings: res.buildings,
        contextRoads: res.roads,
        environmentalZones: res.environmentalZones,
        contextSource: res.source,
      };
      const savedProjects = persistState(
        updatedSite,
        st.scenarios,
        st.activeScenarioId,
        st.projectId
      );
      set({ site: updatedSite, savedProjects, isFetchingContext: false });
      get().showToast(
        res.source === 'osm'
          ? `Loaded ${res.buildings.length} live 3D buildings from OpenStreetMap`
          : `Using built-in surrounding urban context (${res.buildings.length} blocks)`
      );
    },

    resetWorkspace: () => {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      const fresh = buildFreshInitialData();
      const nextProjectId = `proj-${fresh.site.id}`;
      const savedProjects = persistState(
        fresh.site,
        fresh.scenarios,
        fresh.activeScenarioId,
        nextProjectId
      );
      set({
        projectId: nextProjectId,
        savedProjects,
        site: fresh.site,
        scenarios: fresh.scenarios,
        activeScenarioId: fresh.activeScenarioId,
        selectedBuildingId: fresh.scenarios[0].buildings[0]?.id ?? null,
        selectedBuildingIds: fresh.scenarios[0].buildings[0]
          ? [fresh.scenarios[0].buildings[0].id]
          : [],
        compareScenarioIds: fresh.scenarios.map((s) => s.id),
        terrainGrid: buildProceduralTerrainGrid(fresh.site),
        hkLots: buildFallbackHkLots(fresh.site),
        hkOzpZones: buildFallbackHkOzpZones(fresh.site),
        undoStack: [],
        redoStack: [],
        activeModal: null,
      });
      get().triggerCamera('fit');
      get().showToast('Reset workspace to Kai Tak HK MLP preset');
    },

    updateLLMConfig: (patch) =>
      set((s) => ({ llmConfig: { ...s.llmConfig, ...patch } })),

    importProjectJSON: (site, scenarios) => {
      if (!scenarios.length) return;
      const hydratedSite = hydrateSite(site);
      const hydratedScens = scenarios.map((sc) =>
        hydrateScenario(sc, SITE_PRESETS[0].defaultRequirements)
      );
      const nextProjectId = `proj-imp-${Date.now().toString(36)}`;
      const savedProjects = persistState(
        hydratedSite,
        hydratedScens,
        hydratedScens[0].id,
        nextProjectId
      );
      set({
        projectId: nextProjectId,
        savedProjects,
        site: hydratedSite,
        scenarios: hydratedScens,
        activeScenarioId: hydratedScens[0].id,
        selectedBuildingId: hydratedScens[0].buildings[0]?.id ?? null,
        undoStack: [],
        redoStack: [],
        activeModal: null,
      });
      get().triggerCamera('fit');
      get().showToast(`Imported project: ${hydratedSite.name}`);
    },
  };
});
