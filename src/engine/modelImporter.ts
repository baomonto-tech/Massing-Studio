import type {
  BuildingTypology,
  BuildingUse,
  ContextBuilding,
  Point2D,
  ProposedBuilding,
} from '../types/studio';
import { polygonArea, polygonCentroid, signedPolygonArea } from './geo';

export interface ImportedMassingResult {
  buildings: ProposedBuilding[];
  contextBuildings: ContextBuilding[];
  warnings: string[];
  autoCenteredOffset?: [number, number];
}

interface ExtractedVolume {
  baseName: string;
  isContext: boolean;
  explicitFloorCount?: number;
  explicitUse?: BuildingUse;
  explicitFootprint?: Point2D[];
  explicitHole?: Point2D[];
  explicitBaseElev?: number;
  explicitHeight?: number;
  /** Vertices stored in Massing Studio Y-up meters: [xEast, yUp, zSouth] */
  vertices: Array<[number, number, number]>;
}

/** Monotone-chain 2D convex hull returning CCW/consistent polygon in [x, z]. */
export function computeConvexHull2D(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const sorted = points
    .slice()
    .sort((a, b) => (Math.abs(a[0] - b[0]) > 1e-5 ? a[0] - b[0] : a[1] - b[1]));

  const dedup: Point2D[] = [];
  for (const pt of sorted) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.08) {
      dedup.push(pt);
    }
  }
  if (dedup.length < 3) return dedup;

  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: Point2D[] = [];
  for (const p of dedup) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = dedup.length - 1; i >= 0; i--) {
    const p = dedup[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function normalizeFloorRing(pts: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = [];
  for (const [x, z] of pts) {
    const last = cleaned[cleaned.length - 1];
    if (!last || Math.hypot(x - last[0], z - last[1]) > 0.08) {
      cleaned.push([Number(x.toFixed(3)), Number(z.toFixed(3))]);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.08) cleaned.pop();
  }
  if (cleaned.length >= 3 && signedPolygonArea(cleaned) < 0) {
    return cleaned.slice().reverse();
  }
  return cleaned;
}

function parseGroupBaseName(rawName: string): { base: string; isFloorPart: boolean } {
  const clean = rawName.trim() || 'Imported_Block';
  const mFloor = clean.match(/^(.*?)_(?:L\d+|Roof)$/i);
  if (mFloor && mFloor[1]) {
    return { base: mFloor[1], isFloorPart: true };
  }
  return { base: clean, isFloorPart: false };
}

function guessUseFromString(raw?: string): BuildingUse {
  const s = (raw || '').toLowerCase();
  if (s.includes('office') || s.includes('work')) return 'office';
  if (s.includes('com') || s.includes('retail') || s.includes('podium')) return 'commercial';
  if (s.includes('civic') || s.includes('acad') || s.includes('school') || s.includes('lab')) {
    return 'civic';
  }
  if (s.includes('mix')) return 'mixed';
  if (s.includes('park')) return 'parking';
  return 'residential';
}

function finalizeVolumes(
  volumes: Map<string, ExtractedVolume>,
  options: { importAsContext?: boolean; targetCenter?: Point2D }
): ImportedMassingResult {
  const buildings: ProposedBuilding[] = [];
  const contextBuildings: ContextBuilding[] = [];
  const warnings: string[] = [];

  for (const vol of volumes.values()) {
    let footprint: Point2D[] = vol.explicitFootprint ? normalizeFloorRing(vol.explicitFootprint) : [];
    let minY = vol.explicitBaseElev ?? 0;
    let maxY = vol.explicitHeight !== undefined ? minY + vol.explicitHeight : 0;

    if (vol.vertices.length > 0) {
      minY = Infinity;
      maxY = -Infinity;
      for (const [, y] of vol.vertices) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (footprint.length < 3) {
        const lowerBand: Point2D[] = [];
        for (const [x, y, z] of vol.vertices) {
          if (y <= minY + 1.2) lowerBand.push([x, z]);
        }
        const sourcePts =
          lowerBand.length >= 3
            ? lowerBand
            : vol.vertices.map(([x, , z]): Point2D => [x, z]);
        footprint = normalizeFloorRing(computeConvexHull2D(sourcePts));
      }
    }

    if (footprint.length < 3) continue;
    const area = polygonArea(footprint);
    const totalH = Math.max(0, maxY - Math.max(0, minY));
    if (area < 9 || totalH < 2.0) continue;

    if (options.importAsContext || vol.isContext) {
      contextBuildings.push({
        id: `ctx-imp-${Math.random().toString(36).slice(2, 7)}`,
        name: vol.baseName.replace(/_/g, ' '),
        footprint,
        height: Number(totalH.toFixed(2)),
        kind: 'building',
      });
      continue;
    }

    const baseElevation = Math.max(0, Number(Math.max(0, minY).toFixed(2)));
    const floors =
      vol.explicitFloorCount && vol.explicitFloorCount >= 1
        ? vol.explicitFloorCount
        : Math.max(1, Math.round(totalH / 3.25));
    const use = vol.explicitUse ?? guessUseFromString(vol.baseName);
    const gfh = floors > 1 ? Math.min(4.8, Math.max(3.2, totalH / floors)) : totalH;
    const fh =
      floors > 1 ? Math.max(2.6, Number(((totalH - gfh) / (floors - 1)).toFixed(2))) : gfh;

    const typology: BuildingTypology = vol.explicitHole ? 'courtyard' : floors >= 10 ? 'tower' : 'slab';

    buildings.push({
      id: `b-imp-${Math.random().toString(36).slice(2, 7)}`,
      name: vol.baseName.replace(/_/g, ' '),
      typology,
      footprint,
      hole: vol.explicitHole ? normalizeFloorRing(vol.explicitHole) : undefined,
      floors,
      floorHeight: fh,
      groundFloorHeight: Number(gfh.toFixed(2)),
      groundFloorUse: floors >= 4 && use === 'residential' ? 'commercial' : use,
      upperFloorsUse: use,
      roofStyle: 'flat',
      coreRatio: use === 'residential' ? 0.19 : 0.2,
      locked: false,
      baseElevation,
    });
  }

  // Auto-center large geodetic / HK1980 grid / UTM coordinates (> 2500m from site center)
  let autoCenteredOffset: [number, number] | undefined;
  const allPolys = [
    ...buildings.map((b) => b.footprint),
    ...contextBuildings.map((c) => c.footprint),
  ];
  if (allPolys.length > 0) {
    const centroids = allPolys.map((p) => polygonCentroid(p));
    const avgX = centroids.reduce((s, c) => s + c[0], 0) / centroids.length;
    const avgZ = centroids.reduce((s, c) => s + c[1], 0) / centroids.length;
    const target = options.targetCenter ?? [0, 0];
    if (Math.hypot(avgX - target[0], avgZ - target[1]) > 2500) {
      const dx = target[0] - avgX;
      const dz = target[1] - avgZ;
      autoCenteredOffset = [Number(dx.toFixed(1)), Number(dz.toFixed(1))];
      for (const b of buildings) {
        b.footprint = b.footprint.map(([x, z]) => [x + dx, z + dz]);
        if (b.hole) b.hole = b.hole.map(([x, z]) => [x + dx, z + dz]);
      }
      for (const c of contextBuildings) {
        c.footprint = c.footprint.map(([x, z]) => [x + dx, z + dz]);
      }
      warnings.push(
        `Auto-centered distant CAD/geodetic coordinates by (${dx.toFixed(0)}m, ${dz.toFixed(0)}m).`
      );
    }
  }

  if (buildings.length === 0 && contextBuildings.length === 0) {
    warnings.push('No extruded solid volumes (>9 m² footprint, >=2m height) were found in file.');
  }

  return { buildings, contextBuildings, warnings, autoCenteredOffset };
}

/**
 * Parse a Wavefront `.obj` file (including Hektar / Massing Studio `buildOBJString` floor groups
 * and standard Rhino / SketchUp OBJ exports) into editable ProposedBuildings & ContextBuildings.
 */
export function parseObjToMassing(
  objText: string,
  options: { importAsContext?: boolean; zUp?: boolean; targetCenter?: Point2D } = {}
): ImportedMassingResult {
  const vertices: Array<[number, number, number]> = [];
  const volumes = new Map<string, ExtractedVolume>();

  let currentBase = 'Imported_Massing';
  let currentIsFloorPart = false;
  let currentSeenFloors = new Map<string, Set<number>>();

  const getOrCreateVol = (rawGroup: string): ExtractedVolume | null => {
    const gTrim = rawGroup.trim();
    if (
      /^(SiteBoundary|Surface_|TerrainPad_)/i.test(gTrim)
    ) {
      return null;
    }
    const isCtx = /^Context_/i.test(gTrim);
    const { base, isFloorPart } = parseGroupBaseName(gTrim);
    currentBase = base;
    currentIsFloorPart = isFloorPart;

    const floorMatch = gTrim.match(/_L(\d+)$/i);
    if (floorMatch) {
      if (!currentSeenFloors.has(base)) currentSeenFloors.set(base, new Set());
      currentSeenFloors.get(base)!.add(Number(floorMatch[1]));
    }

    if (!volumes.has(base)) {
      volumes.set(base, {
        baseName: base,
        isContext: isCtx,
        vertices: [],
      });
    }
    return volumes.get(base)!;
  };

  let activeVol: ExtractedVolume | null = getOrCreateVol('Imported_Massing');

  const lines = objText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('o ') || line.startsWith('g ')) {
      const grpName = line.slice(2).trim();
      activeVol = getOrCreateVol(grpName || 'Imported_Massing');
    } else if (line.startsWith('v ')) {
      const parts = line.split(/\s+/);
      const x = parseFloat(parts[1]);
      const yRaw = parseFloat(parts[2]);
      const zRaw = parseFloat(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(yRaw) && Number.isFinite(zRaw)) {
        const pt: [number, number, number] = options.zUp
          ? [x, zRaw, -yRaw]
          : [x, yRaw, zRaw];
        vertices.push(pt);
      }
    } else if (line.startsWith('f ') && activeVol) {
      const tokens = line.slice(2).trim().split(/\s+/);
      for (const tok of tokens) {
        const idxStr = tok.split('/')[0];
        const rawIdx = parseInt(idxStr, 10);
        if (!Number.isFinite(rawIdx) || rawIdx === 0) continue;
        const resolved = rawIdx > 0 ? rawIdx - 1 : vertices.length + rawIdx;
        const v = vertices[resolved];
        if (v) activeVol.vertices.push(v);
      }
    }
  }

  for (const [base, flSet] of currentSeenFloors.entries()) {
    const v = volumes.get(base);
    if (v && flSet.size > 0) {
      v.explicitFloorCount = flSet.size;
    }
  }

  void currentBase;
  void currentIsFloorPart;

  return finalizeVolumes(volumes, options);
}

interface IfcEntity {
  id: number;
  type: string;
  rawArgs: string;
}

function splitTopLevelStepArgs(argStr: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let inQuote = false;
  let cur = '';
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === "'" && argStr[i - 1] !== '\\') inQuote = !inQuote;
    if (!inQuote) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        args.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) args.push(cur.trim());
  return args;
}

function parseStepRef(tok?: string): number | null {
  if (!tok) return null;
  const m = tok.trim().match(/^#(\d+)$/);
  return m ? Number(m[1]) : null;
}

function parseStepString(tok?: string): string {
  if (!tok) return '';
  const m = tok.trim().match(/^'(.*)'$/);
  return m ? m[1] : tok.trim();
}

function parseStepNumTuple(tok?: string): number[] {
  if (!tok) return [];
  const inner = tok.trim().replace(/^\(/, '').replace(/\)$/, '');
  return inner.split(',').map((s) => parseFloat(s.trim()) || 0);
}

/**
 * Parse an ISO-10303-21 IFC2x3 / IFC4 STEP model into editable ProposedBuildings,
 * resolving IFCLOCALPLACEMENT hierarchies, IFCRECTANGLEPROFILEDEF, IFCARBITRARYCLOSEDPROFILEDEF,
 * IFCARBITRARYPROFILEDEFWITHVOIDS (courtyard holes!), and IFCBUILDING hierarchies.
 */
export function parseIfcToMassing(
  ifcText: string,
  options: { importAsContext?: boolean; targetCenter?: Point2D } = {}
): ImportedMassingResult {
  const entities = new Map<number, IfcEntity>();
  const flatText = ifcText.replace(/\r?\n/g, ' ');
  const stmtMatches = flatText.matchAll(/#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(([\s\S]*?)\)\s*;/gi);
  for (const m of stmtMatches) {
    entities.set(Number(m[1]), {
      id: Number(m[1]),
      type: m[2].toUpperCase(),
      rawArgs: m[3],
    });
  }

  const getPt = (refTok?: string): [number, number, number] => {
    const id = parseStepRef(refTok);
    const e = id ? entities.get(id) : undefined;
    if (!e || e.type !== 'IFCCARTESIANPOINT') return [0, 0, 0];
    const coords = parseStepNumTuple(splitTopLevelStepArgs(e.rawArgs)[0]);
    return [coords[0] || 0, coords[1] || 0, coords[2] || 0];
  };

  const getDir = (refTok?: string): [number, number, number] | null => {
    const id = parseStepRef(refTok);
    const e = id ? entities.get(id) : undefined;
    if (!e || e.type !== 'IFCDIRECTION') return null;
    const ratios = parseStepNumTuple(splitTopLevelStepArgs(e.rawArgs)[0]);
    const len = Math.hypot(ratios[0] || 0, ratios[1] || 0, ratios[2] || 0) || 1;
    return [(ratios[0] || 0) / len, (ratios[1] || 0) / len, (ratios[2] || 0) / len];
  };

  interface Transform3D {
    tx: number;
    ty: number;
    tz: number;
    angleXY: number;
  }

  const evalAxisPlacement = (id: number | null): Transform3D => {
    if (!id) return { tx: 0, ty: 0, tz: 0, angleXY: 0 };
    const e = entities.get(id);
    if (!e) return { tx: 0, ty: 0, tz: 0, angleXY: 0 };
    const args = splitTopLevelStepArgs(e.rawArgs);
    const loc = getPt(args[0]);
    const refDir =
      e.type === 'IFCAXIS2PLACEMENT3D' ? getDir(args[2]) : getDir(args[1]);
    const angleXY = refDir ? Math.atan2(refDir[1], refDir[0]) : 0;
    return { tx: loc[0], ty: loc[1], tz: loc[2], angleXY };
  };

  const evalLocalPlacement = (id: number | null, depth = 0): Transform3D => {
    if (!id || depth > 12) return { tx: 0, ty: 0, tz: 0, angleXY: 0 };
    const e = entities.get(id);
    if (!e || e.type !== 'IFCLOCALPLACEMENT') return { tx: 0, ty: 0, tz: 0, angleXY: 0 };
    const args = splitTopLevelStepArgs(e.rawArgs);
    const parent = evalLocalPlacement(parseStepRef(args[0]), depth + 1);
    const rel = evalAxisPlacement(parseStepRef(args[1]));
    const cos = Math.cos(parent.angleXY);
    const sin = Math.sin(parent.angleXY);
    return {
      tx: parent.tx + rel.tx * cos - rel.ty * sin,
      ty: parent.ty + rel.tx * sin + rel.ty * cos,
      tz: parent.tz + rel.tz,
      angleXY: parent.angleXY + rel.angleXY,
    };
  };

  const applyTransform2D = (pt: Point2D, t: Transform3D): Point2D => {
    const cos = Math.cos(t.angleXY);
    const sin = Math.sin(t.angleXY);
    const wx = t.tx + pt[0] * cos - pt[1] * sin;
    const wy = t.ty + pt[0] * sin + pt[1] * cos;
    return [wx, -wy]; // IFC North +Y -> Studio South +Z = -Y
  };

  const extractCurve2D = (curveId: number | null): Point2D[] => {
    if (!curveId) return [];
    const e = entities.get(curveId);
    if (!e) return [];
    const args = splitTopLevelStepArgs(e.rawArgs);
    const ptsTok = args[0] || '';
    const refIds = Array.from(ptsTok.matchAll(/#(\d+)/g)).map((m) => Number(m[1]));
    return refIds.map((pid) => {
      const p = getPt(`#${pid}`);
      return [p[0], p[1]] as Point2D;
    });
  };

  const extractProfile = (
    profId: number | null,
    t: Transform3D
  ): { outer: Point2D[]; hole?: Point2D[] } | null => {
    if (!profId) return null;
    const e = entities.get(profId);
    if (!e) return null;
    const args = splitTopLevelStepArgs(e.rawArgs);

    if (e.type === 'IFCRECTANGLEPROFILEDEF') {
      const pos = evalAxisPlacement(parseStepRef(args[2]));
      const xDim = parseFloat(args[3]) || 0;
      const yDim = parseFloat(args[4]) || 0;
      if (xDim <= 0 || yDim <= 0) return null;
      const hw = xDim / 2;
      const hd = yDim / 2;
      const rawRect: Point2D[] = [
        [-hw, -hd],
        [hw, -hd],
        [hw, hd],
        [-hw, hd],
      ];
      const combined: Transform3D = {
        tx: t.tx + pos.tx * Math.cos(t.angleXY) - pos.ty * Math.sin(t.angleXY),
        ty: t.ty + pos.tx * Math.sin(t.angleXY) + pos.ty * Math.cos(t.angleXY),
        tz: t.tz + pos.tz,
        angleXY: t.angleXY + pos.angleXY,
      };
      return { outer: rawRect.map((p) => applyTransform2D(p, combined)) };
    }

    if (e.type === 'IFCARBITRARYCLOSEDPROFILEDEF' || e.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS') {
      const outerRaw = extractCurve2D(parseStepRef(args[2]));
      if (outerRaw.length < 3) return null;
      const outer = outerRaw.map((p) => applyTransform2D(p, t));
      let hole: Point2D[] | undefined;
      if (e.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS' && args[3]) {
        const innerMatch = args[3].match(/#(\d+)/);
        if (innerMatch) {
          const innerRaw = extractCurve2D(Number(innerMatch[1]));
          if (innerRaw.length >= 3) {
            hole = innerRaw.map((p) => applyTransform2D(p, t));
          }
        }
      }
      return { outer, hole };
    }
    return null;
  };

  // Map spatial relationships: Element/Proxy -> Storey -> Building
  const childToParent = new Map<number, number>();
  for (const e of entities.values()) {
    if (e.type === 'IFCRELAGGREGATES' || e.type === 'IFCRELCONTAINEDINSPATIALSTRUCTURE') {
      const args = splitTopLevelStepArgs(e.rawArgs);
      if (e.type === 'IFCRELAGGREGATES') {
        const parentId = parseStepRef(args[4]);
        const childrenTok = args[5] || '';
        if (parentId) {
          for (const m of childrenTok.matchAll(/#(\d+)/g)) {
            childToParent.set(Number(m[1]), parentId);
          }
        }
      } else {
        const parentId = parseStepRef(args[5]);
        const childrenTok = args[4] || '';
        if (parentId) {
          for (const m of childrenTok.matchAll(/#(\d+)/g)) {
            childToParent.set(Number(m[1]), parentId);
          }
        }
      }
    }
  }

  const findAncestorBuilding = (id: number): { id: number; name: string } | null => {
    let curr: number | undefined = id;
    for (let step = 0; step < 8 && curr; step++) {
      const ent = entities.get(curr);
      if (ent?.type === 'IFCBUILDING') {
        const name = parseStepString(splitTopLevelStepArgs(ent.rawArgs)[2]) || `IFC_Building_${curr}`;
        return { id: curr, name };
      }
      curr = childToParent.get(curr);
    }
    return null;
  };

  const resolveShapeSolidIds = (repId: number | null): number[] => {
    if (!repId) return [];
    const rep = entities.get(repId);
    if (!rep) return [];
    const solidIds: number[] = [];
    for (const m of rep.rawArgs.matchAll(/#(\d+)/g)) {
      const child = entities.get(Number(m[1]));
      if (!child) continue;
      if (child.type === 'IFCEXTRUDEDAREASOLID') {
        solidIds.push(child.id);
      } else if (child.type === 'IFCSHAPEREPRESENTATION') {
        for (const sm of child.rawArgs.matchAll(/#(\d+)/g)) {
          const se = entities.get(Number(sm[1]));
          if (se?.type === 'IFCEXTRUDEDAREASOLID') solidIds.push(se.id);
        }
      }
    }
    return solidIds;
  };

  const volumes = new Map<string, ExtractedVolume>();

  for (const e of entities.values()) {
    if (
      e.type !== 'IFCBUILDINGELEMENTPROXY' &&
      e.type !== 'IFCSLAB' &&
      e.type !== 'IFCWALL' &&
      e.type !== 'IFCWALLSTANDARDCASE' &&
      e.type !== 'IFCBUILDING'
    ) {
      continue;
    }
    const args = splitTopLevelStepArgs(e.rawArgs);
    const placementId = parseStepRef(args[5]);
    const productShapeId = parseStepRef(args[6]);
    const solidIds = resolveShapeSolidIds(productShapeId);
    if (solidIds.length === 0) continue;

    const placeTx = evalLocalPlacement(placementId);
    const parentBld = findAncestorBuilding(e.id);
    const elemName = parseStepString(args[2]) || e.type;
    const key = parentBld ? `bld-${parentBld.id}` : `elem-${e.id}`;
    const displayName = parentBld ? parentBld.name : elemName;

    for (const sId of solidIds) {
      const solid = entities.get(sId);
      if (!solid) continue;
      const sArgs = splitTopLevelStepArgs(solid.rawArgs);
      const profId = parseStepRef(sArgs[0]);
      const solidPos = evalAxisPlacement(parseStepRef(sArgs[1]));
      const depth = parseFloat(sArgs[3]) || 0;
      if (depth <= 0.1) continue;

      const cos = Math.cos(placeTx.angleXY);
      const sin = Math.sin(placeTx.angleXY);
      const combinedTx: Transform3D = {
        tx: placeTx.tx + solidPos.tx * cos - solidPos.ty * sin,
        ty: placeTx.ty + solidPos.tx * sin + solidPos.ty * cos,
        tz: placeTx.tz + solidPos.tz,
        angleXY: placeTx.angleXY + solidPos.angleXY,
      };

      const prof = extractProfile(profId, combinedTx);
      if (!prof || prof.outer.length < 3) continue;
      if (polygonArea(prof.outer) < 9) continue;

      const existing = volumes.get(key);
      if (!existing) {
        volumes.set(key, {
          baseName: displayName,
          isContext: /^context/i.test(displayName),
          explicitFloorCount: parentBld ? 1 : undefined,
          explicitFootprint: prof.outer,
          explicitHole: prof.hole,
          explicitBaseElev: Math.max(0, combinedTx.tz),
          explicitHeight: depth,
          vertices: [],
        });
      } else {
        existing.explicitFloorCount = (existing.explicitFloorCount ?? 1) + 1;
        const currMin = existing.explicitBaseElev ?? 0;
        const currMax = currMin + (existing.explicitHeight ?? 0);
        const nextMin = Math.min(currMin, Math.max(0, combinedTx.tz));
        const nextMax = Math.max(currMax, Math.max(0, combinedTx.tz) + depth);
        existing.explicitBaseElev = nextMin;
        existing.explicitHeight = nextMax - nextMin;
        if (!existing.explicitHole && prof.hole) {
          existing.explicitFootprint = prof.outer;
          existing.explicitHole = prof.hole;
        }
      }
    }
  }

  return finalizeVolumes(volumes, options);
}

/**
 * Parse a Rhino OpenNURBS `.3dm` binary archive using rhino3dm WASM, reconstructing
 * editable buildings & context blocks along with preserved UserStrings (BuildingName, Floors, Use).
 */
export async function parseRhino3dmToMassing(
  bytes: Uint8Array,
  options: { importAsContext?: boolean; targetCenter?: Point2D } = {}
): Promise<ImportedMassingResult> {
  const rhinoModule = await import('rhino3dm');
  const initRhino = rhinoModule.default;
  const rhino = await initRhino();

  const doc = rhino.File3dm.fromByteArray(bytes);
  if (!doc) {
    return {
      buildings: [],
      contextBuildings: [],
      warnings: ['Could not decode binary Rhino .3dm archive.'],
    };
  }

  const volumes = new Map<string, ExtractedVolume>();
  const seenFloorSet = new Map<string, Set<number>>();

  try {
    const layers = doc.layers();
    const layerNames = new Map<number, string>();
    for (let li = 0; li < layers.count; li++) {
      const l = layers.get(li);
      layerNames.set(li, String(l.name || ''));
    }

    const objects = doc.objects();
    for (let i = 0; i < objects.count; i++) {
      const obj = objects.get(i);
      const attrs = obj.attributes();
      const geom = obj.geometry();
      const layerName = layerNames.get(attrs.layerIndex) || '';
      if (/site_boundary/i.test(layerName)) continue;

      const userBldName = attrs.getUserString?.('BuildingName') || '';
      const userFloors = parseInt(attrs.getUserString?.('Floors') || '', 10);
      const userUse = attrs.getUserString?.('Use') || '';
      const rawName = userBldName || String(attrs.name || `Rhino_Block_${i + 1}`);
      if (/^(SiteBoundary|Surface_|TerrainPad_)/i.test(rawName)) continue;

      const isCtx = /context/i.test(layerName) || /^Context_/i.test(rawName);
      const { base } = parseGroupBaseName(rawName);

      const flMatch = String(attrs.name || '').match(/_L(\d+)$/i);
      if (flMatch) {
        if (!seenFloorSet.has(base)) seenFloorSet.set(base, new Set());
        seenFloorSet.get(base)!.add(Number(flMatch[1]));
      }

      const ptsYUp: Array<[number, number, number]> = [];
      const pushVertex = (vp: unknown) => {
        let rx = NaN;
        let ry = NaN;
        let rz = NaN;
        if (Array.isArray(vp) && vp.length >= 3) {
          rx = Number(vp[0]);
          ry = Number(vp[1]);
          rz = Number(vp[2]);
        } else if (vp && typeof vp === 'object') {
          const objVp = vp as { location?: unknown; x?: number; y?: number; z?: number };
          if (Array.isArray(objVp.location) && objVp.location.length >= 3) {
            rx = Number(objVp.location[0]);
            ry = Number(objVp.location[1]);
            rz = Number(objVp.location[2]);
          } else if (typeof objVp.x === 'number') {
            rx = objVp.x;
            ry = Number(objVp.y ?? 0);
            rz = Number(objVp.z ?? 0);
          }
        }
        if (Number.isFinite(rx) && Number.isFinite(ry) && Number.isFinite(rz)) {
          // Rhino Z-up (x, yNorth, zUp) -> Studio Y-up (x, zUp, -yNorth)
          ptsYUp.push([rx, rz, -ry]);
        }
      };

      const anyGeom = geom as unknown as {
        vertices?: () => { count: number; get: (idx: number) => unknown };
        toBrep?: (splitKinkyFaces: boolean) => {
          vertices?: () => { count: number; get: (idx: number) => unknown };
          delete?: () => void;
        } | null;
        getBoundingBox?: (accurate: boolean) => {
          isValid?: boolean;
          min: [number, number, number];
          max: [number, number, number];
        };
      };

      const directVerts = typeof anyGeom.vertices === 'function' ? anyGeom.vertices() : null;
      if (directVerts && directVerts.count > 0) {
        for (let vi = 0; vi < directVerts.count; vi++) {
          pushVertex(directVerts.get(vi));
        }
      } else if (typeof anyGeom.toBrep === 'function') {
        const tempBrep = anyGeom.toBrep(true);
        try {
          const bv = tempBrep && typeof tempBrep.vertices === 'function' ? tempBrep.vertices() : null;
          if (bv && bv.count > 0) {
            for (let vi = 0; vi < bv.count; vi++) {
              pushVertex(bv.get(vi));
            }
          }
        } finally {
          tempBrep?.delete?.();
        }
      }

      if (ptsYUp.length < 3 && typeof anyGeom.getBoundingBox === 'function') {
        const bbox = anyGeom.getBoundingBox(true);
        if (bbox && bbox.isValid !== false && Array.isArray(bbox.min) && Array.isArray(bbox.max)) {
          const [minX, minY, minZ] = bbox.min;
          const [maxX, maxY, maxZ] = bbox.max;
          ptsYUp.push(
            [minX, minZ, -minY],
            [maxX, minZ, -minY],
            [maxX, minZ, -maxY],
            [minX, minZ, -maxY],
            [minX, maxZ, -minY],
            [maxX, maxZ, -minY],
            [maxX, maxZ, -maxY],
            [minX, maxZ, -maxY]
          );
        }
      }

      if (ptsYUp.length < 3) continue;

      const existing = volumes.get(base);
      if (!existing) {
        volumes.set(base, {
          baseName: base,
          isContext: isCtx,
          explicitFloorCount: Number.isFinite(userFloors) && userFloors > 0 ? userFloors : undefined,
          explicitUse: userUse ? guessUseFromString(userUse) : undefined,
          vertices: ptsYUp,
        });
      } else {
        existing.vertices.push(...ptsYUp);
      }
    }
  } finally {
    (doc as unknown as { delete?: () => void }).delete?.();
  }

  for (const [base, set] of seenFloorSet.entries()) {
    const vol = volumes.get(base);
    if (vol && !vol.explicitFloorCount && set.size > 0) {
      vol.explicitFloorCount = set.size;
    }
  }

  return finalizeVolumes(volumes, options);
}

/**
 * Extract largest embedded JPEG scan from a PDF buffer (common in CAD/scan reference sheets),
 * or parse PDF MediaBox page ratio and generate a clean calibrated reference PNG sheet.
 */
export function extractPdfReferencePreview(
  pdfBytes: Uint8Array,
  filename: string
): { dataUrl: string; widthM: number; heightM: number; note: string } {
  // 1. Scan for embedded JPEG stream (0xFF 0xD8 ... 0xFF 0xD9)
  let bestJpg: Uint8Array | null = null;
  for (let i = 0; i < pdfBytes.length - 4; i++) {
    if (pdfBytes[i] === 0xff && pdfBytes[i + 1] === 0xd8 && pdfBytes[i + 2] === 0xff) {
      for (let j = i + 2; j < pdfBytes.length - 1; j++) {
        if (pdfBytes[j] === 0xff && pdfBytes[j + 1] === 0xd9) {
          const candidate = pdfBytes.subarray(i, j + 2);
          if (candidate.length > 2048 && (!bestJpg || candidate.length > bestJpg.length)) {
            bestJpg = candidate;
          }
          i = j + 2;
          break;
        }
      }
    }
  }

  if (bestJpg) {
    let bin = '';
    for (let k = 0; k < bestJpg.length; k++) bin += String.fromCharCode(bestJpg[k]);
    const b64 = btoa(bin);
    return {
      dataUrl: `data:image/jpeg;base64,${b64}`,
      widthM: 220,
      heightM: 156,
      note: 'Extracted embedded raster plan from PDF sheet.',
    };
  }

  // 2. Fallback for vector-only PDF: inspect MediaBox aspect ratio and draw calibrated underlay card
  const asciiHead = new TextDecoder('latin1').decode(pdfBytes.subarray(0, Math.min(pdfBytes.length, 65536)));
  const mb = asciiHead.match(/\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/);
  let ratio = 1.414; // A3 landscape default
  if (mb) {
    const wPt = Math.abs(parseFloat(mb[3]) - parseFloat(mb[1]));
    const hPt = Math.abs(parseFloat(mb[4]) - parseFloat(mb[2]));
    if (wPt > 10 && hPt > 10) ratio = wPt / hPt;
  }

  const widthM = 220;
  const heightM = Math.round(widthM / ratio);

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = Math.max(320, Math.round(960 / ratio));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      for (let x = 40; x < canvas.width; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
      }
      for (let y = 40; y < canvas.height; y += 48) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 4;
      ctx.strokeRect(18, 18, canvas.width - 36, canvas.height - 36);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.fillText(`PDF CAD Reference Sheet: ${filename}`, 42, 64);
      ctx.fillStyle = '#475569';
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('Calibrate Width / Height & Rotation in Edit Overlay Inspector', 42, 98);
      return {
        dataUrl: canvas.toDataURL('image/png'),
        widthM,
        heightM,
        note: 'Vector PDF detected — created calibrated reference grid sheet.',
      };
    }
  }

  return {
    dataUrl: 'data:image/png;base64,',
    widthM,
    heightM,
    note: 'PDF sheet metadata loaded.',
  };
}

/** Load PNG / JPEG / WebP or PDF file into a calibrated ReferenceOverlay payload. */
export async function loadReferenceFileAsOverlay(file: File): Promise<{
  dataUrl: string;
  widthM: number;
  heightM: number;
  note?: string;
}> {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const buf = new Uint8Array(await file.arrayBuffer());
    return extractPdfReferencePreview(buf, file.name);
  }

  const dataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });

  if (!dataUrl || typeof Image === 'undefined') {
    return { dataUrl, widthM: 180, heightM: 140 };
  }

  const dims = await new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 180, h: img.naturalHeight || 140 });
    img.onerror = () => resolve({ w: 180, h: 140 });
    img.src = dataUrl;
  });

  const aspect = dims.w / Math.max(1, dims.h);
  const widthM = 200;
  const heightM = Math.max(40, Math.round(widthM / aspect));
  return { dataUrl, widthM, heightM };
}
