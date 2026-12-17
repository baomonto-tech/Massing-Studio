import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type {
  BuildingUse,
  LngLat,
  Point2D,
  ProposedBuilding,
  Scenario,
  ScenarioKPIs,
  SiteDefinition,
  SiteSurface,
  TerrainPad,
} from '../types/studio';
import {
  ensureClosedRing,
  insetPolygon,
  localToLngLat,
  normalizeWinding,
  orientedBoundingBox,
  polygonAreaWithHole,
  polygonBounds,
  polygonCentroid,
  scalePolygon,
} from './geo';
import { computeBuildingTotalHeight, computeEffectiveFloors } from './kpi';
import { solveBuildingFloorplan } from './floorplanSolver';
export {
  buildArchitectural2DPlanDxfString,
  buildDxfString,
  exportArchitectural2DPlanDXF,
  exportToDXF,
} from './dxf';
export {
  buildA3CompetitionBoardPdfBytes,
  buildCompetitionPptxBytes,
  exportA3CompetitionBoardPdf,
  exportCompetitionPptx,
} from './pptxExport';
export {
  buildExcelWorkbookBytes,
  buildOnePagePdfBytes,
  exportOnePagePdfReport,
  exportToExcelXlsx,
} from './xlsxExport';

const USE_COLORS: Record<BuildingUse, number> = {
  residential: 0xf4f1ea, // warm architectural limestone / ivory
  commercial: 0xf59e0b,  // vibrant retail amber
  office: 0x60a5fa,      // crisp glass blue
  mixed: 0x2dd4bf,       // teal mixed-use
  civic: 0xa78bfa,       // violet civic
  parking: 0x94a3b8,     // concrete slate
};

const USE_HEX_CSS: Record<BuildingUse, string> = {
  residential: '#e8e2d5',
  commercial: '#f59e0b',
  office: '#60a5fa',
  mixed: '#2dd4bf',
  civic: '#a78bfa',
  parking: '#94a3b8',
};

const IFC_BASE64_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

interface BuildingMeshMeta {
  role: 'site' | 'proposed' | 'context';
  buildingName?: string;
  typology?: string;
  floors?: number;
  heightM?: number;
  gfaSqm?: number;
  use?: string;
  floorLabel?: string;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Dispose all Three.js geometries and materials recursively to prevent WebGL/heap leaks. */
export function disposeThreeGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineSegments
    ) {
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material?.dispose();
      }
    }
  });
}

function createExtrudedFloorMesh(
  fp: Point2D[],
  height: number,
  baseElev: number,
  colorHex: number,
  name: string,
  hole?: Point2D[],
  meta?: BuildingMeshMeta
): THREE.Mesh | null {
  if (fp.length < 3 || height <= 0.05) return null;
  const shape = new THREE.Shape();
  fp.forEach(([x, z], i) => {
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
  if (baseElev !== 0) geom.translate(0, baseElev, 0);

  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.72,
    metalness: 0.04,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = name;
  if (meta) mesh.userData = { ...meta };
  return mesh;
}

/** Build an OBB-aligned gabled roof prism matching the building's true oriented principal axis */
function createObbGabledRoofMesh(
  footprint: Point2D[],
  baseY: number,
  name: string,
  meta?: BuildingMeshMeta
): THREE.Mesh | null {
  if (footprint.length < 3) return null;
  const obb = orientedBoundingBox(footprint);
  const hw = obb.width / 2;
  const hd = obb.depth / 2;
  if (hw < 0.2 || hd < 0.2) return null;

  const roofH = Math.min(4.2, Math.min(obb.width, obb.depth) * 0.2);
  const cos = Math.cos(obb.angleRad);
  const sin = Math.sin(obb.angleRad);

  const toWorld = (u: number, y: number, v: number): [number, number, number] => [
    obb.cx + u * cos - v * sin,
    baseY + y,
    obb.cz + u * sin + v * cos,
  ];

  // Ridge runs along the principal (long) U axis at v = 0
  const p0 = toWorld(-hw, 0, -hd); // back-left eave
  const p1 = toWorld(hw, 0, -hd);  // back-right eave
  const p2 = toWorld(hw, 0, hd);   // front-right eave
  const p3 = toWorld(-hw, 0, hd);  // front-left eave
  const rL = toWorld(-hw, roofH, 0); // left ridge end
  const rR = toWorld(hw, roofH, 0);  // right ridge end

  const vertices = new Float32Array([
    // Back slope (-v)
    ...p0, ...rL, ...rR,
    ...p0, ...rR, ...p1,
    // Front slope (+v)
    ...p3, ...p2, ...rR,
    ...p3, ...rR, ...rL,
    // Left gable (-u)
    ...p0, ...p3, ...rL,
    // Right gable (+u)
    ...p1, ...rR, ...p2,
    // Underside cap
    ...p0, ...p1, ...p2,
    ...p0, ...p2, ...p3,
  ]);

  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  roofGeo.computeVertexNormals();

  const roofMat = new THREE.MeshStandardMaterial({ color: 0xb97a57, roughness: 0.82 });
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofMesh.name = name;
  if (meta) roofMesh.userData = { ...meta };
  return roofMesh;
}

/**
 * Unified floor-by-floor 3D geometry builder for OBJ, GLB, and Rhino 3DM exports.
 * Matches Viewport3D 1:1 (stepped top setbacks, ground vs upper use colors, OBB-aligned gabled roofs).
 * Callers MUST call `disposeThreeGroup(group)` in a `finally` block after export.
 */
function createExtrudedGroup(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  includeContext = true,
  surfaces: SiteSurface[] = [],
  terrainPads: TerrainPad[] = []
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'MassingStudioModel';

  // Site pad
  const siteMesh = createExtrudedFloorMesh(
    site.boundary,
    0.25,
    -0.25,
    0xd1fae5,
    'SiteBoundary',
    undefined,
    { role: 'site' }
  );
  if (siteMesh) root.add(siteMesh);

  // Proposed buildings (floor-by-floor)
  const proposedGroup = new THREE.Group();
  proposedGroup.name = 'ProposedBuildings';

  for (const b of buildings) {
    if (b.footprint.length < 3) continue;
    const bGroup = new THREE.Group();
    const safeName = b.name.replace(/\s+/g, '_');
    bGroup.name = safeName;

    const floors = Math.max(1, Math.round(b.floors));
    const totalH = computeBuildingTotalHeight(b);
    const fpArea = polygonAreaWithHole(b.footprint, b.hole);
    const gfaSqm = fpArea * computeEffectiveFloors(b);
    const useLabel =
      b.groundFloorUse === b.upperFloorsUse
        ? b.upperFloorsUse
        : `${b.groundFloorUse} / ${b.upperFloorsUse}`;

    let currY = b.baseElevation;
    for (let f = 0; f < floors; f++) {
      const fh = f === 0 ? b.groundFloorHeight : b.floorHeight;
      const isSteppedTop = b.roofStyle === 'stepped' && floors >= 5 && f >= floors - 2;
      const scaleFactor = isSteppedTop ? (f === floors - 1 ? 0.78 : 0.89) : 1;
      const fp = isSteppedTop ? scalePolygon(b.footprint, scaleFactor, scaleFactor) : b.footprint;
      const hole = !isSteppedTop ? b.hole : undefined;

      const floorUse = f === 0 ? b.groundFloorUse : b.upperFloorsUse;
      const colorHex = USE_COLORS[floorUse] ?? USE_COLORS.residential;

      const mesh = createExtrudedFloorMesh(
        fp,
        Math.max(0.2, fh - 0.04),
        currY,
        colorHex,
        `${safeName}_L${f + 1}`,
        hole,
        {
          role: 'proposed',
          buildingName: b.name,
          typology: b.typology,
          floors,
          heightM: totalH,
          gfaSqm,
          use: useLabel,
          floorLabel: `L${f + 1}`,
        }
      );
      if (mesh) bGroup.add(mesh);
      currY += fh;
    }

    // OBB-aligned gabled roof cap (when gabled & without courtyard hole)
    if (b.roofStyle === 'gabled' && !b.hole && b.footprint.length >= 3) {
      const roofMesh = createObbGabledRoofMesh(b.footprint, currY, `${safeName}_Roof`, {
        role: 'proposed',
        buildingName: b.name,
        typology: b.typology,
        floors,
        heightM: totalH,
        gfaSqm,
        use: useLabel,
        floorLabel: 'Roof',
      });
      if (roofMesh) bGroup.add(roofMesh);
    }

    proposedGroup.add(bGroup);
  }
  root.add(proposedGroup);

  // Context buildings, surfaces & terrain pads
  if (includeContext) {
    const ctxGroup = new THREE.Group();
    ctxGroup.name = 'ContextBuildings';
    site.contextBuildings.forEach((cb, i) => {
      const m = createExtrudedFloorMesh(
        cb.footprint,
        cb.height,
        0,
        0xdbe2ea,
        `Context_${i + 1}`,
        undefined,
        { role: 'context', buildingName: cb.name || `Context_${i + 1}`, heightM: cb.height }
      );
      if (m) ctxGroup.add(m);
    });
    surfaces.forEach((s, i) => {
      if (s.kind === 'generative-zone' || s.kind === 'statistics-zone') return;
      const color = s.kind === 'park' ? 0x86efac : s.kind === 'road' ? 0x64748b : 0xcbd5e1;
      const height = s.kind === 'parking' && (s.levels ?? 1) > 1 ? (s.levels ?? 1) * 3.0 : 0.35;
      const m = createExtrudedFloorMesh(
        s.polygon,
        height,
        0,
        color,
        `Surface_${s.kind}_${i + 1}`,
        undefined,
        { role: 'context', buildingName: s.name, heightM: height }
      );
      if (m) ctxGroup.add(m);
    });
    terrainPads.forEach((p, i) => {
      const m = createExtrudedFloorMesh(
        p.polygon,
        Math.max(0.4, Math.abs(p.targetElevationM)),
        Math.min(0, p.targetElevationM),
        0xd6d3d1,
        `TerrainPad_${i + 1}`,
        undefined,
        { role: 'context', buildingName: p.name, heightM: p.targetElevationM }
      );
      if (m) ctxGroup.add(m);
    });
    root.add(ctxGroup);
  }

  root.updateMatrixWorld(true);
  return root;
}

/** Pure builder for Wavefront OBJ (.obj) string */
export function buildOBJString(
  site: SiteDefinition,
  scenario: Scenario,
  includeContext = true
): string {
  const group = createExtrudedGroup(
    site,
    scenario.buildings,
    includeContext,
    scenario.surfaces ?? [],
    scenario.terrainPads ?? []
  );
  try {
    const exporter = new OBJExporter();
    return exporter.parse(group);
  } finally {
    disposeThreeGroup(group);
  }
}

/** 1. Export Wavefront OBJ (.obj) */
export function exportToOBJ(site: SiteDefinition, scenario: Scenario, includeContext = true): void {
  const objText = buildOBJString(site, scenario, includeContext);
  triggerDownload(
    new Blob([objText], { type: 'text/plain;charset=utf-8' }),
    `${slug(site.name)}-${slug(scenario.name)}.obj`
  );
}

/** 2. Export Binary glTF (.glb) */
export async function exportToGLB(
  site: SiteDefinition,
  scenario: Scenario,
  includeContext = true
): Promise<void> {
  const group = createExtrudedGroup(
    site,
    scenario.buildings,
    includeContext,
    scenario.surfaces ?? [],
    scenario.terrainPads ?? []
  );
  try {
    const exporter = new GLTFExporter();
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        group,
        (res) => {
          if (res instanceof ArrayBuffer) resolve(res);
          else resolve(new TextEncoder().encode(JSON.stringify(res)).buffer);
        },
        (err) => reject(err),
        { binary: true }
      );
    });
    triggerDownload(
      new Blob([buffer], { type: 'model/gltf-binary' }),
      `${slug(site.name)}-${slug(scenario.name)}.glb`
    );
  } finally {
    disposeThreeGroup(group);
  }
}

/** Pure builder for Rhino OpenNURBS (.3dm) binary archive via rhino3dm WASM */
export async function buildRhino3dmBytes(
  site: SiteDefinition,
  scenario: Scenario,
  includeContext = true
): Promise<Uint8Array> {
  const rhinoModule = await import('rhino3dm');
  const initRhino = rhinoModule.default;
  const rhino = await initRhino();

  const doc = new rhino.File3dm();
  doc.settings().modelUnitSystem = rhino.UnitSystem.Meters;

  // Create layers
  const layerSite = new rhino.Layer();
  layerSite.name = 'Site_Boundary';
  layerSite.color = { r: 16, g: 185, b: 129, a: 255 };
  const idxSite = doc.layers().add(layerSite);

  const layerSiteCurve = new rhino.Layer();
  layerSiteCurve.name = 'Site_Boundary_Curve';
  layerSiteCurve.color = { r: 5, g: 150, b: 105, a: 255 };
  const idxSiteCurve = doc.layers().add(layerSiteCurve);

  const layerProposed = new rhino.Layer();
  layerProposed.name = 'Proposed_Massing';
  layerProposed.color = { r: 37, g: 99, b: 235, a: 255 };
  const idxProp = doc.layers().add(layerProposed);

  const layerContext = new rhino.Layer();
  layerContext.name = 'Context_Buildings';
  layerContext.color = { r: 156, g: 163, b: 175, a: 255 };
  const idxCtx = doc.layers().add(layerContext);

  // Add closed Site Boundary curve (and Setback Envelope curve) on Site_Boundary_Curve layer
  if (site.boundary.length >= 3) {
    const boundaryPts3d = ensureClosedRing(site.boundary).map(([x, z]) => [x, -z, 0]);
    const curveAttrs = new rhino.ObjectAttributes();
    curveAttrs.layerIndex = idxSiteCurve;
    curveAttrs.name = 'Site_Boundary_Curve';
    curveAttrs.setUserString('SiteName', site.name);
    curveAttrs.setUserString('City', site.city);
    doc.objects().addPolyline(boundaryPts3d, curveAttrs);

    if (scenario.requirements.setbackM > 0.1) {
      const setbackPoly = insetPolygon(site.boundary, scenario.requirements.setbackM, site.center);
      if (setbackPoly.length >= 3) {
        const setbackPts3d = ensureClosedRing(setbackPoly).map(([x, z]) => [x, -z, 0]);
        const sbAttrs = new rhino.ObjectAttributes();
        sbAttrs.layerIndex = idxSiteCurve;
        sbAttrs.name = 'Setback_Envelope_Curve';
        sbAttrs.setUserString('SetbackM', String(scenario.requirements.setbackM));
        doc.objects().addPolyline(setbackPts3d, sbAttrs);
      }
    }
  }

  const group = createExtrudedGroup(
    site,
    scenario.buildings,
    includeContext,
    scenario.surfaces ?? [],
    scenario.terrainPads ?? []
  );
  const tmpVec = new THREE.Vector3();

  try {
    const addThreeMeshToRhino = (mesh: THREE.Mesh, layerIndex: number) => {
      const needsNonIndexed = Boolean(mesh.geometry.index);
      const geom = needsNonIndexed ? mesh.geometry.toNonIndexed() : mesh.geometry;
      try {
        const pos = geom.getAttribute('position');
        if (!pos) return;
        const rMesh = new rhino.Mesh();
        for (let i = 0; i < pos.count; i++) {
          tmpVec.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mesh.matrixWorld);
          // Rhino is Z-up, Three.js is Y-up -> map (x, -z, y)
          rMesh.vertices().add(tmpVec.x, -tmpVec.z, tmpVec.y);
        }
        for (let i = 0; i < pos.count; i += 3) {
          rMesh.faces().addTriFace(i, i + 1, i + 2);
        }
        rMesh.normals().computeNormals();
        rMesh.compact();

        const attrs = new rhino.ObjectAttributes();
        attrs.layerIndex = layerIndex;
        attrs.name = mesh.name;

        const meta = mesh.userData as BuildingMeshMeta | undefined;
        if (meta?.role === 'proposed') {
          if (meta.buildingName) attrs.setUserString('BuildingName', meta.buildingName);
          if (meta.typology) attrs.setUserString('Typology', meta.typology);
          if (meta.floors !== undefined) attrs.setUserString('Floors', String(meta.floors));
          if (meta.heightM !== undefined) attrs.setUserString('HeightM', meta.heightM.toFixed(2));
          if (meta.gfaSqm !== undefined) attrs.setUserString('GFA', String(Math.round(meta.gfaSqm)));
          if (meta.use) attrs.setUserString('Use', meta.use);
          if (meta.floorLabel) attrs.setUserString('FloorLevel', meta.floorLabel);
        }

        doc.objects().addMesh(rMesh, attrs);
      } finally {
        if (needsNonIndexed) geom.dispose();
      }
    };

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const meta = obj.userData as BuildingMeshMeta | undefined;
        const layerIdx =
          meta?.role === 'site'
            ? idxSite
            : meta?.role === 'context'
              ? idxCtx
              : idxProp;
        addThreeMeshToRhino(obj, layerIdx);
      }
    });

    return doc.toByteArray();
  } finally {
    disposeThreeGroup(group);
    (doc as unknown as { delete?: () => void }).delete?.();
  }
}

/** 3. Export Rhino OpenNURBS (.3dm) via rhino3dm WASM */
export async function exportToRhino3DM(
  site: SiteDefinition,
  scenario: Scenario,
  includeContext = true
): Promise<void> {
  const bytes = await buildRhino3dmBytes(site, scenario, includeContext);
  triggerDownload(
    new Blob([bytes.slice().buffer], { type: 'application/octet-stream' }),
    `${slug(site.name)}-${slug(scenario.name)}.3dm`
  );
}

/**
 * Generate a valid RFC-4122 v4 UUID compressed into a 22-character buildingSMART IFC-GUID.
 * First character is guaranteed strictly in '0', '1', '2', '3'.
 */
export function generateIfcGuid(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  // RFC-4122 Version 4 & Variant 1 bits
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  let out = '';
  // First 1 byte -> 2 chars (first char uses top 2 bits => 0..3)
  out += IFC_BASE64_CHARS[(bytes[0] >> 6) & 0x03];
  out += IFC_BASE64_CHARS[bytes[0] & 0x3f];

  // Remaining 15 bytes -> 5 groups of 3 bytes (24 bits) -> 4 chars each
  for (let i = 1; i < 16; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += IFC_BASE64_CHARS[(n >> 18) & 0x3f];
    out += IFC_BASE64_CHARS[(n >> 12) & 0x3f];
    out += IFC_BASE64_CHARS[(n >> 6) & 0x3f];
    out += IFC_BASE64_CHARS[n & 0x3f];
  }
  return out;
}

/** Convert decimal degrees to IFC4 IfcCompoundPlaneAngleMeasure DMS tuple (deg, min, sec, millionths) */
function toIfcDmsTuple(deg: number): string {
  const sign = deg < 0 ? -1 : 1;
  const abs = Math.abs(deg);
  let d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  let m = Math.floor(mFloat);
  const sFloat = (mFloat - m) * 60;
  let s = Math.floor(sFloat);
  let us = Math.round((sFloat - s) * 1_000_000);

  if (us >= 1_000_000) {
    us = 0;
    s += 1;
  }
  if (s >= 60) {
    s = 0;
    m += 1;
  }
  if (m >= 60) {
    m = 0;
    d += 1;
  }

  const sgn = (v: number) => (v === 0 ? 0 : sign * v);
  return `(${sgn(d)},${sgn(m)},${sgn(s)},${sgn(us)})`;
}

/**
 * Pure builder for ISO-10303-21 IFC4 STEP file (.ifc).
 * - Valid RFC-4122 IFC Base64 GUIDs (22 chars, first char in 0..3)
 * - Courtyard voids via IFCARBITRARYPROFILEDEFWITHVOIDS
 * - Stepped-roof floor scaling (0.89 / 0.78) matching Viewport3D 1:1
 * - Georeferenced IFCSITE RefLatitude & RefLongitude DMS tuples
 * - Pset_HK_MLPCompliance on IFCSITE & Pset_MassingStudio on each IFCBUILDING
 */
export function buildIFC4String(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): string {
  const lines: string[] = [];
  let nextId = 1;
  const add = (entity: string): number => {
    const id = nextId++;
    lines.push(`#${id}=${entity};`);
    return id;
  };

  const nowIso = new Date().toISOString().slice(0, 19);
  const ts = Math.floor(Date.now() / 1000);

  const person = add(`IFCPERSON($,'Architect','User',$,$,$,$,$)`);
  const org = add(`IFCORGANIZATION($,'Massing Studio','Local Clean-Room Feasibility Tool',$,$)`);
  const pAndO = add(`IFCPERSONANDORGANIZATION(#${person},#${org},$)`);
  const app = add(`IFCAPPLICATION(#${org},'2.0','Massing Studio','MassingStudio')`);
  const owner = add(`IFCOWNERHISTORY(#${pAndO},#${app},$,.ADDED.,$,$,$,${ts})`);

  const unitLen = add(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`);
  const unitArea = add(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`);
  const unitVol = add(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`);
  const unitAssign = add(`IFCUNITASSIGNMENT((#${unitLen},#${unitArea},#${unitVol}))`);

  const origin3D = add(`IFCCARTESIANPOINT((0.,0.,0.))`);
  const dirZ = add(`IFCDIRECTION((0.,0.,1.))`);
  const dirX = add(`IFCDIRECTION((1.,0.,0.))`);
  const worldPlacement = add(`IFCAXIS2PLACEMENT3D(#${origin3D},#${dirZ},#${dirX})`);
  const geomCtx = add(
    `IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldPlacement},$)`
  );
  const subCtx = add(
    `IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${geomCtx},$,.MODEL_VIEW.,$)`
  );

  const project = add(
    `IFCPROJECT('${generateIfcGuid()}',#${owner},'${escIfc(site.name)}','${escIfc(scenario.name)}',$,$,$,(#${geomCtx}),#${unitAssign})`
  );

  const sitePlace = add(`IFCLOCALPLACEMENT($,#${worldPlacement})`);
  const refLatDms = toIfcDmsTuple(site.center[1]);
  const refLngDms = toIfcDmsTuple(site.center[0]);
  const ifcSite = add(
    `IFCSITE('${generateIfcGuid()}',#${owner},'${escIfc(site.name)}','Site Area: ${Math.round(kpis.siteAreaSqm)} m2',$,#${sitePlace},$,'${escIfc(site.city)}',.ELEMENT.,${refLatDms},${refLngDms},0.,$,$)`
  );
  add(`IFCRELAGGREGATES('${generateIfcGuid()}',#${owner},$,$,#${project},(#${ifcSite}))`);

  // Attach comprehensive Pset_HK_MLPCompliance on IFCSITE
  const siteProps: number[] = [];
  const addSiteReal = (name: string, val: number, measure = 'IFCREAL') => {
    siteProps.push(
      add(`IFCPROPERTYSINGLEVALUE('${name}',$,${measure}(${Number.isFinite(val) ? val.toFixed(3) : '0.000'}),$)`)
    );
  };
  const addSiteInt = (name: string, val: number) => {
    siteProps.push(add(`IFCPROPERTYSINGLEVALUE('${name}',$,IFCINTEGER(${Math.round(val)}),$)`));
  };
  const addSiteLabel = (name: string, val: string) => {
    siteProps.push(add(`IFCPROPERTYSINGLEVALUE('${name}',$,IFCLABEL('${escIfc(val)}'),$)`));
  };
  const addSiteBool = (name: string, val: boolean) => {
    siteProps.push(add(`IFCPROPERTYSINGLEVALUE('${name}',$,IFCBOOLEAN(${val ? '.T.' : '.F.'}),$)`));
  };

  addSiteLabel('Jurisdiction', scenario.requirements.jurisdiction);
  addSiteLabel('SiteClass', scenario.requirements.siteClass);
  addSiteReal('SiteAreaSqm', kpis.siteAreaSqm, 'IFCAREAMEASURE');
  addSiteReal('TotalGfaSqm', kpis.totalGfaSqm, 'IFCAREAMEASURE');
  addSiteReal('TotalNfaSqm', kpis.totalNfaSqm, 'IFCAREAMEASURE');
  addSiteReal('FAR', kpis.far);
  addSiteReal('DomesticPR', kpis.domesticPr ?? 0);
  addSiteReal('NonDomesticPR', kpis.nonDomesticPr ?? 0);
  addSiteReal('PodiumSiteCoveragePct', kpis.podiumCoveragePct ?? kpis.siteCoveragePct);
  addSiteReal('TowerSiteCoveragePct', kpis.towerCoveragePct ?? kpis.siteCoveragePct);
  addSiteReal('CompositeUtilizationRatio', kpis.bprLimits?.compositeUtilizationRatio ?? 0);
  addSiteBool('SBDGPassed', Boolean(kpis.sbdg?.overallPassed ?? kpis.compliance?.sbdgOk));
  addSiteReal('GreeneryOverallPct', kpis.sbdg?.greenery?.overallPct ?? kpis.openSpacePct);
  addSiteReal('GreeneryPrimaryZonePct', kpis.sbdg?.greenery?.primaryZonePct ?? 0);
  addSiteInt('TotalUnits', kpis.totalUnits);
  addSiteInt('ComplianceScore', kpis.compliance?.score ?? 0);
  addSiteReal('RefLatitudeDeg', site.center[1]);
  addSiteReal('RefLongitudeDeg', site.center[0]);

  if (kpis.finance) {
    addSiteReal('TotalGdvMillions', kpis.finance.totalGdvM);
    addSiteReal('ResidualLandValueMillions', kpis.finance.residualLandValueM);
    addSiteReal('ProfitOnCostPct', kpis.finance.profitOnCostPct);
  }

  const sitePset = add(
    `IFCPROPERTYSET('${generateIfcGuid()}',#${owner},'Pset_HK_MLPCompliance',$,(${siteProps.map((id) => `#${id}`).join(',')}))`
  );
  add(`IFCRELDEFINESBYPROPERTIES('${generateIfcGuid()}',#${owner},$,$,(#${ifcSite}),#${sitePset})`);

  const makeIfcPolyline2D = (ring: Point2D[], ccwInIfcXY: boolean): number => {
    // IFC XY is (x, -z). Winding check in IFC XY:
    const xyPts = ring.map(([x, z]): Point2D => [x, -z]);
    const oriented = normalizeWinding(xyPts, ccwInIfcXY);
    const closed = ensureClosedRing(oriented);
    const ptIds = closed.map(([x, y]) =>
      add(`IFCCARTESIANPOINT((${x.toFixed(3)},${y.toFixed(3)}))`)
    );
    return add(`IFCPOLYLINE((${ptIds.map((id) => `#${id}`).join(',')}))`);
  };

  const buildingIds: number[] = [];

  for (const b of scenario.buildings) {
    if (b.footprint.length < 3) continue;
    const bPlace = add(`IFCLOCALPLACEMENT(#${sitePlace},#${worldPlacement})`);
    const bMetrics = kpis.buildingMetrics.find((m) => m.id === b.id);
    const floors = Math.max(1, Math.round(b.floors));
    const totalHeightM = bMetrics?.totalHeightM ?? computeBuildingTotalHeight(b);

    const ifcBld = add(
      `IFCBUILDING('${generateIfcGuid()}',#${owner},'${escIfc(b.name)}','Typology: ${b.typology} | GFA: ${Math.round(bMetrics?.gfaSqm ?? 0)} m2',$,#${bPlace},$,$,.ELEMENT.,$,$,$)`
    );
    buildingIds.push(ifcBld);

    // Attach Pset_MassingStudio on each IFCBUILDING
    const bProps: number[] = [
      add(
        `IFCPROPERTYSINGLEVALUE('GrossFloorArea',$,IFCAREAMEASURE(${(bMetrics?.gfaSqm ?? 0).toFixed(2)}),$)`
      ),
      add(
        `IFCPROPERTYSINGLEVALUE('NetFloorArea',$,IFCAREAMEASURE(${(bMetrics?.nfaSqm ?? 0).toFixed(2)}),$)`
      ),
      add(
        `IFCPROPERTYSINGLEVALUE('FootprintArea',$,IFCAREAMEASURE(${(bMetrics?.footprintSqm ?? polygonAreaWithHole(b.footprint, b.hole)).toFixed(2)}),$)`
      ),
      add(
        `IFCPROPERTYSINGLEVALUE('TotalHeightM',$,IFCLENGTHMEASURE(${totalHeightM.toFixed(2)}),$)`
      ),
      add(`IFCPROPERTYSINGLEVALUE('NumberOfStoreys',$,IFCINTEGER(${floors}),$)`),
      add(`IFCPROPERTYSINGLEVALUE('UnitCount',$,IFCINTEGER(${bMetrics?.unitCount ?? 0}),$)`),
      add(`IFCPROPERTYSINGLEVALUE('GroundFloorUse',$,IFCLABEL('${escIfc(b.groundFloorUse)}'),$)`),
      add(`IFCPROPERTYSINGLEVALUE('PrimaryUse',$,IFCLABEL('${escIfc(b.upperFloorsUse)}'),$)`),
      add(`IFCPROPERTYSINGLEVALUE('Typology',$,IFCLABEL('${escIfc(b.typology)}'),$)`),
      add(`IFCPROPERTYSINGLEVALUE('RoofStyle',$,IFCLABEL('${escIfc(b.roofStyle)}'),$)`),
      add(`IFCPROPERTYSINGLEVALUE('CoreRatio',$,IFCREAL(${b.coreRatio.toFixed(3)}),$)`),
    ];
    const pSet = add(
      `IFCPROPERTYSET('${generateIfcGuid()}',#${owner},'Pset_MassingStudio',$,(${bProps.map((id) => `#${id}`).join(',')}))`
    );
    add(`IFCRELDEFINESBYPROPERTIES('${generateIfcGuid()}',#${owner},$,$,(#${ifcBld}),#${pSet})`);

    // Create each floor storey with extruded solid + IFCSPACE apartments/cores
    const storeyIds: number[] = [];
    const floorplan = solveBuildingFloorplan(b, scenario.unitMix);
    let currentElev = b.baseElevation;

    for (let f = 0; f < floors; f++) {
      const fh = f === 0 ? b.groundFloorHeight : b.floorHeight;
      const isSteppedTop = b.roofStyle === 'stepped' && floors >= 5 && f >= floors - 2;
      const scaleFactor = isSteppedTop ? (f === floors - 1 ? 0.78 : 0.89) : 1;
      const fp = isSteppedTop ? scalePolygon(b.footprint, scaleFactor, scaleFactor) : b.footprint;
      const hole = !isSteppedTop && b.hole && b.hole.length >= 3 ? b.hole : undefined;

      const elevPt = add(`IFCCARTESIANPOINT((0.,0.,${currentElev.toFixed(3)}))`);
      const elevAxis = add(`IFCAXIS2PLACEMENT3D(#${elevPt},#${dirZ},#${dirX})`);
      const storeyPlace = add(`IFCLOCALPLACEMENT(#${bPlace},#${elevAxis})`);
      const storey = add(
        `IFCBUILDINGSTOREY('${generateIfcGuid()}',#${owner},'Level ${f + 1}','${f === 0 ? b.groundFloorUse : b.upperFloorsUse}',$,#${storeyPlace},$,$,.ELEMENT.,${currentElev.toFixed(3)})`
      );
      storeyIds.push(storey);

      const outerPoly = makeIfcPolyline2D(fp, true);
      let profile: number;
      if (hole) {
        const innerPoly = makeIfcPolyline2D(hole, false);
        profile = add(
          `IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,#${outerPoly},(#${innerPoly}))`
        );
      } else {
        profile = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#${outerPoly})`);
      }

      const solidPos = add(`IFCAXIS2PLACEMENT3D(#${origin3D},#${dirZ},#${dirX})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${profile},#${solidPos},#${dirZ},${fh.toFixed(3)})`);
      const shapeRep = add(`IFCSHAPEREPRESENTATION(#${subCtx},'Body','SweptSolid',(#${solid}))`);
      const prodShape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRep}))`);
      const elemPlace = add(`IFCLOCALPLACEMENT(#${storeyPlace},#${worldPlacement})`);
      const proxy = add(
        `IFCBUILDINGELEMENTPROXY('${generateIfcGuid()}',#${owner},'${escIfc(b.name)}_L${f + 1}',$,$,#${elemPlace},#${prodShape},$,.ELEMENT.)`
      );
      add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${generateIfcGuid()}',#${owner},$,$,(#${proxy}),#${storey})`);

      // Emit IFCSPACE apartment units & cores on typical non-stepped residential floors
      if (!isSteppedTop && f > 0 && (b.upperFloorsUse === 'residential' || b.upperFloorsUse === 'mixed')) {
        const spaceIds: number[] = [];
        for (const u of floorplan.unitsPerFloor) {
          const uPoly = makeIfcPolyline2D(u.polygon, true);
          const uProf = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#${uPoly})`);
          const uSolid = add(`IFCEXTRUDEDAREASOLID(#${uProf},#${solidPos},#${dirZ},${Math.max(2.4, fh - 0.3).toFixed(3)})`);
          const uRep = add(`IFCSHAPEREPRESENTATION(#${subCtx},'Body','SweptSolid',(#${uSolid}))`);
          const uShape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${uRep}))`);
          const uPlace = add(`IFCLOCALPLACEMENT(#${storeyPlace},#${worldPlacement})`);
          const sp = add(
            `IFCSPACE('${generateIfcGuid()}',#${owner},'${escIfc(u.name)}_L${f + 1}','${u.areaSqm} m2',$,#${uPlace},#${uShape},$,.ELEMENT.,.INTERNAL.,$)`
          );
          spaceIds.push(sp);
        }
        if (spaceIds.length > 0) {
          add(`IFCRELAGGREGATES('${generateIfcGuid()}',#${owner},$,$,#${storey},(${spaceIds.map((id) => `#${id}`).join(',')}))`);
        }
      }

      currentElev += fh;
    }

    if (storeyIds.length > 0) {
      add(
        `IFCRELAGGREGATES('${generateIfcGuid()}',#${owner},$,$,#${ifcBld},(${storeyIds.map((id) => `#${id}`).join(',')}))`
      );
    }
  }

  if (buildingIds.length > 0) {
    add(
      `IFCRELAGGREGATES('${generateIfcGuid()}',#${owner},$,$,#${ifcSite},(${buildingIds.map((id) => `#${id}`).join(',')}))`
    );
  }

  const header = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('${slug(site.name)}.ifc','${nowIso}',('Architect'),('Massing Studio'),'Massing Studio 2.0','Massing Studio','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
`;
  const footer = `\nENDSEC;\nEND-ISO-10303-21;\n`;
  return header + lines.join('\n') + footer;
}

/**
 * 4. Export valid ISO-10303-21 IFC4 STEP file (.ifc)
 * Imports cleanly into Revit, ArchiCAD, Rhino.Inside, BlenderBIM/Bonsai, and BIMvision.
 */
export function exportToIFC4(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): void {
  const ifcText = buildIFC4String(site, scenario, kpis);
  triggerDownload(
    new Blob([ifcText], { type: 'application/x-step;charset=utf-8' }),
    `${slug(site.name)}-${slug(scenario.name)}.ifc`
  );
}

/** Convert local ring to RFC 7946 oriented closed WGS84 [lng, lat] ring */
function toClosedWgs84Ring(pts: Point2D[], origin: LngLat, ccw: boolean): LngLat[] {
  const ll: LngLat[] = pts.map((p) => localToLngLat(p, origin));
  if (ll.length >= 3) {
    let area2 = 0;
    for (let i = 0; i < ll.length; i++) {
      const [x1, y1] = ll[i];
      const [x2, y2] = ll[(i + 1) % ll.length];
      area2 += x1 * y2 - x2 * y1;
    }
    if ((ccw && area2 < 0) || (!ccw && area2 > 0)) {
      ll.reverse();
    }
  }
  if (ll.length === 0) return [];
  const first = ll[0];
  const last = ll[ll.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) {
    ll.push([first[0], first[1]]);
  }
  return ll;
}

/** Pure builder for georeferenced WGS84 GeoJSON FeatureCollection */
export function buildGeoJSONObject(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const features: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

  // Site boundary feature
  if (site.boundary.length >= 3) {
    features.push({
      type: 'Feature',
      properties: {
        role: 'site',
        name: site.name,
        city: site.city,
        jurisdiction: scenario.requirements.jurisdiction,
        siteClass: scenario.requirements.siteClass,
        siteAreaSqm: Math.round(kpis.siteAreaSqm),
        far: Number(kpis.far.toFixed(2)),
        domesticPr: Number((kpis.domesticPr ?? 0).toFixed(2)),
        nonDomesticPr: Number((kpis.nonDomesticPr ?? 0).toFixed(2)),
        podiumCoveragePct: Number((kpis.podiumCoveragePct ?? kpis.siteCoveragePct).toFixed(1)),
        towerCoveragePct: Number((kpis.towerCoveragePct ?? kpis.siteCoveragePct).toFixed(1)),
        totalGfaSqm: Math.round(kpis.totalGfaSqm),
        totalNfaSqm: Math.round(kpis.totalNfaSqm),
        totalUnits: kpis.totalUnits,
        sbdgPassed: Boolean(kpis.sbdg?.overallPassed ?? kpis.compliance?.sbdgOk),
        complianceScore: kpis.compliance?.score ?? 0,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [toClosedWgs84Ring(site.boundary, site.center, true)],
      },
    });
  }

  // Setback envelope feature
  if (scenario.requirements.setbackM > 0.1 && site.boundary.length >= 3) {
    const sb = insetPolygon(site.boundary, scenario.requirements.setbackM, site.center);
    if (sb.length >= 3) {
      features.push({
        type: 'Feature',
        properties: {
          role: 'setback-envelope',
          setbackM: scenario.requirements.setbackM,
          buildableAreaSqm: Math.round(kpis.buildableAreaSqm),
        },
        geometry: {
          type: 'Polygon',
          coordinates: [toClosedWgs84Ring(sb, site.center, true)],
        },
      });
    }
  }

  // Proposed buildings
  for (const b of scenario.buildings) {
    if (b.footprint.length < 3) continue;
    const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
    const rings: LngLat[][] = [toClosedWgs84Ring(b.footprint, site.center, true)];
    if (b.hole && b.hole.length >= 3) {
      rings.push(toClosedWgs84Ring(b.hole, site.center, false));
    }
    features.push({
      type: 'Feature',
      properties: {
        role: 'proposed-building',
        id: b.id,
        name: b.name,
        typology: b.typology,
        roofStyle: b.roofStyle,
        floors: b.floors,
        heightM: Number(computeBuildingTotalHeight(b).toFixed(2)),
        baseElevationM: b.baseElevation,
        groundFloorUse: b.groundFloorUse,
        upperFloorsUse: b.upperFloorsUse,
        gfaSqm: Math.round(bm?.gfaSqm ?? 0),
        nfaSqm: Math.round(bm?.nfaSqm ?? 0),
        domesticGfaSqm: Math.round(bm?.domesticGfaSqm ?? 0),
        nonDomesticGfaSqm: Math.round(bm?.nonDomesticGfaSqm ?? 0),
        units: bm?.unitCount ?? 0,
      },
      geometry: {
        type: 'Polygon',
        coordinates: rings,
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

/** 5. Export georeferenced WGS84 GeoJSON (.geojson) */
export function exportToGeoJSON(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): void {
  const fc = buildGeoJSONObject(site, scenario, kpis);
  triggerDownload(
    new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' }),
    `${slug(site.name)}-${slug(scenario.name)}.geojson`
  );
}

/** Pure builder for Feasibility CSV (.csv) */
export function buildCSVString(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): string {
  const rows: string[][] = [
    ['Massing Studio MLP Feasibility Export'],
    [
      'Site',
      site.name,
      'City',
      site.city,
      'Scenario',
      scenario.name,
      'Jurisdiction',
      scenario.requirements.jurisdiction,
      'Site Class',
      scenario.requirements.siteClass,
    ],
    [
      'Site Area (m2)',
      String(Math.round(kpis.siteAreaSqm)),
      'Total GFA (m2)',
      String(Math.round(kpis.totalGfaSqm)),
      'Total NFA (m2)',
      String(Math.round(kpis.totalNfaSqm)),
      'Overall FAR',
      kpis.far.toFixed(2),
      'Domestic PR',
      (kpis.domesticPr ?? 0).toFixed(2),
      'Non-Domestic PR',
      (kpis.nonDomesticPr ?? 0).toFixed(2),
    ],
    [
      'Podium Coverage (%)',
      (kpis.podiumCoveragePct ?? kpis.siteCoveragePct).toFixed(1),
      'Tower Coverage (%)',
      (kpis.towerCoveragePct ?? kpis.siteCoveragePct).toFixed(1),
      'Ground Coverage (%)',
      kpis.siteCoveragePct.toFixed(1),
      'Open Space (%)',
      kpis.openSpacePct.toFixed(1),
      'Max Height (m)',
      kpis.maxBuildingHeightM.toFixed(1),
      'Total Units',
      String(kpis.totalUnits),
    ],
  ];

  if (kpis.sbdg) {
    rows.push([
      'SBDG Separation',
      kpis.sbdg.separationPassed ? 'PASS' : 'FAIL',
      'Greenery Primary (%)',
      kpis.sbdg.greenery.primaryZonePct.toFixed(1),
      'Greenery Overall (%)',
      kpis.sbdg.greenery.overallPct.toFixed(1),
      'APP-151 Capped Concessions (m2)',
      String(Math.round(kpis.sbdg.concessions.totalCappedSqm)),
      'Sky Garden Exempt (m2)',
      String(Math.round(kpis.sbdg.concessions.uncappedSkyGardenSqm)),
      'Compliance Score',
      `${kpis.compliance.score}/100`,
    ]);
  }

  if (kpis.finance) {
    const ccy = kpis.finance.currencySymbol;
    rows.push([
      `Total GDV (${ccy}M)`,
      kpis.finance.totalGdvM.toFixed(1),
      `Total Dev Cost (${ccy}M)`,
      kpis.finance.totalDevCostM.toFixed(1),
      `Net Profit (${ccy}M)`,
      kpis.finance.netProfitM.toFixed(1),
      'Profit on Cost (%)',
      kpis.finance.profitOnCostPct.toFixed(1),
      `Residual Land Value (${ccy}M)`,
      kpis.finance.residualLandValueM.toFixed(1),
      `AV (${ccy}/m2)`,
      String(Math.round(kpis.finance.accommodationValuePerSqm)),
    ]);
  }

  rows.push([]);
  rows.push([
    'Building',
    'Typology',
    'Roof Style',
    'Floors',
    'Base Elev (m)',
    'Total Height (m)',
    'Footprint (m2)',
    'GFA (m2)',
    'NFA (m2)',
    'Dom GFA (m2)',
    'Non-Dom GFA (m2)',
    'Res GFA (m2)',
    'Com GFA (m2)',
    'Office GFA (m2)',
    'Units',
    'Use',
  ]);

  for (const b of scenario.buildings) {
    const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
    rows.push([
      b.name,
      b.typology,
      b.roofStyle,
      String(b.floors),
      b.baseElevation.toFixed(1),
      (bm?.totalHeightM ?? computeBuildingTotalHeight(b)).toFixed(1),
      String(Math.round(bm?.footprintSqm ?? 0)),
      String(Math.round(bm?.gfaSqm ?? 0)),
      String(Math.round(bm?.nfaSqm ?? 0)),
      String(Math.round(bm?.domesticGfaSqm ?? 0)),
      String(Math.round(bm?.nonDomesticGfaSqm ?? 0)),
      String(Math.round(bm?.residentialGfaSqm ?? 0)),
      String(Math.round(bm?.commercialGfaSqm ?? 0)),
      String(Math.round(bm?.officeGfaSqm ?? 0)),
      String(bm?.unitCount ?? 0),
      `${b.groundFloorUse} / ${b.upperFloorsUse}`,
    ]);
  }

  rows.push([]);
  rows.push(['Unit Type', 'Rooms', 'Area (m2)', 'Target Share (%)', 'Assigned Units']);
  for (const tpl of scenario.unitMix) {
    rows.push([
      tpl.name,
      tpl.rooms,
      String(tpl.areaSqm),
      String(tpl.targetShare),
      String(kpis.unitBreakdown[tpl.id] ?? 0),
    ]);
  }

  return rows
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

/** 6. Export Feasibility CSV (.csv) */
export function exportToCSV(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): void {
  const csv = buildCSVString(site, scenario, kpis);
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    `${slug(site.name)}-${slug(scenario.name)}-kpi.csv`
  );
}

/** Build a crisp orthographic SVG Master Layout Plan with site, setback, podiums, towers, courtyards, labels, north arrow & scale bar */
function buildMasterLayoutPlanSVG(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): string {
  const svgW = 860;
  const svgH = 440;
  const padPx = 46;

  // Focus extents tightly on site boundary + proposed buildings
  const focusPts: Point2D[] = [...site.boundary];
  for (const b of scenario.buildings) focusPts.push(...b.footprint);
  const bnd = polygonBounds(focusPts.length >= 3 ? focusPts : [[-50, -40], [50, 40]]);
  const spanW = Math.max(20, bnd.width);
  const spanD = Math.max(20, bnd.depth);

  // Add 18% breathing room around site for context snippets & annotations
  const marginM = Math.max(spanW, spanD) * 0.16;
  const worldMinX = bnd.minX - marginM;
  const worldMaxX = bnd.maxX + marginM;
  const worldMinZ = bnd.minZ - marginM;
  const worldMaxZ = bnd.maxZ + marginM;

  const worldW = worldMaxX - worldMinX;
  const worldD = worldMaxZ - worldMinZ;
  const scale = Math.min((svgW - padPx * 2) / worldW, (svgH - padPx * 2 - 28) / worldD);

  const offsetX = (svgW - worldW * scale) / 2;
  const offsetY = (svgH - 28 - worldD * scale) / 2;

  const toSvg = ([x, z]: Point2D): [number, number] => [
    Number((offsetX + (x - worldMinX) * scale).toFixed(1)),
    Number((offsetY + (z - worldMinZ) * scale).toFixed(1)),
  ];

  const ringToPath = (pts: Point2D[]): string => {
    if (pts.length < 3) return '';
    return (
      pts
        .map((p, i) => {
          const [sx, sy] = toSvg(p);
          return `${i === 0 ? 'M' : 'L'}${sx},${sy}`;
        })
        .join(' ') + ' Z'
    );
  };

  // Context buildings clipped near viewport
  const ctxPaths = site.contextBuildings
    .filter((cb) => {
      if (cb.footprint.length < 3) return false;
      const c = polygonBounds(cb.footprint);
      return (
        c.maxX >= worldMinX - 20 &&
        c.minX <= worldMaxX + 20 &&
        c.maxZ >= worldMinZ - 20 &&
        c.minZ <= worldMaxZ + 20
      );
    })
    .map(
      (cb) =>
        `<path d="${ringToPath(cb.footprint)}" fill="#e2e8f0" stroke="#cbd5e1" stroke-width="1" />`
    )
    .join('\n      ');

  // Site boundary & setback envelope
  const sitePath =
    site.boundary.length >= 3
      ? `<path d="${ringToPath(site.boundary)}" fill="#ecfdf5" stroke="#059669" stroke-width="2.2" />`
      : '';

  let setbackPath = '';
  if (scenario.requirements.setbackM > 0.1 && site.boundary.length >= 3) {
    const sb = insetPolygon(site.boundary, scenario.requirements.setbackM, site.center);
    if (sb.length >= 3) {
      setbackPath = `<path d="${ringToPath(sb)}" fill="none" stroke="#0284c7" stroke-width="1.35" stroke-dasharray="6,4" />`;
    }
  }

  // Sort proposed buildings: lower baseElevation & podiums first, towers on top
  const sortedBuildings = [...scenario.buildings].sort((a, b) => {
    const aIsPod = a.typology === 'podium-tower' || (a.baseElevation < 0.5 && computeBuildingTotalHeight(a) <= 15.5);
    const bIsPod = b.typology === 'podium-tower' || (b.baseElevation < 0.5 && computeBuildingTotalHeight(b) <= 15.5);
    if (aIsPod !== bIsPod) return aIsPod ? -1 : 1;
    return a.baseElevation - b.baseElevation;
  });

  const buildingEls = sortedBuildings
    .map((b) => {
      if (b.footprint.length < 3) return '';
      const isPodium =
        b.typology === 'podium-tower' ||
        (b.baseElevation < 0.5 && computeBuildingTotalHeight(b) <= 15.5);
      const fill = USE_HEX_CSS[b.upperFloorsUse] ?? '#cbd5e1';
      const stroke = isPodium ? '#b45309' : '#1e293b';
      const strokeW = isPodium ? 1.4 : 1.7;
      const opacity = isPodium ? '0.78' : '0.93';

      let d = ringToPath(b.footprint);
      let holeOutline = '';
      if (b.hole && b.hole.length >= 3) {
        d += ' ' + ringToPath(b.hole);
        holeOutline = `<path d="${ringToPath(b.hole)}" fill="none" stroke="#db2777" stroke-width="1.1" stroke-dasharray="3,2" />`;
      }

      const [cx, cz] = polygonCentroid(b.footprint);
      const [lx, ly] = toSvg([cx, cz]);
      const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
      const hStr = `${(bm?.totalHeightM ?? computeBuildingTotalHeight(b)).toFixed(1)}m`;

      return `<g>
        <path d="${d}" fill="${fill}" fill-rule="evenodd" fill-opacity="${opacity}" stroke="${stroke}" stroke-width="${strokeW}" />
        ${holeOutline}
        <rect x="${(lx - 48).toFixed(1)}" y="${(ly - 13).toFixed(1)}" width="96" height="24" rx="4" fill="#ffffff" fill-opacity="0.88" stroke="#cbd5e1" stroke-width="0.7" />
        <text x="${lx}" y="${(ly - 2).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f172a">${escHtml(truncateLabel(b.name, 16))}</text>
        <text x="${lx}" y="${(ly + 8.5).toFixed(1)}" text-anchor="middle" font-size="8.2" fill="#475569">${b.floors}F · ${hStr}</text>
      </g>`;
    })
    .join('\n      ');

  // Dynamic metric scale bar (pick nice round length ~ 120px)
  const targetM = 115 / Math.max(0.01, scale);
  const niceSteps = [5, 10, 20, 25, 50, 100, 200];
  let scaleM = niceSteps[0];
  for (const s of niceSteps) {
    if (s <= targetM * 1.25) scaleM = s;
  }
  const scalePx = Number((scaleM * scale).toFixed(1));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" style="display:block;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
    <defs>
      <clipPath id="mlp-clip"><rect x="8" y="8" width="${svgW - 16}" height="${svgH - 36}" rx="4" /></clipPath>
    </defs>
    <g clip-path="url(#mlp-clip)">
      ${ctxPaths}
      ${sitePath}
      ${setbackPath}
      ${buildingEls}
    </g>
    <!-- North Arrow -->
    <g transform="translate(${svgW - 42}, 36)">
      <circle cx="0" cy="0" r="18" fill="#ffffff" fill-opacity="0.92" stroke="#94a3b8" stroke-width="1" />
      <polygon points="0,-13 5,4 0,0 -5,4" fill="#0f172a" />
      <text x="0" y="13" text-anchor="middle" font-size="8.5" font-weight="700" fill="#0f172a">N</text>
    </g>
    <!-- Scale Bar -->
    <g transform="translate(22, ${svgH - 42})">
      <rect x="-6" y="-12" width="${(scalePx + 36).toFixed(1)}" height="24" rx="4" fill="#ffffff" fill-opacity="0.9" stroke="#cbd5e1" stroke-width="0.8" />
      <line x1="0" y1="2" x2="${scalePx}" y2="2" stroke="#0f172a" stroke-width="2.2" />
      <line x1="0" y1="-3" x2="0" y2="6" stroke="#0f172a" stroke-width="1.5" />
      <line x1="${(scalePx / 2).toFixed(1)}" y1="-1" x2="${(scalePx / 2).toFixed(1)}" y2="5" stroke="#0f172a" stroke-width="1.2" />
      <line x1="${scalePx}" y1="-3" x2="${scalePx}" y2="6" stroke="#0f172a" stroke-width="1.5" />
      <text x="0" y="-4" font-size="8" fill="#334155">0</text>
      <text x="${scalePx}" y="-4" text-anchor="end" font-size="8.5" font-weight="700" fill="#0f172a">${scaleM} m</text>
    </g>
    <!-- Legend Strip -->
    <g transform="translate(14, ${svgH - 18})" font-size="9" fill="#334155">
      <rect x="0" y="-7" width="10" height="8" fill="#ecfdf5" stroke="#059669" stroke-width="1.5" />
      <text x="14" y="0">Site Boundary</text>
      <line x1="92" y1="-3" x2="108" y2="-3" stroke="#0284c7" stroke-width="1.5" stroke-dasharray="4,2" />
      <text x="113" y="0">Setback (${scenario.requirements.setbackM}m)</text>
      <rect x="192" y="-7" width="10" height="8" fill="#f59e0b" fill-opacity="0.8" stroke="#b45309" />
      <text x="206" y="0">Commercial / Podium</text>
      <rect x="314" y="-7" width="10" height="8" fill="#e8e2d5" stroke="#1e293b" />
      <text x="328" y="0">Residential Tower</text>
      <rect x="424" y="-7" width="10" height="8" fill="#60a5fa" stroke="#1e293b" />
      <text x="438" y="0">Office</text>
      <rect x="480" y="-7" width="10" height="8" fill="none" stroke="#db2777" stroke-dasharray="2,2" />
      <text x="494" y="0">Courtyard Void</text>
      <rect x="576" y="-7" width="10" height="8" fill="#e2e8f0" stroke="#cbd5e1" />
      <text x="590" y="0">Context</text>
    </g>
  </svg>`;
}

/**
 * Generate a Diagrammatic Unfolded Elevation SVG showing site formation datum (+mPD),
 * statutory height ceiling (+mPD), podium zone, and block silhouettes.
 */
export function buildDiagrammaticElevationSVG(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): string {
  const svgW = 760;
  const svgH = 220;
  const datum = site.siteFormationMpd ?? 0;
  const capMpd = scenario.requirements.maxHeightMpd ?? datum + scenario.requirements.maxHeightM;
  const maxTopMpd = Math.max(capMpd, datum + kpis.maxBuildingHeightM) + 12;
  const spanY = Math.max(40, maxTopMpd - datum);
  const padL = 56;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotH = svgH - padT - padB;
  const plotW = svgW - padL - padR;

  const toY = (mpd: number) => padT + plotH - ((mpd - datum) / spanY) * plotH;
  const capY = toY(capMpd);
  const groundY = toY(datum);

  const blds = [...scenario.buildings].sort((a, b) => polygonCentroid(a.footprint)[0] - polygonCentroid(b.footprint)[0]);
  const slotW = blds.length > 0 ? Math.min(72, (plotW - 20) / Math.max(1, blds.length) - 10) : 40;
  const stepX = blds.length > 0 ? (plotW - 20) / Math.max(1, blds.length) : plotW;

  const bars = blds
    .map((b, idx) => {
      const x = padL + 14 + idx * stepX;
      const baseMpd = datum + b.baseElevation;
      const topMpd = datum + computeBuildingTotalHeight(b);
      const yTop = toY(topMpd);
      const yBot = toY(baseMpd);
      const hPx = Math.max(4, yBot - yTop);
      const fill = USE_HEX_CSS[b.upperFloorsUse] ?? '#cbd5e1';
      return `<g>
        <rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${slotW.toFixed(1)}" height="${hPx.toFixed(1)}" fill="${fill}" fill-opacity="0.88" stroke="#1e293b" stroke-width="1.2" rx="2" />
        <text x="${(x + slotW / 2).toFixed(1)}" y="${(yTop - 4).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#0f172a">${topMpd.toFixed(1)}mPD</text>
        <text x="${(x + slotW / 2).toFixed(1)}" y="${(svgH - 18).toFixed(1)}" text-anchor="middle" font-size="8" font-weight="600" fill="#334155">${escHtml(truncateLabel(b.name, 11))}</text>
        <text x="${(x + slotW / 2).toFixed(1)}" y="${(svgH - 8).toFixed(1)}" text-anchor="middle" font-size="7.5" fill="#64748b">${b.floors}F (${escHtml(b.phase ?? '1A')})</text>
      </g>`;
    })
    .join('\n      ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" style="display:block;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
    <line x1="${padL}" y1="${groundY.toFixed(1)}" x2="${svgW - padR}" y2="${groundY.toFixed(1)}" stroke="#0f172a" stroke-width="1.8" />
    <text x="${padL - 6}" y="${(groundY + 3).toFixed(1)}" text-anchor="end" font-size="8.5" font-weight="700" fill="#0f172a">+${datum.toFixed(0)}mPD</text>
    <line x1="${padL}" y1="${capY.toFixed(1)}" x2="${svgW - padR}" y2="${capY.toFixed(1)}" stroke="#dc2626" stroke-width="1.4" stroke-dasharray="5,3" />
    <text x="${padL - 6}" y="${(capY + 3).toFixed(1)}" text-anchor="end" font-size="8.5" font-weight="700" fill="#dc2626">+${capMpd.toFixed(0)}mPD Cap</text>
    ${bars}
  </svg>`;
}

/**
 * Pure builder for Board-Ready MLP Feasibility Dossier HTML (.html -> Print to PDF).
 * Includes Orthographic SVG Master Layout Plan, Diagrammatic Elevation SVG, CDO Phasing & QS MOD Ledger,
 * Executive KPIs, B(P)R First Schedule & Composite PR, SBDG (APP-152) Separation/Greenery & APP-151 Concessions,
 * Daylight/AVA Wind, Financial Pro-Forma, Building Schedule, and Unit Mix table.
 */
export function buildFeasibilityReportHTML(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs,
  renderDataUrl?: string | null
): string {
  const mlpSvg = buildMasterLayoutPlanSVG(site, scenario, kpis);
  const elevSvg = buildDiagrammaticElevationSVG(site, scenario, kpis);
  const req = scenario.requirements;
  const bpr = kpis.bprLimits;
  const sbdg = kpis.sbdg;
  const fin = kpis.finance;
  const phasing = kpis.phasing;
  const dl = scenario.daylight;
  const wind = scenario.wind;
  const ccy = fin?.currencySymbol ?? scenario.financialAssumptions?.currencySymbol ?? 'HK$';

  const badge = (ok: boolean, passText = 'PASS', failText = 'REVIEW') =>
    `<span class="badge ${ok ? 'badge-ok' : 'badge-warn'}">${ok ? passText : failText}</span>`;

  const totalAssignedUnits = Math.max(
    1,
    scenario.unitMix.reduce((acc, u) => acc + (kpis.unitBreakdown[u.id] ?? 0), 0)
  );

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MLP Feasibility Dossier — ${escHtml(site.name)} (${escHtml(scenario.name)})</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 28px auto; max-width: 1020px; padding: 0 24px 48px; background: #ffffff; line-height: 1.45; }
    h1 { margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    h2 { margin: 28px 0 10px; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: #1e293b; border-bottom: 2px solid #e2e8f0; padding-bottom: 5px; }
    h3 { margin: 14px 0 6px; font-size: 12.5px; font-weight: 700; color: #334155; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 14px; }
    .sub { color: #64748b; font-size: 12px; margin-top: 4px; }
    .meta-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .pill { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }
    .pill-score { background: #ecfdf5; color: #047857; border-color: #6ee7b7; }
    .hero { width: 100%; max-height: 360px; object-fit: cover; border-radius: 8px; border: 1px solid #cbd5e1; margin: 14px 0; }
    .plan-box { margin: 16px 0; }
    .plan-caption { font-size: 11px; color: #64748b; margin-top: 5px; display: flex; justify-content: space-between; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 16px 0; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; margin: 12px 0; }
    .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 11px 13px; background: #f8fafc; }
    .label { font-size: 10.5px; text-transform: uppercase; color: #64748b; letter-spacing: .04em; font-weight: 600; }
    .val { font-size: 19px; font-weight: 800; margin-top: 3px; color: #0f172a; }
    .subval { font-size: 11px; color: #64748b; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0 20px; font-size: 12px; }
    th, td { text-align: left; padding: 7px 9px; border-bottom: 1px solid #e2e8f0; }
    th { background: #f1f5f9; font-weight: 700; color: #334155; font-size: 11px; text-transform: uppercase; letter-spacing: .03em; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    .badge { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 10.5px; font-weight: 700; }
    .badge-ok { background: #d1fae5; color: #065f46; }
    .badge-warn { background: #fee2e2; color: #991b1b; }
    .muted { color: #64748b; font-size: 12px; }
    @media print {
      body { margin: 0; max-width: none; padding: 12px; }
      .no-print { display: none; }
      h2 { page-break-after: avoid; }
      table, .plan-box, .grid-2 { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escHtml(site.name)} — ${escHtml(scenario.name)}</h1>
      <div class="sub">${escHtml(site.city)} (${site.center[1].toFixed(4)}°N, ${site.center[0].toFixed(4)}°E) · Master Layout Plan (MLP) Feasibility Dossier · Generated ${new Date().toLocaleString()}</div>
      <div class="meta-pills">
        <span class="pill">Jurisdiction: ${escHtml(req.jurisdiction.toUpperCase())}</span>
        <span class="pill">Site Class ${escHtml(req.siteClass)}</span>
        <span class="pill">Setback ${req.setbackM}m</span>
        <span class="pill pill-score">Compliance Score: ${kpis.compliance.score}/100</span>
      </div>
    </div>
    <button class="no-print" onclick="window.print()" style="padding:8px 14px;border-radius:6px;border:1px solid #0f172a;background:#0f172a;color:#fff;font-weight:600;font-size:12px;cursor:pointer;">Print / Save PDF</button>
  </div>

  ${renderDataUrl ? `<img class="hero" src="${renderDataUrl}" alt="3D Massing Render" />` : ''}

  <h2>1. Orthographic Master Layout Plan &amp; Diagrammatic Elevation</h2>
  <div class="plan-box">
    ${mlpSvg}
    <div class="plan-caption">
      <span>Auto-generated scaled orthographic plan · North up (−Z) · Courtyard voids shown with dashed magenta outline</span>
      <span>Site Area: ${Math.round(kpis.siteAreaSqm).toLocaleString()} m² · Buildable Envelope: ${Math.round(kpis.buildableAreaSqm).toLocaleString()} m²</span>
    </div>
  </div>
  <div class="plan-box">
    ${elevSvg}
    <div class="plan-caption">
      <span>Diagrammatic unfolded massing profile · Formation Datum +${(site.siteFormationMpd ?? 0).toFixed(1)} mPD to Max Cap +${(req.maxHeightMpd ?? req.maxHeightM).toFixed(1)} mPD</span>
    </div>
  </div>

  ${
    phasing
      ? `<h2>1B. CDO Phasing PR Ledger, CFA &amp; Institutional QS MOD Escalation</h2>
  <div class="grid-2">
    <table>
      <thead><tr><th>Phase</th><th class="num">PR</th><th class="num">GFA (m²)</th><th class="num">CFA (m²)</th><th class="num">NOFA (m²)</th></tr></thead>
      <tbody>
        ${phasing.rows
          .map(
            (r) =>
              `<tr><td>${escHtml(r.label)}</td><td class="num">${r.plotRatio.toFixed(2)}</td><td class="num">${Math.round(r.gfaSqm).toLocaleString()}</td><td class="num">${Math.round(r.cfaSqm).toLocaleString()}</td><td class="num">${Math.round(r.nofaSqm).toLocaleString()}</td></tr>`
          )
          .join('')}
        <tr><td><strong>Remaining Balance</strong></td><td class="num"><strong>${phasing.remainingPr.toFixed(2)}</strong></td><td class="num" colspan="3">${Math.round(phasing.remainingGfaSqm).toLocaleString()} m² GFA remaining</td></tr>
      </tbody>
    </table>
    <table>
      <thead><tr><th>QS Cost &amp; QA Check</th><th class="num">Estimate</th></tr></thead>
      <tbody>
        <tr><td>Phase 1A Constant Cost (Q3 Base)</td><td class="num">${escHtml(ccy)}${phasing.qsCost.phase1aConstantM.toFixed(1)}M ($${phasing.qsCost.phase1aUnitRatePerCfa.toLocaleString()}/m² CFA)</td></tr>
        <tr><td>Phase 1A MOD Escalation (3.0% / 3.5% / 4.0%)</td><td class="num">${phasing.qsCost.phase1aMod30M.toFixed(0)}M / <strong>${phasing.qsCost.phase1aMod35M.toFixed(0)}M</strong> / ${phasing.qsCost.phase1aMod40M.toFixed(0)}M</td></tr>
        <tr><td>Cumulative Phase 1A+1B (3.5% MOD)</td><td class="num">${escHtml(ccy)}${phasing.qsCost.cumulative1abMod35M.toFixed(1)}M</td></tr>
        <tr><td>Accommodation Share vs Cap</td><td class="num">${phasing.accommodationSharePct.toFixed(1)}% (Cap ≤ ${phasing.maxAccommodationPct}%) ${badge(phasing.accommodationCapOk)}</td></tr>
      </tbody>
    </table>
  </div>`
      : ''
  }

  <h2>2. Executive Feasibility KPIs</h2>
  <div class="grid">
    <div class="card">
      <div class="label">Site Area</div>
      <div class="val">${Math.round(kpis.siteAreaSqm).toLocaleString()} m²</div>
      <div class="subval">Buildable: ${Math.round(kpis.buildableAreaSqm).toLocaleString()} m²</div>
    </div>
    <div class="card">
      <div class="label">Total GFA / NFA</div>
      <div class="val">${Math.round(kpis.totalGfaSqm).toLocaleString()} m²</div>
      <div class="subval">NFA: ${Math.round(kpis.totalNfaSqm).toLocaleString()} m² (${((kpis.totalNfaSqm / Math.max(1, kpis.totalGfaSqm)) * 100).toFixed(0)}% eff.)</div>
    </div>
    <div class="card">
      <div class="label">Overall Plot Ratio (FAR)</div>
      <div class="val">${kpis.far.toFixed(2)}</div>
      <div class="subval">Dom ${(kpis.domesticPr ?? 0).toFixed(2)} · Non-Dom ${(kpis.nonDomesticPr ?? 0).toFixed(2)}</div>
    </div>
    <div class="card">
      <div class="label">Total Residential Units</div>
      <div class="val">${kpis.totalUnits.toLocaleString()}</div>
      <div class="subval">Est. ${kpis.estimatedResidents.toLocaleString()} residents · ${kpis.requiredParking} carparks</div>
    </div>
    <div class="card">
      <div class="label">Site Coverage (Podium / Tower)</div>
      <div class="val">${(kpis.podiumCoveragePct ?? kpis.siteCoveragePct).toFixed(1)}% / ${(kpis.towerCoveragePct ?? kpis.siteCoveragePct).toFixed(1)}%</div>
      <div class="subval">Ground Unioned SC: ${kpis.siteCoveragePct.toFixed(1)}%</div>
    </div>
    <div class="card">
      <div class="label">Greenery / Open Space</div>
      <div class="val">${(sbdg?.greenery?.overallPct ?? kpis.openSpacePct).toFixed(1)}%</div>
      <div class="subval">Primary ≤15m: ${(sbdg?.greenery?.primaryZonePct ?? 0).toFixed(1)}% · At-Grade Open: ${kpis.openSpacePct.toFixed(1)}%</div>
    </div>
    <div class="card">
      <div class="label">Max Building Height</div>
      <div class="val">${kpis.maxBuildingHeightM.toFixed(1)} m</div>
      <div class="subval">Limit: ≤ ${req.maxHeightM} m (${bpr?.heightBandLabel ?? 'Standard'})</div>
    </div>
    <div class="card">
      <div class="label">Residual Land Value (RLV)</div>
      <div class="val">${fin ? `${escHtml(ccy)}${fin.residualLandValueM.toFixed(1)}M` : 'N/A'}</div>
      <div class="subval">${fin ? `PoC: ${fin.profitOnCostPct.toFixed(1)}% · GDV ${escHtml(ccy)}${fin.totalGdvM.toFixed(0)}M` : 'No financial model'}</div>
    </div>
  </div>

  <h2>3. Statutory B(P)R First Schedule &amp; Composite Plot Ratio Compliance</h2>
  <table>
    <thead>
      <tr><th>Statutory Check</th><th class="num">Actual</th><th class="num">Statutory / Target Limit</th><th>Status</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>Max Building Height (Band: ${escHtml(bpr?.heightBandLabel ?? '—')}, Class ${escHtml(req.siteClass)})</td>
        <td class="num">${kpis.maxBuildingHeightM.toFixed(1)} m</td>
        <td class="num">≤ ${req.maxHeightM.toFixed(1)} m</td>
        <td>${badge(kpis.compliance.heightOk, 'PASS', 'EXCEEDED')}</td>
      </tr>
      <tr>
        <td>Overall Plot Ratio (FAR)</td>
        <td class="num">${kpis.far.toFixed(2)}</td>
        <td class="num">Target ${req.targetFar.toFixed(2)} / Max ${req.maxFar.toFixed(2)}</td>
        <td>${badge(kpis.compliance.farOk)}</td>
      </tr>
      <tr>
        <td>B(P)R Composite Domestic Plot Ratio (Non-Dom PR ${(kpis.nonDomesticPr ?? 0).toFixed(2)} / ${bpr?.maxNonDomPr.toFixed(1) ?? '15.0'})</td>
        <td class="num">${(kpis.domesticPr ?? 0).toFixed(2)} (Util ${((bpr?.compositeUtilizationRatio ?? 0) * 100).toFixed(0)}%)</td>
        <td class="num">≤ ${bpr?.compositePermissibleDomPr.toFixed(2) ?? req.maxFar.toFixed(2)} (Max Dom ${bpr?.maxDomPr.toFixed(1) ?? '—'})</td>
        <td>${badge(kpis.compliance.compositePrOk)}</td>
      </tr>
      <tr>
        <td>Podium Site Coverage (≤ 15m Tier)</td>
        <td class="num">${(kpis.podiumCoveragePct ?? kpis.siteCoveragePct).toFixed(1)}%</td>
        <td class="num">≤ ${req.maxPodiumCoveragePct}% (B(P)R Non-Dom ${bpr?.maxNonDomScPct ?? 100}%)</td>
        <td>${badge(kpis.compliance.coverageOk, 'PASS', 'EXCEEDED')}</td>
      </tr>
      <tr>
        <td>Tower Site Coverage (&gt; 15m Domestic Tier)</td>
        <td class="num">${(kpis.towerCoveragePct ?? kpis.siteCoveragePct).toFixed(1)}%</td>
        <td class="num">≤ ${req.maxTowerCoveragePct}% (B(P)R Dom ${bpr?.maxDomScPct ?? req.maxTowerCoveragePct}%)</td>
        <td>${badge(kpis.compliance.towerCoverageOk, 'PASS', 'EXCEEDED')}</td>
      </tr>
      <tr>
        <td>Setback Envelope &amp; Massing Clearance</td>
        <td class="num">${kpis.setbackEncroachmentCount ?? 0} encroachments · ${kpis.overlapCount ?? 0} overlaps</td>
        <td class="num">0 encroachments / 0 overlaps</td>
        <td>${badge(kpis.compliance.setbackOk)}</td>
      </tr>
      <tr>
        <td>SBDG (PNAP APP-152) Overall Sustainable Design</td>
        <td class="num">Min Gap: ${sbdg?.minInterBuildingGapM !== null && sbdg?.minInterBuildingGapM !== undefined ? `${sbdg.minInterBuildingGapM.toFixed(1)} m` : 'Single block'}</td>
        <td class="num">Separation + Greenery + EVA ≥ 6m</td>
        <td>${badge(kpis.compliance.sbdgOk)}</td>
      </tr>
    </tbody>
  </table>

  ${
    sbdg
      ? `<h2>4. SBDG (PNAP APP-152) Building Separation, Greenery &amp; APP-151 GFA Concessions</h2>
  <p class="muted"><strong>Trigger Status:</strong> ${sbdg.triggered ? 'Triggered' : 'Exempt / Below Threshold'} — ${escHtml(sbdg.triggerReason)} · Max Continuous Facade L<sub>p</sub>: ${sbdg.maxContinuousFacadeM.toFixed(1)} m · EVA Clearance (≥ 6.0m): ${sbdg.evaClearancePassed ? 'PASS' : 'REVIEW'}</p>
  <div class="grid-2">
    <div>
      <h3>Building Separation Permeability Zones (APP-152)</h3>
      <table>
        <thead>
          <tr><th>Zone</th><th>Height</th><th class="num">L<sub>p</sub></th><th class="num">Plane 1 / 2</th><th>Status</th></tr>
        </thead>
        <tbody>
          ${sbdg.zones
            .map(
              (z) =>
                `<tr><td>${escHtml(z.label)}</td><td>${escHtml(z.heightRange)}</td><td class="num">${z.continuousLengthM.toFixed(1)} m</td><td class="num">${z.plane1PermeabilityPct.toFixed(1)}% / ${z.plane2PermeabilityPct.toFixed(1)}% (req ${z.requiredPlane1Pct}%)</td><td>${badge(z.passed)}</td></tr>`
            )
            .join('')}
        </tbody>
      </table>
      <h3>Site Coverage of Greenery &amp; HKPSG Standards</h3>
      <table>
        <tbody>
          <tr><td>Primary Zone Greenery (≤ 15m)</td><td class="num">${sbdg.greenery.primaryZonePct.toFixed(1)}% (req ≥ ${sbdg.greenery.requiredPrimaryPct}%)</td><td>${badge(sbdg.greenery.primaryZonePct >= sbdg.greenery.requiredPrimaryPct - 0.1)}</td></tr>
          <tr><td>Overall Site Greenery (${Math.round(sbdg.greenery.totalGreenSqm).toLocaleString()} m²)</td><td class="num">${sbdg.greenery.overallPct.toFixed(1)}% (req ≥ ${sbdg.greenery.requiredOverallPct}%)</td><td>${badge(sbdg.greenery.passed)}</td></tr>
          <tr><td>HKPSG Private Open Space</td><td class="num">${Math.round(sbdg.hkpsg.providedOpenSpaceSqm).toLocaleString()} / ${Math.round(sbdg.hkpsg.requiredPrivateOpenSpaceSqm).toLocaleString()} m²</td><td>${badge(sbdg.hkpsg.openSpacePassed)}</td></tr>
          <tr><td>HKPSG Parking / Loading / Moto</td><td class="num">${sbdg.hkpsg.hkpsgParkingRequired} cars · ${sbdg.hkpsg.loadingBaysRequired} loading · ${sbdg.hkpsg.motorcycleSpacesRequired} moto</td><td><span class="pill">${req.nearMtr500m ? '≤500m MTR (R2=0.75)' : '>500m MTR (R2=1.0)'}</span></td></tr>
        </tbody>
      </table>
    </div>
    <div>
      <h3>APP-151 10% GFA Concession Cap Pool</h3>
      <table>
        <thead>
          <tr><th>Concession Item</th><th class="num">Exempt Area</th></tr>
        </thead>
        <tbody>
          <tr><td>SBDG Pre-requisite Eligibility</td><td class="num">${badge(sbdg.concessions.eligible, 'ELIGIBLE', 'NOT ELIGIBLE')}</td></tr>
          <tr><td>10% Accountable GFA Cap Ceiling</td><td class="num">${Math.round(sbdg.concessions.capSqm).toLocaleString()} m²</td></tr>
          <tr><td>Balconies (Exempt Portion)</td><td class="num">${Math.round(sbdg.concessions.balconyExemptSqm).toLocaleString()} m²</td></tr>
          <tr><td>Utility Platforms</td><td class="num">${Math.round(sbdg.concessions.utilityPlatformExemptSqm).toLocaleString()} m²</td></tr>
          <tr><td>Resident Clubhouse</td><td class="num">${Math.round(sbdg.concessions.clubhouseExemptSqm).toLocaleString()} m²</td></tr>
          <tr><td>Precast / Non-Structural Prefab Walls</td><td class="num">${Math.round(sbdg.concessions.precastWallExemptSqm).toLocaleString()} m²</td></tr>
          <tr><td><strong>Total Capped Concessions Used</strong></td><td class="num"><strong>${Math.round(sbdg.concessions.totalCappedSqm).toLocaleString()} m² (${sbdg.concessions.cappedPctOfAccountable.toFixed(1)}%)</strong></td></tr>
          <tr><td>Uncapped Sky Garden / Refuge Exemptions</td><td class="num">${Math.round(sbdg.concessions.uncappedSkyGardenSqm).toLocaleString()} m² (${sbdg.concessions.refugeFloorsRequired} refuge flrs)</td></tr>
        </tbody>
      </table>
    </div>
  </div>`
      : ''
  }

  <h2>5. Environmental Performance: Daylight (Sun / SVF / VDF%) &amp; AVA Wind Summary</h2>
  <div class="grid-2">
    <div class="card">
      <h3>Daylight &amp; Solar Access (PNAP APP-130 / BRE)</h3>
      ${
        dl
          ? `<table>
        <tbody>
          <tr><td>Analysis Date</td><td class="num">${escHtml(dl.dateLabel)}</td></tr>
          <tr><td>Avg Courtyard Sun Hours</td><td class="num">${dl.avgCourtyardSunHours.toFixed(2)} h (max ${dl.maxSunHours.toFixed(1)} h)</td></tr>
          <tr><td>Avg Courtyard Sky View Factor (SVF)</td><td class="num">${(dl.avgCourtyardSvf * 100).toFixed(1)}%</td></tr>
          <tr><td>Open Area Meeting ≥ 2h / ≥ 4h Sun</td><td class="num">${dl.pctMeeting2h.toFixed(0)}% / ${dl.pctMeeting4h.toFixed(0)}%</td></tr>
          <tr><td>Avg Facade Vertical Daylight Factor (VDF)</td><td class="num">${dl.avgVdfPct.toFixed(1)}%</td></tr>
          <tr><td>Facades Meeting ≥ 8% (Habitable) / ≥ 4% (Kitchen)</td><td class="num">${dl.pctFacadesMeeting8Vdf.toFixed(0)}% / ${dl.pctFacadesMeeting4Vdf.toFixed(0)}%</td></tr>
        </tbody>
      </table>`
          : `<p class="muted">Daylight simulation has not been run for this scenario yet.</p>`
      }
    </div>
    <div class="card">
      <h3>Air Ventilation Assessment (AVA) Wind Screening</h3>
      ${
        wind
          ? `<table>
        <tbody>
          <tr><td>Prevailing Wind Evaluated</td><td class="num">${escHtml(wind.windLabel)} (${wind.windDirectionDeg}°)</td></tr>
          <tr><td>Frontal Area Ratio (FAR<sub>&theta;</sub>)</td><td class="num">${(wind.frontalAreaRatio * 100).toFixed(1)}% (${escHtml(wind.frontalAreaStatus.toUpperCase())})</td></tr>
          <tr><td>Podium Permeability</td><td class="num">${wind.podiumPermeabilityPct.toFixed(1)}%</td></tr>
          <tr><td>Breezeway Clear Width</td><td class="num">${wind.breezewayClearWidthM.toFixed(1)} m</td></tr>
          <tr><td>Avg Pedestrian Velocity Ratio (V<sub>r</sub>)</td><td class="num">${wind.avgPedestrianVr.toFixed(2)}</td></tr>
        </tbody>
      </table>`
          : `<p class="muted">AVA Wind screening has not been run for this scenario yet.</p>`
      }
    </div>
  </div>

  ${
    fin
      ? `<h2>6. Financial Pro-Forma &amp; Residual Land Value Summary</h2>
  <div class="grid-2">
    <table>
      <thead><tr><th>Revenue (GDV) Breakdown</th><th class="num">Amount (${escHtml(ccy)}M)</th></tr></thead>
      <tbody>
        <tr><td>Residential Sales GDV</td><td class="num">${fin.gdvResidentialM.toFixed(1)}</td></tr>
        <tr><td>Commercial / Retail GDV</td><td class="num">${fin.gdvCommercialM.toFixed(1)}</td></tr>
        <tr><td>Office GDV</td><td class="num">${fin.gdvOfficeM.toFixed(1)}</td></tr>
        <tr><td>Carpark Sales GDV</td><td class="num">${fin.gdvCarparkM.toFixed(1)}</td></tr>
        <tr><td><strong>Total Gross Development Value (GDV)</strong></td><td class="num"><strong>${escHtml(ccy)}${fin.totalGdvM.toFixed(1)}M</strong></td></tr>
      </tbody>
    </table>
    <table>
      <thead><tr><th>Development Cost &amp; Returns</th><th class="num">Amount (${escHtml(ccy)}M)</th></tr></thead>
      <tbody>
        <tr><td>Land Cost</td><td class="num">${fin.landCostM.toFixed(1)}</td></tr>
        <tr><td>Hard Construction + Basement</td><td class="num">${(fin.hardConstructionM + fin.basementCostM).toFixed(1)}</td></tr>
        <tr><td>Soft Fees, Marketing, Contingency &amp; Finance</td><td class="num">${(fin.softAndMarketingM + fin.contingencyM + fin.financeCostM).toFixed(1)}</td></tr>
        <tr><td><strong>Total Development Cost</strong></td><td class="num"><strong>${escHtml(ccy)}${fin.totalDevCostM.toFixed(1)}M</strong></td></tr>
        <tr><td><strong>Net Profit / Profit on Cost (PoC)</strong></td><td class="num"><strong>${escHtml(ccy)}${fin.netProfitM.toFixed(1)}M (${fin.profitOnCostPct.toFixed(1)}%)</strong></td></tr>
        <tr><td><strong>Residual Land Value (RLV) / AV</strong></td><td class="num"><strong>${escHtml(ccy)}${fin.residualLandValueM.toFixed(1)}M (${escHtml(ccy)}${Math.round(fin.accommodationValuePerSqm).toLocaleString()}/m²)</strong></td></tr>
      </tbody>
    </table>
  </div>`
      : ''
  }

  <h2>7. Building Schedule</h2>
  <table>
    <thead>
      <tr>
        <th>Building</th>
        <th>Typology</th>
        <th class="num">Floors</th>
        <th class="num">Height</th>
        <th class="num">Footprint</th>
        <th class="num">GFA</th>
        <th class="num">NFA</th>
        <th class="num">Dom / Non-Dom</th>
        <th class="num">Units</th>
        <th>Use</th>
      </tr>
    </thead>
    <tbody>
      ${scenario.buildings
        .map((b) => {
          const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
          return `<tr>
            <td><strong>${escHtml(b.name)}</strong></td>
            <td>${escHtml(b.typology)}</td>
            <td class="num">${b.floors}</td>
            <td class="num">${(bm?.totalHeightM ?? computeBuildingTotalHeight(b)).toFixed(1)} m</td>
            <td class="num">${Math.round(bm?.footprintSqm ?? 0).toLocaleString()} m²</td>
            <td class="num">${Math.round(bm?.gfaSqm ?? 0).toLocaleString()} m²</td>
            <td class="num">${Math.round(bm?.nfaSqm ?? 0).toLocaleString()} m²</td>
            <td class="num">${Math.round(bm?.domesticGfaSqm ?? 0).toLocaleString()} / ${Math.round(bm?.nonDomesticGfaSqm ?? 0).toLocaleString()}</td>
            <td class="num">${bm?.unitCount ?? 0}</td>
            <td>${escHtml(b.groundFloorUse)} / ${escHtml(b.upperFloorsUse)}</td>
          </tr>`;
        })
        .join('')}
    </tbody>
  </table>

  <h2>8. Unit Mix Distribution</h2>
  <table>
    <thead>
      <tr><th>Unit Type</th><th>Rooms</th><th class="num">Net Area</th><th class="num">Target Share</th><th class="num">Assigned Units</th><th class="num">Actual Share</th><th class="num">Total Net Area</th></tr>
    </thead>
    <tbody>
      ${scenario.unitMix
        .map((u) => {
          const count = kpis.unitBreakdown[u.id] ?? 0;
          const actualShare = (count / totalAssignedUnits) * 100;
          return `<tr>
            <td><strong>${escHtml(u.name)}</strong></td>
            <td>${escHtml(u.rooms)}</td>
            <td class="num">${u.areaSqm} m²</td>
            <td class="num">${u.targetShare}%</td>
            <td class="num">${count.toLocaleString()}</td>
            <td class="num">${actualShare.toFixed(1)}%</td>
            <td class="num">${Math.round(count * u.areaSqm).toLocaleString()} m²</td>
          </tr>`;
        })
        .join('')}
    </tbody>
  </table>
</body>
</html>`;
}

/** 7. Export Printable Feasibility Dossier (.html -> Print to PDF) */
export function exportFeasibilityReport(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs,
  renderDataUrl?: string | null
): void {
  const html = buildFeasibilityReportHTML(site, scenario, kpis, renderDataUrl);
  triggerDownload(
    new Blob([html], { type: 'text/html;charset=utf-8' }),
    `${slug(site.name)}-${slug(scenario.name)}-report.html`
  );
}

/** 8. Export full project JSON backup */
export function exportProjectJSON(site: SiteDefinition, scenarios: Scenario[]): void {
  const payload = { version: 2, exportedAt: new Date().toISOString(), site, scenarios };
  triggerDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    `${slug(site.name)}-project.json`
  );
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'massing';
}

function escIfc(s: string): string {
  return s.replace(/'/g, '');
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncateLabel(s: string, maxLen: number): string {
  return s.length <= maxLen ? s : `${s.slice(0, maxLen - 1)}…`;
}
