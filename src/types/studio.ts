export type Point2D = [number, number]; // [xMetersEast, zMetersSouth] in local site coordinates
export type LngLat = [number, number]; // [longitude, latitude]

export type BuildingUse = 'residential' | 'commercial' | 'office' | 'mixed' | 'civic' | 'parking';

export type BuildingTypology =
  | 'custom'
  | 'slab'
  | 'courtyard'
  | 'tower'
  | 'l-shape'
  | 'podium-tower';

export type RoofStyle = 'flat' | 'gabled' | 'stepped' | 'mono-pitch';

export type DevelopmentPhase = '1A' | '1B' | '2' | 'future';

export type PhaseDisplayMode = 'all' | '1A' | '1A+1B' | 'phase1-wireframe';

export type SiteClass = 'A' | 'B' | 'C';

export type JurisdictionPreset = 'hk-bpr' | 'sg-ura' | 'uk-bre' | 'generic';

export type StructuralSystem = 'rc-concrete' | 'mic-modular' | 'hybrid-timber';

export type BeamPlusCarbonGrade = 'Platinum' | 'Gold' | 'Silver' | 'Bronze';

export interface CarbonSummary {
  structuralSystem: StructuralSystem;
  embodiedCarbonTco2e: number;
  embodiedIntensityKgPerSqm: number;
  baselineReductionPct: number;
  beamPlusGrade: BeamPlusCarbonGrade;
  pvRoofAreaSqm: number;
  pvCapacityKwp: number;
  annualPvMwh: number;
  annualOperationalTco2e: number;
  pvOperationalOffsetPct: number;
  twentyYearWholeLifeTco2e: number;
}

export interface ViewCorridor {
  id: string;
  name: string;
  observer: Point2D;
  observerElevM: number;
  target: Point2D;
  maxAngleDeg: number;
  halfWidthDeg: number;
  enabled: boolean;
}

export interface BriefDepartmentItem {
  id: string;
  code: string;
  name: string;
  phase: DevelopmentPhase;
  use: BuildingUse;
  targetNofaSqm: number;
  targetGfaSqm: number;
}

export interface SavedProjectSummary {
  id: string;
  name: string;
  city: string;
  updatedAt: number;
  siteAreaSqm: number;
  scenarioCount: number;
  boundaryPreview: Point2D[];
  buildingsPreview: Point2D[][];
}

export interface SavedProjectRecord {
  id: string;
  updatedAt: number;
  site: SiteDefinition;
  scenarios: Scenario[];
  activeScenarioId: string;
}

export type ViewportColorMode =
  | 'program'
  | 'unit-mix'
  | 'clay'
  | 'height'
  | 'daylight'
  | 'vdf'
  | 'vsc'
  | 'wind'
  | 'phase';

export type ToolMode =
  | 'select'
  | 'rotate'
  | 'edit-vertices'
  | 'measure'
  | 'draw-polygon'
  | 'draw-rect'
  | 'draw-detailed-building'
  | 'draw-context-building'
  | 'place-courtyard'
  | 'place-slab'
  | 'place-tower'
  | 'place-lshape'
  | 'draw-park'
  | 'draw-road'
  | 'draw-parking'
  | 'draw-gen-zone'
  | 'draw-stat-zone'
  | 'draw-terrain-pad'
  | 'draw-tree-line'
  | 'plant-single-tree'
  | 'draw-site-boundary'
  | 'place-eye-camera';

export type SiteSurfaceKind =
  | 'park'
  | 'road'
  | 'parking'
  | 'generative-zone'
  | 'statistics-zone';

export type ParkingKind =
  | 'surface'
  | 'underground'
  | 'multi-storey'
  | 'elevated-courtyard';

export type GenerativeZoneStrategy =
  | 'courtyard'
  | 'solar-slabs'
  | 'podium-towers'
  | 'urban-blocks'
  | 'point-towers'
  | 'stepped-terraces';

export interface ParkingLayoutParams {
  layout: 'double-rows' | 'perimeter';
  spotAngleDeg: 90 | 75 | 60 | 45 | 30;
  aisleWidthM: number; // 6.0..10.0m
  spotWidthM: number; // 2.0..4.0m
  spotDepthM: number; // 4.0..7.0m
  maxSpotsPerRow: number; // 0 = no limit
}

export interface GenerativeZoneParams {
  strategy: GenerativeZoneStrategy;
  targetFar: number;
  maxFloors: number;
  buildingDepthM: number;
  spacingM: number;
  rotationOffsetDeg: number;
  enabledTypologies?: Array<'point' | 'slab' | 'l-shaped' | 'u-shaped' | 'o-shaped'>;
  allowedWidthsM?: number[];
  rangeMode?: 'floors' | 'scr';
  minScr?: number;
  maxScr?: number;
  minFloors?: number;
  priority?: 'targets' | 'targets-svf' | 'targets-sun';
  parkingModes?: Array<'underground' | 'podium' | 'surface'>;
  parkingRatioPerApt?: number;
  maxHeightM?: number;
  floorHeightM?: number;
  firstFloorHeightM?: number;
  subdivideGapM?: number;
  subdivideMinGridM?: number;
  subdivideMaxGridM?: number;
}

export interface SiteSurface {
  id: string;
  name: string;
  kind: SiteSurfaceKind;
  polygon: Point2D[];
  parkingKind?: ParkingKind;
  parkingParams?: ParkingLayoutParams;
  centerline?: Point2D[];
  roadWidthM?: number;
  levels?: number;
  baysEstimate?: number;
  color?: string;
  genParams?: GenerativeZoneParams;
}

export type PhotorealStylePreset =
  | 'hk-daylight-aerial'
  | 'terracotta-campus-dusk'
  | 'eye-level-streetscape'
  | 'architectural-clay-model'
  | 'minimalist-scandi-sun';

export interface PhotorealConfig {
  provider: 'local-stylized' | 'gemini-image' | 'comfyui' | 'openai-image';
  apiKey: string;
  endpointUrl: string;
  stylePreset: PhotorealStylePreset;
}

export interface TerrainGridData {
  cols: number;
  rows: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  heights: number[];
  source: 'procedural' | 'dem-terrarium' | 'dxf-contours';
}

export interface HkCadastralLot {
  id: string;
  lotNumber: string;
  areaSqm: number;
  polygon: Point2D[];
}

export interface HkOzpZone {
  id: string;
  zoneCode: string;
  zoneName: string;
  color: string;
  polygon: Point2D[];
}

export interface TerrainPad {
  id: string;
  name: string;
  polygon: Point2D[];
  targetElevationM: number;
  gradingMode?: 'cut-and-fill' | 'cut-only' | 'fill-only';
  inclinationPct?: number; // 10..200%
  cornerRadiusM?: number; // 0..50m
}

export interface TreeLine {
  id: string;
  name: string;
  points: Point2D[];
  spacingM: number;
  heightM: number;
}

export interface ReferenceOverlay {
  id: string;
  name: string;
  dataUrl: string;
  center: Point2D;
  widthM: number;
  heightM: number;
  rotationDeg: number;
  opacity: number;
  visible: boolean;
}

export interface RenderSnapshot {
  id: string;
  title: string;
  createdAt: number;
  dataUrl: string;
  mode: 'studio' | 'clay' | 'ai-pass';
  cameraLabel: string;
  notes?: string;
}

export type AgentMode = 'read-only' | 'ask-approval' | 'accept-edits';

export interface AgentProposal {
  id: string;
  title: string;
  summary: string;
  metricsPreview: {
    buildingsCount: number;
    gfaSqm: number;
    far: number;
    units: number;
    complianceScore: number;
    surfacesCount?: number;
    treeCount?: number;
  };
  patch: {
    buildings?: ProposedBuilding[];
    surfaces?: SiteSurface[];
    terrainPads?: TerrainPad[];
    treeLines?: TreeLine[];
    requirementsPatch?: Partial<ProjectRequirements>;
  };
  status: 'pending' | 'applied' | 'discarded';
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  proposal?: AgentProposal;
  renderSnapshotId?: string;
  toolSteps?: Array<{ label: string; durationMs: number }>;
  referencedBuildingIds?: string[];
}

export type ProgramStyleConfig = Record<
  BuildingUse,
  {
    label: string;
    color: string;
    defaultFloorHeight: number;
    coreRatio: number;
  }
>;

export interface FloorOverride {
  /** 0-based above-ground floor index (0 = Ground, 1 = L1...) */
  floorIndex: number;
  heightM?: number;
  use?: BuildingUse;
}

export type TypePlanMode = 'auto' | 'sectional' | 'corridor' | 'gallery';

export interface TypePlanSettings {
  mode: TypePlanMode;
  ccDistanceM: number;
  startGableLengthM: number;
  endGableLengthM: number;
  singleExitDistM: number;
  doubleExitDistM: number;
  corePlacement: 'distributed' | 'start' | 'end';
  corridorWidthM: number;
  balconyWidthM: number;
  balconySide: 'left' | 'right';
}

export interface ProposedBuilding {
  id: string;
  name: string;
  typology: BuildingTypology;
  /** Outer footprint polygon in local meters [x, z] */
  footprint: Point2D[];
  /** Optional courtyard cutout hole in local meters [x, z] */
  hole?: Point2D[];
  floors: number;
  floorHeight: number; // meters (typical floor-to-floor, e.g. 3.15m)
  groundFloorHeight: number; // meters (e.g. 4.8m for ground retail/lobby)
  groundFloorUse: BuildingUse;
  upperFloorsUse: BuildingUse;
  roofStyle: RoofStyle;
  /** Core & circulation area percentage deducted from GFA to calculate NFA (0..0.45) */
  coreRatio: number;
  /** Locked buildings stay untouched when regenerating massing */
  locked: boolean;
  /** Elevation offset from ground (for upper tower sitting on podium, usually 0) */
  baseElevation: number;
  /** Percentage of roof/podium deck landscaped as greenery (0..100) */
  roofGreenPct?: number;
  /** Whether building includes sky garden / refuge floor exemption */
  hasSkyGarden?: boolean;
  /** Optional development phase tag (for multi-phase MLP studies) */
  phase?: DevelopmentPhase;
  /** Optional extra vertical expansion floors added in Phase 2 / Ultimate */
  futureExtraFloors?: number;
  /** Optional faculty or programmatic zone label (e.g., FENG, FCMS, FCE, Global Academy) */
  facultyTag?: string;
  /** Optional per-floor overrides for height & program */
  floorOverrides?: FloorOverride[];
  /** Optional underground basement storeys (Level -1, -2...) */
  basementFloors?: number;
  basementFloorHeight?: number;
  basementUse?: BuildingUse;
  /** Optional Hektar-style Type Plan architectural layout parameters */
  typePlan?: TypePlanSettings;
  /** Optional original spine polyline metadata */
  spinePoints?: Point2D[];
  spineWidthM?: number;
  spineAlign?: 'left' | 'center' | 'right';
  color?: string;
}

export interface ContextBuilding {
  id: string;
  footprint: Point2D[];
  height: number;
  name?: string;
  kind?: 'building' | 'landmark';
  hidden?: boolean;
}

export interface ContextRoad {
  id: string;
  points: Point2D[];
  width: number;
  name?: string;
  highway?: string;
}

export interface EnvironmentalZone {
  id: string;
  kind: 'flood' | 'noise' | 'green';
  label: string;
  severity: 'low' | 'medium' | 'high';
  polygon: Point2D[];
}

export interface SiteDefinition {
  id: string;
  name: string;
  city: string;
  center: LngLat; // [lng, lat]
  /** Explicit UTC timezone offset in hours (e.g. 8 for Hong Kong/Singapore, 1 for Stockholm, 0 for London) */
  timezoneOffsetHours: number;
  /** Prevailing annual wind direction in degrees clockwise from North (e.g. 75 = ENE) */
  prevailingWindDeg: number;
  /** Summer weak-wind direction in degrees clockwise from North (e.g. 225 = SW) */
  summerWindDeg: number;
  /** Site boundary polygon in local meters */
  boundary: Point2D[];
  /** Optional CEDD / Surveyed Site Formation Datum in meters Principal Datum (e.g. +13.0 mPD) */
  siteFormationMpd?: number;
  /** Context fetch radius in meters */
  contextRadius: number;
  contextBuildings: ContextBuilding[];
  contextRoads: ContextRoad[];
  environmentalZones: EnvironmentalZone[];
  contextSource: 'osm' | 'preset' | 'custom';
}

export interface UnitTemplate {
  id: string;
  name: string;
  rooms: string;
  areaSqm: number; // net floor area per unit
  minAreaSqm?: number;
  maxAreaSqm?: number;
  targetShare: number; // percentage 0..100
  color: string;
}

export interface FinancialAssumptions {
  currencySymbol: string; // e.g. 'HK$' or '$'
  landCostTotalM: number; // Millions
  resSalePricePerSqm: number; // per NFA m²
  comValuePerSqm: number; // per NFA m²
  officeValuePerSqm: number; // per NFA m²
  carparkPricePerBay: number;
  towerConstructionPerSqm: number; // per GFA m²
  podiumConstructionPerSqm: number; // per GFA m²
  basementCostPerBay: number;
  professionalFeesPct: number; // e.g. 10%
  marketingPct: number; // e.g. 2.5%
  contingencyPct: number; // e.g. 5%
  financeRatePct: number; // annual interest %
  constructionMonths: number;
  targetProfitOnCostPct: number; // e.g. 20% for RLV calculation
}

export interface ProjectRequirements {
  jurisdiction: JurisdictionPreset;
  siteClass: SiteClass;
  maxHeightM: number;
  targetFar: number;
  maxFar: number;
  maxDomesticFar?: number;
  maxNonDomesticFar?: number;
  maxCoveragePct: number; // Overall / Tower fallback
  maxPodiumCoveragePct: number; // <= 15m height tier (B(P)R allows up to 100% non-dom)
  maxTowerCoveragePct: number; // > 15m domestic tower tier
  minGreenPct: number; // Overall Site Coverage of Greenery (APP-152: 20% or 30%)
  minPrimaryGreenPct: number; // Primary zone <= 15m (APP-152: 10% or 15%)
  setbackM: number;
  parkingPerUnit: number;
  nearMtr500m: boolean; // HKPSG R2 = 0.75 if true, 1.0 if false
  efficiencyRatio: number; // default NFA/GFA ratio (e.g. 0.80)
  includeGfaConcessions: boolean; // APP-151 10% cap pool toggle
  /** Optional statutory height cap in mPD (converted to AGL via siteFormationMpd) */
  maxHeightMpd?: number;
  /** Optional Phase 1A target Plot Ratio (e.g. 2.0) */
  phase1TargetPr?: number;
  /** Optional Phase 1B target Plot Ratio (e.g. 1.5) */
  phase1bTargetPr?: number;
  /** Optional statutory accommodation / hostel cap % of total GFA (e.g. 15%) */
  maxAccommodationPct?: number;
  /** Optional Phase 1 MOD construction budget ceiling in Millions (e.g. 7000 HK$M) */
  phase1BudgetCapModM?: number;
  /** Institutional conversion ratios: Academic NOFA/CFA (e.g. 0.52) & GFA/CFA (e.g. 0.81) */
  academicNofaToCfa?: number;
  academicGfaToCfa?: number;
  /** Institutional conversion ratios: Accommodation NOFA/CFA (e.g. 0.75) & GFA/CFA (e.g. 0.88) */
  accommNofaToCfa?: number;
  accommGfaToCfa?: number;
  /** Structural system for BEAM Plus embodied carbon evaluation */
  structuralSystem?: StructuralSystem;
}

export interface SunSettings {
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 5..21 (decimal hours)
  playing: boolean;
  showShadows: boolean;
  showHeatmap: boolean;
  showSolarArc: boolean;
  heatmapMetric: 'sun-hours' | 'svf' | 'wind';
  sunStartHour?: number;
  sunEndHour?: number;
  filterSunRange?: [number, number];
  filterVscRange?: [number, number];
}

export interface SectionCutSettings {
  enabled: boolean;
  axis: 'y' | 'x' | 'z';
  position: number; // meters along chosen axis
  invert: boolean;
}

export interface LayerVisibility {
  contextBuildings: boolean;
  contextTrees: boolean;
  terrain3d: boolean;
  floorplanUnits: boolean;
  mapTiles: boolean;
  satelliteImagery: boolean;
  hkOzp: boolean;
  hkCsdiLots: boolean;
  contours2m: boolean;
  siteBoundary: boolean;
  setbackEnvelope: boolean;
  siteSurfaces: boolean;
  referenceOverlays: boolean;
  circulationCores: boolean;
  floodRisk: boolean;
  noiseBuffer: boolean;
  floorLines: boolean;
  grid: boolean;
  windStreamlines: boolean;
  buildingLabels: boolean;
  statutoryEnvelope3d?: boolean;
  viewCorridors3d?: boolean;
}

export interface SunHeatmapCell {
  x: number;
  z: number;
  hours: number;
  svf: number; // 0..1 Sky View Factor
}

export interface DaylightSummary {
  computedAt: number;
  dateLabel: string;
  avgCourtyardSunHours: number;
  avgCourtyardSvf: number; // 0..1
  pctMeeting2h: number;
  pctMeeting4h: number;
  maxSunHours: number;
  cells: SunHeatmapCell[];
  cellSize: number;
  buildingSunScores: Record<string, number>; // avg sun hours per building facade
  buildingVdfScores: Record<string, number>; // avg CIE Vertical Daylight Factor (%) per building
  buildingVscScores?: Record<string, number>; // avg BRE 209 Vertical Sky Component (%) per building
  avgVdfPct: number;
  avgVscPct?: number;
  pctFacadesMeeting8Vdf: number; // PNAP APP-130 habitable >= 8%
  pctFacadesMeeting4Vdf: number; // PNAP APP-130 kitchen >= 4%
  pctFacadesMeeting27Vsc?: number; // BRE 209 good daylight >= 27% VSC
  sunWindowLabel?: string;
  sunFacadeHistogram?: Array<{ binLabel: string; minH: number; maxH: number; pct: number; areaSqm: number }>;
  vscFacadeHistogram?: Array<{ binLabel: string; minPct: number; maxPct: number; pct: number; areaSqm: number }>;
}

export interface WindStreamline {
  points: [number, number, number][]; // 3D [x, y, z]
  velocityRatio: number; // 0..1.4
}

export interface WindGridCell {
  x: number;
  z: number;
  velocityRatio: number; // Vp / Vinf proxy (0.1..1.2)
}

export interface WindAnalysisSummary {
  computedAt: number;
  windDirectionDeg: number;
  windLabel: string;
  frontalAreaRatio: number; // FAR_theta (A_frontal / A_site)
  frontalAreaStatus: 'good' | 'moderate' | 'wall-effect';
  podiumPermeabilityPct: number;
  breezewayClearWidthM: number;
  avgPedestrianVr: number;
  cells: WindGridCell[];
  cellSize: number;
  streamlines: WindStreamline[];
  directionalFar: Array<{ angleDeg: number; label: string; far: number }>;
}

export interface SbdgZoneResult {
  zone: 'low' | 'mid' | 'high';
  label: string;
  heightRange: string;
  continuousLengthM: number;
  plane1PermeabilityPct: number;
  plane2PermeabilityPct: number;
  requiredPlane1Pct: number;
  requiredPlane2Pct: number;
  passed: boolean;
}

export interface SbdgReport {
  triggered: boolean;
  triggerReason: string;
  maxContinuousFacadeM: number;
  zones: SbdgZoneResult[];
  separationPassed: boolean;
  minInterBuildingGapM: number | null;
  evaClearancePassed: boolean; // >= 6.0m gap or perimeter access
  greenery: {
    atGradeGreenSqm: number;
    elevatedGreenSqm: number;
    totalGreenSqm: number;
    primaryZonePct: number;
    overallPct: number;
    requiredPrimaryPct: number;
    requiredOverallPct: number;
    passed: boolean;
  };
  concessions: {
    eligible: boolean;
    capSqm: number; // 10% of accountable GFA
    balconyExemptSqm: number;
    utilityPlatformExemptSqm: number;
    clubhouseExemptSqm: number;
    precastWallExemptSqm: number;
    totalCappedSqm: number;
    cappedPctOfAccountable: number;
    uncappedSkyGardenSqm: number;
    refugeFloorsRequired: number;
  };
  hkpsg: {
    requiredPrivateOpenSpaceSqm: number;
    providedOpenSpaceSqm: number;
    openSpacePassed: boolean;
    hkpsgParkingRequired: number;
    loadingBaysRequired: number;
    motorcycleSpacesRequired: number;
  };
  overallPassed: boolean;
}

export interface FinancialSummary {
  currencySymbol: string;
  gdvResidentialM: number;
  gdvCommercialM: number;
  gdvOfficeM: number;
  gdvCarparkM: number;
  totalGdvM: number;
  hardConstructionM: number;
  basementCostM: number;
  softAndMarketingM: number;
  contingencyM: number;
  financeCostM: number;
  landCostM: number;
  totalDevCostM: number;
  netProfitM: number;
  profitOnCostPct: number;
  profitOnGdvPct: number;
  residualLandValueM: number;
  accommodationValuePerSqm: number; // RLV / Total GFA
}

export interface BuildingMetrics {
  id: string;
  name: string;
  footprintSqm: number;
  totalHeightM: number;
  gfaSqm: number;
  nfaSqm: number;
  domesticGfaSqm: number;
  nonDomesticGfaSqm: number;
  residentialGfaSqm: number;
  commercialGfaSqm: number;
  officeGfaSqm: number;
  civicGfaSqm: number;
  parkingGfaSqm: number;
  residentialNfaSqm: number;
  unitCount: number;
  unitBreakdown: Record<string, number>;
  exceedsMaxHeight: boolean;
  encroachesSetback: boolean;
  overlapsOther: boolean;
  refugeFloorsNeeded: number;
}

export interface BprScheduleLimits {
  heightBandLabel: string;
  maxDomScPct: number;
  maxDomPr: number;
  maxNonDomScPct: number;
  maxNonDomPr: number;
  compositePermissibleDomPr: number;
  compositeUtilizationRatio: number; // <= 1.0 compliant
}

export interface PhaseLedgerRow {
  phase: DevelopmentPhase | 'ultimate';
  label: string;
  blockCount: number;
  gfaSqm: number;
  cfaSqm: number;
  nofaSqm: number;
  academicGfaSqm: number;
  accommGfaSqm: number;
  plotRatio: number;
  shareOfMaxGfaPct: number;
}

export interface InstitutionalQsCost {
  phase1aConstantM: number;
  phase1aMod30M: number;
  phase1aMod35M: number;
  phase1aMod40M: number;
  phase1aUnitRatePerCfa: number;
  cumulative1abConstantM: number;
  cumulative1abMod35M: number;
  budgetCapModM: number;
  withinBudgetCap: boolean;
  modMonotonicOk: boolean;
}

export interface ReconciliationAlert {
  id: string;
  severity: 'ok' | 'warning' | 'error';
  title: string;
  detail: string;
}

export interface PhasingReconciliationSummary {
  netMaxHeightAglM: number;
  maxGfaAllowanceSqm: number;
  remainingPr: number;
  remainingGfaSqm: number;
  accommodationSharePct: number;
  maxAccommodationPct: number;
  accommodationCapOk: boolean;
  rows: PhaseLedgerRow[];
  qsCost: InstitutionalQsCost;
  alerts: ReconciliationAlert[];
}

export interface ScenarioKPIs {
  siteAreaSqm: number;
  buildableAreaSqm: number;
  totalFootprintSqm: number;
  podiumCoveragePct: number; // Unioned footprints <= 15m clipped to site
  towerCoveragePct: number; // Unioned footprints > 15m clipped to site
  siteCoveragePct: number; // Ground unioned coverage clipped to site
  openSpaceSqm: number;
  openSpacePct: number;
  totalGfaSqm: number;
  totalNfaSqm: number;
  domesticGfaSqm: number;
  nonDomesticGfaSqm: number;
  residentialGfaSqm: number;
  commercialGfaSqm: number;
  officeGfaSqm: number;
  civicGfaSqm: number;
  parkingGfaSqm: number;
  residentialNfaSqm: number;
  far: number;
  domesticPr: number;
  nonDomesticPr: number;
  maxBuildingHeightM: number;
  totalUnits: number;
  estimatedResidents: number;
  requiredParking: number;
  unitBreakdown: Record<string, number>;
  buildingMetrics: BuildingMetrics[];
  bprLimits: BprScheduleLimits;
  setbackEncroachmentCount: number;
  overlapCount: number;
  sbdg: SbdgReport;
  finance: FinancialSummary;
  phasing: PhasingReconciliationSummary;
  carbon: CarbonSummary;
  giaSqm: number;
  giaToGfaPct: number;
  niaToGfaPct: number;
  avgUnitSizeSqm: number;
  avgFloors: number;
  circulationCores: number;
  unitsPerCore: number;
  parkAreaSqm: number;
  roadAreaSqm: number;
  parkingCoverageSqm: number;
  parkingByType: {
    surface: number;
    underground: number;
    multiStorey: number;
    elevatedCourtyard: number;
  };
  cutVolumeBcm: number;
  fillVolumeCcm: number;
  treeCount: number;
  zoneStats: Array<{
    zoneId: string;
    zoneName: string;
    areaSqm?: number;
    buildingCount: number;
    gfaSqm: number;
    giaSqm?: number;
    niaSqm?: number;
    cores?: number;
    footprintSqm: number;
    units: number;
    parkAreaSqm?: number;
    roadAreaSqm?: number;
    parkingBays?: number;
  }>;
  compliance: {
    heightOk: boolean;
    farOk: boolean;
    compositePrOk: boolean;
    coverageOk: boolean;
    towerCoverageOk: boolean;
    greenOk: boolean;
    setbackOk: boolean;
    sbdgOk: boolean;
    score: number; // 0..100
  };
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  buildings: ProposedBuilding[];
  requirements: ProjectRequirements;
  unitMix: UnitTemplate[];
  financialAssumptions: FinancialAssumptions;
  surfaces?: SiteSurface[];
  terrainPads?: TerrainPad[];
  treeLines?: TreeLine[];
  referenceOverlays?: ReferenceOverlay[];
  renders?: RenderSnapshot[];
  daylight?: DaylightSummary;
  wind?: WindAnalysisSummary;
  clientBrief?: BriefDepartmentItem[];
  viewCorridors?: ViewCorridor[];
  promptUsed?: string;
}

export interface LLMConfig {
  provider: 'local' | 'openai' | 'gemini' | 'ollama';
  apiKey: string;
  baseUrl: string;
  model: string;
}
