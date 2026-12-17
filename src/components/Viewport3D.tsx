import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArrowUpDown,
  Compass,
  Copy,
  Eye,
  Keyboard,
  Maximize2,
  MoreHorizontal,
  Move,
  Palette,
  Play,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type { BuildingUse, DevelopmentPhase, Point2D, ViewportColorMode } from '../types/studio';
import {
  insetPolygon,
  lngLatToLocal,
  lngLatToTile,
  makeLShapePolygon,
  makeRectPolygon,
  orientedBoundingBox,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  polygonEncroachesBoundary,
  scalePolygon,
  signedPolygonArea,
  tileToLngLatBounds,
} from '../engine/geo';
import {
  computeBuildingOwnHeight,
  computeBuildingTotalHeight,
  computeScenarioKPIs,
  getBuildingFloorStack,
} from '../engine/kpi';
import {
  getSolarArcPoints,
  getSunDirection,
  sunHoursToHex,
  svfToHex,
  vdfToHex,
  vscToHex,
} from '../engine/daylight';
import { windVrToHex } from '../engine/wind';
import { evaluateViewCorridors } from '../engine/carbon';
import { buildSpineFootprint } from '../engine/siteObjects';
import { sampleTerrainHeight } from '../engine/terrain';
import { renderArchitecturalView } from '../engine/photorealRenderer';
import {
  renderCirculationCores,
  renderFacadeAndRotateGizmos,
  renderGisAndReferenceOverlays,
  renderSiteSurfacesGroup,
  renderTerrain3DMesh,
  renderTreeLinesAndContextTrees,
} from './viewport/sceneObjects';

const USE_COLORS: Record<BuildingUse, number> = {
  residential: 0xf4f1ea, // warm architectural limestone / ivory
  commercial: 0xf59e0b,  // vibrant retail amber
  office: 0x60a5fa,      // crisp glass blue
  mixed: 0x2dd4bf,       // teal mixed-use
  civic: 0xa78bfa,       // violet civic
  parking: 0x94a3b8,     // concrete slate
};

const PHASE_COLORS: Record<DevelopmentPhase, number> = {
  '1A': 0x10b981, // emerald Phase 1A
  '1B': 0x0ea5e9, // sky Phase 1B
  '2': 0xa855f7,  // violet Phase 2
  future: 0x94a3b8, // slate reserve
};

const COLOR_MODE_OPTIONS: ReadonlyArray<{ id: ViewportColorMode; label: string }> = [
  { id: 'program', label: 'Program' },
  { id: 'phase', label: 'Phase' },
  { id: 'unit-mix', label: 'Unit Mix' },
  { id: 'clay', label: 'Clay' },
  { id: 'height', label: 'Height' },
  { id: 'daylight', label: 'Sun' },
  { id: 'vdf', label: 'VDF%' },
  { id: 'vsc', label: 'VSC%' },
  { id: 'wind', label: 'Wind' },
];

function createExtrudedShapeGeometry(
  footprint: Point2D[],
  height: number,
  hole?: Point2D[]
): THREE.ExtrudeGeometry | null {
  if (footprint.length < 3 || height <= 0.05) return null;
  const shape = new THREE.Shape();
  footprint.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();

  if (hole && hole.length >= 3) {
    const hPath = new THREE.Path();
    hole.forEach(([x, z], i) => {
      if (i === 0) hPath.moveTo(x, -z);
      else hPath.lineTo(x, -z);
    });
    hPath.closePath();
    shape.holes.push(hPath);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function createPolygonOutline(
  pts: Point2D[],
  y: number,
  color: number,
  dashed = false,
  clippingPlanes: THREE.Plane[] = []
): THREE.Line {
  const closed = [...pts, pts[0]];
  const verts = closed.map(([x, z]) => new THREE.Vector3(x, y, z));
  const geom = new THREE.BufferGeometry().setFromPoints(verts);
  const mat = dashed
    ? new THREE.LineDashedMaterial({ color, dashSize: 2.2, gapSize: 1.4, clippingPlanes })
    : new THREE.LineBasicMaterial({ color, clippingPlanes });
  const line = new THREE.Line(geom, mat);
  if (dashed) line.computeLineDistances();
  return line;
}

function heightToHex(heightM: number, maxH: number): number {
  const t = Math.max(0, Math.min(1, heightM / Math.max(20, maxH)));
  const c = new THREE.Color();
  // Emerald (0.45) -> Blue (0.6) -> Warm Rose (0.03)
  c.setHSL(0.45 - t * 0.42, 0.65, 0.58);
  return c.getHex();
}

function makeCompassSprite(label: string, accent = false): THREE.Sprite {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 34, 0, Math.PI * 2);
    ctx.fillStyle = accent ? '#0f172a' : 'rgba(255,255,255,0.92)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent ? '#f59e0b' : '#94a3b8';
    ctx.stroke();

    ctx.font = '700 38px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent ? '#ffffff' : '#334155';
    ctx.fillText(label, size / 2, size / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(9.5, 9.5, 1);
  return sprite;
}

function bearingCompassLabel(deg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const norm = ((deg % 360) + 360) % 360;
  return dirs[Math.round(norm / 22.5) % 16];
}

function disposeGroup(group: THREE.Group) {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();

  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        if (obj.geometry) geos.add(obj.geometry);
        const mList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mList) {
          if (m) mats.add(m);
        }
        obj.dispose();
      } else if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.LineSegments
      ) {
        if (obj.geometry) geos.add(obj.geometry);
        const mList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mList) {
          if (!m) continue;
          mats.add(m);
          if ('map' in m && m.map instanceof THREE.Texture) {
            texs.add(m.map);
          }
        }
      } else if (obj instanceof THREE.Sprite) {
        if (obj.material) {
          mats.add(obj.material);
          if (obj.material.map) texs.add(obj.material.map);
        }
      }
    });
  }

  geos.forEach((g) => g.dispose());
  texs.forEach((t) => t.dispose());
  mats.forEach((m) => m.dispose());
}

interface MeasureReadout {
  distM: number;
  bearingDeg: number;
  compass: string;
  complete: boolean;
}

interface LabelAnchor {
  id: string;
  name: string;
  floors: number;
  totalHeightM: number;
  exceedsHeight: boolean;
  isSelected: boolean;
  x: number;
  y: number;
  z: number;
}

export const Viewport3D: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const isOrthoRef = useRef<boolean>(false);
  const orthoHalfHeightRef = useRef<number>(110);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const sunSphereRef = useRef<THREE.Mesh | null>(null);

  const mapTilesGroupRef = useRef<THREE.Group | null>(null);
  const terrainGroupRef = useRef<THREE.Group | null>(null);
  const gisOverlaysGroupRef = useRef<THREE.Group | null>(null);
  const contextGroupRef = useRef<THREE.Group | null>(null);
  const siteGroupRef = useRef<THREE.Group | null>(null);
  const surfacesGroupRef = useRef<THREE.Group | null>(null);
  const treesGroupRef = useRef<THREE.Group | null>(null);
  const envGroupRef = useRef<THREE.Group | null>(null);
  const buildingsGroupRef = useRef<THREE.Group | null>(null);
  const coresGroupRef = useRef<THREE.Group | null>(null);
  const heatmapGroupRef = useRef<THREE.Group | null>(null);
  const windGroupRef = useRef<THREE.Group | null>(null);
  const solarArcGroupRef = useRef<THREE.Group | null>(null);
  const sectionGroupRef = useRef<THREE.Group | null>(null);
  const gizmoGroupRef = useRef<THREE.Group | null>(null);
  const drawGroupRef = useRef<THREE.Group | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);

  // Persistent clipping plane updated live without rebuilding meshes on slider drag
  const sectionPlaneRef = useRef<THREE.Plane>(new THREE.Plane(new THREE.Vector3(0, -1, 0), 24));

  // Floating 3D-to-2D building label refs (zero React re-renders during orbit)
  const labelElemsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const labelAnchorsRef = useRef<LabelAnchor[]>([]);
  const labelsEnabledRef = useRef<boolean>(true);
  const labelsDirtyRef = useRef<boolean>(true);

  // Interaction refs
  const activePointerIdRef = useRef<number | null>(null);
  const dragStateRef = useRef<
    | null
    | {
        kind: 'push-pull';
        buildingId: string;
        startClientY: number;
        startFloors: number;
        floorHeight: number;
      }
    | {
        kind: 'move-building';
        buildingId: string;
        lastGroundPt: Point2D;
        recordedUndo: boolean;
      }
    | {
        kind: 'facade-edge';
        buildingId: string;
        edgeIndex: number;
        outX: number;
        outZ: number;
        lastGroundPt: Point2D;
        accumM: number;
        totalDeltaM: number;
        recordedUndo: boolean;
      }
    | {
        kind: 'rotate-building';
        buildingId: string;
        cx: number;
        cz: number;
        lastAngleDeg: number;
        totalDeg: number;
        recordedUndo: boolean;
      }
    | {
        kind: 'edit-vertex';
        buildingId: string;
        vertexIndex: number;
        isHole: boolean;
      }
    | {
        kind: 'draw-rect';
        startPt: Point2D;
        currentPt: Point2D;
      }
  >(null);

  const drawPolyPtsRef = useRef<Point2D[]>([]);
  const detailedStage2Ref = useRef<{
    footprint: Point2D[];
    startClientY: number;
    floors: number;
  } | null>(null);
  const measurePtsRef = useRef<Point2D[]>([]);
  const numBufferRef = useRef<string>('');
  const [numBufferDisplay, setNumBufferDisplay] = useState<string>('');
  const [drawPolyCount, setDrawPolyCount] = useState(0);
  const [detailedStage, setDetailedStage] = useState<1 | 2>(1);
  const [viewPopover, setViewPopover] = useState<null | 'color' | 'options'>(null);
  const [measureReadout, setMeasureReadout] = useState<MeasureReadout | null>(null);
  const [hudDragInfo, setHudDragInfo] = useState<string | null>(null);
  const [sunInfo, setSunInfo] = useState({ alt: 45, az: 140 });

  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);
  const selectedBuildingId = useStudioStore((s) => s.selectedBuildingId);
  const selectedBuildingIds = useStudioStore((s) => s.selectedBuildingIds);
  const selectedObjectRef = useStudioStore((s) => s.selectedObjectRef);
  const programStyles = useStudioStore((s) => s.programStyles);
  const terrainGrid = useStudioStore((s) => s.terrainGrid);
  const hkLots = useStudioStore((s) => s.hkLots);
  const hkOzpZones = useStudioStore((s) => s.hkOzpZones);
  const layerOpacities = useStudioStore((s) => s.layerOpacities);
  const toolMode = useStudioStore((s) => s.toolMode);
  const colorMode = useStudioStore((s) => s.colorMode);
  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const snapStepM = useStudioStore((s) => s.snapStepM);
  const sun = useStudioStore((s) => s.sun);
  const sectionCut = useStudioStore((s) => s.sectionCut);
  const layers = useStudioStore((s) => s.layers);
  const cameraCommand = useStudioStore((s) => s.cameraCommand);
  const renderPackCommand = useStudioStore((s) => s.renderPackCommand);
  const turntableRecordCommand = useStudioStore((s) => s.turntableRecordCommand);
  const phaseDisplayMode = useStudioStore((s) => s.phaseDisplayMode);
  const showProceduralFacade = useStudioStore((s) => s.showProceduralFacade);
  const isOrthoPlan = useStudioStore((s) => s.isOrthoPlan);
  const turntablePlaying = useStudioStore((s) => s.turntablePlaying);
  const eyeLevelPose = useStudioStore((s) => s.eyeLevelPose);
  const detailedSpineWidthM = useStudioStore((s) => s.detailedSpineWidthM);
  const detailedSpineAlign = useStudioStore((s) => s.detailedSpineAlign);
  const roadToolWidthM = useStudioStore((s) => s.roadToolWidthM);
  const setColorMode = useStudioStore((s) => s.setColorMode);
  const setToolMode = useStudioStore((s) => s.setToolMode);
  const setPhaseDisplayMode = useStudioStore((s) => s.setPhaseDisplayMode);
  const setShowProceduralFacade = useStudioStore((s) => s.setShowProceduralFacade);
  const setTurntablePlaying = useStudioStore((s) => s.setTurntablePlaying);
  const setEyeLevelPose = useStudioStore((s) => s.setEyeLevelPose);
  const triggerCamera = useStudioStore((s) => s.triggerCamera);
  const updateSun = useStudioStore((s) => s.updateSun);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const selectBuilding = useStudioStore((s) => s.selectBuilding);
  const selectObject = useStudioStore((s) => s.selectObject);
  const updateBuilding = useStudioStore((s) => s.updateBuilding);
  const duplicateBuilding = useStudioStore((s) => s.duplicateBuilding);

  const activeScenario = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];

  // Memoize label anchors for DOM overlay badges
  const labelAnchors = useMemo<LabelAnchor[]>(() => {
    const maxH = activeScenario.requirements.maxHeightM;
    return activeScenario.buildings.map((b) => {
      const [cx, cz] = polygonCentroid(b.footprint);
      const totalHeightM = computeBuildingTotalHeight(b);
      return {
        id: b.id,
        name: b.name,
        floors: b.floors,
        totalHeightM,
        exceedsHeight: totalHeightM > maxH + 0.1,
        isSelected: b.id === selectedBuildingId,
        x: cx,
        y: totalHeightM + 2.0,
        z: cz,
      };
    });
  }, [activeScenario.buildings, activeScenario.requirements.maxHeightM, selectedBuildingId]);

  useEffect(() => {
    labelAnchorsRef.current = labelAnchors;
    labelsEnabledRef.current = layers.buildingLabels;
    labelsDirtyRef.current = true;
  }, [labelAnchors, layers.buildingLabels]);

  // Clear in-progress polygon / measurement visuals when switching tools
  useEffect(() => {
    drawPolyPtsRef.current = [];
    detailedStage2Ref.current = null;
    numBufferRef.current = '';
    setNumBufferDisplay('');
    setDrawPolyCount(0);
    setDetailedStage(1);
    setHudDragInfo(null);
    if (drawGroupRef.current) disposeGroup(drawGroupRef.current);
    if (toolMode !== 'measure') {
      measurePtsRef.current = [];
      setMeasureReadout(null);
      if (measureGroupRef.current) disposeGroup(measureGroupRef.current);
    }
  }, [toolMode]);

  // 3D Camera Turntable & Eye-Level Pose sync
  useEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    ctrl.autoRotate = turntablePlaying && !isOrthoPlan;
    ctrl.autoRotateSpeed = 1.6;
  }, [turntablePlaying, isOrthoPlan]);

  useEffect(() => {
    if (!eyeLevelPose) return;
    const persp = perspCamRef.current;
    const ctrl = controlsRef.current;
    const scene = sceneRef.current;
    if (!persp || !ctrl) return;
    if (scene && !scene.fog) {
      scene.fog = new THREE.FogExp2(0xeef2f6, 0.0014);
    }
    activeCamRef.current = persp;
    isOrthoRef.current = false;
    ctrl.object = persp;
    ctrl.enableRotate = true;
    ctrl.screenSpacePanning = false;
    persp.position.set(...eyeLevelPose.position);
    ctrl.target.set(...eyeLevelPose.target);
    persp.updateProjectionMatrix();
    ctrl.update();
    labelsDirtyRef.current = true;
  }, [eyeLevelPose]);

  // Sun playback animation loop
  useEffect(() => {
    if (!sun.playing) return;
    const timer = setInterval(() => {
      const curr = useStudioStore.getState().sun.hour;
      const next = curr >= 19.5 ? 6.5 : Number((curr + 0.12).toFixed(2));
      useStudioStore.getState().updateSun({ hour: next });
    }, 80);
    return () => clearInterval(timer);
  }, [sun.playing]);

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeef2f6);
    scene.fog = new THREE.FogExp2(0xeef2f6, 0.0014);
    sceneRef.current = scene;

    // Perspective camera
    const perspCam = new THREE.PerspectiveCamera(42, aspect, 0.5, 3000);
    perspCam.position.set(115, 105, 135);
    perspCamRef.current = perspCam;

    // True Orthographic Top-Plan camera
    const halfH = orthoHalfHeightRef.current;
    const orthoCam = new THREE.OrthographicCamera(
      -halfH * aspect,
      halfH * aspect,
      halfH,
      -halfH,
      0.5,
      2500
    );
    orthoCam.position.set(0, 500, 0.01);
    orthoCamRef.current = orthoCam;

    activeCamRef.current = perspCam;
    isOrthoRef.current = false;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.localClippingEnabled = true;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 20;
    controls.maxDistance = 850;
    controls.target.set(0, 8, 0);
    controlsRef.current = controls;

    // Lights
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0xcbd5e1, 0.85);
    scene.add(hemi);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    sunLight.position.set(120, 180, 100);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 700;
    const d = 210;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0004;
    scene.add(sunLight);
    sunLightRef.current = sunLight;

    // Subtle visual sun orb
    const sunOrb = new THREE.Mesh(
      new THREE.SphereGeometry(5, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfde047 })
    );
    scene.add(sunOrb);
    sunSphereRef.current = sunOrb;

    // Base matte ground plane
    const baseGround = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400),
      new THREE.MeshStandardMaterial({ color: 0xe5e9ef, roughness: 0.96, metalness: 0 })
    );
    baseGround.rotation.x = -Math.PI / 2;
    baseGround.position.y = -0.15;
    baseGround.receiveShadow = true;
    scene.add(baseGround);

    // Optional snap grid
    const grid = new THREE.GridHelper(320, 64, 0x94a3b8, 0xcbd5e1);
    grid.position.y = 0.02;
    grid.visible = false;
    scene.add(grid);
    gridHelperRef.current = grid;

    // Layer groups
    const mapTilesGroup = new THREE.Group();
    const terrainGroup = new THREE.Group();
    const gisOverlaysGroup = new THREE.Group();
    const contextGroup = new THREE.Group();
    const siteGroup = new THREE.Group();
    const surfacesGroup = new THREE.Group();
    const treesGroup = new THREE.Group();
    const envGroup = new THREE.Group();
    const buildingsGroup = new THREE.Group();
    const coresGroup = new THREE.Group();
    const heatmapGroup = new THREE.Group();
    const windGroup = new THREE.Group();
    const solarArcGroup = new THREE.Group();
    const sectionGroup = new THREE.Group();
    const gizmoGroup = new THREE.Group();
    const drawGroup = new THREE.Group();
    const measureGroup = new THREE.Group();

    scene.add(
      mapTilesGroup,
      terrainGroup,
      gisOverlaysGroup,
      contextGroup,
      siteGroup,
      surfacesGroup,
      treesGroup,
      envGroup,
      buildingsGroup,
      coresGroup,
      heatmapGroup,
      windGroup,
      solarArcGroup,
      sectionGroup,
      gizmoGroup,
      drawGroup,
      measureGroup
    );

    mapTilesGroupRef.current = mapTilesGroup;
    terrainGroupRef.current = terrainGroup;
    gisOverlaysGroupRef.current = gisOverlaysGroup;
    contextGroupRef.current = contextGroup;
    siteGroupRef.current = siteGroup;
    surfacesGroupRef.current = surfacesGroup;
    treesGroupRef.current = treesGroup;
    envGroupRef.current = envGroup;
    buildingsGroupRef.current = buildingsGroup;
    coresGroupRef.current = coresGroup;
    heatmapGroupRef.current = heatmapGroup;
    windGroupRef.current = windGroup;
    solarArcGroupRef.current = solarArcGroup;
    sectionGroupRef.current = sectionGroup;
    gizmoGroupRef.current = gizmoGroup;
    drawGroupRef.current = drawGroup;
    measureGroupRef.current = measureGroup;

    // Resize observer updates BOTH perspective and orthographic cameras
    const ro = new ResizeObserver(() => {
      if (!container || !rendererRef.current || !perspCamRef.current || !orthoCamRef.current) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const asp = w / h;

      perspCamRef.current.aspect = asp;
      perspCamRef.current.updateProjectionMatrix();

      const hh = orthoHalfHeightRef.current;
      orthoCamRef.current.left = -hh * asp;
      orthoCamRef.current.right = hh * asp;
      orthoCamRef.current.top = hh;
      orthoCamRef.current.bottom = -hh;
      orthoCamRef.current.updateProjectionMatrix();

      rendererRef.current.setSize(w, h);
      labelsDirtyRef.current = true;
    });
    ro.observe(container);

    // Render loop + throttled 3D-to-2D building label projection
    let animId = 0;
    const projVec = new THREE.Vector3();
    const prevMvp = new THREE.Matrix4();
    const currMvp = new THREE.Matrix4();

    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      const cam = activeCamRef.current ?? perspCam;
      renderer.render(scene, cam);

      // Update floating 2D labels only when camera matrices or building anchors changed
      if (labelsEnabledRef.current && labelAnchorsRef.current.length > 0) {
        currMvp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        let changed = labelsDirtyRef.current;
        if (!changed) {
          for (let i = 0; i < 16; i++) {
            if (Math.abs(currMvp.elements[i] - prevMvp.elements[i]) > 1e-5) {
              changed = true;
              break;
            }
          }
        }
        if (changed) {
          prevMvp.copy(currMvp);
          labelsDirtyRef.current = false;
          const cw = container.clientWidth;
          const ch = container.clientHeight;
          for (const anchor of labelAnchorsRef.current) {
            const el = labelElemsRef.current.get(anchor.id);
            if (!el) continue;
            projVec.set(anchor.x, anchor.y, anchor.z).project(cam);
            const inFront =
              projVec.z >= -1 &&
              projVec.z <= 1 &&
              Math.abs(projVec.x) <= 1.05 &&
              Math.abs(projVec.y) <= 1.05;
            if (!inFront) {
              el.style.opacity = '0';
              continue;
            }
            const sx = (projVec.x * 0.5 + 0.5) * cw;
            const sy = (-projVec.y * 0.5 + 0.5) * ch;
            el.style.opacity = '1';
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
          }
        }
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Update real-world basemap tiles draped on ground plane
  useEffect(() => {
    const group = mapTilesGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    group.visible = layers.mapTiles;
    if (!layers.mapTiles) return;

    const zoom = 16;
    const centerTile = lngLatToTile(site.center[0], site.center[1], zoom);
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const tx = centerTile.x + dx;
        const ty = centerTile.y + dy;
        const b = tileToLngLatBounds(tx, ty, zoom);
        const nw = lngLatToLocal([b.west, b.north], site.center);
        const se = lngLatToLocal([b.east, b.south], site.center);
        const w = Math.abs(se[0] - nw[0]);
        const h = Math.abs(se[1] - nw[1]);
        const cx = (nw[0] + se[0]) / 2;
        const cz = (nw[1] + se[1]) / 2;

        const url = `https://a.basemaps.cartocdn.com/light_all/${zoom}/${tx}/${ty}.png`;
        const plane = new THREE.Mesh(
          new THREE.PlaneGeometry(w, h),
          new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.95,
            metalness: 0,
            transparent: true,
            opacity: 0.88,
          })
        );
        plane.rotation.x = -Math.PI / 2;
        plane.position.set(cx, -0.08, cz);
        plane.receiveShadow = true;
        group.add(plane);

        loader.load(
          url,
          (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            (plane.material as THREE.MeshStandardMaterial).map = tex;
            (plane.material as THREE.MeshStandardMaterial).needsUpdate = true;
          },
          undefined,
          () => {
            // Silently keep fallback neutral tile if offline
          }
        );
      }
    }
  }, [site.center, layers.mapTiles]);

  // Update surrounding 3D context buildings & roads (SINGLE shared materials for high performance)
  useEffect(() => {
    const group = contextGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    group.visible = layers.contextBuildings;
    if (!layers.contextBuildings) return;

    const ctxMat = new THREE.MeshStandardMaterial({
      color: 0xdbe2ea,
      roughness: 0.9,
      metalness: 0.02,
    });
    const edgeMat = new THREE.LineBasicMaterial({
      color: 0xb6c2cf,
      transparent: true,
      opacity: 0.55,
    });

    for (const cb of site.contextBuildings) {
      if (cb.hidden) continue;
      const geom = createExtrudedShapeGeometry(cb.footprint, cb.height);
      if (!geom) continue;
      const isCtxSelected =
        selectedObjectRef?.kind === 'context-building' && selectedObjectRef.id === cb.id;
      const mat = isCtxSelected
        ? new THREE.MeshStandardMaterial({
            color: 0xfef3c7,
            emissive: new THREE.Color(0xf59e0b),
            emissiveIntensity: 0.22,
            roughness: 0.8,
          })
        : ctxMat;
      const mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { objectKind: 'context-building', objectId: cb.id };
      group.add(mesh);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom, 35),
        isCtxSelected
          ? new THREE.LineBasicMaterial({ color: 0xd97706 })
          : edgeMat
      );
      group.add(edges);
    }

    // Subtle context road lines (single shared material)
    const roadMat = new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.35,
    });
    for (const r of site.contextRoads) {
      if (r.points.length < 2) continue;
      const pts = r.points.map(([x, z]) => new THREE.Vector3(x, 0.04, z));
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      group.add(new THREE.Line(g, roadMat));
    }
  }, [site.contextBuildings, site.contextRoads, layers.contextBuildings]);

  // Update site boundary & setback envelope
  useEffect(() => {
    const group = siteGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    if (gridHelperRef.current) gridHelperRef.current.visible = layers.grid;

    if (layers.siteBoundary && site.boundary.length >= 3) {
      const padGeom = createExtrudedShapeGeometry(site.boundary, 0.08);
      if (padGeom) {
        const pad = new THREE.Mesh(
          padGeom,
          new THREE.MeshStandardMaterial({
            color: 0xd1fae5,
            roughness: 0.95,
            transparent: true,
            opacity: 0.6,
          })
        );
        pad.position.y = 0.0;
        pad.receiveShadow = true;
        group.add(pad);
      }
      group.add(createPolygonOutline(site.boundary, 0.16, 0x059669, false));
    }

    if (layers.setbackEnvelope && activeScenario.requirements.setbackM > 0) {
      const inset = insetPolygon(site.boundary, activeScenario.requirements.setbackM, site.center);
      if (inset.length >= 3) {
        group.add(createPolygonOutline(inset, 0.2, 0x0284c7, true));
      }
    }

    // 3D Max-Height Statutory Setback Envelope (semi-transparent buildable volume)
    if (layers.statutoryEnvelope3d) {
      const sb = activeScenario.requirements.setbackM;
      const buildable =
        sb > 0.1 ? insetPolygon(site.boundary, sb, site.center) : site.boundary;
      const envPoly = buildable.length >= 3 ? buildable : site.boundary;
      const netMaxH =
        activeScenario.requirements.maxHeightMpd && site.siteFormationMpd !== undefined
          ? Math.max(12, activeScenario.requirements.maxHeightMpd - site.siteFormationMpd)
          : activeScenario.requirements.maxHeightM;
      const envGeom = createExtrudedShapeGeometry(envPoly, netMaxH);
      if (envGeom) {
        const envMesh = new THREE.Mesh(
          envGeom,
          new THREE.MeshBasicMaterial({
            color: 0x0ea5e9,
            transparent: true,
            opacity: 0.08,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        group.add(envMesh);
        const envEdges = new THREE.LineSegments(
          new THREE.EdgesGeometry(envGeom, 25),
          new THREE.LineBasicMaterial({
            color: 0x0284c7,
            transparent: true,
            opacity: 0.55,
          })
        );
        group.add(envEdges);
      }
    }
  }, [
    site.boundary,
    site.center,
    site.siteFormationMpd,
    activeScenario.requirements.setbackM,
    activeScenario.requirements.maxHeightM,
    activeScenario.requirements.maxHeightMpd,
    layers.siteBoundary,
    layers.setbackEnvelope,
    layers.statutoryEnvelope3d,
    layers.grid,
  ]);

  // Update environmental overlays (flood risk, road noise buffers & 3D View-Corridor Sightlines)
  useEffect(() => {
    const group = envGroupRef.current;
    if (!group) return;
    disposeGroup(group);

    for (const zone of site.environmentalZones) {
      if (zone.kind === 'flood' && !layers.floodRisk) continue;
      if (zone.kind === 'noise' && !layers.noiseBuffer) continue;
      if (zone.polygon.length < 3) continue;

      const color =
        zone.kind === 'flood' ? 0x0ea5e9 : zone.severity === 'high' ? 0xef4444 : 0xf97316;
      const geom = createExtrudedShapeGeometry(zone.polygon, 0.06);
      if (!geom) continue;
      const mesh = new THREE.Mesh(
        geom,
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.26,
          depthWrite: false,
        })
      );
      mesh.position.y = 0.11;
      group.add(mesh);
      group.add(createPolygonOutline(zone.polygon, 0.19, color, true));
    }

    const corridors = activeScenario.viewCorridors ?? [];
    if (layers.viewCorridors3d && corridors.length > 0) {
      const vcEval = evaluateViewCorridors(activeScenario.buildings, corridors);
      for (const vc of corridors) {
        if (!vc.enabled) continue;
        const res = vcEval.results.find((r) => r.corridorId === vc.id);
        const passed = res?.passed ?? true;
        const color = passed ? 0x10b981 : 0xef4444;

        const dx = vc.target[0] - vc.observer[0];
        const dz = vc.target[1] - vc.observer[1];
        const dist = Math.max(40, Math.hypot(dx, dz));
        const baseAz = Math.atan2(dz, dx);
        const halfRad = ((vc.halfWidthDeg || 16) * Math.PI) / 180;
        const apexY = vc.observerElevM + dist * Math.tan((vc.maxAngleDeg * Math.PI) / 180);

        const obsVec = new THREE.Vector3(vc.observer[0], vc.observerElevM, vc.observer[1]);
        const leftPt = new THREE.Vector3(
          vc.observer[0] + Math.cos(baseAz - halfRad) * dist,
          apexY,
          vc.observer[1] + Math.sin(baseAz - halfRad) * dist
        );
        const rightPt = new THREE.Vector3(
          vc.observer[0] + Math.cos(baseAz + halfRad) * dist,
          apexY,
          vc.observer[1] + Math.sin(baseAz + halfRad) * dist
        );

        // Observer sphere
        const obsOrb = new THREE.Mesh(
          new THREE.SphereGeometry(2.2, 12, 12),
          new THREE.MeshBasicMaterial({ color })
        );
        obsOrb.position.copy(obsVec);
        group.add(obsOrb);

        // Translucent sightline triangle wedge
        const triGeo = new THREE.BufferGeometry().setFromPoints([obsVec, leftPt, rightPt]);
        triGeo.computeVertexNormals();
        group.add(
          new THREE.Mesh(
            triGeo,
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: 0.16,
              side: THREE.DoubleSide,
              depthWrite: false,
            })
          )
        );
        group.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([obsVec, leftPt, rightPt, obsVec]),
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 })
          )
        );
      }
    }
  }, [
    site.environmentalZones,
    layers.floodRisk,
    layers.noiseBuffer,
    layers.viewCorridors3d,
    activeScenario.viewCorridors,
    activeScenario.buildings,
  ]);

  // Update 3D Section Cut clipping plane & translucent cyan architectural plane visual
  useEffect(() => {
    const plane = sectionPlaneRef.current;
    const sign = sectionCut.invert ? 1 : -1;
    if (sectionCut.axis === 'y') {
      plane.normal.set(0, sign, 0);
    } else if (sectionCut.axis === 'x') {
      plane.normal.set(sign, 0, 0);
    } else {
      plane.normal.set(0, 0, sign);
    }
    plane.constant = sectionCut.invert ? -sectionCut.position : sectionCut.position;

    const group = sectionGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    if (!sectionCut.enabled) return;

    const b = polygonBounds(site.boundary);
    const spanX = Math.max(80, b.width + 32);
    const spanZ = Math.max(80, b.depth + 32);
    const maxBldH = activeScenario.buildings.reduce(
      (acc, bld) => Math.max(acc, computeBuildingTotalHeight(bld)),
      activeScenario.requirements.maxHeightM
    );
    const spanY = Math.max(60, maxBldH + 18);

    let planeW = spanX;
    let planeH = spanZ;
    if (sectionCut.axis === 'x') {
      planeW = spanZ;
      planeH = spanY;
    } else if (sectionCut.axis === 'z') {
      planeW = spanX;
      planeH = spanY;
    }

    const planeGeo = new THREE.PlaneGeometry(planeW, planeH);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const frameGeo = new THREE.EdgesGeometry(planeGeo);
    const frameMat = new THREE.LineBasicMaterial({
      color: 0x0891b2,
      transparent: true,
      opacity: 0.9,
    });

    const holder = new THREE.Group();
    const sheet = new THREE.Mesh(planeGeo, planeMat);
    const border = new THREE.LineSegments(frameGeo, frameMat);
    holder.add(sheet, border);

    if (sectionCut.axis === 'y') {
      holder.rotation.x = -Math.PI / 2;
      holder.position.set(b.cx, sectionCut.position, b.cz);
    } else if (sectionCut.axis === 'x') {
      holder.rotation.y = Math.PI / 2;
      holder.position.set(sectionCut.position, spanY / 2, b.cz);
    } else {
      holder.position.set(b.cx, spanY / 2, sectionCut.position);
    }

    group.add(holder);
  }, [
    sectionCut,
    site.boundary,
    activeScenario.buildings,
    activeScenario.requirements.maxHeightM,
  ]);

  // Update proposed buildings & interactive gizmos (Push-Pull OR Footprint Vertex Handles)
  useEffect(() => {
    const bGroup = buildingsGroupRef.current;
    const gGroup = gizmoGroupRef.current;
    if (!bGroup || !gGroup) return;
    disposeGroup(bGroup);
    disposeGroup(gGroup);

    const maxH = activeScenario.requirements.maxHeightM;
    const setbackM = activeScenario.requirements.setbackM;
    const buildablePoly =
      setbackM > 0.1 ? insetPolygon(site.boundary, setbackM, site.center) : site.boundary;

    const daylightScores = activeScenario.daylight?.buildingSunScores ?? {};
    const vdfScores = activeScenario.daylight?.buildingVdfScores ?? {};
    const vscScores = activeScenario.daylight?.buildingVscScores ?? {};
    const windData = activeScenario.wind;
    const activeClips = sectionCut.enabled ? [sectionPlaneRef.current] : [];
    const piercedBuildingIds =
      layers.viewCorridors3d && (activeScenario.viewCorridors?.length ?? 0) > 0
        ? evaluateViewCorridors(activeScenario.buildings, activeScenario.viewCorridors ?? [])
            .allPiercedBuildingIds
        : new Set<string>();

    // Precompute local pedestrian wind velocity ratio near each building for 'wind' color mode
    const windScoreByBuilding: Record<string, number> = {};
    if (colorMode === 'wind' && windData) {
      for (const b of activeScenario.buildings) {
        const [cx, cz] = polygonCentroid(b.footprint);
        let sum = 0;
        let count = 0;
        for (const c of windData.cells) {
          if (Math.hypot(c.x - cx, c.z - cz) <= 34) {
            sum += c.velocityRatio;
            count++;
          }
        }
        windScoreByBuilding[b.id] = count > 0 ? sum / count : windData.avgPedestrianVr;
      }
    }

    for (const b of activeScenario.buildings) {
      const ph: DevelopmentPhase = b.phase ?? '1A';
      if (phaseDisplayMode === '1A' && ph !== '1A') continue;
      if (phaseDisplayMode === '1A+1B' && ph !== '1A' && ph !== '1B') continue;

      const isWireframePhase = phaseDisplayMode === 'phase1-wireframe' && ph !== '1A';
      const isSelected =
        b.id === selectedBuildingId || selectedBuildingIds.includes(b.id);
      const ownHeight = computeBuildingOwnHeight(b);
      const totalHeight = computeBuildingTotalHeight(b);
      const exceedsHeight = totalHeight > maxH + 0.1;
      const piercesCorridor = piercedBuildingIds.has(b.id);
      const encroachesSetback =
        setbackM > 0.1 &&
        buildablePoly.length >= 3 &&
        polygonEncroachesBoundary(b.footprint, buildablePoly, site.center);

      const wrapper = new THREE.Group();
      wrapper.userData = { buildingId: b.id };

      // Render underground basement storeys (Level -1, -2...) below baseElevation
      const stack = getBuildingFloorStack(b);
      const basementLevels = stack.filter((lv) => lv.isBasement);
      for (const blv of basementLevels) {
        const bGeom = createExtrudedShapeGeometry(b.footprint, Math.max(0.2, blv.heightM - 0.06), b.hole);
        if (!bGeom) continue;
        const bMesh = new THREE.Mesh(
          bGeom,
          new THREE.MeshStandardMaterial({
            color: 0x64748b,
            transparent: true,
            opacity: sectionCut.enabled ? 0.86 : 0.48,
            roughness: 0.85,
            clippingPlanes: activeClips,
          })
        );
        bMesh.position.y = blv.elevationM;
        bMesh.userData = { buildingId: b.id };
        wrapper.add(bMesh);
      }

      // Build above-ground floor-by-floor stack honoring floorOverrides
      const aboveLevels = stack.filter((lv) => !lv.isBasement);
      let currY = b.baseElevation;
      for (let f = 0; f < aboveLevels.length; f++) {
        const lv = aboveLevels[f];
        const fh = lv.heightM;
        const isSteppedTop = b.roofStyle === 'stepped' && b.floors >= 5 && f >= b.floors - 2;
        const fp = isSteppedTop
          ? scalePolygon(
              b.footprint,
              f === b.floors - 1 ? 0.78 : 0.89,
              f === b.floors - 1 ? 0.78 : 0.89
            )
          : b.footprint;
        const hole = !isSteppedTop ? b.hole : undefined;

        const geom = createExtrudedShapeGeometry(fp, Math.max(0.2, fh - 0.06), hole);
        if (!geom) {
          currY += fh;
          continue;
        }

        if (isWireframePhase) {
          const wfEdge = new THREE.LineSegments(
            new THREE.EdgesGeometry(geom, 35),
            new THREE.LineBasicMaterial({
              color: 0xec4899,
              transparent: true,
              opacity: 0.78,
              clippingPlanes: activeClips,
            })
          );
          wfEdge.position.y = currY;
          wrapper.add(wfEdge);
          const wfFill = new THREE.Mesh(
            geom,
            new THREE.MeshBasicMaterial({
              color: 0xf472b6,
              transparent: true,
              opacity: 0.1,
              depthWrite: false,
              clippingPlanes: activeClips,
            })
          );
          wfFill.position.y = currY;
          wfFill.userData = { buildingId: b.id };
          wrapper.add(wfFill);
          currY += fh;
          continue;
        }

        const floorUseKey = lv.use;
        const customHex = programStyles[floorUseKey]?.color;
        let fillColor = customHex
          ? parseInt(customHex.replace('#', ''), 16)
          : USE_COLORS[floorUseKey];
        let isDimmedByFilter = false;
        if (showProceduralFacade && colorMode === 'program') {
          fillColor = f === 0 ? 0xf59e0b : f % 3 === 0 ? 0x94a3b8 : 0x9e2335;
        } else if (colorMode === 'phase') {
          fillColor = PHASE_COLORS[ph];
        } else if (colorMode === 'clay') {
          fillColor = 0xf8fafc;
        } else if (colorMode === 'height') {
          fillColor = heightToHex(totalHeight, maxH);
        } else if (colorMode === 'daylight') {
          const hrs = daylightScores[b.id];
          if (hrs !== undefined && sun.filterSunRange) {
            isDimmedByFilter = hrs < sun.filterSunRange[0] || hrs > sun.filterSunRange[1];
          }
          fillColor =
            hrs !== undefined
              ? parseInt(sunHoursToHex(hrs, activeScenario.daylight?.maxSunHours ?? 10).slice(1), 16)
              : 0xcbd5e1;
        } else if (colorMode === 'vdf') {
          const vdf = vdfScores[b.id];
          fillColor = vdf !== undefined ? parseInt(vdfToHex(vdf).slice(1), 16) : 0xcbd5e1;
        } else if (colorMode === 'vsc') {
          const vsc = vscScores[b.id];
          if (vsc !== undefined && sun.filterVscRange) {
            isDimmedByFilter = vsc < sun.filterVscRange[0] || vsc > sun.filterVscRange[1];
          }
          fillColor = vsc !== undefined ? parseInt(vscToHex(vsc).slice(1), 16) : 0xcbd5e1;
        } else if (colorMode === 'wind') {
          const vr = windScoreByBuilding[b.id];
          fillColor = vr !== undefined ? parseInt(windVrToHex(vr).slice(1), 16) : 0xcbd5e1;
        } else if (
          colorMode === 'unit-mix' &&
          floorUseKey === 'residential'
        ) {
          const tpl = activeScenario.unitMix[f % Math.max(1, activeScenario.unitMix.length)];
          if (tpl) fillColor = parseInt(tpl.color.slice(1), 16);
        }
        if (isDimmedByFilter) {
          fillColor = 0xdbe2ea;
        }

        const mat = new THREE.MeshStandardMaterial({
          color: fillColor,
          roughness: colorMode === 'clay' ? 0.9 : showProceduralFacade ? 0.55 : 0.68,
          metalness: showProceduralFacade ? 0.12 : 0.04,
          emissive: isSelected ? new THREE.Color(0x059669) : new THREE.Color(0x000000),
          emissiveIntensity: isSelected ? 0.12 : 0,
          clippingPlanes: activeClips,
          side: sectionCut.enabled ? THREE.DoubleSide : THREE.FrontSide,
        });

        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.y = currY;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { buildingId: b.id };
        wrapper.add(mesh);

        // Procedural facade horizontal shading fin ring (Facade_Native.gh fin_depth projection)
        if (showProceduralFacade && !isSteppedTop && fp.length >= 3) {
          const finFp = scalePolygon(fp, 1.025, 1.025);
          const finGeom = createExtrudedShapeGeometry(finFp, 0.24, hole);
          if (finGeom) {
            const finMesh = new THREE.Mesh(
              finGeom,
              new THREE.MeshStandardMaterial({
                color: 0xe2e8f0,
                roughness: 0.45,
                metalness: 0.25,
                clippingPlanes: activeClips,
              })
            );
            finMesh.position.y = currY + fh - 0.22;
            finMesh.castShadow = true;
            wrapper.add(finMesh);
          }
        }

        // Crisp architectural floor slab line
        if (layers.floorLines) {
          const edgeColor = isSelected
            ? 0x047857
            : exceedsHeight || piercesCorridor
              ? 0xdc2626
              : 0x64748b;
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(geom, 30),
            new THREE.LineBasicMaterial({
              color: edgeColor,
              transparent: true,
              opacity: isSelected ? 0.85 : 0.35,
              clippingPlanes: activeClips,
            })
          );
          edges.position.y = currY;
          wrapper.add(edges);
        }

        currY += fh;
      }

      // Future vertical overbuild expansion wireframe (e.g. Phase 1B +7F -> 19F in Phase 2)
      if (
        b.futureExtraFloors &&
        b.futureExtraFloors > 0 &&
        (phaseDisplayMode === 'all' || phaseDisplayMode === 'phase1-wireframe')
      ) {
        const extraH = b.futureExtraFloors * b.floorHeight;
        const exGeom = createExtrudedShapeGeometry(b.footprint, extraH, b.hole);
        if (exGeom) {
          const exLine = new THREE.LineSegments(
            new THREE.EdgesGeometry(exGeom, 35),
            new THREE.LineBasicMaterial({
              color: 0xa855f7,
              transparent: true,
              opacity: 0.72,
              clippingPlanes: activeClips,
            })
          );
          exLine.position.y = currY;
          wrapper.add(exLine);
        }
      }

      // OBB-aligned Gabled or Mono-Pitch Shed Roof cap
      if ((b.roofStyle === 'gabled' || b.roofStyle === 'mono-pitch') && !b.hole && b.footprint.length >= 3) {
        const obb = orientedBoundingBox(b.footprint);
        const hw = obb.width / 2;
        const hd = obb.depth / 2;
        const roofH = Math.min(4.4, Math.max(1.2, obb.depth * 0.22));

        const v0 = [-hw, 0, -hd];
        const v1 = [hw, 0, -hd];
        const v2 = [hw, 0, hd];
        const v3 = [-hw, 0, hd];
        const roofGeo = new THREE.BufferGeometry();
        let vertices: Float32Array;
        if (b.roofStyle === 'mono-pitch') {
          // Sloped shed roof rising from +Z eave to -Z ridge
          const r0 = [-hw, roofH, -hd];
          const r1 = [hw, roofH, -hd];
          vertices = new Float32Array([
            ...v3, ...v2, ...r1,
            ...v3, ...r1, ...r0,
            ...v1, ...v0, ...r0,
            ...v1, ...r0, ...r1,
            ...v0, ...v3, ...r0,
            ...v2, ...v1, ...r1,
          ]);
        } else {
          const r0 = [-hw, roofH, 0];
          const r1 = [hw, roofH, 0];
          vertices = new Float32Array([
            ...v3, ...v2, ...r1,
            ...v3, ...r1, ...r0,
            ...v1, ...v0, ...r0,
            ...v1, ...r0, ...r1,
            ...v0, ...v3, ...r0,
            ...v2, ...v1, ...r1,
          ]);
        }
        roofGeo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
        roofGeo.computeVertexNormals();
        const roofMat = new THREE.MeshStandardMaterial({
          color: b.roofStyle === 'mono-pitch' ? 0x64748b : 0xb97a57,
          roughness: 0.82,
          clippingPlanes: activeClips,
          side: sectionCut.enabled ? THREE.DoubleSide : THREE.FrontSide,
        });
        const roofMesh = new THREE.Mesh(roofGeo, roofMat);
        roofMesh.position.set(obb.cx, currY, obb.cz);
        roofMesh.rotation.y = -obb.angleRad;
        roofMesh.castShadow = true;
        roofMesh.userData = { buildingId: b.id };
        wrapper.add(roofMesh);
      }

      // Locked roof rim indicator
      if (b.locked) {
        wrapper.add(
          createPolygonOutline(b.footprint, b.baseElevation + ownHeight + 0.25, 0xd97706, false, activeClips)
        );
      }

      // Max-height or view-corridor piercing warning halo
      if (exceedsHeight) {
        wrapper.add(createPolygonOutline(b.footprint, maxH, 0xef4444, true, activeClips));
      }
      if (piercesCorridor) {
        wrapper.add(
          createPolygonOutline(b.footprint, b.baseElevation + ownHeight + 0.35, 0xe11d48, true, activeClips)
        );
      }

      // Setback encroachment red base outline
      if (encroachesSetback) {
        wrapper.add(createPolygonOutline(b.footprint, b.baseElevation + 0.28, 0xef4444, false));
        wrapper.add(createPolygonOutline(b.footprint, b.baseElevation + 0.56, 0xdc2626, true));
      }

      bGroup.add(wrapper);

      // Selected unlocked building gizmos
      if (isSelected && !b.locked) {
        const topY = b.baseElevation + ownHeight;

        // Footprint selection glow ring
        gGroup.add(createPolygonOutline(b.footprint, b.baseElevation + 0.25, 0x10b981, false));

        if (toolMode === 'edit-vertices') {
          // Direct 3D Footprint Vertex Editing handles (outer footprint + optional courtyard hole)
          const cornerGeo = new THREE.SphereGeometry(0.95, 16, 16);
          const midGeo = new THREE.SphereGeometry(0.58, 12, 12);

          const addRingHandles = (ring: Point2D[], isHole: boolean) => {
            const cornerColor = isHole ? 0x14b8a6 : 0x10b981;
            const midColor = isHole ? 0x2dd4bf : 0x34d399;
            const guideColor = isHole ? 0x0d9488 : 0x059669;

            const cornerMat = new THREE.MeshBasicMaterial({ color: cornerColor });
            const midMat = new THREE.MeshBasicMaterial({
              color: midColor,
              transparent: true,
              opacity: 0.78,
            });
            const guideMat = new THREE.LineBasicMaterial({
              color: guideColor,
              transparent: true,
              opacity: 0.65,
            });

            // Outline top rim of editable ring
            gGroup.add(createPolygonOutline(ring, topY + 0.35, cornerColor, false));

            const baseY = b.baseElevation + 0.55;
            const roofHandleY = topY + 0.55;

            for (let i = 0; i < ring.length; i++) {
              const [vx, vz] = ring[i];
              const [nx, nz] = ring[(i + 1) % ring.length];

              // Vertical guide line connecting ground & roof corner handles
              const guideGeo = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(vx, baseY, vz),
                new THREE.Vector3(vx, roofHandleY, vz),
              ]);
              gGroup.add(new THREE.Line(guideGeo, guideMat));

              // Ground & top draggable corner spheres
              for (const hy of [baseY, roofHandleY]) {
                const sphere = new THREE.Mesh(cornerGeo, cornerMat);
                sphere.position.set(vx, hy, vz);
                sphere.userData = {
                  gizmo: 'vertex',
                  buildingId: b.id,
                  vertexIndex: i,
                  isHole,
                };
                gGroup.add(sphere);
              }

              // Edge-midpoint '+' spheres (click to split edge & insert vertex)
              const mx = (vx + nx) / 2;
              const mz = (vz + nz) / 2;
              for (const hy of [baseY, roofHandleY]) {
                const midSphere = new THREE.Mesh(midGeo, midMat);
                midSphere.position.set(mx, hy, mz);
                midSphere.userData = {
                  gizmo: 'midpoint',
                  buildingId: b.id,
                  afterIndex: i,
                  isHole,
                  midPos: [mx, mz] as Point2D,
                };
                gGroup.add(midSphere);
              }
            }
          };

          addRingHandles(b.footprint, false);
          if (b.hole && b.hole.length >= 3) {
            addRingHandles(b.hole, true);
          }
        } else if (toolMode === 'select' || toolMode === 'rotate') {
          if (toolMode === 'select') {
            // Push/Pull Roof Handle Gizmo
            const [cx, cz] = polygonCentroid(b.footprint);

            const stem = new THREE.Mesh(
              new THREE.CylinderGeometry(0.32, 0.32, 4.5, 12),
              new THREE.MeshBasicMaterial({ color: 0x059669 })
            );
            stem.position.set(cx, topY + 2.25, cz);
            stem.userData = { gizmo: 'push-pull', buildingId: b.id };
            gGroup.add(stem);

            const cap = new THREE.Mesh(
              new THREE.ConeGeometry(1.7, 3.2, 16),
              new THREE.MeshBasicMaterial({ color: 0x10b981 })
            );
            cap.position.set(cx, topY + 5.6, cz);
            cap.userData = { gizmo: 'push-pull', buildingId: b.id };
            gGroup.add(cap);
          }
          // Mid-facade horizontal push/pull handles & rotate ring
          renderFacadeAndRotateGizmos(gGroup, b, topY, toolMode);
        }
      }
    }

    if (coresGroupRef.current) {
      disposeGroup(coresGroupRef.current);
      renderCirculationCores(
        coresGroupRef.current,
        activeScenario.buildings,
        layers.circulationCores,
        activeScenario.unitMix,
        colorMode,
        isOrthoPlan,
        layers.floorplanUnits
      );
    }
  }, [
    activeScenario.buildings,
    activeScenario.requirements.maxHeightM,
    activeScenario.requirements.setbackM,
    activeScenario.unitMix,
    activeScenario.daylight,
    activeScenario.wind,
    site.boundary,
    site.center,
    selectedBuildingId,
    selectedBuildingIds,
    programStyles,
    colorMode,
    toolMode,
    isOrthoPlan,
    layers.floorLines,
    layers.circulationCores,
    layers.floorplanUnits,
    layers.viewCorridors3d,
    activeScenario.viewCorridors,
    sectionCut.enabled,
    phaseDisplayMode,
    showProceduralFacade,
    sun.filterSunRange,
    sun.filterVscRange,
    selectedObjectRef,
  ]);

  // Render Sculpted 3D Terrain Mesh, Site Surfaces (with Parking Bays), Terrain Pads & Tree Lines
  useEffect(() => {
    let sculpted = terrainGrid;
    if (terrainGroupRef.current) {
      disposeGroup(terrainGroupRef.current);
      sculpted = renderTerrain3DMesh(
        terrainGroupRef.current,
        terrainGrid,
        activeScenario.terrainPads ?? [],
        layers.terrain3d
      );
    }
    if (surfacesGroupRef.current) {
      disposeGroup(surfacesGroupRef.current);
      renderSiteSurfacesGroup(
        surfacesGroupRef.current,
        activeScenario.surfaces ?? [],
        activeScenario.terrainPads ?? [],
        selectedObjectRef,
        layers.siteSurfaces
      );
    }
    if (treesGroupRef.current) {
      disposeGroup(treesGroupRef.current);
      renderTreeLinesAndContextTrees(
        treesGroupRef.current,
        site,
        activeScenario.treeLines ?? [],
        layers.contextTrees,
        layers.siteSurfaces,
        selectedObjectRef,
        sculpted,
        layers.terrain3d
      );
    }
  }, [
    site,
    terrainGrid,
    activeScenario.surfaces,
    activeScenario.terrainPads,
    activeScenario.treeLines,
    selectedObjectRef,
    layers.siteSurfaces,
    layers.contextTrees,
    layers.terrain3d,
  ]);

  // Render GIS Overlays (Contours, Satellite, HK OZP, Clickable HK CSDI Lots) & Reference Images
  useEffect(() => {
    if (!gisOverlaysGroupRef.current) return;
    disposeGroup(gisOverlaysGroupRef.current);
    renderGisAndReferenceOverlays(
      gisOverlaysGroupRef.current,
      site,
      layers,
      activeScenario.referenceOverlays ?? [],
      hkLots,
      hkOzpZones,
      layerOpacities
    );
  }, [
    site,
    layers,
    activeScenario.referenceOverlays,
    hkLots,
    hkOzpZones,
    layerOpacities,
  ]);

  // Update Multi-Metric Ground Heatmap Overlay using THREE.InstancedMesh (1 draw call!)
  useEffect(() => {
    const group = heatmapGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    if (!sun.showHeatmap) return;

    const metric = sun.heatmapMetric;
    const items: Array<{ x: number; z: number; hex: string }> = [];
    let cellSize = 5;

    if (metric === 'wind') {
      const w = activeScenario.wind;
      if (!w || w.cells.length === 0) return;
      cellSize = w.cellSize;
      for (const c of w.cells) {
        items.push({ x: c.x, z: c.z, hex: windVrToHex(c.velocityRatio) });
      }
    } else {
      const dl = activeScenario.daylight;
      if (!dl || dl.cells.length === 0) return;
      cellSize = dl.cellSize;
      for (const c of dl.cells) {
        const hex =
          metric === 'svf' ? svfToHex(c.svf) : sunHoursToHex(c.hours, dl.maxSunHours);
        items.push({ x: c.x, z: c.z, hex });
      }
    }

    if (items.length === 0) return;

    const tileSize = cellSize * 0.92;
    const planeGeo = new THREE.PlaneGeometry(tileSize, tileSize);
    planeGeo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });

    const instanced = new THREE.InstancedMesh(planeGeo, mat, items.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      dummy.position.set(item.x, 0.22, item.z);
      dummy.updateMatrix();
      instanced.setMatrixAt(i, dummy.matrix);
      color.set(item.hex);
      instanced.setColorAt(i, color);
    }

    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    group.add(instanced);
  }, [activeScenario.daylight, activeScenario.wind, sun.showHeatmap, sun.heatmapMetric]);

  // Update AVA 3D Wind Streamlines & Directional Arrowhead Cones
  useEffect(() => {
    const group = windGroupRef.current;
    if (!group) return;
    disposeGroup(group);

    const wind = activeScenario.wind;
    if (!layers.windStreamlines || !wind || wind.streamlines.length === 0) return;

    const upAxis = new THREE.Vector3(0, 1, 0);
    const arrowGeo = new THREE.ConeGeometry(0.9, 2.5, 8);

    for (const s of wind.streamlines) {
      if (s.points.length < 2) continue;
      const vecs = s.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const curve = new THREE.CatmullRomCurve3(vecs);
      const hex = windVrToHex(s.velocityRatio);

      const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.3, 6, false);
      const mat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.85,
      });
      group.add(new THREE.Mesh(tubeGeo, mat));

      // Place directional arrowhead cones along the streamline
      for (const t of [0.35, 0.72, 0.96]) {
        const pos = curve.getPoint(t);
        const tangent = curve.getTangent(t).normalize();
        const cone = new THREE.Mesh(arrowGeo, mat);
        cone.position.copy(pos);
        cone.quaternion.setFromUnitVectors(upAxis, tangent);
        group.add(cone);
      }
    }
  }, [activeScenario.wind, layers.windStreamlines]);

  // Update 3D Solar Path Arc (Heliodon) + Ground Compass Ring
  useEffect(() => {
    const group = solarArcGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    if (!sun.showSolarArc) return;

    const bounds = polygonBounds(site.boundary);
    const arcRadius = Math.max(72, Math.hypot(bounds.width, bounds.depth) * 0.74);
    const arc = getSolarArcPoints(
      site.center,
      sun.month,
      sun.day,
      site.timezoneOffsetHours,
      arcRadius
    );

    const holder = new THREE.Group();
    holder.position.set(bounds.cx, 0, bounds.cz);

    // 1. Subtle ground compass ring + cardinal tick marks
    const ringPts: THREE.Vector3[] = [];
    const segs = 96;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * arcRadius, 0.3, Math.sin(a) * arcRadius));
    }
    holder.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(ringPts),
        new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.45 })
      )
    );

    // Cardinal tick dashes + N/E/S/W sprite badges
    const cardinals: Array<{ label: string; x: number; z: number; accent?: boolean }> = [
      { label: 'N', x: 0, z: -arcRadius, accent: true },
      { label: 'E', x: arcRadius, z: 0 },
      { label: 'S', x: 0, z: arcRadius },
      { label: 'W', x: -arcRadius, z: 0 },
    ];
    const tickMat = new THREE.LineBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.55 });
    for (const c of cardinals) {
      const len = Math.hypot(c.x, c.z) || 1;
      const ux = c.x / len;
      const uz = c.z / len;
      const tGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ux * (arcRadius - 4), 0.35, uz * (arcRadius - 4)),
        new THREE.Vector3(ux * (arcRadius + 4), 0.35, uz * (arcRadius + 4)),
      ]);
      holder.add(new THREE.Line(tGeo, tickMat));

      const sprite = makeCompassSprite(c.label, Boolean(c.accent));
      sprite.position.set(ux * (arcRadius + 10.5), 2.2, uz * (arcRadius + 10.5));
      holder.add(sprite);
    }

    // 2. Glowing amber 3D sky trajectory curve
    if (arc.points.length >= 2) {
      const arcVecs = arc.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const curve = new THREE.CatmullRomCurve3(arcVecs);

      // Core amber tube
      holder.add(
        new THREE.Mesh(
          new THREE.TubeGeometry(curve, 64, 0.55, 8, false),
          new THREE.MeshBasicMaterial({ color: 0xf59e0b })
        )
      );
      // Soft outer glow halo
      holder.add(
        new THREE.Mesh(
          new THREE.TubeGeometry(curve, 64, 1.35, 8, false),
          new THREE.MeshBasicMaterial({
            color: 0xfde047,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
          })
        )
      );

      // Sunrise & sunset horizon markers
      const horizonGeo = new THREE.SphereGeometry(2.1, 14, 14);
      const sunriseMarker = new THREE.Mesh(
        horizonGeo,
        new THREE.MeshBasicMaterial({ color: 0xf97316 })
      );
      sunriseMarker.position.copy(arcVecs[0]);
      holder.add(sunriseMarker);

      const sunsetMarker = new THREE.Mesh(
        horizonGeo,
        new THREE.MeshBasicMaterial({ color: 0xe11d48 })
      );
      sunsetMarker.position.copy(arcVecs[arcVecs.length - 1]);
      holder.add(sunsetMarker);
    }

    // 3. Hourly ticks + Solar Noon highlight marker
    if (arc.ticks.length > 0) {
      let noonTick = arc.ticks[0];
      for (const tk of arc.ticks) {
        if (tk.altitudeDeg > noonTick.altitudeDeg) noonTick = tk;
      }

      const tickGeo = new THREE.SphereGeometry(1.1, 10, 10);
      const tickMatSphere = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
      for (const tk of arc.ticks) {
        const isNoon = tk.hour === noonTick.hour;
        const bead = new THREE.Mesh(
          isNoon ? new THREE.SphereGeometry(2.3, 14, 14) : tickGeo,
          isNoon ? new THREE.MeshBasicMaterial({ color: 0xfef08a }) : tickMatSphere
        );
        bead.position.set(tk.position[0], tk.position[1], tk.position[2]);
        holder.add(bead);
      }
    }

    // 4. Current clock-hour sun position on arc + sightline ray to site center
    const curSun = getSunDirection(
      site.center,
      sun.month,
      sun.day,
      sun.hour,
      site.timezoneOffsetHours
    );
    if (curSun.isDaytime) {
      const sunPt = curSun.direction.clone().multiplyScalar(arcRadius);
      const curOrb = new THREE.Mesh(
        new THREE.SphereGeometry(3.2, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0xfde047 })
      );
      curOrb.position.copy(sunPt);
      holder.add(curOrb);

      const rayGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.5, 0),
        sunPt,
      ]);
      const rayLine = new THREE.Line(
        rayGeo,
        new THREE.LineDashedMaterial({
          color: 0xf59e0b,
          dashSize: 3.0,
          gapSize: 2.0,
          transparent: true,
          opacity: 0.75,
        })
      );
      rayLine.computeLineDistances();
      holder.add(rayLine);
    }

    group.add(holder);
  }, [
    sun.showSolarArc,
    sun.month,
    sun.day,
    sun.hour,
    site.center,
    site.timezoneOffsetHours,
    site.boundary,
  ]);

  // Update Sun light position & shadows (using site's explicit timezone offset)
  useEffect(() => {
    const light = sunLightRef.current;
    const orb = sunSphereRef.current;
    if (!light) return;
    const info = getSunDirection(
      site.center,
      sun.month,
      sun.day,
      sun.hour,
      site.timezoneOffsetHours
    );
    setSunInfo({ alt: Math.round(info.altitudeDeg), az: Math.round(info.azimuthDeg) });

    const dist = 260;
    light.position.copy(info.direction).multiplyScalar(dist);
    light.castShadow = sun.showShadows && info.isDaytime;
    light.intensity = info.isDaytime
      ? Math.max(0.45, Math.min(1.5, info.direction.y * 2.2))
      : 0.12;

    if (orb) {
      orb.visible = info.isDaytime;
      orb.position.copy(info.direction).multiplyScalar(320);
    }
  }, [site.center, site.timezoneOffsetHours, sun.month, sun.day, sun.hour, sun.showShadows]);

  // Handle camera presets (including True Orthographic Top Plan) & studio PNG render
  useEffect(() => {
    if (cameraCommand.seq === 0) return;
    const persp = perspCamRef.current;
    const ortho = orthoCamRef.current;
    const ctrl = controlsRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const container = containerRef.current;
    if (!persp || !ortho || !ctrl || !container) return;

    const b = polygonBounds(site.boundary);
    const radius = Math.max(60, Math.hypot(b.width, b.depth) * 1.15);
    const aspect = container.clientWidth / Math.max(1, container.clientHeight);

    const activateOrthoTop = () => {
      const halfH = Math.max(45, Math.max(b.depth, b.width / Math.max(0.5, aspect)) * 0.72);
      orthoHalfHeightRef.current = halfH;
      ortho.left = -halfH * aspect;
      ortho.right = halfH * aspect;
      ortho.top = halfH;
      ortho.bottom = -halfH;
      ortho.zoom = 1;
      ortho.position.set(b.cx, 500, b.cz + 0.01);
      ortho.updateProjectionMatrix();

      if (scene) scene.fog = null;
      activeCamRef.current = ortho;
      isOrthoRef.current = true;
      ctrl.object = ortho;
      ctrl.target.set(b.cx, 0, b.cz);
      ctrl.enableRotate = false;
      ctrl.screenSpacePanning = true;
      ctrl.update();
      labelsDirtyRef.current = true;
    };

    const activatePersp = (pos: [number, number, number], targetY: number) => {
      if (scene && !scene.fog) {
        scene.fog = new THREE.FogExp2(0xeef2f6, 0.0014);
      }
      activeCamRef.current = persp;
      isOrthoRef.current = false;
      ctrl.object = persp;
      ctrl.enableRotate = true;
      ctrl.screenSpacePanning = false;
      ctrl.target.set(b.cx, targetY, b.cz);
      persp.position.set(pos[0], pos[1], pos[2]);
      persp.updateProjectionMatrix();
      ctrl.update();
      labelsDirtyRef.current = true;
    };

    if (cameraCommand.type === 'top') {
      activateOrthoTop();
    } else if (cameraCommand.type === 'iso') {
      activatePersp([b.cx + radius * 1.05, radius * 0.95, b.cz + radius * 1.05], 12);
    } else if (cameraCommand.type === 'perspective') {
      activatePersp([b.cx + radius * 0.9, radius * 0.72, b.cz + radius * 1.15], 10);
    } else if (cameraCommand.type === 'fit') {
      if (isOrthoRef.current) {
        activateOrthoTop();
      } else {
        activatePersp([b.cx + radius * 0.9, radius * 0.72, b.cz + radius * 1.15], 10);
      }
    } else if (cameraCommand.type === 'render' && renderer && scene) {
      const cam = activeCamRef.current ?? persp;
      renderer.render(scene, cam);
      const dataUrl = renderer.domElement.toDataURL('image/png');
      useStudioStore.getState().setLastRenderDataUrl(dataUrl);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${site.name.toLowerCase().replace(/\s+/g, '-')}-render.png`;
      a.click();
      useStudioStore.getState().showToast('Saved high-res 3D studio render (.png)');
    }
  }, [cameraCommand, site.boundary, site.name]);

  // 1-Click 360-degree Turntable .webm Video Recording via MediaRecorder
  useEffect(() => {
    if (turntableRecordCommand.seq === 0) return;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const persp = perspCamRef.current;
    const ctrl = controlsRef.current;
    if (!renderer || !scene || !persp || !ctrl) return;

    const canvas = renderer.domElement as HTMLCanvasElement & {
      captureStream?: (fps?: number) => MediaStream;
    };
    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      useStudioStore.getState().showToast('Browser does not support Canvas MediaRecorder (.webm)');
      return;
    }

    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: mime });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const sName = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      a.href = url;
      a.download = `${sName}-360-turntable.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      useStudioStore.getState().showToast('Exported 360° Turntable Video (.webm)');
    };

    const startOffset = persp.position.clone().sub(ctrl.target);
    const startAngle = Math.atan2(startOffset.z, startOffset.x);
    const radialDist = Math.hypot(startOffset.x, startOffset.z);
    const elevY = startOffset.y;
    const durationMs = (turntableRecordCommand.durationSec || 6) * 1000;
    const t0 = performance.now();
    activeCamRef.current = persp;
    isOrthoRef.current = false;

    useStudioStore.getState().showToast('Recording 360° turntable .webm…');
    recorder.start(250);

    let raf = 0;
    const stepOrbit = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const ang = startAngle + p * Math.PI * 2;
      persp.position.set(
        ctrl.target.x + Math.cos(ang) * radialDist,
        ctrl.target.y + elevY,
        ctrl.target.z + Math.sin(ang) * radialDist
      );
      ctrl.update();
      renderer.render(scene, persp);
      if (p < 1) {
        raf = requestAnimationFrame(stepOrbit);
      } else {
        recorder.stop();
      }
    };
    raf = requestAnimationFrame(stepOrbit);

    return () => {
      cancelAnimationFrame(raf);
      if (recorder.state === 'recording') recorder.stop();
    };
  }, [turntableRecordCommand, site.name]);

  // Handle Multi-Pass AI Render Export (Beauty/Clay + Depth + Mat-ID) & Canonical 4-Corner Aerial Pack
  useEffect(() => {
    if (renderPackCommand.seq === 0) return;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const persp = perspCamRef.current;
    const ctrl = controlsRef.current;
    if (!renderer || !scene || !persp || !ctrl) return;

    const slugName = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const downloadDataUrl = (url: string, filename: string) => {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };

    if (renderPackCommand.type === 'ai-passes') {
      const cam = activeCamRef.current ?? persp;
      const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking });
      const prevBg = scene.background;
      const prevFog = scene.fog;
      const savedMaterials: Array<{ mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }> = [];
      const tempMats: THREE.Material[] = [];

      try {
        // Pass 1: Beauty / Current Scene
        renderer.render(scene, cam);
        const beautyUrl = renderer.domElement.toDataURL('image/png');
        useStudioStore.getState().setLastRenderDataUrl(beautyUrl);
        downloadDataUrl(beautyUrl, `${slugName}-pass1-beauty.png`);

        // Pass 2: Linear Depth Map (for AI ControlNet / Gemini Depth)
        scene.fog = null;
        scene.background = new THREE.Color(0x000000);
        scene.overrideMaterial = depthMat;
        renderer.render(scene, cam);
        downloadDataUrl(renderer.domElement.toDataURL('image/png'), `${slugName}-pass2-depth.png`);
        scene.overrideMaterial = null;

        // Pass 3: Unlit Flat Material-ID Map (distinct flat semantic colors by building / context / site)
        scene.background = new THREE.Color(0x1e293b);
        const idPalette = [0xef4444, 0xf59e0b, 0x10b981, 0x3b82f6, 0x8b5cf6, 0xec4899, 0x06b6d4, 0x84cc16];
        const bldIds = new Map<string, number>();
        activeScenario.buildings.forEach((b, i) => bldIds.set(b.id, idPalette[i % idPalette.length]));

        scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            savedMaterials.push({ mesh: obj, mat: obj.material });
            const bid = obj.userData?.buildingId as string | undefined;
            const flatColor = bid ? (bldIds.get(bid) ?? 0x10b981) : 0x94a3b8;
            const flatMat = new THREE.MeshBasicMaterial({ color: flatColor });
            tempMats.push(flatMat);
            obj.material = flatMat;
          }
        });
        renderer.render(scene, cam);
        downloadDataUrl(renderer.domElement.toDataURL('image/png'), `${slugName}-pass3-matid.png`);
      } finally {
        scene.overrideMaterial = null;
        scene.background = prevBg;
        scene.fog = prevFog;
        for (const item of savedMaterials) {
          item.mesh.material = item.mat;
        }
        depthMat.dispose();
        tempMats.forEach((m) => m.dispose());
        renderer.render(scene, cam);
      }
      useStudioStore.getState().showToast('Exported 3 synchronized AI render passes (Beauty + Depth + Mat-ID)');
    } else if (renderPackCommand.type === '4-corner-pack') {
      const b = polygonBounds(site.boundary);
      const radius = Math.max(70, Math.hypot(b.width, b.depth) * 1.15);
      const prevPos = persp.position.clone();
      const prevTarget = ctrl.target.clone();
      const prevCam = activeCamRef.current;

      try {
        activeCamRef.current = persp;
        const corners: Array<{ name: string; dx: number; dz: number }> = [
          { name: 'aerial-NE', dx: radius * 0.95, dz: -radius * 0.95 },
          { name: 'aerial-NW', dx: -radius * 0.95, dz: -radius * 0.95 },
          { name: 'aerial-SE', dx: radius * 0.95, dz: radius * 0.95 },
          { name: 'aerial-SW', dx: -radius * 0.95, dz: radius * 0.95 },
        ];
        for (const c of corners) {
          persp.position.set(b.cx + c.dx, radius * 0.78, b.cz + c.dz);
          ctrl.target.set(b.cx, 12, b.cz);
          persp.lookAt(ctrl.target);
          persp.updateMatrixWorld();
          renderer.render(scene, persp);
          downloadDataUrl(renderer.domElement.toDataURL('image/png'), `${slugName}-${c.name}.png`);
        }
      } finally {
        persp.position.copy(prevPos);
        ctrl.target.copy(prevTarget);
        activeCamRef.current = prevCam;
        ctrl.update();
        renderer.render(scene, activeCamRef.current ?? persp);
      }
      useStudioStore.getState().showToast('Exported 4-Corner Canonical Aerial Pack (NE, NW, SE, SW)');
    } else if (renderPackCommand.type === 'studio-gallery') {
      const cam = activeCamRef.current ?? persp;
      renderer.render(scene, cam);
      const rawUrl = renderer.domElement.toDataURL('image/png');
      const st = useStudioStore.getState();
      st.setLastRenderDataUrl(rawUrl);
      const kpisSnap = computeScenarioKPIs(
        site,
        activeScenario.buildings,
        activeScenario.requirements,
        activeScenario.unitMix,
        activeScenario.financialAssumptions,
        activeScenario.surfaces ?? [],
        activeScenario.terrainPads ?? [],
        activeScenario.treeLines ?? []
      );
      void renderArchitecturalView(rawUrl, st.photorealConfig, {
        siteName: site.name,
        scenarioName: activeScenario.name,
        far: kpisSnap.far,
        buildingCount: activeScenario.buildings.length,
      }).then((rendered) => {
        const cur = useStudioStore.getState();
        cur.setLastRenderDataUrl(rendered.dataUrl);
        cur.attachAgentRenderSnapshot({
          id: `rnd-${Math.random().toString(36).slice(2, 8)}`,
          title: `${activeScenario.name} — ${rendered.presetLabel}`,
          createdAt: Date.now(),
          dataUrl: rendered.dataUrl,
          mode: colorMode === 'clay' ? 'clay' : 'studio',
          cameraLabel: `${isOrthoPlan ? 'Top Ortho Plan' : '3D Perspective'} · ${rendered.providerUsed}`,
          notes: rendered.note,
        });
        cur.showToast(`Rendered (${rendered.providerUsed}) -> saved to Renders gallery`);
      });
    }
  }, [renderPackCommand, site.boundary, site.name, activeScenario.buildings, activeScenario.name, activeScenario.renders, colorMode, isOrthoPlan]);

  // Pointer interaction helpers
  const getNDC = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current!.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
  };

  const raycastGround = (e: React.PointerEvent<HTMLDivElement>): Point2D | null => {
    const cam = activeCamRef.current;
    if (!cam) return null;
    const rc = new THREE.Raycaster();
    rc.setFromCamera(getNDC(e), cam);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const target = new THREE.Vector3();
    if (!rc.ray.intersectPlane(plane, target)) return null;
    const snap = (v: number) => (snapEnabled ? Math.round(v / snapStepM) * snapStepM : v);
    return [snap(target.x), snap(target.z)];
  };

  const isPolygonTool = (m: typeof toolMode) =>
    m === 'draw-polygon' ||
    m === 'draw-context-building' ||
    m === 'draw-park' ||
    m === 'draw-parking' ||
    m === 'draw-gen-zone' ||
    m === 'draw-stat-zone' ||
    m === 'draw-terrain-pad' ||
    m === 'draw-site-boundary';

  const commitDrawnShape = (pts: Point2D[]) => {
    const st = useStudioStore.getState();
    const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

    if (toolMode === 'draw-site-boundary' && pts.length >= 3) {
      st.updateSiteBoundary([...pts]);
      st.setToolMode('select');
    } else if (toolMode === 'draw-road' && pts.length >= 2) {
      const roadW = Math.max(3, Math.min(30, st.roadToolWidthM || 12));
      const roadPoly = buildSpineFootprint(pts, roadW, 'center');
      if (roadPoly.length >= 3) {
        const existingCount = (st.getActiveScenario().surfaces ?? []).filter(
          (s) => s.kind === 'road'
        ).length;
        st.addSurface({
          id: uid('surf'),
          name: `Road ${existingCount + 1}`,
          kind: 'road',
          polygon: roadPoly,
          centerline: [...pts],
          roadWidthM: roadW,
        });
      }
    } else if (toolMode === 'draw-tree-line' && pts.length >= 2) {
      st.addTreeLine({
        id: uid('tl'),
        name: `Tree Line ${(st.getActiveScenario().treeLines?.length ?? 0) + 1}`,
        points: [...pts],
        spacingM: st.treeLineSpacingM,
        heightM: st.treeLineHeightM,
      });
    } else if (toolMode === 'draw-context-building' && pts.length >= 3) {
      st.addContextBuilding({
        id: uid('ctx'),
        name: `Context Block ${st.site.contextBuildings.length + 1}`,
        footprint: [...pts],
        height: 24,
        kind: 'building',
      });
    } else if (
      (toolMode === 'draw-park' ||
        toolMode === 'draw-parking' ||
        toolMode === 'draw-gen-zone' ||
        toolMode === 'draw-stat-zone') &&
      pts.length >= 3
    ) {
      const kindMap = {
        'draw-park': 'park',
        'draw-parking': 'parking',
        'draw-gen-zone': 'generative-zone',
        'draw-stat-zone': 'statistics-zone',
      } as const;
      const kind = kindMap[toolMode];
      const existingCount = (st.getActiveScenario().surfaces ?? []).filter(
        (s) => s.kind === kind
      ).length;
      const labelPrefix =
        kind === 'park'
          ? 'Park'
          : kind === 'parking'
            ? 'Parking'
            : kind === 'generative-zone'
              ? 'Gen Zone'
              : 'Stat Zone';
      st.addSurface({
        id: uid('surf'),
        name: `${labelPrefix} ${existingCount + 1}`,
        kind,
        polygon: [...pts],
        parkingKind: kind === 'parking' ? st.parkingToolKind : undefined,
        levels: kind === 'parking' ? st.parkingToolLevels : undefined,
      });
    } else if (toolMode === 'draw-terrain-pad' && pts.length >= 3) {
      st.addTerrainPad({
        id: uid('pad'),
        name: `Terrain Pad ${(st.getActiveScenario().terrainPads?.length ?? 0) + 1}`,
        polygon: [...pts],
        targetElevationM: st.terrainPadElevationM,
        gradingMode: 'cut-and-fill',
        inclinationPct: 67,
        cornerRadiusM: 0,
      });
    } else if (toolMode === 'draw-polygon' && pts.length >= 3) {
      st.addBuilding({
        id: uid('b'),
        name: 'Custom Volume',
        typology: 'custom',
        footprint: [...pts],
        floors: 6,
        floorHeight: 3.15,
        groundFloorHeight: 4.2,
        groundFloorUse: 'commercial',
        upperFloorsUse: 'residential',
        roofStyle: 'flat',
        coreRatio: 0.2,
        locked: false,
        baseElevation: 0,
      });
    }

    drawPolyPtsRef.current = [];
    numBufferRef.current = '';
    setNumBufferDisplay('');
    setDrawPolyCount(0);
    setHudDragInfo(null);
    if (drawGroupRef.current) disposeGroup(drawGroupRef.current);
  };

  const renderDrawPreview = (pts: Point2D[], cursor?: Point2D) => {
    const group = drawGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    const all = cursor ? [...pts, cursor] : pts;
    if (all.length === 0) return;

    const st = useStudioStore.getState();
    const isSpine = toolMode === 'draw-detailed-building';
    const isRoad = toolMode === 'draw-road';
    const isLineOnly = toolMode === 'draw-tree-line' || isSpine || isRoad;

    if ((isSpine || isRoad) && all.length >= 2) {
      const fp = isRoad
        ? buildSpineFootprint(all, st.roadToolWidthM || 12, 'center')
        : buildSpineFootprint(all, st.detailedSpineWidthM, st.detailedSpineAlign);
      if (fp.length >= 3) {
        group.add(createPolygonOutline(fp, 0.36, isRoad ? 0x475569 : 0x059669, false));
        const pad = createExtrudedShapeGeometry(fp, 0.25);
        if (pad) {
          const m = new THREE.Mesh(
            pad,
            new THREE.MeshBasicMaterial({
              color: isRoad ? 0x64748b : 0x10b981,
              transparent: true,
              opacity: 0.28,
            })
          );
          group.add(m);
        }
      }
    }

    const verts = all.map(([x, z]) => new THREE.Vector3(x, 0.42, z));
    if (!isLineOnly && all.length >= 3) verts.push(verts[0].clone());
    const lineGeo = new THREE.BufferGeometry().setFromPoints(verts);
    group.add(
      new THREE.Line(
        lineGeo,
        new THREE.LineBasicMaterial({ color: isSpine ? 0x0284c7 : 0x059669 })
      )
    );

    for (const [x, z] of pts) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.85, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0x10b981 })
      );
      dot.position.set(x, 0.5, z);
      group.add(dot);
    }
  };

  const renderStage2ExtrusionPreview = (footprint: Point2D[], floors: number) => {
    const group = drawGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    const h = 4.2 + Math.max(0, floors - 1) * 3.15;
    const geom = createExtrudedShapeGeometry(footprint, h);
    if (geom) {
      const mesh = new THREE.Mesh(
        geom,
        new THREE.MeshStandardMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.65,
          roughness: 0.5,
        })
      );
      group.add(mesh);
      group.add(createPolygonOutline(footprint, h + 0.1, 0x059669, false));
    }
    const fpArea = polygonArea(footprint);
    const gfa = fpArea * floors;
    setHudDragInfo(
      `Stage 2 Height: ${floors}F (${h.toFixed(1)}m) · GFA ${Math.round(gfa).toLocaleString()} m² · Click or Enter to commit`
    );
  };

  // Keyboard helpers for 2-stage detailed spine alignment/width + Enter/Esc completion
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const st = useStudioStore.getState();

      if (e.key === 'Escape') {
        if (detailedStage2Ref.current || drawPolyPtsRef.current.length > 0) {
          detailedStage2Ref.current = null;
          drawPolyPtsRef.current = [];
          numBufferRef.current = '';
          setNumBufferDisplay('');
          setDrawPolyCount(0);
          setDetailedStage(1);
          setHudDragInfo(null);
          if (drawGroupRef.current) disposeGroup(drawGroupRef.current);
          return;
        }
      }

      // Live drawing mode switching (P = freeform polygon, L = spine line) & Backspace undo point
      const isDrawingAny =
        st.toolMode === 'draw-detailed-building' ||
        st.toolMode === 'draw-tree-line' ||
        st.toolMode === 'draw-road' ||
        isPolygonTool(st.toolMode);
      if (isDrawingAny && e.key === 'Backspace' && drawPolyPtsRef.current.length > 0) {
        e.preventDefault();
        drawPolyPtsRef.current.pop();
        setDrawPolyCount(drawPolyPtsRef.current.length);
        renderDrawPreview(drawPolyPtsRef.current);
        return;
      }
      if (st.toolMode === 'draw-detailed-building' && !detailedStage2Ref.current && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        st.setToolMode('draw-polygon');
        st.showToast('Switched to freeform polygon building (P)');
        return;
      }
      if (st.toolMode === 'draw-polygon' && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        st.setToolMode('draw-detailed-building');
        st.showToast('Switched to Detailed Spine building (L)');
        return;
      }

      // Live numeric typing (0-9) sets spine width, road width, or floor count while drawing
      if (
        (st.toolMode === 'draw-detailed-building' || st.toolMode === 'draw-road') &&
        /^[0-9.]$/.test(e.key)
      ) {
        e.preventDefault();
        const nextBuf = (numBufferRef.current + e.key).slice(0, 5);
        numBufferRef.current = nextBuf;
        setNumBufferDisplay(nextBuf);
        const val = parseFloat(nextBuf);
        if (!Number.isNaN(val) && val > 0) {
          if (st.toolMode === 'draw-road') {
            st.setDrawingPreset({ roadToolWidthM: Math.max(3, Math.min(30, val)) });
            renderDrawPreview(drawPolyPtsRef.current);
          } else if (detailedStage2Ref.current) {
            const fl = Math.max(1, Math.min(60, Math.round(val)));
            detailedStage2Ref.current.floors = fl;
            renderStage2ExtrusionPreview(detailedStage2Ref.current.footprint, fl);
          } else if (val >= 6) {
            st.setDrawingPreset({ detailedSpineWidthM: Math.max(6, Math.min(48, val)) });
            renderDrawPreview(drawPolyPtsRef.current);
          }
        }
        return;
      }

      if (st.toolMode === 'draw-detailed-building' && !detailedStage2Ref.current) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          st.setDrawingPreset({ detailedSpineAlign: 'left' });
          renderDrawPreview(drawPolyPtsRef.current);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          st.setDrawingPreset({ detailedSpineAlign: 'center' });
          renderDrawPreview(drawPolyPtsRef.current);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          st.setDrawingPreset({ detailedSpineAlign: 'right' });
          renderDrawPreview(drawPolyPtsRef.current);
          return;
        }
        if (e.key === '[') {
          st.setDrawingPreset({ detailedSpineWidthM: Math.max(8, st.detailedSpineWidthM - 2) });
          renderDrawPreview(drawPolyPtsRef.current);
          return;
        }
        if (e.key === ']') {
          st.setDrawingPreset({ detailedSpineWidthM: Math.min(48, st.detailedSpineWidthM + 2) });
          renderDrawPreview(drawPolyPtsRef.current);
          return;
        }
      }

      if (e.key === 'Enter') {
        if (st.toolMode === 'draw-detailed-building') {
          if (detailedStage2Ref.current) {
            const st2 = detailedStage2Ref.current;
            st.addBuilding({
              id: `b-${Math.random().toString(36).slice(2, 8)}`,
              name: `Detailed Block ${st.getActiveScenario().buildings.length + 1}`,
              typology: 'slab',
              footprint: st2.footprint,
              floors: st2.floors,
              floorHeight: 3.15,
              groundFloorHeight: 4.2,
              groundFloorUse: 'commercial',
              upperFloorsUse: 'residential',
              roofStyle: 'flat',
              coreRatio: 0.19,
              locked: false,
              baseElevation: 0,
              spinePoints: [...drawPolyPtsRef.current],
              spineWidthM: st.detailedSpineWidthM,
              spineAlign: st.detailedSpineAlign,
            });
            detailedStage2Ref.current = null;
            drawPolyPtsRef.current = [];
            numBufferRef.current = '';
            setNumBufferDisplay('');
            setDrawPolyCount(0);
            setDetailedStage(1);
            setHudDragInfo(null);
            if (drawGroupRef.current) disposeGroup(drawGroupRef.current);
            return;
          }
          if (drawPolyPtsRef.current.length >= 2) {
            const fp = buildSpineFootprint(
              drawPolyPtsRef.current,
              st.detailedSpineWidthM,
              st.detailedSpineAlign
            );
            if (fp.length >= 3) {
              detailedStage2Ref.current = { footprint: fp, startClientY: 0, floors: 6 };
              setDetailedStage(2);
              renderStage2ExtrusionPreview(fp, 6);
            }
          }
          return;
        }

        if (
          ((st.toolMode === 'draw-tree-line' || st.toolMode === 'draw-road') &&
            drawPolyPtsRef.current.length >= 2) ||
          drawPolyPtsRef.current.length >= 3
        ) {
          commitDrawnShape(drawPolyPtsRef.current);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toolMode]);

  const renderMeasureTape = (p1: Point2D, p2?: Point2D, complete = false) => {
    const group = measureGroupRef.current;
    if (!group) return;
    disposeGroup(group);

    const addPin = (pt: Point2D, color: number) => {
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 2.8, 10),
        new THREE.MeshBasicMaterial({ color })
      );
      stem.position.set(pt[0], 1.4, pt[1]);
      group.add(stem);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.68, 14, 14),
        new THREE.MeshBasicMaterial({ color })
      );
      head.position.set(pt[0], 3.0, pt[1]);
      group.add(head);

      const ringGeo = new THREE.RingGeometry(0.8, 1.35, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
      );
      ring.position.set(pt[0], 0.32, pt[1]);
      group.add(ring);
    };

    addPin(p1, 0x0284c7);

    if (p2) {
      addPin(p2, complete ? 0x059669 : 0xf59e0b);
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(p1[0], 0.45, p1[1]),
        new THREE.Vector3(p2[0], 0.45, p2[1]),
      ]);
      const line = new THREE.Line(
        lineGeo,
        new THREE.LineDashedMaterial({
          color: complete ? 0x0284c7 : 0xf59e0b,
          dashSize: 1.8,
          gapSize: 1.0,
        })
      );
      line.computeLineDistances();
      group.add(line);

      const dx = p2[0] - p1[0];
      const dz = p2[1] - p1[1];
      const distM = Math.hypot(dx, dz);
      const bearingDeg = (((Math.atan2(dx, -dz) * 180) / Math.PI) + 360) % 360;
      setMeasureReadout({
        distM,
        bearingDeg,
        compass: bearingCompassLabel(bearingDeg),
        complete,
      });
    } else {
      setMeasureReadout(null);
    }
  };

  const capturePointerSafe = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
      activePointerIdRef.current = e.pointerId;
    } catch {
      // ignore if unsupported
    }
  };

  const releasePointerSafe = (el?: HTMLDivElement | null) => {
    if (el && activePointerIdRef.current !== null) {
      try {
        if (el.hasPointerCapture(activePointerIdRef.current)) {
          el.releasePointerCapture(activePointerIdRef.current);
        }
      } catch {
        // ignore
      }
    }
    activePointerIdRef.current = null;
  };

  const finishActiveDrag = (el?: HTMLDivElement | null) => {
    releasePointerSafe(el);
    const ctrl = controlsRef.current;
    if (ctrl) ctrl.enabled = true;

    const drag = dragStateRef.current;
    if (!drag) return;

    if (drag.kind === 'draw-rect') {
      const [x1, z1] = drag.startPt;
      const [x2, z2] = drag.currentPt;
      const w = Math.abs(x2 - x1);
      const d = Math.abs(z2 - z1);
      if (w >= 4 && d >= 4) {
        useStudioStore.getState().addBuilding({
          id: `b-${Math.random().toString(36).slice(2, 8)}`,
          name: 'New Volume',
          typology: 'slab',
          footprint: makeRectPolygon((x1 + x2) / 2, (z1 + z2) / 2, w, d),
          floors: 6,
          floorHeight: 3.15,
          groundFloorHeight: 4.2,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'flat',
          coreRatio: 0.19,
          locked: false,
          baseElevation: 0,
        });
      }
      if (drawGroupRef.current) disposeGroup(drawGroupRef.current);
    }

    dragStateRef.current = null;
    setHudDragInfo(null);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (toolMode === 'edit-vertices') {
      e.preventDefault();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const cam = activeCamRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;

    const st = useStudioStore.getState();

    // Right-click vertex deletion in edit-vertices mode
    if (e.button === 2 && toolMode === 'edit-vertices' && gizmoGroupRef.current) {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(getNDC(e), cam);
      const hits = rc.intersectObjects(gizmoGroupRef.current.children, true);
      const vHit = hits.find((h) => h.object.userData?.gizmo === 'vertex');
      if (vHit) {
        e.preventDefault();
        const { buildingId, vertexIndex, isHole } = vHit.object.userData as {
          buildingId: string;
          vertexIndex: number;
          isHole: boolean;
        };
        const bld = st.getActiveScenario().buildings.find((b) => b.id === buildingId);
        const ring = isHole ? bld?.hole : bld?.footprint;
        if (ring && ring.length > 3) {
          st.deleteBuildingVertex(buildingId, vertexIndex, isHole);
          st.showToast(`Removed vertex #${vertexIndex + 1}`);
        } else {
          st.showToast('Footprint requires at least 3 vertices');
        }
      }
      return;
    }

    if (e.button !== 0) return;

    // Interactive Distance Measure Tape
    if (toolMode === 'measure') {
      const pt = raycastGround(e);
      if (!pt) return;
      const pts = measurePtsRef.current;
      if (pts.length === 0 || pts.length >= 2) {
        measurePtsRef.current = [pt];
        renderMeasureTape(pt, undefined, false);
      } else {
        measurePtsRef.current = [pts[0], pt];
        renderMeasureTape(pts[0], pt, true);
      }
      return;
    }

    // Direct 3D Footprint Vertex Editing Mode
    if (toolMode === 'edit-vertices') {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(getNDC(e), cam);

      if (gizmoGroupRef.current) {
        const gHits = rc.intersectObjects(gizmoGroupRef.current.children, true);
        const vHit = gHits.find((h) => h.object.userData?.gizmo === 'vertex');
        if (vHit) {
          const { buildingId, vertexIndex, isHole } = vHit.object.userData as {
            buildingId: string;
            vertexIndex: number;
            isHole: boolean;
          };
          const bld = st.getActiveScenario().buildings.find((b) => b.id === buildingId);
          if (bld && !bld.locked) {
            const ring = isHole ? bld.hole : bld.footprint;
            // Alt+click deletes vertex when > 3 vertices
            if (e.altKey) {
              if (ring && ring.length > 3) {
                st.deleteBuildingVertex(buildingId, vertexIndex, isHole);
                st.showToast(`Removed vertex #${vertexIndex + 1}`);
              } else {
                st.showToast('Footprint requires at least 3 vertices');
              }
              return;
            }
            // Start dragging corner vertex (record Undo ONCE at drag start!)
            st.commitUndoSnapshot();
            ctrl.enabled = false;
            capturePointerSafe(e);
            dragStateRef.current = {
              kind: 'edit-vertex',
              buildingId,
              vertexIndex,
              isHole,
            };
            const cur = ring?.[vertexIndex];
            if (cur) {
              setHudDragInfo(
                `Editing ${isHole ? 'Courtyard' : 'Footprint'} V${vertexIndex + 1} (${cur[0].toFixed(1)}m, ${cur[1].toFixed(1)}m)`
              );
            }
            return;
          }
        }

        const mHit = gHits.find((h) => h.object.userData?.gizmo === 'midpoint');
        if (mHit) {
          const { buildingId, afterIndex, isHole, midPos } = mHit.object.userData as {
            buildingId: string;
            afterIndex: number;
            isHole: boolean;
            midPos: Point2D;
          };
          st.insertBuildingVertex(buildingId, afterIndex, midPos, isHole);
          st.showToast(`Inserted new vertex on edge #${afterIndex + 1}`);
          return;
        }
      }

      // Clicking another building switches vertex editing to it
      if (buildingsGroupRef.current) {
        const bHits = rc.intersectObjects(buildingsGroupRef.current.children, true);
        const hit = bHits.find((h) => h.object.userData?.buildingId);
        if (hit) {
          st.selectBuilding(hit.object.userData.buildingId as string);
        }
      }
      return;
    }

    // Quick typology stamp tools
    if (
      toolMode === 'place-courtyard' ||
      toolMode === 'place-slab' ||
      toolMode === 'place-tower' ||
      toolMode === 'place-lshape'
    ) {
      const pt = raycastGround(e);
      if (!pt) return;
      const [x, z] = pt;
      const id = `b-${Math.random().toString(36).slice(2, 8)}`;
      if (toolMode === 'place-courtyard') {
        st.addBuilding({
          id,
          name: 'Courtyard Block',
          typology: 'courtyard',
          footprint: makeRectPolygon(x, z, 42, 34),
          hole: makeRectPolygon(x, z, 22, 16),
          floors: 6,
          floorHeight: 3.15,
          groundFloorHeight: 4.2,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'flat',
          coreRatio: 0.19,
          locked: false,
          baseElevation: 0,
        });
      } else if (toolMode === 'place-slab') {
        st.addBuilding({
          id,
          name: 'Residential Slab',
          typology: 'slab',
          footprint: makeRectPolygon(x, z, 40, 14),
          floors: 7,
          floorHeight: 3.15,
          groundFloorHeight: 4.2,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'flat',
          coreRatio: 0.18,
          locked: false,
          baseElevation: 0,
        });
      } else if (toolMode === 'place-tower') {
        st.addBuilding({
          id,
          name: 'Point Tower',
          typology: 'tower',
          footprint: makeRectPolygon(x, z, 22, 22),
          floors: 15,
          floorHeight: 3.15,
          groundFloorHeight: 4.6,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'stepped',
          coreRatio: 0.22,
          locked: false,
          baseElevation: 0,
        });
      } else {
        st.addBuilding({
          id,
          name: 'Urban L-Block',
          typology: 'l-shape',
          footprint: makeLShapePolygon(x, z, 36, 32, 13),
          floors: 6,
          floorHeight: 3.15,
          groundFloorHeight: 4.2,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'flat',
          coreRatio: 0.19,
          locked: false,
          baseElevation: 0,
        });
      }
      return;
    }

    // Draw Rectangle mode
    if (toolMode === 'draw-rect') {
      const pt = raycastGround(e);
      if (!pt) return;
      ctrl.enabled = false;
      capturePointerSafe(e);
      dragStateRef.current = { kind: 'draw-rect', startPt: pt, currentPt: pt };
      return;
    }

    // Click-to-Stand Eye-Level Camera Mode
    if (toolMode === 'place-eye-camera') {
      const pt = raycastGround(e);
      if (!pt) return;
      const b = polygonBounds(site.boundary);
      const groundH = layers.terrain3d ? sampleTerrainHeight(terrainGrid, pt[0], pt[1]) : 0;
      const dx = b.cx - pt[0];
      const dz = b.cz - pt[1];
      const len = Math.hypot(dx, dz) || 1;
      const targetPt: [number, number, number] =
        len > 5 ? [b.cx, groundH + 6.0, b.cz] : [pt[0] + 20, groundH + 3.0, pt[1]];
      st.setEyeLevelPose({
        position: [pt[0], groundH + 1.65, pt[1]],
        target: targetPt,
      });
      st.setToolMode('select');
      st.showToast('Eye-level perspective camera active — drag to look around');
      return;
    }

    // Plant Single Tree in 1 click
    if (toolMode === 'plant-single-tree') {
      const pt = raycastGround(e);
      if (!pt) return;
      st.addTreeLine({
        id: `tr-${Math.random().toString(36).slice(2, 8)}`,
        name: `Tree ${(st.getActiveScenario().treeLines?.length ?? 0) + 1}`,
        points: [pt],
        spacingM: st.treeLineSpacingM,
        heightM: st.treeLineHeightM,
      });
      return;
    }

    // 2-Stage Detailed Building (Spine Polyline -> Extrude Floors)
    if (toolMode === 'draw-detailed-building') {
      if (detailedStage2Ref.current) {
        const st2 = detailedStage2Ref.current;
        st.addBuilding({
          id: `b-${Math.random().toString(36).slice(2, 8)}`,
          name: `Detailed Block ${st.getActiveScenario().buildings.length + 1}`,
          typology: 'slab',
          footprint: st2.footprint,
          floors: st2.floors,
          floorHeight: 3.15,
          groundFloorHeight: 4.2,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'flat',
          coreRatio: 0.19,
          locked: false,
          baseElevation: 0,
          spinePoints: [...drawPolyPtsRef.current],
          spineWidthM: st.detailedSpineWidthM,
          spineAlign: st.detailedSpineAlign,
        });
        detailedStage2Ref.current = null;
        drawPolyPtsRef.current = [];
        numBufferRef.current = '';
        setNumBufferDisplay('');
        setDrawPolyCount(0);
        setDetailedStage(1);
        setHudDragInfo(null);
        if (drawGroupRef.current) disposeGroup(drawGroupRef.current);
        return;
      }

      const pt = raycastGround(e);
      if (!pt) return;
      const pts = drawPolyPtsRef.current;
      pts.push(pt);
      setDrawPolyCount(pts.length);
      renderDrawPreview(pts);
      return;
    }

    // Polygon & Polyline Surface / Context / Building Drawing Tools
    if (isPolygonTool(toolMode) || toolMode === 'draw-tree-line' || toolMode === 'draw-road') {
      const pt = raycastGround(e);
      if (!pt) return;
      const pts = drawPolyPtsRef.current;
      if (
        isPolygonTool(toolMode) &&
        pts.length >= 3 &&
        Math.hypot(pt[0] - pts[0][0], pt[1] - pts[0][1]) < 4
      ) {
        commitDrawnShape(pts);
        return;
      }
      pts.push(pt);
      setDrawPolyCount(pts.length);
      renderDrawPreview(pts);
      return;
    }

    // Select / Push-Pull / Rotate / Move Mode
    const rc = new THREE.Raycaster();
    rc.setFromCamera(getNDC(e), cam);

    // 1. Check Roof Push/Pull, Mid-Facade Push/Pull, and Rotate Ring gizmos first
    if (gizmoGroupRef.current) {
      const gizmoHits = rc.intersectObjects(gizmoGroupRef.current.children, true);

      const ppHit = gizmoHits.find((h) => h.object.userData?.gizmo === 'push-pull');
      if (ppHit) {
        const bId = ppHit.object.userData.buildingId as string;
        const bld = st.getActiveScenario().buildings.find((b) => b.id === bId);
        if (bld && !bld.locked) {
          st.commitUndoSnapshot();
          ctrl.enabled = false;
          capturePointerSafe(e);
          dragStateRef.current = {
            kind: 'push-pull',
            buildingId: bId,
            startClientY: e.clientY,
            startFloors: bld.floors,
            floorHeight: bld.floorHeight,
          };
          setHudDragInfo(
            `${bld.name}: ${bld.floors} floors (${computeBuildingTotalHeight(bld).toFixed(1)} m)`
          );
          return;
        }
      }

      const edgeHit = gizmoHits.find((h) => h.object.userData?.gizmo === 'facade-edge');
      if (edgeHit) {
        const { buildingId, edgeIndex, outX, outZ } = edgeHit.object.userData as {
          buildingId: string;
          edgeIndex: number;
          outX: number;
          outZ: number;
        };
        const bld = st.getActiveScenario().buildings.find((b) => b.id === buildingId);
        const groundPt = raycastGround(e);
        if (bld && !bld.locked && groundPt) {
          ctrl.enabled = false;
          capturePointerSafe(e);
          dragStateRef.current = {
            kind: 'facade-edge',
            buildingId,
            edgeIndex,
            outX,
            outZ,
            lastGroundPt: groundPt,
            accumM: 0,
            totalDeltaM: 0,
            recordedUndo: false,
          };
          setHudDragInfo(`Push/Pull Facade Edge #${edgeIndex + 1} (0.0m)`);
          return;
        }
      }

      const rotHit = gizmoHits.find((h) => h.object.userData?.gizmo === 'rotate-ring');
      if (rotHit) {
        const { buildingId, cx, cz } = rotHit.object.userData as {
          buildingId: string;
          cx: number;
          cz: number;
        };
        const bld = st.getActiveScenario().buildings.find((b) => b.id === buildingId);
        const groundPt = raycastGround(e);
        if (bld && !bld.locked && groundPt) {
          ctrl.enabled = false;
          capturePointerSafe(e);
          const startAng = (Math.atan2(groundPt[1] - cz, groundPt[0] - cx) * 180) / Math.PI;
          dragStateRef.current = {
            kind: 'rotate-building',
            buildingId,
            cx,
            cz,
            lastAngleDeg: startAng,
            totalDeg: 0,
            recordedUndo: false,
          };
          setHudDragInfo(`Rotating ${bld.name}: 0.0°`);
          return;
        }
      }
    }

    // 2. Check proposed buildings (supports Shift+Click multi-select & Alt+Drag direct roof/wall push-pull)
    if (buildingsGroupRef.current) {
      const bHits = rc.intersectObjects(buildingsGroupRef.current.children, true);
      const hit = bHits.find((h) => h.object.userData?.buildingId);
      if (hit) {
        const bId = hit.object.userData.buildingId as string;
        const wasSelected =
          st.selectedBuildingId === bId || st.selectedBuildingIds.includes(bId);
        const bld = st.getActiveScenario().buildings.find((b) => b.id === bId);

        // Shift+Click toggles multi-selection cleanly without starting drag immediately
        if (e.shiftKey && !e.altKey) {
          st.selectBuilding(bId, true);
          return;
        }

        if (!wasSelected) {
          st.selectBuilding(bId, false);
        }

        // Hektar Alt+Drag directly on roof (vertical push-pull) or side wall (nearest wall edge push-pull)
        if (e.altKey && bld && !bld.locked) {
          const hitNormalY = hit.face?.normal ? Math.abs(hit.face.normal.y) : 0;
          if (hitNormalY > 0.65) {
            st.commitUndoSnapshot();
            ctrl.enabled = false;
            capturePointerSafe(e);
            dragStateRef.current = {
              kind: 'push-pull',
              buildingId: bId,
              startClientY: e.clientY,
              startFloors: bld.floors,
              floorHeight: bld.floorHeight,
            };
            setHudDragInfo(`Alt+Drag Roof: ${bld.name} (${bld.floors}F)`);
            return;
          }
          // Find nearest footprint edge to hit point for direct wall push-pull
          const groundPt = raycastGround(e);
          if (groundPt && bld.footprint.length >= 3) {
            const areaSigned = signedPolygonArea(bld.footprint);
            const sign = areaSigned >= 0 ? 1 : -1;
            let bestIdx = 0;
            let bestDist = Infinity;
            let bestOut: [number, number] = [1, 0];
            for (let i = 0; i < bld.footprint.length; i++) {
              const p1 = bld.footprint[i];
              const p2 = bld.footprint[(i + 1) % bld.footprint.length];
              const mx = (p1[0] + p2[0]) / 2;
              const mz = (p1[1] + p2[1]) / 2;
              const d = Math.hypot(hit.point.x - mx, hit.point.z - mz);
              if (d < bestDist) {
                const dx = p2[0] - p1[0];
                const dz = p2[1] - p1[1];
                const len = Math.max(1e-4, Math.hypot(dx, dz));
                bestDist = d;
                bestIdx = i;
                bestOut = [(sign * dz) / len, (-sign * dx) / len];
              }
            }
            ctrl.enabled = false;
            capturePointerSafe(e);
            dragStateRef.current = {
              kind: 'facade-edge',
              buildingId: bId,
              edgeIndex: bestIdx,
              outX: bestOut[0],
              outZ: bestOut[1],
              lastGroundPt: groundPt,
              accumM: 0,
              totalDeltaM: 0,
              recordedUndo: false,
            };
            setHudDragInfo(`Alt+Drag Wall Edge #${bestIdx + 1}`);
            return;
          }
        }

        if (toolMode === 'rotate' && bld && !bld.locked) {
          const groundPt = raycastGround(e);
          if (groundPt) {
            const [cx, cz] = polygonCentroid(bld.footprint);
            ctrl.enabled = false;
            capturePointerSafe(e);
            const startAng = (Math.atan2(groundPt[1] - cz, groundPt[0] - cx) * 180) / Math.PI;
            dragStateRef.current = {
              kind: 'rotate-building',
              buildingId: bId,
              cx,
              cz,
              lastAngleDeg: startAng,
              totalDeg: 0,
              recordedUndo: false,
            };
            setHudDragInfo(`Rotating ${bld.name}: 0.0°`);
          }
          return;
        }

        // Drag already-selected unlocked building(s) to slide together on site
        if (wasSelected && bld && !bld.locked) {
          const groundPt = raycastGround(e);
          if (groundPt) {
            ctrl.enabled = false;
            capturePointerSafe(e);
            dragStateRef.current = {
              kind: 'move-building',
              buildingId: bId,
              lastGroundPt: groundPt,
              recordedUndo: false,
            };
          }
        }
        return;
      }
    }

    // 3. Check Site Surfaces, Terrain Pads, Tree Lines, Map Context Buildings & HK CSDI Lots
    for (const grp of [surfacesGroupRef.current, treesGroupRef.current, contextGroupRef.current]) {
      if (!grp) continue;
      const oHits = rc.intersectObjects(grp.children, true);
      const oHit = oHits.find((h) => h.object.userData?.objectKind && h.object.userData?.objectId);
      if (oHit) {
        st.selectObject({
          kind: oHit.object.userData.objectKind,
          id: oHit.object.userData.objectId,
        });
        return;
      }
    }

    if (st.layers.hkCsdiLots && gisOverlaysGroupRef.current) {
      const lotHits = rc.intersectObjects(gisOverlaysGroupRef.current.children, true);
      const lotHit = lotHits.find((h) => h.object.userData?.hkLotId);
      if (lotHit) {
        const lotId = lotHit.object.userData.hkLotId as string;
        if (lotId !== 'lot-active') {
          st.adoptHkLotAsSite(lotId);
        }
        return;
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;

    if (toolMode === 'draw-detailed-building' && detailedStage2Ref.current) {
      const st2 = detailedStage2Ref.current;
      if (st2.startClientY === 0) st2.startClientY = e.clientY;
      const dy = st2.startClientY - e.clientY;
      const nextFloors = Math.max(1, Math.min(50, Math.round(6 + dy / 10)));
      if (nextFloors !== st2.floors || drawGroupRef.current?.children.length === 0) {
        st2.floors = nextFloors;
        renderStage2ExtrusionPreview(st2.footprint, nextFloors);
      }
      return;
    }

    if (
      (isPolygonTool(toolMode) ||
        toolMode === 'draw-tree-line' ||
        toolMode === 'draw-road' ||
        toolMode === 'draw-detailed-building') &&
      drawPolyPtsRef.current.length > 0
    ) {
      const pt = raycastGround(e);
      if (pt) renderDrawPreview(drawPolyPtsRef.current, pt);
      return;
    }

    if (toolMode === 'measure' && measurePtsRef.current.length === 1) {
      const pt = raycastGround(e);
      if (pt) renderMeasureTape(measurePtsRef.current[0], pt, false);
      return;
    }

    if (!drag) return;
    const st = useStudioStore.getState();

    if (drag.kind === 'push-pull') {
      const dy = drag.startClientY - e.clientY;
      const deltaFloors = Math.round(dy / 14);
      const newFloors = Math.max(1, Math.min(60, drag.startFloors + deltaFloors));
      const bld = st.getActiveScenario().buildings.find((b) => b.id === drag.buildingId);
      if (bld && bld.floors !== newFloors) {
        st.updateBuilding(drag.buildingId, { floors: newFloors }, false);
        const h = computeBuildingTotalHeight({ ...bld, floors: newFloors });
        setHudDragInfo(`${bld.name}: ${newFloors} floors (${h.toFixed(1)} m)`);
      }
    } else if (drag.kind === 'facade-edge') {
      const pt = raycastGround(e);
      if (!pt) return;
      const dx = pt[0] - drag.lastGroundPt[0];
      const dz = pt[1] - drag.lastGroundPt[1];
      const projected = dx * drag.outX + dz * drag.outZ;
      drag.accumM += projected;
      drag.lastGroundPt = pt;
      const step = snapEnabled ? Math.max(0.5, snapStepM) : 0.4;
      if (Math.abs(drag.accumM) >= step) {
        const applied = Math.round(drag.accumM / step) * step;
        drag.accumM -= applied;
        drag.totalDeltaM += applied;
        st.pushPullBuildingEdge(drag.buildingId, drag.edgeIndex, applied, !drag.recordedUndo);
        drag.recordedUndo = true;
        const bld = st.getActiveScenario().buildings.find((b) => b.id === drag.buildingId);
        const fpArea = bld ? Math.round(polygonArea(bld.footprint)) : 0;
        setHudDragInfo(
          `Wall Edge #${drag.edgeIndex + 1}: ${drag.totalDeltaM >= 0 ? '+' : ''}${drag.totalDeltaM.toFixed(1)}m · Footprint ${fpArea.toLocaleString()} m²`
        );
      }
    } else if (drag.kind === 'rotate-building') {
      const pt = raycastGround(e);
      if (!pt) return;
      const currAngle = (Math.atan2(pt[1] - drag.cz, pt[0] - drag.cx) * 180) / Math.PI;
      let delta = currAngle - drag.lastAngleDeg;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      const stepDeg = e.shiftKey ? 5 : 1;
      if (Math.abs(delta) >= stepDeg) {
        const applied = Math.round(delta / stepDeg) * stepDeg;
        drag.lastAngleDeg += applied;
        drag.totalDeg += applied;
        st.rotateBuildingBy(drag.buildingId, applied, !drag.recordedUndo);
        drag.recordedUndo = true;
        setHudDragInfo(`Rotating: ${drag.totalDeg >= 0 ? '+' : ''}${drag.totalDeg.toFixed(0)}°`);
      }
    } else if (drag.kind === 'edit-vertex') {
      const pt = raycastGround(e);
      if (!pt) return;
      st.updateBuildingVertex(drag.buildingId, drag.vertexIndex, pt, drag.isHole, false);
      const bld = st.getActiveScenario().buildings.find((b) => b.id === drag.buildingId);
      const ring = drag.isHole ? bld?.hole : bld?.footprint;
      if (ring && ring.length >= 3) {
        const n = ring.length;
        const prev = ring[(drag.vertexIndex - 1 + n) % n];
        const next = ring[(drag.vertexIndex + 1) % n];
        const lenPrev = Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
        const lenNext = Math.hypot(next[0] - pt[0], next[1] - pt[1]);
        setHudDragInfo(
          `V${drag.vertexIndex + 1} (${pt[0].toFixed(1)}m, ${pt[1].toFixed(1)}m) · Edges: ${lenPrev.toFixed(1)}m / ${lenNext.toFixed(1)}m`
        );
      }
    } else if (drag.kind === 'move-building') {
      const pt = raycastGround(e);
      if (!pt) return;
      const dx = pt[0] - drag.lastGroundPt[0];
      const dz = pt[1] - drag.lastGroundPt[1];
      if (Math.abs(dx) >= 0.25 || Math.abs(dz) >= 0.25) {
        const idsToMove =
          st.selectedBuildingIds.length > 1 && st.selectedBuildingIds.includes(drag.buildingId)
            ? st.selectedBuildingIds
            : [drag.buildingId];
        st.moveBuildings(idsToMove, dx, dz, !drag.recordedUndo);
        drag.recordedUndo = true;
        drag.lastGroundPt = pt;
        setHudDragInfo(
          idsToMove.length > 1
            ? `Moving ${idsToMove.length} buildings (${pt[0].toFixed(0)}m, ${pt[1].toFixed(0)}m)`
            : `Moving building (${pt[0].toFixed(0)}m, ${pt[1].toFixed(0)}m)`
        );
      }
    } else if (drag.kind === 'draw-rect') {
      const pt = raycastGround(e);
      if (!pt) return;
      drag.currentPt = pt;
      const [x1, z1] = drag.startPt;
      const [x2, z2] = pt;
      const rect: Point2D[] = [
        [x1, z1],
        [x2, z1],
        [x2, z2],
        [x1, z2],
      ];
      renderDrawPreview(rect);
      setHudDragInfo(
        `Footprint: ${Math.abs(x2 - x1).toFixed(0)}m × ${Math.abs(z2 - z1).toFixed(0)}m`
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishActiveDrag(e.currentTarget);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    finishActiveDrag(e.currentTarget);
  };

  const handleDoubleClick = () => {
    if (toolMode === 'draw-detailed-building' && !detailedStage2Ref.current) {
      if (drawPolyPtsRef.current.length >= 2) {
        const st = useStudioStore.getState();
        const fp = buildSpineFootprint(
          drawPolyPtsRef.current,
          st.detailedSpineWidthM,
          st.detailedSpineAlign
        );
        if (fp.length >= 3) {
          detailedStage2Ref.current = { footprint: fp, startClientY: 0, floors: 6 };
          setDetailedStage(2);
          renderStage2ExtrusionPreview(fp, 6);
        }
      }
      return;
    }

    if (
      ((toolMode === 'draw-tree-line' || toolMode === 'draw-road') &&
        drawPolyPtsRef.current.length >= 2) ||
      (isPolygonTool(toolMode) && drawPolyPtsRef.current.length >= 3)
    ) {
      commitDrawnShape(drawPolyPtsRef.current);
    }
  };

  const cursorClass =
    toolMode === 'select'
      ? 'cursor-grab active:cursor-grabbing'
      : toolMode === 'edit-vertices'
        ? 'cursor-pointer'
        : 'cursor-crosshair';

  const hasActiveHeatmapData =
    sun.showHeatmap &&
    ((sun.heatmapMetric === 'wind' &&
      Boolean(activeScenario.wind && activeScenario.wind.cells.length > 0)) ||
      (sun.heatmapMetric !== 'wind' &&
        Boolean(activeScenario.daylight && activeScenario.daylight.cells.length > 0)));

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
      className={`relative h-full w-full overflow-hidden select-none ${cursorClass}`}
    >
      {/* Floating 3D-to-2D Building Labels Overlay */}
      {layers.buildingLabels && (
        <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
          {labelAnchors.map((anchor) => (
            <div
              key={anchor.id}
              ref={(el) => {
                if (el) labelElemsRef.current.set(anchor.id, el);
                else labelElemsRef.current.delete(anchor.id);
              }}
              style={{ opacity: 0, willChange: 'transform' }}
              className={`absolute top-0 left-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-medium shadow-xs backdrop-blur-sm transition-opacity duration-75 ${
                anchor.isSelected
                  ? 'border-emerald-400 bg-emerald-950/90 text-emerald-50'
                  : anchor.exceedsHeight
                    ? 'border-rose-300 bg-rose-950/85 text-rose-50'
                    : 'border-slate-200/90 bg-white/88 text-slate-800'
              }`}
            >
              <span className="font-semibold">{anchor.name}</span>
              <span className="mx-1 opacity-50">·</span>
              <span className="font-mono-num">
                {anchor.floors}F · {anchor.totalHeightM.toFixed(0)}m
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Top-Left Floating Color Mode & Phase Display Switcher Pills */}
      <div className="pointer-events-auto absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-xl border border-slate-200/90 bg-white/92 p-1 shadow-sm backdrop-blur-md">
          {COLOR_MODE_OPTIONS.map((m) => (
            <button
              key={m.id}
              onClick={() => setColorMode(m.id)}
              className={`rounded-lg px-2 py-1 text-xs font-medium transition ${
                colorMode === m.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5 rounded-xl border border-slate-200/90 bg-white/92 p-1 shadow-sm backdrop-blur-md">
          {(
            [
              { id: 'all', label: 'All Phases' },
              { id: '1A', label: 'Ph 1A' },
              { id: '1A+1B', label: '1A+1B' },
              { id: 'phase1-wireframe', label: 'Ph 1 + Wire' },
            ] as const
          ).map((pm) => (
            <button
              key={pm.id}
              onClick={() => setPhaseDisplayMode(pm.id)}
              className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                phaseDisplayMode === pm.id
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {pm.label}
            </button>
          ))}
          <button
            onClick={() => setShowProceduralFacade(!showProceduralFacade)}
            className={`ml-0.5 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
              showProceduralFacade
                ? 'bg-rose-800 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title="Toggle procedural terracotta/glass facade skin & horizontal fins (Facade_Native.gh)"
          >
            Facade
          </button>
        </div>
      </div>

      {/* Top-Right Active Mode Badges (Section Cut / Ortho Plan) */}
      {(sectionCut.enabled || isOrthoPlan) && (
        <div className="pointer-events-none absolute top-3 right-3 z-10 flex items-center gap-1.5">
          {sectionCut.enabled && (
            <div className="rounded-lg border border-cyan-300 bg-cyan-950/90 px-2.5 py-1 font-mono-num text-[11px] font-semibold text-cyan-100 shadow-sm backdrop-blur">
              Section {sectionCut.axis.toUpperCase()} = {sectionCut.position.toFixed(0)}m
              {sectionCut.invert ? ' (Inv)' : ''}
            </div>
          )}
          {isOrthoPlan && (
            <div className="rounded-lg border border-slate-300 bg-slate-900/90 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-white shadow-sm backdrop-blur">
              ORTHO PLAN
            </div>
          )}
        </div>
      )}

      {/* Active Tool / Drag / Measure HUD Banner */}
      {(hudDragInfo || measureReadout || toolMode !== 'select') && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-emerald-200 bg-emerald-950/92 px-4 py-1.5 text-xs font-medium text-emerald-50 shadow-md backdrop-blur">
          {hudDragInfo ? (
            hudDragInfo
          ) : toolMode === 'measure' ? (
            measureReadout ? (
              <span className="font-mono-num">
                Distance: <strong>{measureReadout.distM.toFixed(2)} m</strong> · Bearing:{' '}
                <strong>
                  {measureReadout.bearingDeg.toFixed(1)}° {measureReadout.compass}
                </strong>
                {measureReadout.complete ? ' · Click again for new tape' : ''}
              </span>
            ) : (
              'Click two points on the site to measure horizontal distance & bearing'
            )
          ) : toolMode === 'rotate' ? (
            'Drag selected building or purple ring to rotate (hold Shift for 5° snap)'
          ) : toolMode === 'edit-vertices' ? (
            'Drag green corners to reshape · Click midpoints (+) to split edge · Alt/Right-click corner to delete'
          ) : toolMode === 'place-eye-camera' ? (
            'Click on the ground or terrace where you want to stand at eye-level (1.65m)'
          ) : toolMode === 'plant-single-tree' ? (
            'Click anywhere on the site to plant a single tree'
          ) : toolMode === 'draw-detailed-building' ? (
            detailedStage === 2
              ? `Move mouse up/down or type floors [${numBufferDisplay || '6'}] · Click or Enter to commit`
              : `Spine [${drawPolyCount} pts · ${detailedSpineWidthM}m${numBufferDisplay ? ` (typing ${numBufferDisplay})` : ''} · ${detailedSpineAlign}] — Type width, Arrow L/U/R align, P for polygon, Enter next`
          ) : toolMode === 'draw-road' ? (
            `Road centerline [${drawPolyCount} pts · ${roadToolWidthM}m wide${numBufferDisplay ? ` (typing ${numBufferDisplay})` : ''}] · Double-click or Enter to finish`
          ) : toolMode === 'draw-tree-line' ? (
            `Click polyline points for tree line (${drawPolyCount} pts) · Double-click or Enter to plant`
          ) : isPolygonTool(toolMode) ? (
            `Click vertices for ${toolMode.replace('draw-', '').replace('-', ' ')} (${drawPolyCount} pts) · L for spine · Double-click / Enter to finish`
          ) : toolMode === 'draw-rect' ? (
            'Click and drag on site to draw a building rectangle'
          ) : (
            `Click anywhere on the site to place a ${toolMode.replace('place-', '')} building`
          )}
        </div>
      )}

      {/* Bottom-Left Multi-Metric Heatmap Legend & Compass / Sun Telemetry */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-col gap-2">
        {hasActiveHeatmapData && sun.heatmapMetric === 'sun-hours' && activeScenario.daylight && (
          <div className="rounded-xl border border-slate-200/90 bg-white/92 px-3 py-2 text-[11px] shadow-sm backdrop-blur-md">
            <div className="mb-1 flex items-center justify-between gap-4 font-semibold text-slate-800">
              <span>Direct Sun Hours ({activeScenario.daylight.dateLabel})</span>
              <span className="font-mono-num text-emerald-700">
                Avg {activeScenario.daylight.avgCourtyardSunHours}h
              </span>
            </div>
            <div
              className="h-2.5 w-48 rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, #1e3a8a 0%, #0284c7 25%, #22c55e 55%, #f59e0b 80%, #fef08a 100%)',
              }}
            />
            <div className="mt-0.5 flex justify-between font-mono-num text-[10px] text-slate-500">
              <span>0h</span>
              <span>3h</span>
              <span>6h</span>
              <span>{activeScenario.daylight.maxSunHours}h+</span>
            </div>
          </div>
        )}

        {hasActiveHeatmapData && sun.heatmapMetric === 'svf' && activeScenario.daylight && (
          <div className="rounded-xl border border-slate-200/90 bg-white/92 px-3 py-2 text-[11px] shadow-sm backdrop-blur-md">
            <div className="mb-1 flex items-center justify-between gap-4 font-semibold text-slate-800">
              <span>Sky View Factor (SVF)</span>
              <span className="font-mono-num text-sky-700">
                Avg {Math.round(activeScenario.daylight.avgCourtyardSvf * 100)}%
              </span>
            </div>
            <div
              className="h-2.5 w-48 rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, #1e1b4b 0%, #1d4ed8 30%, #0ea5e9 65%, #bae6fd 100%)',
              }}
            />
            <div className="mt-0.5 flex justify-between font-mono-num text-[10px] text-slate-500">
              <span>0%</span>
              <span>33%</span>
              <span>66%</span>
              <span>100%</span>
            </div>
          </div>
        )}

        {hasActiveHeatmapData && sun.heatmapMetric === 'wind' && activeScenario.wind && (
          <div className="rounded-xl border border-slate-200/90 bg-white/92 px-3 py-2 text-[11px] shadow-sm backdrop-blur-md">
            <div className="mb-1 flex items-center justify-between gap-4 font-semibold text-slate-800">
              <span>AVA Wind VR ({activeScenario.wind.windLabel})</span>
              <span className="font-mono-num text-teal-700">
                Avg {activeScenario.wind.avgPedestrianVr.toFixed(2)} · FAR_θ{' '}
                {activeScenario.wind.frontalAreaRatio}
              </span>
            </div>
            <div
              className="h-2.5 w-48 rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, #4c1d95 0%, #7c3aed 30%, #0d9488 62%, #06b6d4 85%, #34d399 100%)',
              }}
            />
            <div className="mt-0.5 flex justify-between font-mono-num text-[10px] text-slate-500">
              <span>0.1 Stagnant</span>
              <span>0.65</span>
              <span>1.2 Breezy</span>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 rounded-xl border border-slate-200/90 bg-white/90 px-3 py-1.5 text-[11px] text-slate-600 shadow-sm backdrop-blur-md">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-900 text-[9px] text-white">
              N
            </span>
            <span>
              {site.center[1].toFixed(4)}°, {site.center[0].toFixed(4)}°
            </span>
          </div>
          <span className="text-slate-300">|</span>
          <span className="font-mono-num">
            Sun {Math.floor(sun.hour).toString().padStart(2, '0')}:
            {Math.round((sun.hour % 1) * 60)
              .toString()
              .padStart(2, '0')}{' '}
            · Alt {sunInfo.alt}°
          </span>
          <span className="text-slate-300">|</span>
          <span>
            {toolMode === 'edit-vertices'
              ? 'Drag handles to edit footprint'
              : toolMode === 'measure'
                ? 'Click 2 points to measure'
                : 'Drag roof cone to push/pull · Select + drag to move'}
          </span>
        </div>
      </div>

      {/* Floating Hektar Dark-Green Selection Action Bar */}
      {(selectedBuildingId || selectedObjectRef) && (
        <div className="pointer-events-auto absolute right-3 bottom-16 z-20 flex items-center gap-1 rounded-xl border border-emerald-800 bg-emerald-950/95 p-1 text-[11px] font-semibold text-white shadow-xl backdrop-blur-md">
          {selectedBuildingId && (
            <>
              <button
                onClick={() => setToolMode('select')}
                className={`flex items-center gap-1 rounded-lg px-2 py-1 transition ${
                  toolMode === 'select' ? 'bg-emerald-700' : 'hover:bg-emerald-900'
                }`}
                title="Select / Move (V)"
              >
                <Move className="h-3 w-3" /> Move
              </button>
              <button
                onClick={() => setToolMode('rotate')}
                className={`flex items-center gap-1 rounded-lg px-2 py-1 transition ${
                  toolMode === 'rotate' ? 'bg-emerald-700' : 'hover:bg-emerald-900'
                }`}
                title="Rotate (O)"
              >
                <RotateCw className="h-3 w-3" /> Rotate
              </button>
              <button
                onClick={() => {
                  const b = activeScenario.buildings.find((x) => x.id === selectedBuildingId);
                  if (!b || b.locked) return;
                  const nextBase = b.baseElevation >= 18 ? 0 : b.baseElevation + 3;
                  updateBuilding(b.id, { baseElevation: nextBase }, true);
                }}
                className="flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-emerald-900"
                title="Step podium/base elevation (+3m, wraps to 0m)"
              >
                <ArrowUpDown className="h-3 w-3" /> Elevate
              </button>
              <button
                onClick={() => duplicateBuilding(selectedBuildingId)}
                className="flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-emerald-900"
                title="Duplicate selected building"
              >
                <Copy className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            onClick={() => {
              selectBuilding(null);
              selectObject(null);
            }}
            className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-emerald-200 hover:bg-emerald-900 hover:text-white"
            title="Deselect (Esc)"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Eye-Level View Exit Banner */}
      {eyeLevelPose && (
        <button
          onClick={() => {
            setEyeLevelPose(null);
            triggerCamera('perspective');
          }}
          className="pointer-events-auto absolute top-14 right-3 z-20 flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-950/90 px-3 py-1.5 text-xs font-semibold text-amber-50 shadow-lg backdrop-blur hover:bg-amber-900"
        >
          <Eye className="h-3.5 w-3.5 text-amber-300" />
          <span>Exit Eye-Level View</span>
        </button>
      )}

      {/* Bottom-Right Floating View Bar (Hektar Parity: 3D/2D, Colour, View Options ..., North Compass) */}
      <div className="pointer-events-auto absolute right-3 bottom-3 z-20 flex flex-col items-end gap-2">
        {(colorMode === 'program' || colorMode === 'vdf' || colorMode === 'vsc' || colorMode === 'wind') && (
          <div className="pointer-events-none flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white/90 px-2.5 py-1 text-[10px] text-slate-600 shadow-xs backdrop-blur-md">
            {colorMode === 'program' && (
              <>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs border border-slate-300 bg-[#f4f1ea]" /> Res
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-[#f59e0b]" /> Com
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-[#60a5fa]" /> Off
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-[#2dd4bf]" /> Mix
                </span>
              </>
            )}
            {colorMode === 'vdf' && (
              <>
                <span className="font-semibold">VDF</span>
                <span className="text-rose-600">&lt;4%</span>
                <span className="text-amber-600">4–8%</span>
                <span className="text-emerald-600">≥8%</span>
              </>
            )}
            {colorMode === 'vsc' && (
              <>
                <span className="font-semibold">BRE VSC</span>
                <span className="text-slate-900">0%</span>
                <span className="text-blue-700">15%</span>
                <span className="text-sky-600">≥27%</span>
                <span className="text-sky-400">39%+</span>
              </>
            )}
            {colorMode === 'wind' && (
              <>
                <span className="font-semibold">Wind VR</span>
                <span className="text-violet-700">Low</span>
                <span className="text-teal-600">Mid</span>
                <span className="text-emerald-500">Breezy</span>
              </>
            )}
          </div>
        )}

        <div className="relative flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur-md">
          {viewPopover === 'color' && (
            <div className="absolute right-0 bottom-12 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
              <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase">
                Colour Buildings By
              </div>
              {COLOR_MODE_OPTIONS.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    setColorMode(m.id);
                    setViewPopover(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium ${
                    colorMode === m.id
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{m.label}</span>
                  {colorMode === m.id && <span className="text-[10px] font-bold">✓</span>}
                </button>
              ))}
            </div>
          )}

          {viewPopover === 'options' && (
            <div className="absolute right-0 bottom-12 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
              <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase">
                View Options
              </div>
              <button
                onClick={() => {
                  triggerCamera('fit');
                  setViewPopover(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Maximize2 className="h-3.5 w-3.5 text-slate-500" />
                <span>Fit to Scene</span>
              </button>
              <button
                onClick={() => {
                  const pts = activeScenario.buildings.flatMap((b) => b.footprint);
                  const persp = perspCamRef.current;
                  const ctrl = controlsRef.current;
                  if (pts.length >= 3 && persp && ctrl) {
                    const bb = polygonBounds(pts);
                    const r = Math.max(40, Math.hypot(bb.width, bb.depth) * 1.1);
                    ctrl.target.set(bb.cx, 10, bb.cz);
                    persp.position.set(bb.cx + r * 0.8, r * 0.65, bb.cz + r * 0.9);
                    ctrl.update();
                  }
                  setViewPopover(null);
                }}
                disabled={activeScenario.buildings.length === 0}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Maximize2 className="h-3.5 w-3.5 text-slate-400" />
                <span>Fit to Objects</span>
              </button>
              <button
                onClick={() => {
                  const selB = activeScenario.buildings.find((b) => b.id === selectedBuildingId);
                  const persp = perspCamRef.current;
                  const ctrl = controlsRef.current;
                  if (selB && persp && ctrl) {
                    const bb = polygonBounds(selB.footprint);
                    const r = Math.max(30, Math.hypot(bb.width, bb.depth) * 1.35);
                    ctrl.target.set(bb.cx, computeBuildingTotalHeight(selB) * 0.45, bb.cz);
                    persp.position.set(bb.cx + r, r * 0.85, bb.cz + r);
                    ctrl.update();
                  }
                  setViewPopover(null);
                }}
                disabled={!selectedBuildingId}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Maximize2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>Fit to Selection</span>
              </button>
              <button
                onClick={() => {
                  setToolMode('place-eye-camera');
                  setViewPopover(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Eye className="h-3.5 w-3.5 text-indigo-600" />
                <span>Eye-Level View (Click to Stand)</span>
              </button>
              <button
                onClick={() => {
                  setTurntablePlaying(!turntablePlaying);
                  setViewPopover(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {turntablePlaying ? (
                  <Square className="h-3.5 w-3.5 text-amber-600" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-indigo-600" />
                )}
                <span>{turntablePlaying ? 'Stop 3D Turntable' : 'Play 3D Turntable'}</span>
              </button>
              <button
                onClick={() => {
                  triggerCamera(isOrthoPlan ? 'perspective' : 'top');
                  setViewPopover(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <span>Perspective View</span>
                <span className="font-mono text-[10px] font-bold text-emerald-600">
                  {!isOrthoPlan ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                onClick={() => {
                  updateSun({ playing: !sun.playing });
                  setViewPopover(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {sun.playing ? (
                  <Square className="h-3.5 w-3.5 text-amber-600" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>{sun.playing ? 'Stop Sun Animation' : 'Play Sun Animation'}</span>
              </button>
              <button
                onClick={() => {
                  setActiveModal('shortcuts');
                  setViewPopover(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Keyboard className="h-3.5 w-3.5 text-slate-500" />
                <span>Keyboard Shortcuts</span>
              </button>
            </div>
          )}

          <button
            onClick={() => triggerCamera(isOrthoPlan ? 'perspective' : 'top')}
            className="rounded-lg px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
            title="Toggle 3D Perspective / 2D Ortho Plan"
          >
            {isOrthoPlan ? '2D' : '3D'}
          </button>
          <div className="h-4 w-px bg-slate-200" />
          <button
            onClick={() => setViewPopover(viewPopover === 'color' ? null : 'color')}
            className={`rounded-lg p-1.5 transition ${
              viewPopover === 'color'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
            title="Colour buildings by"
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setViewPopover(viewPopover === 'options' ? null : 'options')}
            className={`rounded-lg p-1.5 transition ${
              viewPopover === 'options'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
            title="View options"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => triggerCamera('perspective')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            title="Turn North Up (reset view)"
          >
            <Compass className="h-4 w-4 text-rose-600" />
          </button>
        </div>
      </div>
    </div>
  );
};
