import type {
  BuildingMetrics,
  Point2D,
  ProposedBuilding,
  SiteDefinition,
  SiteSurface,
  TerrainPad,
  TreeLine,
} from '../types/studio';
import {
  pointInPolygon,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  signedPolygonArea,
} from './geo';

export type SpineAlignment = 'left' | 'center' | 'right';

/**
 * Convert an open 2+ point spine polyline into a closed mitered footprint polygon.
 * Clamps extreme acute-angle miters so multi-segment footprints (L, U, Z) never self-intersect.
 */
export function buildSpineFootprint(
  spine: Point2D[],
  widthM: number,
  alignment: SpineAlignment = 'center'
): Point2D[] {
  if (spine.length < 2) return [];
  const w = Math.max(4, Math.min(80, widthM));
  const leftDist = alignment === 'center' ? w / 2 : alignment === 'left' ? w : 0;
  const rightDist = alignment === 'center' ? w / 2 : alignment === 'right' ? w : 0;

  // Deduplicate consecutive near-identical points
  const pts: Point2D[] = [spine[0]];
  for (let i = 1; i < spine.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.hypot(spine[i][0] - prev[0], spine[i][1] - prev[1]) >= 0.5) {
      pts.push(spine[i]);
    }
  }
  if (pts.length < 2) return [];

  // Precompute segment right-hand normals: for direction (dx, dz), right normal is (-dz, dx)
  const segNormals: Point2D[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dz = pts[i + 1][1] - pts[i][1];
    const len = Math.max(1e-6, Math.hypot(dx, dz));
    segNormals.push([-dz / len, dx / len]);
  }

  const leftRail: Point2D[] = [];
  const rightRail: Point2D[] = [];

  for (let i = 0; i < pts.length; i++) {
    const [px, pz] = pts[i];
    let nx: number;
    let nz: number;
    let miterScale = 1;

    if (i === 0) {
      [nx, nz] = segNormals[0];
    } else if (i === pts.length - 1) {
      [nx, nz] = segNormals[segNormals.length - 1];
    } else {
      const n1 = segNormals[i - 1];
      const n2 = segNormals[i];
      const bx = n1[0] + n2[0];
      const bz = n1[1] + n2[1];
      const bLen = Math.hypot(bx, bz);
      if (bLen < 1e-4) {
        [nx, nz] = n1;
      } else {
        nx = bx / bLen;
        nz = bz / bLen;
        const dot = nx * n1[0] + nz * n1[1];
        miterScale = Math.min(2.2, 1 / Math.max(0.45, dot));
      }
    }

    // Left is opposite right-normal (-nx, -nz); Right is (+nx, +nz)
    leftRail.push([px - nx * leftDist * miterScale, pz - nz * leftDist * miterScale]);
    rightRail.push([px + nx * rightDist * miterScale, pz + nz * rightDist * miterScale]);
  }

  return [...leftRail, ...rightRail.reverse()];
}

/**
 * Push or pull one edge of a polygon outward (+signedDeltaM) or inward (-signedDeltaM)
 * along the edge's outward normal, preserving winding and rejecting inverted/tiny edits.
 */
export function pushPullPolygonEdge(
  footprint: Point2D[],
  edgeIndex: number,
  signedDeltaM: number
): Point2D[] {
  const n = footprint.length;
  if (n < 3 || edgeIndex < 0 || edgeIndex >= n || Math.abs(signedDeltaM) < 1e-4) {
    return footprint;
  }

  const areaSigned = signedPolygonArea(footprint);
  if (Math.abs(areaSigned) < 1) return footprint;

  const i1 = edgeIndex % n;
  const i2 = (edgeIndex + 1) % n;
  const p1 = footprint[i1];
  const p2 = footprint[i2];
  const dx = p2[0] - p1[0];
  const dz = p2[1] - p1[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return footprint;

  const sign = areaSigned >= 0 ? 1 : -1;
  const outX = (sign * dz) / len;
  const outZ = (-sign * dx) / len;

  const next: Point2D[] = footprint.map((pt, idx) =>
    idx === i1 || idx === i2
      ? [
          Number((pt[0] + outX * signedDeltaM).toFixed(3)),
          Number((pt[1] + outZ * signedDeltaM).toFixed(3)),
        ]
      : pt
  );

  const nextSigned = signedPolygonArea(next);
  if (Math.abs(nextSigned) < 9) return footprint;
  if ((areaSigned > 0 && nextSigned < 0) || (areaSigned < 0 && nextSigned > 0)) {
    return footprint;
  }
  return next;
}

/** Fillet vertices of a polygon using quadratic Bezier arcs when radiusM > 0.1 */
export function filletPolygonCorners(
  poly: Point2D[],
  radiusM: number,
  segments = 3
): Point2D[] {
  if (!poly || poly.length < 3 || radiusM <= 0.1) return poly;
  const out: Point2D[] = [];
  const n = poly.length;

  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const d1 = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    const d2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    if (d1 < 0.5 || d2 < 0.5) {
      out.push(curr);
      continue;
    }
    const r = Math.min(radiusM, d1 * 0.4, d2 * 0.4);
    const pStart: Point2D = [
      curr[0] - ((curr[0] - prev[0]) / d1) * r,
      curr[1] - ((curr[1] - prev[1]) / d1) * r,
    ];
    const pEnd: Point2D = [
      curr[0] + ((next[0] - curr[0]) / d2) * r,
      curr[1] + ((next[1] - curr[1]) / d2) * r,
    ];
    out.push(pStart);
    for (let s = 1; s < segments; s++) {
      const t = s / segments;
      const omt = 1 - t;
      out.push([
        omt * omt * pStart[0] + 2 * omt * t * curr[0] + t * t * pEnd[0],
        omt * omt * pStart[1] + 2 * omt * t * curr[1] + t * t * pEnd[1],
      ]);
    }
    out.push(pEnd);
  }
  return out;
}

/** Deterministic gentle site terrain height (m relative to site formation datum) at [x, z] */
export function sampleExistingTerrainOffsetM(x: number, z: number): number {
  return (
    Math.sin(x * 0.018) * 1.15 +
    Math.cos(z * 0.021) * 0.95 +
    Math.sin((x + z) * 0.009) * 0.7
  );
}

export interface PadCutFillDetail {
  id: string;
  name: string;
  areaSqm: number;
  targetElevationM: number;
  cutBcm: number;
  fillCcm: number;
}

/**
 * Compute bank cut (BCM) and compacted fill (CCM, 1.12x factor) earthworks volumes for terrain pads,
 * honoring gradingMode ('cut-and-fill' | 'cut-only' | 'fill-only') and cornerRadiusM filleting.
 */
export function computeCutAndFill(
  _site: SiteDefinition,
  pads: TerrainPad[]
): { cutBcm: number; fillCcm: number; padDetails: PadCutFillDetail[] } {
  if (!pads || pads.length === 0) {
    return { cutBcm: 0, fillCcm: 0, padDetails: [] };
  }

  let totalCut = 0;
  let totalFill = 0;
  const padDetails: PadCutFillDetail[] = [];
  const COMPACTION_FACTOR = 1.12;

  for (const pad of pads) {
    const poly = filletPolygonCorners(pad.polygon, pad.cornerRadiusM ?? 0);
    const areaSqm = polygonArea(poly);
    const mode = pad.gradingMode ?? 'cut-and-fill';
    if (areaSqm < 1 || poly.length < 3) {
      padDetails.push({
        id: pad.id,
        name: pad.name,
        areaSqm: 0,
        targetElevationM: pad.targetElevationM,
        cutBcm: 0,
        fillCcm: 0,
      });
      continue;
    }

    const b = polygonBounds(poly);
    const step = Math.max(2, Math.min(6, Math.sqrt(areaSqm) / 7));
    let cutDepthSum = 0;
    let fillDepthSum = 0;
    let hits = 0;

    for (let gx = b.minX + step * 0.5; gx <= b.maxX; gx += step) {
      for (let gz = b.minZ + step * 0.5; gz <= b.maxZ; gz += step) {
        if (!pointInPolygon([gx, gz], poly)) continue;
        hits++;
        const existingRelM = sampleExistingTerrainOffsetM(gx, gz);
        const diff = existingRelM - pad.targetElevationM;
        if (diff > 0 && mode !== 'fill-only') cutDepthSum += diff;
        else if (diff < 0 && mode !== 'cut-only') fillDepthSum += -diff;
      }
    }

    let cutBcm = 0;
    let fillCcm = 0;
    if (hits > 0) {
      cutBcm = (cutDepthSum / hits) * areaSqm;
      fillCcm = (fillDepthSum / hits) * areaSqm * COMPACTION_FACTOR;
    } else {
      const c = polygonCentroid(poly);
      const diff = sampleExistingTerrainOffsetM(c[0], c[1]) - pad.targetElevationM;
      if (diff > 0 && mode !== 'fill-only') cutBcm = diff * areaSqm;
      else if (diff < 0 && mode !== 'cut-only') fillCcm = -diff * areaSqm * COMPACTION_FACTOR;
    }

    totalCut += cutBcm;
    totalFill += fillCcm;
    padDetails.push({
      id: pad.id,
      name: pad.name,
      areaSqm: Math.round(areaSqm),
      targetElevationM: pad.targetElevationM,
      cutBcm: Math.round(cutBcm),
      fillCcm: Math.round(fillCcm),
    });
  }

  return {
    cutBcm: Math.round(totalCut),
    fillCcm: Math.round(totalFill),
    padDetails,
  };
}

/** Sample tree coordinates [x, z] along a TreeLine polyline at uniform spacingM intervals */
export function sampleTreeLinePositions(treeLine: TreeLine): Point2D[] {
  const pts = treeLine.points;
  if (!pts || pts.length === 0) return [];
  if (pts.length === 1) return [pts[0]];

  const spacing = Math.max(2, treeLine.spacingM || 8);
  const out: Point2D[] = [pts[0]];
  let carry = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[i + 1];
    const segLen = Math.hypot(x2 - x1, z2 - z1);
    if (segLen < 0.1) continue;

    let dist = spacing - carry;
    while (dist <= segLen + 1e-6) {
      const t = dist / segLen;
      out.push([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t]);
      dist += spacing;
    }
    carry = segLen - (dist - spacing);
  }

  return out;
}

import { solveParkingLayout } from './parkingSolver';

/** Estimate parking stall count from geometric solver (when parkingParams set) or gross area rule */
export function computeParkingBays(surface: SiteSurface): number {
  if (surface.kind !== 'parking') return 0;
  if (surface.parkingParams) {
    const geom = solveParkingLayout(surface);
    if (geom.totalBays > 0) return geom.totalBays;
  }
  const area = polygonArea(surface.polygon);
  if (area < 10) return 0;
  const levels = Math.max(1, Math.round(surface.levels ?? 1));
  const areaPerBay =
    !surface.parkingKind || surface.parkingKind === 'surface' ? 28 : 32;
  return Math.max(1, Math.floor((area * levels) / areaPerBay));
}

/** Estimate number of vertical circulation cores for a building */
export function computeBuildingCores(
  building: ProposedBuilding,
  footprintSqm: number
): number {
  if (footprintSqm < 40) return 1;
  const b = polygonBounds(building.footprint);
  const spanMax = Math.max(b.width, b.depth);
  const spanMin = Math.max(6, Math.min(b.width, b.depth));
  const aspect = spanMax / spanMin;
  const baseCores = Math.max(1, Math.ceil(footprintSqm / 550));
  const exitSpan = building.typePlan?.doubleExitDistM ?? 42;
  const lengthCores =
    building.typePlan && building.typePlan.corePlacement !== 'distributed'
      ? 1
      : Math.max(1, Math.ceil(spanMax / Math.max(18, exitSpan)));
  return Math.max(baseCores, aspect > 2.2 ? lengthCores : 1);
}

export interface ZoneStatSummary {
  zoneId: string;
  zoneName: string;
  areaSqm: number;
  buildingCount: number;
  gfaSqm: number;
  giaSqm: number;
  niaSqm: number;
  cores: number;
  footprintSqm: number;
  units: number;
  parkAreaSqm: number;
  roadAreaSqm: number;
  parkingBays: number;
}

/** Aggregate building & surface KPIs inside each user-drawn Statistics Zone polygon */
export function computeZonedStats(
  buildings: ProposedBuilding[],
  buildingMetrics: BuildingMetrics[],
  surfaces: SiteSurface[]
): ZoneStatSummary[] {
  const statZones = surfaces.filter((s) => s.kind === 'statistics-zone');
  if (statZones.length === 0) return [];

  const metricById = new Map(buildingMetrics.map((m) => [m.id, m]));
  return statZones.map((zone) => {
    let buildingCount = 0;
    let gfaSqm = 0;
    let giaSqm = 0;
    let niaSqm = 0;
    let cores = 0;
    let footprintSqm = 0;
    let units = 0;
    let parkAreaSqm = 0;
    let roadAreaSqm = 0;
    let parkingBays = 0;

    for (const b of buildings) {
      const centroid = polygonCentroid(b.footprint);
      if (!pointInPolygon(centroid, zone.polygon)) continue;
      const m = metricById.get(b.id);
      if (!m) continue;
      buildingCount++;
      gfaSqm += m.gfaSqm;
      giaSqm += m.gfaSqm * 0.94;
      niaSqm += m.nfaSqm;
      footprintSqm += m.footprintSqm;
      units += m.unitCount;
      cores += computeBuildingCores(b, m.footprintSqm);
    }

    for (const s of surfaces) {
      if (s.kind === 'statistics-zone' || s.kind === 'generative-zone') continue;
      const sc = polygonCentroid(s.polygon);
      if (!pointInPolygon(sc, zone.polygon)) continue;
      const area = polygonArea(s.polygon);
      if (s.kind === 'park') parkAreaSqm += area;
      else if (s.kind === 'road') roadAreaSqm += area;
      else if (s.kind === 'parking') parkingBays += computeParkingBays(s);
    }

    return {
      zoneId: zone.id,
      zoneName: zone.name,
      areaSqm: Math.round(polygonArea(zone.polygon)),
      buildingCount,
      gfaSqm: Math.round(gfaSqm),
      giaSqm: Math.round(giaSqm),
      niaSqm: Math.round(niaSqm),
      cores,
      footprintSqm: Math.round(footprintSqm),
      units,
      parkAreaSqm: Math.round(parkAreaSqm),
      roadAreaSqm: Math.round(roadAreaSqm),
      parkingBays,
    };
  });
}

/** Deterministic seeded context tree positions outside site boundary & context buildings */
export function generateProceduralContextTrees(
  site: SiteDefinition,
  count = 160
): Array<{ x: number; z: number; height: number; radius: number }> {
  const b = polygonBounds(site.boundary);
  const spread = Math.max(b.width, b.depth, 160) * 1.65;
  const trees: Array<{ x: number; z: number; height: number; radius: number }> = [];

  for (let i = 0; i < count * 2 && trees.length < count; i++) {
    const h1 = Math.abs(Math.sin(i * 12.9898 + b.cx * 0.13) * 43758.5453) % 1;
    const h2 = Math.abs(Math.sin(i * 78.233 + b.cz * 0.17) * 24634.6345) % 1;
    const h3 = Math.abs(Math.sin(i * 45.164 + 7.1) * 19283.41) % 1;

    const x = b.cx + (h1 - 0.5) * spread * 2;
    const z = b.cz + (h2 - 0.5) * spread * 2;
    const pt: Point2D = [x, z];

    if (pointInPolygon(pt, site.boundary)) continue;
    let insideCtx = false;
    for (const ctx of site.contextBuildings) {
      if (pointInPolygon(pt, ctx.footprint)) {
        insideCtx = true;
        break;
      }
    }
    if (insideCtx) continue;

    trees.push({
      x,
      z,
      height: 5.5 + h3 * 6.5,
      radius: 2.2 + h3 * 1.8,
    });
  }

  return trees;
}
