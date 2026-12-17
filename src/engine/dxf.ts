import * as THREE from 'three';
import type {
  Point2D,
  ProposedBuilding,
  Scenario,
  ScenarioKPIs,
  SiteDefinition,
} from '../types/studio';
import {
  insetPolygon,
  normalizeWinding,
  polygonBounds,
  polygonCentroid,
  scalePolygon,
} from './geo';
import { computeBuildingTotalHeight } from './kpi';
import { solveBuildingFloorplan } from './floorplanSolver';
import { solveParkingLayout } from './parkingSolver';

export interface ParsedDxfPolygon {
  layer: string;
  points: Point2D[];
}

export interface ParsedDxfResult {
  polygons: ParsedDxfPolygon[];
  bounds: { width: number; depth: number };
}

/**
 * Parse standard ASCII DXF LWPOLYLINE and POLYLINE/VERTEX entities into local Massing Studio
 * polygons (meters, centered around [0, 0]).
 *
 * Coordinate convention:
 * - DXF uses +X East, +Y North
 * - Massing Studio uses +X East, +Z South (so z = -y)
 */
export function parseDxfToPolygons(dxfText: string): ParsedDxfResult {
  const rawLines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; value: string }> = [];

  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push({ code, value: rawLines[i + 1].trim() });
  }

  // Detect DXF $INSUNITS scale factor to meters
  let unitScale = 1.0;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].code === 9 && pairs[i].value.toUpperCase() === '$INSUNITS') {
      for (let j = i + 1; j < Math.min(i + 6, pairs.length); j++) {
        if (pairs[j].code === 70) {
          const insUnits = parseInt(pairs[j].value, 10);
          if (insUnits === 1) unitScale = 0.0254; // Inches
          else if (insUnits === 2) unitScale = 0.3048; // Feet
          else if (insUnits === 4) unitScale = 0.001; // Millimeters
          else if (insUnits === 5) unitScale = 0.01; // Centimeters
          else unitScale = 1.0; // Meters (6) or unitless (0)
          break;
        }
        if (pairs[j].code === 9 || pairs[j].code === 0) break;
      }
      break;
    }
  }

  // Locate ENTITIES section if present; otherwise scan full file
  let startIdx = 0;
  let endIdx = pairs.length;
  for (let i = 0; i < pairs.length; i++) {
    if (
      pairs[i].code === 0 &&
      pairs[i].value.toUpperCase() === 'SECTION' &&
      i + 1 < pairs.length &&
      pairs[i + 1].code === 2 &&
      pairs[i + 1].value.toUpperCase() === 'ENTITIES'
    ) {
      startIdx = i + 2;
      for (let j = startIdx; j < pairs.length; j++) {
        if (pairs[j].code === 0 && pairs[j].value.toUpperCase() === 'ENDSEC') {
          endIdx = j;
          break;
        }
      }
      break;
    }
  }

  const rawPolygons: Array<{ layer: string; points: Point2D[]; closed: boolean }> = [];

  const cleanRing = (pts: Point2D[]): Point2D[] => {
    const deduped: Point2D[] = [];
    for (const pt of pts) {
      const prev = deduped[deduped.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) {
        deduped.push(pt);
      }
    }
    if (deduped.length >= 2) {
      const first = deduped[0];
      const last = deduped[deduped.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) {
        deduped.pop();
      }
    }
    return deduped;
  };

  let idx = startIdx;
  while (idx < endIdx) {
    const p = pairs[idx];
    if (p.code !== 0) {
      idx++;
      continue;
    }

    const entityType = p.value.toUpperCase();

    if (entityType === 'LWPOLYLINE') {
      let layer = '0';
      let flags = 0;
      const pts: Point2D[] = [];
      let pendingX: number | null = null;
      let pendingY: number | null = null;

      idx++;
      while (idx < endIdx && pairs[idx].code !== 0) {
        const { code, value } = pairs[idx];
        if (code === 8) {
          layer = value || '0';
        } else if (code === 70) {
          flags = parseInt(value, 10) || 0;
        } else if (code === 10) {
          if (pendingX !== null && pendingY !== null) {
            pts.push([pendingX * unitScale, -pendingY * unitScale]);
            pendingY = null;
          }
          const parsedX = parseFloat(value);
          pendingX = Number.isFinite(parsedX) ? parsedX : null;
        } else if (code === 20) {
          const parsedY = parseFloat(value);
          if (pendingX !== null && Number.isFinite(parsedY)) {
            pendingY = parsedY;
            pts.push([pendingX * unitScale, -pendingY * unitScale]);
            pendingX = null;
            pendingY = null;
          }
        }
        idx++;
      }

      const isExplicitClosed = (flags & 1) === 1;
      const isImplicitClosed =
        pts.length >= 4 &&
        Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-3;
      const cleaned = cleanRing(pts);
      if (cleaned.length >= 3) {
        rawPolygons.push({
          layer,
          points: cleaned,
          closed: isExplicitClosed || isImplicitClosed,
        });
      }
      continue;
    }

    if (entityType === 'POLYLINE') {
      let layer = '0';
      let flags = 0;
      const pts: Point2D[] = [];

      idx++;
      while (idx < endIdx && pairs[idx].code !== 0) {
        const { code, value } = pairs[idx];
        if (code === 8) layer = value || '0';
        else if (code === 70) flags = parseInt(value, 10) || 0;
        idx++;
      }

      const isMesh = (flags & 16) !== 0 || (flags & 64) !== 0;

      // Consume VERTEX entities until SEQEND
      while (idx < endIdx) {
        if (pairs[idx].code === 0) {
          const sub = pairs[idx].value.toUpperCase();
          if (sub === 'SEQEND') {
            idx++;
            while (idx < endIdx && pairs[idx].code !== 0) idx++;
            break;
          }
          if (sub === 'VERTEX') {
            let vx: number | null = null;
            let vy: number | null = null;
            let vFlags = 0;
            idx++;
            while (idx < endIdx && pairs[idx].code !== 0) {
              const { code, value } = pairs[idx];
              if (code === 10) {
                const n = parseFloat(value);
                if (Number.isFinite(n)) vx = n;
              } else if (code === 20) {
                const n = parseFloat(value);
                if (Number.isFinite(n)) vy = n;
              } else if (code === 70) {
                vFlags = parseInt(value, 10) || 0;
              }
              idx++;
            }
            // Skip polyface face-index vertices (flag 128 without 64)
            const isFaceRecord = (vFlags & 128) !== 0 && (vFlags & 64) === 0;
            if (!isMesh && !isFaceRecord && vx !== null && vy !== null) {
              pts.push([vx * unitScale, -vy * unitScale]);
            }
            continue;
          }
          // Unexpected entity without SEQEND — break without consuming it
          break;
        }
        idx++;
      }

      const isExplicitClosed = (flags & 1) === 1;
      const isImplicitClosed =
        pts.length >= 4 &&
        Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-3;
      const cleaned = cleanRing(pts);
      if (!isMesh && cleaned.length >= 3) {
        rawPolygons.push({
          layer,
          points: cleaned,
          closed: isExplicitClosed || isImplicitClosed,
        });
      }
      continue;
    }

    idx++;
  }

  if (rawPolygons.length === 0) {
    return { polygons: [], bounds: { width: 0, depth: 0 } };
  }

  // Prefer closed polygons if mixed with open stray polylines, otherwise keep all >=3-vertex rings
  const hasClosed = rawPolygons.some((p) => p.closed);
  const selected = hasClosed ? rawPolygons.filter((p) => p.closed) : rawPolygons;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const poly of selected) {
    for (const [x, z] of poly.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const width = Number((maxX - minX).toFixed(4));
  const depth = Number((maxZ - minZ).toFixed(4));

  const centered: ParsedDxfPolygon[] = selected.map((poly) => ({
    layer: poly.layer,
    points: poly.points.map(([x, z]): Point2D => [
      Number((x - cx).toFixed(4)),
      Number((z - cz).toFixed(4)),
    ]),
  }));

  return { polygons: centered, bounds: { width, depth } };
}

interface DxfLayerDef {
  name: string;
  color: number;
  lineType: string;
}

const DXF_LAYERS: readonly DxfLayerDef[] = [
  { name: '0', color: 7, lineType: 'CONTINUOUS' },
  { name: 'SITE_BOUNDARY', color: 3, lineType: 'CONTINUOUS' },
  { name: 'SETBACK_ENVELOPE', color: 4, lineType: 'DASHED' },
  { name: 'PODIUM_FOOTPRINT', color: 2, lineType: 'CONTINUOUS' },
  { name: 'TOWER_FOOTPRINT', color: 5, lineType: 'CONTINUOUS' },
  { name: 'COURTYARD_HOLE', color: 6, lineType: 'CONTINUOUS' },
  { name: 'CONTEXT_BUILDINGS', color: 8, lineType: 'CONTINUOUS' },
  { name: '3DFACE_MASSING', color: 7, lineType: 'CONTINUOUS' },
  { name: 'ANNOTATIONS', color: 7, lineType: 'CONTINUOUS' },
];

function isPodiumBuilding(b: ProposedBuilding): boolean {
  if (b.typology === 'podium-tower') return true;
  if (b.baseElevation < 0.5 && computeBuildingTotalHeight(b) <= 15.5) return true;
  return false;
}

function fmtNum(n: number): string {
  const cleaned = Math.abs(n) < 1e-9 ? 0 : n;
  return cleaned.toFixed(4);
}

function sanitizeDxfText(s: string): string {
  return s
    .replace(/[\r\n]+/g, ' ')
    .replace(/m²/g, 'm2')
    .replace(/[^\x20-\x7E]/g, ' ')
    .trim();
}

/**
 * Generate a valid ASCII DXF (R2000 / AC1015) containing architectural CAD layers:
 * - SITE_BOUNDARY (color 3 green)
 * - SETBACK_ENVELOPE (color 4 cyan)
 * - PODIUM_FOOTPRINT (color 2 yellow)
 * - TOWER_FOOTPRINT (color 5 blue)
 * - COURTYARD_HOLE (color 6 magenta)
 * - CONTEXT_BUILDINGS (color 8 gray)
 * - 3DFACE_MASSING (3D extruded faces for proposed buildings)
 * - ANNOTATIONS (TEXT labels with building names, floors, height, GFA)
 */
export function buildDxfString(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): string {
  const out: string[] = [];
  let handleCounter = 0x100;
  const nextHandle = () => (handleCounter++).toString(16).toUpperCase();
  const push = (code: number, value: string | number) => {
    out.push(String(code), String(value));
  };

  // Compute model extents in CAD coords (x, y=-z, z=elev)
  const allPts: Point2D[] = [...site.boundary];
  for (const b of scenario.buildings) allPts.push(...b.footprint);
  for (const cb of site.contextBuildings) allPts.push(...cb.footprint);
  const ext = polygonBounds(allPts);
  const maxElev = Math.max(10, kpis.maxBuildingHeightM);

  // 1. HEADER SECTION
  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1015');
  push(9, '$HANDSEED');
  push(5, 'FFFFF');
  push(9, '$INSUNITS');
  push(70, 6); // Meters
  push(9, '$MEASUREMENT');
  push(70, 1); // Metric
  push(9, '$EXTMIN');
  push(10, fmtNum(ext.minX));
  push(20, fmtNum(-ext.maxZ));
  push(30, '0.0000');
  push(9, '$EXTMAX');
  push(10, fmtNum(ext.maxX));
  push(20, fmtNum(-ext.minZ));
  push(30, fmtNum(maxElev));
  push(0, 'ENDSEC');

  // 2. TABLES SECTION
  push(0, 'SECTION');
  push(2, 'TABLES');

  // LTYPE Table
  push(0, 'TABLE');
  push(2, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, 2);

  push(0, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbLinetypeTableRecord');
  push(2, 'CONTINUOUS');
  push(70, 0);
  push(3, 'Solid line');
  push(72, 65);
  push(73, 0);
  push(40, 0.0);

  push(0, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbLinetypeTableRecord');
  push(2, 'DASHED');
  push(70, 0);
  push(3, 'Dashed __ __ __');
  push(72, 65);
  push(73, 2);
  push(40, 3.0);
  push(49, 2.0);
  push(74, 0);
  push(49, -1.0);
  push(74, 0);

  push(0, 'ENDTAB');

  // LAYER Table
  push(0, 'TABLE');
  push(2, 'LAYER');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, DXF_LAYERS.length);

  for (const layer of DXF_LAYERS) {
    push(0, 'LAYER');
    push(5, nextHandle());
    push(100, 'AcDbSymbolTableRecord');
    push(100, 'AcDbLayerTableRecord');
    push(2, layer.name);
    push(70, 0);
    push(62, layer.color);
    push(6, layer.lineType);
  }
  push(0, 'ENDTAB');

  // STYLE Table
  push(0, 'TABLE');
  push(2, 'STYLE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, 1);

  push(0, 'STYLE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbTextStyleTableRecord');
  push(2, 'STANDARD');
  push(70, 0);
  push(40, 0.0);
  push(41, 1.0);
  push(50, 0.0);
  push(71, 0);
  push(42, 2.5);
  push(3, 'txt');
  push(4, '');
  push(0, 'ENDTAB');

  push(0, 'ENDSEC');

  // 3. ENTITIES SECTION
  push(0, 'SECTION');
  push(2, 'ENTITIES');

  const emitLwPolyline = (
    layer: string,
    pts: Point2D[],
    elevation = 0,
    thickness?: number
  ) => {
    if (pts.length < 3) return;
    push(0, 'LWPOLYLINE');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbPolyline');
    push(90, pts.length);
    push(70, 1); // Closed
    if (Math.abs(elevation) > 1e-6) push(38, fmtNum(elevation));
    if (thickness !== undefined && thickness > 0.01) push(39, fmtNum(thickness));
    for (const [x, z] of pts) {
      push(10, fmtNum(x));
      push(20, fmtNum(-z));
    }
  };

  const emit3DFace = (
    layer: string,
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3?: [number, number, number]
  ) => {
    const q3 = p3 ?? p2;
    push(0, '3DFACE');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbFace');
    push(10, fmtNum(p0[0]));
    push(20, fmtNum(p0[1]));
    push(30, fmtNum(p0[2]));
    push(11, fmtNum(p1[0]));
    push(21, fmtNum(p1[1]));
    push(31, fmtNum(p1[2]));
    push(12, fmtNum(p2[0]));
    push(22, fmtNum(p2[1]));
    push(32, fmtNum(p2[2]));
    push(13, fmtNum(q3[0]));
    push(23, fmtNum(q3[1]));
    push(33, fmtNum(q3[2]));
  };

  const emitExtruded3DFaces = (
    layer: string,
    outer: Point2D[],
    z0: number,
    z1: number,
    hole?: Point2D[]
  ) => {
    if (outer.length < 3 || z1 <= z0 + 0.01) return;
    const outerCad = normalizeWinding(outer, true).map(([x, z]): [number, number] => [x, -z]);

    // Outer walls
    for (let i = 0; i < outerCad.length; i++) {
      const a = outerCad[i];
      const b = outerCad[(i + 1) % outerCad.length];
      emit3DFace(layer, [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]);
    }

    // Inner courtyard walls
    const holesVec: THREE.Vector2[][] = [];
    const allVerts: [number, number][] = [...outerCad];
    if (hole && hole.length >= 3) {
      const holeCad = normalizeWinding(hole, false).map(([x, z]): [number, number] => [x, -z]);
      for (let i = 0; i < holeCad.length; i++) {
        const a = holeCad[i];
        const b = holeCad[(i + 1) % holeCad.length];
        emit3DFace(layer, [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]);
      }
      holesVec.push(holeCad.map(([x, y]) => new THREE.Vector2(x, y)));
      allVerts.push(...holeCad);
    }

    // Roof cap triangles
    const contourVec = outerCad.map(([x, y]) => new THREE.Vector2(x, y));
    const tris = THREE.ShapeUtils.triangulateShape(contourVec, holesVec);
    for (const [i0, i1, i2] of tris) {
      const v0 = allVerts[i0];
      const v1 = allVerts[i1];
      const v2 = allVerts[i2];
      if (!v0 || !v1 || !v2) continue;
      emit3DFace(layer, [v0[0], v0[1], z1], [v1[0], v1[1], z1], [v2[0], v2[1], z1]);
    }
  };

  const emitText = (
    layer: string,
    x: number,
    y: number,
    z: number,
    height: number,
    text: string
  ) => {
    push(0, 'TEXT');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbText');
    push(10, fmtNum(x));
    push(20, fmtNum(y));
    push(30, fmtNum(z));
    push(40, fmtNum(height));
    push(1, sanitizeDxfText(text));
    push(7, 'STANDARD');
    push(100, 'AcDbText');
  };

  // Site Boundary
  emitLwPolyline('SITE_BOUNDARY', site.boundary, 0);

  // Setback Envelope
  if (scenario.requirements.setbackM > 0.1 && site.boundary.length >= 3) {
    const setbackPoly = insetPolygon(site.boundary, scenario.requirements.setbackM, site.center);
    if (setbackPoly.length >= 3) {
      emitLwPolyline('SETBACK_ENVELOPE', setbackPoly, 0);
    }
  }

  // Proposed Buildings (footprints, courtyard holes, 3DFACE massing, annotations)
  for (const b of scenario.buildings) {
    if (b.footprint.length < 3) continue;
    const fpLayer = isPodiumBuilding(b) ? 'PODIUM_FOOTPRINT' : 'TOWER_FOOTPRINT';
    emitLwPolyline(fpLayer, b.footprint, b.baseElevation);

    if (b.hole && b.hole.length >= 3) {
      emitLwPolyline('COURTYARD_HOLE', b.hole, b.baseElevation);
    }

    const floors = Math.max(1, Math.round(b.floors));
    const totalH = computeBuildingTotalHeight(b);

    // 3DFACE massing matching stepped-roof geometry when applicable
    if (b.roofStyle === 'stepped' && floors >= 5) {
      const mainTop = b.baseElevation + b.groundFloorHeight + Math.max(0, floors - 3) * b.floorHeight;
      const step1Top = mainTop + b.floorHeight;
      const step2Top = step1Top + b.floorHeight;
      emitExtruded3DFaces('3DFACE_MASSING', b.footprint, b.baseElevation, mainTop, b.hole);
      emitExtruded3DFaces(
        '3DFACE_MASSING',
        scalePolygon(b.footprint, 0.89, 0.89),
        mainTop,
        step1Top
      );
      emitExtruded3DFaces(
        '3DFACE_MASSING',
        scalePolygon(b.footprint, 0.78, 0.78),
        step1Top,
        step2Top
      );
    } else {
      emitExtruded3DFaces('3DFACE_MASSING', b.footprint, b.baseElevation, totalH, b.hole);
    }

    // Building Annotation
    const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
    const [cx, cz] = polygonCentroid(b.footprint);
    const gfa = Math.round(bm?.gfaSqm ?? 0);
    const label = `${b.name} | ${floors}F | ${totalH.toFixed(1)}m | ${gfa} m2`;
    emitText('ANNOTATIONS', cx, -cz, totalH + 0.5, 1.8, label);
  }

  // Site Title Annotation
  const siteBounds = polygonBounds(site.boundary);
  emitText(
    'ANNOTATIONS',
    siteBounds.minX,
    -siteBounds.maxZ - 5,
    0,
    2.4,
    `${site.name} - ${scenario.name} | Site ${Math.round(kpis.siteAreaSqm)} m2 | GFA ${Math.round(kpis.totalGfaSqm)} m2 | FAR ${kpis.far.toFixed(2)}`
  );

  // Context Buildings
  for (const cb of site.contextBuildings) {
    if (cb.footprint.length < 3) continue;
    emitLwPolyline('CONTEXT_BUILDINGS', cb.footprint, 0, cb.height);
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');

  return out.join('\n') + '\n';
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'massing';
}

/** Export site & proposed massing to an architectural ASCII DXF (.dxf) file */
export function exportToDXF(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): void {
  const dxfText = buildDxfString(site, scenario, kpis);
  const blob = new Blob([dxfText], { type: 'application/dxf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug(site.name)}-${slug(scenario.name)}.dxf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ARCH_2D_LAYERS: readonly DxfLayerDef[] = [
  { name: '0', color: 7, lineType: 'CONTINUOUS' },
  { name: 'A-SITE-BNDY', color: 3, lineType: 'CONTINUOUS' },
  { name: 'A-SITE-SETBACK', color: 4, lineType: 'DASHED' },
  { name: 'A-ROAD', color: 8, lineType: 'CONTINUOUS' },
  { name: 'A-LANDSCAPE', color: 92, lineType: 'CONTINUOUS' },
  { name: 'A-PARK-OUTLINE', color: 9, lineType: 'CONTINUOUS' },
  { name: 'A-PARK-BAY', color: 140, lineType: 'CONTINUOUS' },
  { name: 'A-BLDG-OUTLINE', color: 7, lineType: 'CONTINUOUS' },
  { name: 'A-BLDG-VOID', color: 6, lineType: 'DASHED' },
  { name: 'A-CORE', color: 1, lineType: 'CONTINUOUS' },
  { name: 'A-CORRIDOR', color: 40, lineType: 'CONTINUOUS' },
  { name: 'A-UNIT', color: 5, lineType: 'CONTINUOUS' },
  { name: 'A-BALCONY', color: 4, lineType: 'DASHED' },
  { name: 'A-ANNO-TEXT', color: 2, lineType: 'CONTINUOUS' },
];

/**
 * Generate a detailed 2D Architectural Master Layout Plan DXF (R2000 / AC1015, meters):
 * emits site boundary, setback envelope, roads, parks, angled parking stall polygons,
 * building outlines/voids, circulation cores, corridors, balconies, and individual unit cells.
 */
export function buildArchitectural2DPlanDxfString(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): string {
  const out: string[] = [];
  let handleCounter = 0x500;
  const nextHandle = () => (handleCounter++).toString(16).toUpperCase();
  const push = (code: number, value: string | number) => {
    out.push(String(code), String(value));
  };

  const allPts: Point2D[] = [...site.boundary];
  for (const b of scenario.buildings) allPts.push(...b.footprint);
  for (const s of scenario.surfaces ?? []) allPts.push(...s.polygon);
  const ext = polygonBounds(allPts);

  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1015');
  push(9, '$HANDSEED');
  push(5, 'FFFFF');
  push(9, '$INSUNITS');
  push(70, 6);
  push(9, '$MEASUREMENT');
  push(70, 1);
  push(9, '$EXTMIN');
  push(10, fmtNum(ext.minX));
  push(20, fmtNum(-ext.maxZ));
  push(30, '0.0000');
  push(9, '$EXTMAX');
  push(10, fmtNum(ext.maxX));
  push(20, fmtNum(-ext.minZ));
  push(30, '0.0000');
  push(0, 'ENDSEC');

  push(0, 'SECTION');
  push(2, 'TABLES');

  push(0, 'TABLE');
  push(2, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, 2);
  push(0, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbLinetypeTableRecord');
  push(2, 'CONTINUOUS');
  push(70, 0);
  push(3, 'Solid line');
  push(72, 65);
  push(73, 0);
  push(40, 0.0);
  push(0, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbLinetypeTableRecord');
  push(2, 'DASHED');
  push(70, 0);
  push(3, 'Dashed __ __ __');
  push(72, 65);
  push(73, 2);
  push(40, 3.0);
  push(49, 2.0);
  push(74, 0);
  push(49, -1.0);
  push(74, 0);
  push(0, 'ENDTAB');

  push(0, 'TABLE');
  push(2, 'LAYER');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, ARCH_2D_LAYERS.length);
  for (const layer of ARCH_2D_LAYERS) {
    push(0, 'LAYER');
    push(5, nextHandle());
    push(100, 'AcDbSymbolTableRecord');
    push(100, 'AcDbLayerTableRecord');
    push(2, layer.name);
    push(70, 0);
    push(62, layer.color);
    push(6, layer.lineType);
  }
  push(0, 'ENDTAB');

  push(0, 'TABLE');
  push(2, 'STYLE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, 1);
  push(0, 'STYLE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbTextStyleTableRecord');
  push(2, 'STANDARD');
  push(70, 0);
  push(40, 0.0);
  push(41, 1.0);
  push(50, 0.0);
  push(71, 0);
  push(42, 2.0);
  push(3, 'txt');
  push(4, '');
  push(0, 'ENDTAB');
  push(0, 'ENDSEC');

  push(0, 'SECTION');
  push(2, 'ENTITIES');

  const emitPoly2D = (layer: string, pts: Point2D[], closed = true) => {
    if (pts.length < 3) return;
    push(0, 'LWPOLYLINE');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbPolyline');
    push(90, pts.length);
    push(70, closed ? 1 : 0);
    for (const [x, z] of pts) {
      push(10, fmtNum(x));
      push(20, fmtNum(-z));
    }
  };

  const emitText2D = (layer: string, x: number, z: number, height: number, text: string) => {
    push(0, 'TEXT');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbText');
    push(10, fmtNum(x));
    push(20, fmtNum(-z));
    push(30, '0.0000');
    push(40, fmtNum(height));
    push(1, sanitizeDxfText(text));
    push(7, 'STANDARD');
    push(100, 'AcDbText');
  };

  // Site Boundary & Setback
  emitPoly2D('A-SITE-BNDY', site.boundary, true);
  if (scenario.requirements.setbackM > 0.1 && site.boundary.length >= 3) {
    const sbPoly = insetPolygon(site.boundary, scenario.requirements.setbackM, site.center);
    if (sbPoly.length >= 3) emitPoly2D('A-SITE-SETBACK', sbPoly, true);
  }

  // Surfaces (Parks, Roads, Parking + Stalls)
  for (const s of scenario.surfaces ?? []) {
    if (s.kind === 'road') emitPoly2D('A-ROAD', s.polygon, true);
    else if (s.kind === 'park') emitPoly2D('A-LANDSCAPE', s.polygon, true);
    else if (s.kind === 'parking') {
      emitPoly2D('A-PARK-OUTLINE', s.polygon, true);
      const layout = solveParkingLayout(s);
      for (const stall of layout.stalls) {
        emitPoly2D('A-PARK-BAY', stall, true);
      }
      for (const aisle of layout.aisles) {
        emitPoly2D('A-ROAD', aisle, true);
      }
    }
  }

  // Buildings + Typological 2D Architectural Partitioning
  for (const b of scenario.buildings) {
    if (b.footprint.length < 3) continue;
    emitPoly2D('A-BLDG-OUTLINE', b.footprint, true);
    if (b.hole && b.hole.length >= 3) emitPoly2D('A-BLDG-VOID', b.hole, true);

    const floorplan = solveBuildingFloorplan(b, scenario.unitMix);
    for (const core of floorplan.cores) emitPoly2D('A-CORE', core, true);
    for (const corr of floorplan.corridors) emitPoly2D('A-CORRIDOR', corr, true);
    for (const bal of floorplan.balconies) emitPoly2D('A-BALCONY', bal, true);
    for (const unit of floorplan.unitsPerFloor) {
      emitPoly2D('A-UNIT', unit.polygon, true);
      const [ux, uz] = polygonCentroid(unit.polygon);
      emitText2D('A-ANNO-TEXT', ux - 1.5, uz, 0.9, `${unit.name} ${Math.round(unit.areaSqm)}m2`);
    }

    const [bx, bz] = polygonCentroid(b.footprint);
    const bm = kpis.buildingMetrics.find((m) => m.id === b.id);
    emitText2D(
      'A-ANNO-TEXT',
      bx - 6,
      bz + 4,
      1.6,
      `${b.name} (${b.floors}F / ${Math.round(bm?.gfaSqm ?? 0)} m2)`
    );
  }

  const sb = polygonBounds(site.boundary);
  emitText2D(
    'A-ANNO-TEXT',
    sb.minX,
    sb.maxZ + 6,
    2.2,
    `${site.name} - ${scenario.name} | 2D ARCHITECTURAL PLAN | GFA ${Math.round(kpis.totalGfaSqm)} m2 | FAR ${kpis.far.toFixed(2)}`
  );

  push(0, 'ENDSEC');
  push(0, 'EOF');
  return out.join('\n') + '\n';
}

/** Export detailed 2D Architectural Floorplan DXF (.dxf) with cores, units & parking bays */
export function exportArchitectural2DPlanDXF(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): void {
  const dxfText = buildArchitectural2DPlanDxfString(site, scenario, kpis);
  const blob = new Blob([dxfText], { type: 'application/dxf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug(site.name)}-${slug(scenario.name)}-2d-plan.dxf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
