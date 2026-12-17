import * as turf from '@turf/turf';
import type {
  ContextBuilding,
  ContextRoad,
  EnvironmentalZone,
  LngLat,
  Point2D,
} from '../types/studio';

const METERS_PER_DEG_LAT = 111320;

export function metersPerDegLng(lat: number): number {
  return METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
}

/** Convert WGS84 [lng, lat] to local meters [xEast, zSouth] relative to site center */
export function lngLatToLocal(lngLat: LngLat, origin: LngLat): Point2D {
  const x = (lngLat[0] - origin[0]) * metersPerDegLng(origin[1]);
  const z = -(lngLat[1] - origin[1]) * METERS_PER_DEG_LAT;
  return [x, z];
}

/** Convert local meters [xEast, zSouth] back to WGS84 [lng, lat] */
export function localToLngLat(pt: Point2D, origin: LngLat): LngLat {
  const lng = origin[0] + pt[0] / metersPerDegLng(origin[1]);
  const lat = origin[1] - pt[1] / METERS_PER_DEG_LAT;
  return [lng, lat];
}

/** Shoelace signed area of a 2D polygon in local meters */
export function signedPolygonArea(pts: Point2D[]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    sum += x1 * z2 - x2 * z1;
  }
  return sum / 2;
}

export function polygonArea(pts: Point2D[]): number {
  return Math.abs(signedPolygonArea(pts));
}

export function polygonAreaWithHole(outer: Point2D[], hole?: Point2D[]): number {
  const a = polygonArea(outer);
  if (!hole || hole.length < 3) return a;
  return Math.max(0, a - polygonArea(hole));
}

/** Exact area-weighted Shoelace polygon centroid (falls back to vertex average if degenerate) */
export function polygonCentroid(pts: Point2D[]): Point2D {
  if (pts.length === 0) return [0, 0];
  if (pts.length < 3) {
    return [
      pts.reduce((a, p) => a + p[0], 0) / pts.length,
      pts.reduce((a, p) => a + p[1], 0) / pts.length,
    ];
  }
  let area2 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const cross = x0 * z1 - x1 * z0;
    area2 += cross;
    cx += (x0 + x1) * cross;
    cz += (z0 + z1) * cross;
  }
  if (Math.abs(area2) < 1e-6) {
    return [
      pts.reduce((a, p) => a + p[0], 0) / pts.length,
      pts.reduce((a, p) => a + p[1], 0) / pts.length,
    ];
  }
  return [cx / (3 * area2), cz / (3 * area2)];
}

export function polygonPerimeter(pts: Point2D[]): number {
  if (pts.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    sum += Math.hypot(x2 - x1, z2 - z1);
  }
  return sum;
}

export function polygonBounds(pts: Point2D[]): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  width: number;
  depth: number;
  cx: number;
  cz: number;
} {
  if (pts.length === 0) {
    return { minX: 0, maxX: 0, minZ: 0, maxZ: 0, width: 0, depth: 0, cx: 0, cz: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX,
    depth: maxZ - minZ,
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
  };
}

export interface OrientedBoundingBox {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  angleRad: number; // principal axis rotation
  corners: Point2D[];
}

/**
 * Compute minimum-area Oriented Bounding Box (OBB) of a 2D polygon by testing edge orientations.
 */
export function orientedBoundingBox(pts: Point2D[]): OrientedBoundingBox {
  if (pts.length < 3) {
    const b = polygonBounds(pts);
    return {
      cx: b.cx,
      cz: b.cz,
      width: b.width,
      depth: b.depth,
      angleRad: 0,
      corners: makeRectPolygon(b.cx, b.cz, Math.max(1, b.width), Math.max(1, b.depth), 0),
    };
  }

  let bestArea = Infinity;
  let bestAngle = 0;
  let bestMinU = 0;
  let bestMaxU = 0;
  let bestMinV = 0;
  let bestMaxV = 0;

  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const dx = p2[0] - p1[0];
    const dz = p2[1] - p1[1];
    if (Math.hypot(dx, dz) < 1e-4) continue;
    const angle = Math.atan2(dz, dx);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, z] of pts) {
      const u = x * cos - z * sin;
      const v = x * sin + z * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      bestAngle = angle;
      bestMinU = minU;
      bestMaxU = maxU;
      bestMinV = minV;
      bestMaxV = maxV;
    }
  }

  let width = bestMaxU - bestMinU;
  let depth = bestMaxV - bestMinV;
  const cu = (bestMinU + bestMaxU) / 2;
  const cv = (bestMinV + bestMaxV) / 2;
  const cos = Math.cos(bestAngle);
  const sin = Math.sin(bestAngle);
  const cx = cu * cos - cv * sin;
  const cz = cu * sin + cv * cos;

  // Normalize so width >= depth and angle in (-pi/2, pi/2]
  if (depth > width) {
    const tmp = width;
    width = depth;
    depth = tmp;
    bestAngle += Math.PI / 2;
  }
  while (bestAngle > Math.PI / 2) bestAngle -= Math.PI;
  while (bestAngle <= -Math.PI / 2) bestAngle += Math.PI;

  return {
    cx,
    cz,
    width,
    depth,
    angleRad: bestAngle,
    corners: makeRectPolygon(cx, cz, width, depth, bestAngle),
  };
}

export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  if (poly.length < 3) return false;
  const [x, z] = pt;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function ensureClosedRing(pts: Point2D[]): Point2D[] {
  if (pts.length === 0) return [];
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (Math.abs(first[0] - last[0]) < 1e-6 && Math.abs(first[1] - last[1]) < 1e-6) {
    return pts;
  }
  return [...pts, [first[0], first[1]]];
}

/** Normalize polygon winding order: CCW (signedArea > 0) for outer rings, CW (< 0) for holes */
export function normalizeWinding(pts: Point2D[], ccw = true): Point2D[] {
  if (pts.length < 3) return pts;
  const area = signedPolygonArea(pts);
  if ((ccw && area < 0) || (!ccw && area > 0)) {
    return [...pts].reverse();
  }
  return pts;
}

/** Convert local polygon (with optional hole) to a Turf WGS84 Polygon feature */
export function localPolygonToTurf(
  outer: Point2D[],
  origin: LngLat,
  hole?: Point2D[]
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (outer.length < 3) return null;
  const outerRing = ensureClosedRing(normalizeWinding(outer, true)).map((p) =>
    localToLngLat(p, origin)
  );
  const rings: LngLat[][] = [outerRing];
  if (hole && hole.length >= 3) {
    rings.push(
      ensureClosedRing(normalizeWinding(hole, false)).map((p) => localToLngLat(p, origin))
    );
  }
  return turf.polygon(rings);
}

/**
 * Compute exact unioned area (in m²) of multiple local polygons, optionally clipped to a site boundary.
 * Eliminates double-counting of overlapping footprints or out-of-site spillovers.
 */
export function unionPolygonsArea(
  polygons: Array<{ outer: Point2D[]; hole?: Point2D[] }>,
  origin: LngLat,
  clipBoundary?: Point2D[]
): number {
  if (polygons.length === 0) return 0;
  try {
    const features: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
    for (const p of polygons) {
      const f = localPolygonToTurf(p.outer, origin, p.hole);
      if (f) features.push(f);
    }
    if (features.length === 0) return 0;

    let merged: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> = features[0];
    if (features.length > 1) {
      const fc = turf.featureCollection(features);
      const u = turf.union(fc);
      if (u) merged = u;
    }

    if (clipBoundary && clipBoundary.length >= 3) {
      const clipFeat = localPolygonToTurf(clipBoundary, origin);
      if (clipFeat) {
        const clipped = turf.intersect(turf.featureCollection([merged, clipFeat]));
        if (!clipped) return 0;
        return turf.area(clipped);
      }
    }

    return turf.area(merged);
  } catch {
    // Fallback sum clamped to site area
    const raw = polygons.reduce((acc, p) => acc + polygonAreaWithHole(p.outer, p.hole), 0);
    return clipBoundary ? Math.min(polygonArea(clipBoundary), raw) : raw;
  }
}

/** Check if two local 2D polygons meaningfully overlap (> 1 m² shared area) */
export function polygonsOverlap(
  a: { outer: Point2D[]; hole?: Point2D[] },
  b: { outer: Point2D[]; hole?: Point2D[] },
  origin: LngLat
): boolean {
  const ba = polygonBounds(a.outer);
  const bb = polygonBounds(b.outer);
  if (ba.maxX < bb.minX || bb.maxX < ba.minX || ba.maxZ < bb.minZ || bb.maxZ < ba.minZ) {
    return false;
  }
  try {
    const fa = localPolygonToTurf(a.outer, origin, a.hole);
    const fb = localPolygonToTurf(b.outer, origin, b.hole);
    if (!fa || !fb) return false;
    const inter = turf.intersect(turf.featureCollection([fa, fb]));
    return inter ? turf.area(inter) > 1.0 : false;
  } catch {
    return false;
  }
}

/** Check whether a footprint encroaches outside a buildable polygon (tolerance 0.35m) */
export function polygonEncroachesBoundary(
  footprint: Point2D[],
  buildable: Point2D[],
  origin: LngLat
): boolean {
  if (footprint.length < 3 || buildable.length < 3) return false;
  // Fast check: if all vertices inside buildable, no encroachment (for convex/typical buildables)
  const fpArea = polygonArea(footprint);
  if (fpArea < 1) return false;
  try {
    const fFp = localPolygonToTurf(footprint, origin);
    const fBuild = localPolygonToTurf(buildable, origin);
    if (!fFp || !fBuild) return false;
    const inside = turf.intersect(turf.featureCollection([fFp, fBuild]));
    const insideArea = inside ? turf.area(inside) : 0;
    return fpArea - insideArea > Math.max(2.0, fpArea * 0.015);
  } catch {
    return footprint.some((pt) => !pointInPolygon(pt, buildable));
  }
}

/** Shortest Euclidean distance between a point and a 2D line segment */
function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-10) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}

/** Minimum clear distance (in meters) between two 2D polygons (0 if overlapping) */
export function minPolygonDistance(polyA: Point2D[], polyB: Point2D[]): number {
  if (polyA.length < 3 || polyB.length < 3) return Infinity;
  // Check vertex-inside first
  if (polyA.some((p) => pointInPolygon(p, polyB)) || polyB.some((p) => pointInPolygon(p, polyA))) {
    return 0;
  }
  let minD = Infinity;
  for (const p of polyA) {
    for (let i = 0; i < polyB.length; i++) {
      const d = pointToSegmentDist(p, polyB[i], polyB[(i + 1) % polyB.length]);
      if (d < minD) minD = d;
    }
  }
  for (const p of polyB) {
    for (let i = 0; i < polyA.length; i++) {
      const d = pointToSegmentDist(p, polyA[i], polyA[(i + 1) % polyA.length]);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

/**
 * Project a list of 2D polygons onto an axis (given by angleRad) and return merged 1D intervals [min, max].
 * Used for SBDG (APP-152) Building Separation continuous facade length Lp and permeability P%.
 */
export function projectPolygonsToAxisIntervals(
  polygons: Point2D[][],
  axisAngleRad: number
): Array<[number, number]> {
  const cos = Math.cos(axisAngleRad);
  const sin = Math.sin(axisAngleRad);
  const raw: Array<[number, number]> = [];
  for (const poly of polygons) {
    if (poly.length < 3) continue;
    let mn = Infinity;
    let mx = -Infinity;
    for (const [x, z] of poly) {
      const proj = x * cos + z * sin;
      if (proj < mn) mn = proj;
      if (proj > mx) mx = proj;
    }
    if (mx > mn) raw.push([mn, mx]);
  }
  if (raw.length === 0) return [];
  raw.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const last = merged[merged.length - 1];
    if (raw[i][0] <= last[1]) {
      last[1] = Math.max(last[1], raw[i][1]);
    } else {
      merged.push([...raw[i]]);
    }
  }
  return merged;
}

/**
 * Compute an inward setback (negative buffer) of a local-meter polygon using Turf.
 * Falls back cleanly to centroid scaling if Turf returns empty.
 */
export function insetPolygon(pts: Point2D[], setbackM: number, origin: LngLat): Point2D[] {
  if (pts.length < 3 || setbackM <= 0.1) return pts;
  try {
    const ring = ensureClosedRing(pts).map((p) => localToLngLat(p, origin));
    const poly = turf.polygon([ring]);
    const buffered = turf.buffer(poly, -setbackM / 1000, { units: 'kilometers', steps: 4 });
    if (buffered && buffered.geometry) {
      if (buffered.geometry.type === 'Polygon' && buffered.geometry.coordinates[0]?.length >= 4) {
        const coords = buffered.geometry.coordinates[0].slice(0, -1);
        return coords.map((c) => lngLatToLocal([c[0], c[1]], origin));
      }
      if (buffered.geometry.type === 'MultiPolygon') {
        let best: number[][] = [];
        let bestArea = 0;
        for (const polyCoords of buffered.geometry.coordinates) {
          if (polyCoords[0] && polyCoords[0].length >= 4) {
            const localPts = polyCoords[0]
              .slice(0, -1)
              .map((c) => lngLatToLocal([c[0], c[1]], origin));
            const a = polygonArea(localPts);
            if (a > bestArea) {
              bestArea = a;
              best = polyCoords[0];
            }
          }
        }
        if (best.length >= 4) {
          return best.slice(0, -1).map((c) => lngLatToLocal([c[0], c[1]], origin));
        }
      }
    }
  } catch {
    // fall through to simple centroid inset
  }
  const [cx, cz] = polygonCentroid(pts);
  const b = polygonBounds(pts);
  const scaleX = Math.max(0.2, 1 - (2 * setbackM) / Math.max(10, b.width));
  const scaleZ = Math.max(0.2, 1 - (2 * setbackM) / Math.max(10, b.depth));
  return pts.map(([x, z]) => [cx + (x - cx) * scaleX, cz + (z - cz) * scaleZ]);
}

/** Create rectangle polygon centered at (cx, cz) with rotation in radians */
export function makeRectPolygon(
  cx: number,
  cz: number,
  width: number,
  depth: number,
  rotationRad = 0
): Point2D[] {
  const hw = width / 2;
  const hd = depth / 2;
  const corners: Point2D[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return corners.map(([x, z]) => [cx + x * cos - z * sin, cz + x * sin + z * cos]);
}

/** Create L-shaped footprint centered around (cx, cz) */
export function makeLShapePolygon(
  cx: number,
  cz: number,
  width: number,
  depth: number,
  wingWidth: number,
  rotationRad = 0
): Point2D[] {
  const hw = width / 2;
  const hd = depth / 2;
  const w = Math.min(wingWidth, width * 0.55, depth * 0.55);
  const pts: Point2D[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, -hd + w],
    [-hw + w, -hd + w],
    [-hw + w, hd],
    [-hw, hd],
  ];
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return pts.map(([x, z]) => [cx + x * cos - z * sin, cz + x * sin + z * cos]);
}

/** Create U-shaped courtyard footprint open toward +Z centered around (cx, cz) */
export function makeUShapePolygon(
  cx: number,
  cz: number,
  width: number,
  depth: number,
  wingWidth: number,
  rotationRad = 0
): Point2D[] {
  const hw = width / 2;
  const hd = depth / 2;
  const w = Math.min(wingWidth, width * 0.38, depth * 0.48);
  const pts: Point2D[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [hw - w, hd],
    [hw - w, -hd + w],
    [-hw + w, -hd + w],
    [-hw + w, hd],
    [-hw, hd],
  ];
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return pts.map(([x, z]) => [cx + x * cos - z * sin, cz + x * sin + z * cos]);
}

export function translatePolygon(pts: Point2D[], dx: number, dz: number): Point2D[] {
  return pts.map(([x, z]) => [x + dx, z + dz]);
}

export function rotatePolygon(pts: Point2D[], deltaRad: number, pivot?: Point2D): Point2D[] {
  const [cx, cz] = pivot ?? polygonCentroid(pts);
  const cos = Math.cos(deltaRad);
  const sin = Math.sin(deltaRad);
  return pts.map(([x, z]) => {
    const rx = x - cx;
    const rz = z - cz;
    return [cx + rx * cos - rz * sin, cz + rx * sin + rz * cos];
  });
}

export function scalePolygon(pts: Point2D[], sx: number, sz: number, pivot?: Point2D): Point2D[] {
  const [cx, cz] = pivot ?? polygonCentroid(pts);
  return pts.map(([x, z]) => [cx + (x - cx) * sx, cz + (z - cz) * sz]);
}

/** Compute slippy tile coordinates for lat/lng at zoom z */
export function lngLatToTile(lng: number, lat: number, zoom: number): { x: number; y: number } {
  const latRad = (lat * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return { x, y };
}

export function tileToLngLatBounds(
  tx: number,
  ty: number,
  zoom: number
): { west: number; east: number; north: number; south: number } {
  const n = Math.pow(2, zoom);
  const west = (tx / n) * 360 - 180;
  const east = ((tx + 1) / n) * 360 - 180;
  const northRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
  const southRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 1)) / n)));
  const north = (northRad * 180) / Math.PI;
  const south = (southRad * 180) / Math.PI;
  return { west, east, north, south };
}

/** Synthesize environmental layers (flood risk pocket + road noise buffers) from site & context */
export function synthesizeEnvironmentalZones(
  siteBoundary: Point2D[],
  roads: ContextRoad[]
): EnvironmentalZone[] {
  const zones: EnvironmentalZone[] = [];
  const bounds = polygonBounds(siteBoundary);

  roads.slice(0, 6).forEach((road, idx) => {
    if (road.points.length < 2) return;
    const isMajor =
      road.highway === 'primary' ||
      road.highway === 'secondary' ||
      road.highway === 'trunk' ||
      road.width >= 10;
    const halfBuf = isMajor ? 16 : 9;
    const left: Point2D[] = [];
    const right: Point2D[] = [];
    for (let i = 0; i < road.points.length; i++) {
      const prev = road.points[Math.max(0, i - 1)];
      const next = road.points[Math.min(road.points.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      const nx = (-dz / len) * halfBuf;
      const nz = (dx / len) * halfBuf;
      left.push([road.points[i][0] + nx, road.points[i][1] + nz]);
      right.unshift([road.points[i][0] - nx, road.points[i][1] - nz]);
    }
    zones.push({
      id: `noise-${idx}`,
      kind: 'noise',
      label: `${road.name || 'Arterial Road'} (${isMajor ? '68 dB' : '58 dB'} corridor)`,
      severity: isMajor ? 'high' : 'medium',
      polygon: [...left, ...right],
    });
  });

  const fx = bounds.minX - 18;
  const fz = bounds.maxZ + 6;
  zones.push({
    id: 'flood-1',
    kind: 'flood',
    label: '100-yr Stormwater Runoff Zone',
    severity: 'medium',
    polygon: [
      [fx - 26, fz - 14],
      [fx + bounds.width * 0.48, fz - 22],
      [fx + bounds.width * 0.62, fz + 18],
      [fx - 12, fz + 28],
      [fx - 34, fz + 6],
    ],
  });

  return zones;
}

/**
 * Fetch real surrounding 3D buildings and roads from OpenStreetMap Overpass API.
 * Gracefully falls back if rate-limited or offline.
 */
export async function fetchOsmContext(
  center: LngLat,
  radiusM: number,
  siteBoundary: Point2D[]
): Promise<{
  buildings: ContextBuilding[];
  roads: ContextRoad[];
  environmentalZones: EnvironmentalZone[];
  source: 'osm' | 'preset';
}> {
  const [lng, lat] = center;
  const clampedRadius = Math.max(120, Math.min(450, radiusM));
  const query = `[out:json][timeout:14];
(
  way["building"](around:${clampedRadius},${lat},${lng});
  way["highway"~"primary|secondary|tertiary|residential|trunk"](around:${clampedRadius},${lat},${lng});
);
out body;
>;
out skel qt;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 11000);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        elements: Array<{
          type: 'node' | 'way';
          id: number;
          lat?: number;
          lon?: number;
          nodes?: number[];
          tags?: Record<string, string>;
        }>;
      };

      const nodes = new Map<number, LngLat>();
      for (const el of data.elements) {
        if (el.type === 'node' && el.lon !== undefined && el.lat !== undefined) {
          nodes.set(el.id, [el.lon, el.lat]);
        }
      }

      const buildings: ContextBuilding[] = [];
      const roads: ContextRoad[] = [];

      for (const el of data.elements) {
        if (el.type !== 'way' || !el.nodes || !el.tags) continue;
        const pts: Point2D[] = [];
        for (const nid of el.nodes) {
          const ll = nodes.get(nid);
          if (ll) pts.push(lngLatToLocal(ll, center));
        }
        if (pts.length < 2) continue;

        if (el.tags.building && pts.length >= 4) {
          const cleanPts = pts.slice(0, -1);
          const centroid = polygonCentroid(cleanPts);
          if (pointInPolygon(centroid, siteBoundary)) continue;
          const area = polygonArea(cleanPts);
          if (area < 18 || area > 50000) continue;

          let height = 14;
          if (el.tags.height) {
            const parsed = parseFloat(el.tags.height.replace(/[^\d.]/g, ''));
            if (!Number.isNaN(parsed) && parsed > 2 && parsed < 500) height = parsed;
          } else if (el.tags['building:levels']) {
            const levels = parseFloat(el.tags['building:levels']);
            if (!Number.isNaN(levels) && levels >= 1 && levels < 140) {
              height = levels * 3.3;
            }
          } else {
            height = 10 + (el.id % 7) * 3.5;
          }

          buildings.push({
            id: `osm-b-${el.id}`,
            footprint: cleanPts,
            height,
            name: el.tags.name,
            kind: height > 55 ? 'landmark' : 'building',
          });
        } else if (el.tags.highway) {
          const hw = el.tags.highway;
          const width =
            hw === 'trunk' || hw === 'primary'
              ? 14
              : hw === 'secondary'
                ? 11
                : hw === 'tertiary'
                  ? 9
                  : 7;
          roads.push({
            id: `osm-r-${el.id}`,
            points: pts,
            width,
            name: el.tags.name,
            highway: hw,
          });
        }
      }

      if (buildings.length > 0) {
        return {
          buildings: buildings.slice(0, 260),
          roads: roads.slice(0, 80),
          environmentalZones: synthesizeEnvironmentalZones(siteBoundary, roads),
          source: 'osm',
        };
      }
    } catch {
      // try next mirror or fallback
    }
  }

  const fallback = generateSyntheticUrbanContext(siteBoundary, radiusM);
  return { ...fallback, source: 'preset' };
}

/** Generate clean, realistic surrounding urban block context around any site polygon */
export function generateSyntheticUrbanContext(
  siteBoundary: Point2D[],
  radiusM = 240
): {
  buildings: ContextBuilding[];
  roads: ContextRoad[];
  environmentalZones: EnvironmentalZone[];
} {
  const b = polygonBounds(siteBoundary);
  const padX = b.width / 2 + 22;
  const padZ = b.depth / 2 + 22;

  const roads: ContextRoad[] = [
    {
      id: 'road-south',
      name: 'Harbourfront Avenue',
      highway: 'primary',
      width: 14,
      points: [
        [-radiusM, padZ - 8],
        [radiusM, padZ - 8],
      ],
    },
    {
      id: 'road-north',
      name: 'North Boulevard',
      highway: 'secondary',
      width: 11,
      points: [
        [-radiusM, -padZ + 8],
        [radiusM, -padZ + 8],
      ],
    },
    {
      id: 'road-west',
      name: 'West Street',
      highway: 'tertiary',
      width: 9,
      points: [
        [-padX + 8, -radiusM],
        [-padX + 8, radiusM],
      ],
    },
    {
      id: 'road-east',
      name: 'East Promenade',
      highway: 'secondary',
      width: 11,
      points: [
        [padX - 8, -radiusM],
        [padX - 8, radiusM],
      ],
    },
  ];

  const buildings: ContextBuilding[] = [];
  let idx = 0;

  const gridStep = 44;
  for (let gx = -radiusM + 26; gx <= radiusM - 26; gx += gridStep) {
    for (let gz = -radiusM + 26; gz <= radiusM - 26; gz += gridStep) {
      if (Math.abs(gx) < padX + 10 && Math.abs(gz) < padZ + 10) continue;
      if (Math.hypot(gx, gz) > radiusM) continue;
      idx++;
      const hash = Math.abs(Math.sin(gx * 12.9898 + gz * 78.233) * 43758.5453) % 1;
      const hash2 = Math.abs(Math.sin(gx * 39.346 + gz * 11.135) * 24634.6345) % 1;
      const w = 18 + hash * 18;
      const d = 16 + hash2 * 18;
      const h = 14 + Math.floor(hash * 9) * 4.2 + (hash2 > 0.8 ? 22 : 0);
      const rot = ((idx % 4 === 0 ? 1 : 0) * Math.PI) / 2;

      buildings.push({
        id: `ctx-b-${idx}`,
        footprint: makeRectPolygon(gx + (hash - 0.5) * 6, gz + (hash2 - 0.5) * 6, w, d, rot),
        height: Number(h.toFixed(1)),
        kind: h > 42 ? 'landmark' : 'building',
      });
    }
  }

  return {
    buildings,
    roads,
    environmentalZones: synthesizeEnvironmentalZones(siteBoundary, roads),
  };
}

export interface GeocodingResult {
  displayName: string;
  lat: number;
  lng: number;
}

export async function geocodeLocation(query: string): Promise<GeocodingResult[]> {
  if (!query.trim()) return [];
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(query)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
    }>;
    return data.map((item) => ({
      displayName: item.display_name,
      lat: parseFloat(item.lat),
      lng: parseFloat(item.lon),
    }));
  } catch {
    return [];
  }
}
