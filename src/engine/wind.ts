import type {
  Point2D,
  ProposedBuilding,
  SiteDefinition,
  WindAnalysisSummary,
  WindGridCell,
  WindStreamline,
} from '../types/studio';
import { pointInPolygon, polygonArea, polygonBounds, polygonCentroid } from './geo';
import { computeBuildingTotalHeight } from './kpi';

const COMPASS_8: Array<{ angleDeg: number; label: string }> = [
  { angleDeg: 0, label: 'N' },
  { angleDeg: 45, label: 'NE' },
  { angleDeg: 90, label: 'E' },
  { angleDeg: 135, label: 'SE' },
  { angleDeg: 180, label: 'S' },
  { angleDeg: 225, label: 'SW' },
  { angleDeg: 270, label: 'W' },
  { angleDeg: 315, label: 'NW' },
];

const COMPASS_16 = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
];

export function compassLabelFromDeg(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  return COMPASS_16[idx];
}

interface ProjectedObstacle {
  baseElev: number;
  topY: number;
  ownHeight: number;
  minAlong: number;
  maxAlong: number;
  minCross: number;
  maxCross: number;
  cAlong: number;
  cCross: number;
  width: number;
  depth: number;
  isProposed: boolean;
  footprint: Point2D[];
  hole?: Point2D[];
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    if (sorted[i][0] <= last[1]) {
      last[1] = Math.max(last[1], sorted[i][1]);
    } else {
      merged.push([sorted[i][0], sorted[i][1]]);
    }
  }
  return merged;
}

/**
 * Compute exact unioned vertical silhouette Frontal Area Ratio (FAR_theta = A_frontal / A_site)
 * for proposed buildings along a given wind azimuth (degrees clockwise from North).
 */
export function computeDirectionalFrontalAreaRatio(
  siteAreaSqm: number,
  buildings: ProposedBuilding[],
  windDirectionDeg: number
): number {
  if (buildings.length === 0 || siteAreaSqm <= 1) return 0;

  const rad = (windDirectionDeg * Math.PI) / 180;
  // Cross-wind unit vector perpendicular to wind direction
  const perpX = Math.cos(rad);
  const perpZ = Math.sin(rad);

  const items: Array<{ base: number; top: number; pMin: number; pMax: number }> = [];
  const ySet = new Set<number>();

  for (const b of buildings) {
    if (b.footprint.length < 3) continue;
    const base = Math.max(0, b.baseElevation);
    const top = computeBuildingTotalHeight(b);
    if (top <= base + 0.05) continue;

    let pMin = Infinity;
    let pMax = -Infinity;
    for (const [x, z] of b.footprint) {
      const p = x * perpX + z * perpZ;
      if (p < pMin) pMin = p;
      if (p > pMax) pMax = p;
    }
    if (pMax <= pMin) continue;

    items.push({ base, top, pMin, pMax });
    ySet.add(base);
    ySet.add(top);
  }

  if (items.length === 0) return 0;

  const ys = Array.from(ySet).sort((a, b) => a - b);
  let totalSilhouetteSqm = 0;

  for (let i = 0; i < ys.length - 1; i++) {
    const y0 = ys[i];
    const y1 = ys[i + 1];
    const dh = y1 - y0;
    if (dh <= 1e-4) continue;

    const rawIntervals: Array<[number, number]> = [];
    for (const it of items) {
      if (it.base <= y0 + 1e-4 && it.top >= y1 - 1e-4) {
        rawIntervals.push([it.pMin, it.pMax]);
      }
    }
    if (rawIntervals.length === 0) continue;

    const merged = mergeIntervals(rawIntervals);
    let bandWidth = 0;
    for (const [s, e] of merged) {
      bandWidth += e - s;
    }
    totalSilhouetteSqm += bandWidth * dh;
  }

  return totalSilhouetteSqm / siteAreaSqm;
}

function projectRing(
  ring: Point2D[],
  flowX: number,
  flowZ: number,
  perpX: number,
  perpZ: number
): { minAlong: number; maxAlong: number; minCross: number; maxCross: number } {
  let minAlong = Infinity;
  let maxAlong = -Infinity;
  let minCross = Infinity;
  let maxCross = -Infinity;
  for (const [x, z] of ring) {
    const a = x * flowX + z * flowZ;
    const c = x * perpX + z * perpZ;
    if (a < minAlong) minAlong = a;
    if (a > maxAlong) maxAlong = a;
    if (c < minCross) minCross = c;
    if (c > maxCross) maxCross = c;
  }
  return { minAlong, maxAlong, minCross, maxCross };
}

/**
 * Evaluate pedestrian-level Wind Velocity Ratio (Vp / Vinf proxy in [0.1, 1.2])
 * at wind-frame coordinate (along, cross) and world point (x, z) using:
 * - Upwind building wake blockage with wake length L_wake = 3.5 * min(H, W)
 * - Direct upwind stagnation pressure zone
 * - Venturi gap acceleration between adjacent laterally-separated buildings
 * - Courtyard enclosure damping
 */
function evaluateVelocityRatioAtPoint(
  x: number,
  z: number,
  along: number,
  cross: number,
  obstacles: ProjectedObstacle[],
  proposedBuildings: ProposedBuilding[]
): number {
  let vr = 0.85; // open urban reference pedestrian wind ratio

  // Collect obstacles whose along-wind span flanks this point for Venturi gap detection
  const flanking: ProjectedObstacle[] = [];

  for (const obs of obstacles) {
    const effH = obs.topY;
    if (effH < 3.0) continue;
    // Elevated tower starting >18m above ground has weak direct pedestrian blockage
    const elevFactor = obs.baseElev <= 1.0 ? 1.0 : Math.max(0.25, 1 - obs.baseElev / 24);
    const wakeLen = 3.5 * Math.min(effH, Math.max(6, obs.width));

    // Downwind wake shelter zone
    const distDownwind = along - obs.maxAlong;
    if (distDownwind > 0 && distDownwind < wakeLen) {
      const margin = Math.max(2.0, obs.width * 0.16);
      if (cross >= obs.minCross - margin && cross <= obs.maxCross + margin) {
        let latFactor = 1.0;
        if (cross < obs.minCross) {
          latFactor = Math.max(0, 1 - (obs.minCross - cross) / margin);
        } else if (cross > obs.maxCross) {
          latFactor = Math.max(0, 1 - (cross - obs.maxCross) / margin);
        }
        const longFactor = Math.pow(1 - distDownwind / wakeLen, 1.25);
        const hFactor = Math.min(1, effH / 24);
        const weight = obs.isProposed ? 0.62 : 0.42;
        const reduction = weight * longFactor * latFactor * hFactor * elevFactor;
        vr *= 1 - reduction;
      }
    }

    // Direct upwind stagnation pocket
    const distUpwind = obs.minAlong - along;
    const stagLen = Math.min(14, 0.4 * Math.min(effH, Math.max(6, obs.width)));
    if (distUpwind > 0 && distUpwind < stagLen && cross >= obs.minCross && cross <= obs.maxCross) {
      const t = distUpwind / Math.max(1, stagLen);
      vr *= 1 - 0.22 * (1 - t) * elevFactor;
    }

    // Track buildings roughly abreast of this point for Venturi channeling
    if (along >= obs.minAlong - 12 && along <= obs.maxAlong + 14 && obs.baseElev < 14) {
      flanking.push(obs);
    }
  }

  // Venturi gap acceleration: check if point lies in a narrow corridor between two flanking buildings
  if (flanking.length >= 2) {
    let leftNeighbor: ProjectedObstacle | null = null;
    let rightNeighbor: ProjectedObstacle | null = null;
    let minLeftGap = Infinity;
    let minRightGap = Infinity;

    for (const obs of flanking) {
      if (obs.maxCross <= cross) {
        const d = cross - obs.maxCross;
        if (d < minLeftGap) {
          minLeftGap = d;
          leftNeighbor = obs;
        }
      } else if (obs.minCross >= cross) {
        const d = obs.minCross - cross;
        if (d < minRightGap) {
          minRightGap = d;
          rightNeighbor = obs;
        }
      }
    }

    if (leftNeighbor && rightNeighbor) {
      const gapWidth = rightNeighbor.minCross - leftNeighbor.maxCross;
      if (gapWidth >= 4.0 && gapWidth <= 28.0) {
        const avgH = (leftNeighbor.topY + rightNeighbor.topY) / 2;
        const hBoost = Math.min(1, avgH / 32);
        // Peak acceleration around 8-14m gap width
        const gapFactor = Math.max(0, 1 - Math.abs(gapWidth - 11) / 18);
        const venturiBoost = 0.14 + 0.24 * hBoost * gapFactor;
        vr *= 1 + venturiBoost;
      }
    }
  }

  // Courtyard enclosure damping if point is inside an enclosed building hole
  for (const pb of proposedBuildings) {
    if (pb.baseElevation > 0.5 || !pb.hole || pb.hole.length < 3) continue;
    if (pointInPolygon([x, z], pb.hole)) {
      const hb = polygonBounds(pb.hole);
      const courtSpan = Math.max(6, Math.min(hb.width, hb.depth));
      const hRatio = computeBuildingTotalHeight(pb) / courtSpan;
      const damping = Math.max(0.32, 1 - Math.min(0.68, hRatio * 0.42));
      vr *= damping;
      break;
    }
  }

  return Math.max(0.1, Math.min(1.2, vr));
}

/**
 * Perform Air Ventilation Assessment (AVA) wind permeability, directional Frontal Area Ratio (FAR_theta),
 * pedestrian velocity ratio heatmap, and 3D wind streamline generation.
 */
export function computeWindAnalysis(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  windDirectionDeg?: number,
  windLabel?: string
): WindAnalysisSummary {
  const activeDeg =
    typeof windDirectionDeg === 'number' && Number.isFinite(windDirectionDeg)
      ? ((windDirectionDeg % 360) + 360) % 360
      : ((site.prevailingWindDeg % 360) + 360) % 360;
  const activeLabel = windLabel ?? compassLabelFromDeg(activeDeg);

  const siteAreaSqm = Math.max(100, polygonArea(site.boundary));

  // 1. Directional Frontal Area Ratio across 8 compass azimuths
  const directionalFar = COMPASS_8.map(({ angleDeg, label }) => ({
    angleDeg,
    label,
    far: Number(computeDirectionalFrontalAreaRatio(siteAreaSqm, buildings, angleDeg).toFixed(3)),
  }));

  // 2. Active wind direction FAR_theta & status
  const rawFar = computeDirectionalFrontalAreaRatio(siteAreaSqm, buildings, activeDeg);
  const frontalAreaRatio = Number(rawFar.toFixed(3));
  const frontalAreaStatus: WindAnalysisSummary['frontalAreaStatus'] =
    frontalAreaRatio < 0.35
      ? 'good'
      : frontalAreaRatio <= 0.6
        ? 'moderate'
        : 'wall-effect';

  // Wind basis vectors: wind blows FROM activeDeg -> flow moves along (-sin, cos)
  const rad = (activeDeg * Math.PI) / 180;
  const flowX = -Math.sin(rad);
  const flowZ = Math.cos(rad);
  const perpX = Math.cos(rad);
  const perpZ = Math.sin(rad);

  const siteProj = projectRing(site.boundary, flowX, flowZ, perpX, perpZ);
  const siteCrossSpan = Math.max(1, siteProj.maxCross - siteProj.minCross);

  // 3. Podium permeability (0..15m band perpendicular to wind)
  const podiumIntervalsRaw: Array<[number, number]> = [];
  const allBuildingIntervalsRaw: Array<[number, number]> = [];

  for (const b of buildings) {
    if (b.footprint.length < 3) continue;
    const topY = computeBuildingTotalHeight(b);
    const proj = projectRing(b.footprint, flowX, flowZ, perpX, perpZ);
    if (topY > 3.0) {
      allBuildingIntervalsRaw.push([proj.minCross, proj.maxCross]);
    }
    if (b.baseElevation < 15.0 && topY > 0.1) {
      podiumIntervalsRaw.push([proj.minCross, proj.maxCross]);
    }
  }

  const podiumMerged = mergeIntervals(podiumIntervalsRaw);
  let podiumOccupied = 0;
  for (const [s, e] of podiumMerged) {
    const cs = Math.max(siteProj.minCross, s);
    const ce = Math.min(siteProj.maxCross, e);
    if (ce > cs) podiumOccupied += ce - cs;
  }
  const podiumPermeabilityPct = Math.round(
    Math.max(0, Math.min(100, ((siteCrossSpan - podiumOccupied) / siteCrossSpan) * 100))
  );

  // 4. Breezeway clear width (widest unobstructed corridor across site along wind axis)
  const allMerged = mergeIntervals(allBuildingIntervalsRaw);
  let breezewayClearWidthM = siteCrossSpan;
  if (allMerged.length > 0) {
    const clipped: Array<[number, number]> = [];
    for (const [s, e] of allMerged) {
      const cs = Math.max(siteProj.minCross, s);
      const ce = Math.min(siteProj.maxCross, e);
      if (ce > cs) clipped.push([cs, ce]);
    }
    if (clipped.length > 0) {
      let maxGap = 0;
      maxGap = Math.max(maxGap, clipped[0][0] - siteProj.minCross);
      for (let i = 0; i < clipped.length - 1; i++) {
        maxGap = Math.max(maxGap, clipped[i + 1][0] - clipped[i][1]);
      }
      maxGap = Math.max(maxGap, siteProj.maxCross - clipped[clipped.length - 1][1]);
      breezewayClearWidthM = maxGap;
    }
  }
  breezewayClearWidthM = Number(Math.max(0, breezewayClearWidthM).toFixed(1));

  // Build projected obstacle list (proposed + nearby context within 150m)
  const obstacles: ProjectedObstacle[] = [];
  for (const b of buildings) {
    if (b.footprint.length < 3) continue;
    const topY = computeBuildingTotalHeight(b);
    const proj = projectRing(b.footprint, flowX, flowZ, perpX, perpZ);
    const [cx, cz] = polygonCentroid(b.footprint);
    obstacles.push({
      baseElev: b.baseElevation,
      topY,
      ownHeight: topY - b.baseElevation,
      minAlong: proj.minAlong,
      maxAlong: proj.maxAlong,
      minCross: proj.minCross,
      maxCross: proj.maxCross,
      cAlong: cx * flowX + cz * flowZ,
      cCross: cx * perpX + cz * perpZ,
      width: Math.max(1, proj.maxCross - proj.minCross),
      depth: Math.max(1, proj.maxAlong - proj.minAlong),
      isProposed: true,
      footprint: b.footprint,
      hole: b.hole,
    });
  }

  for (const cb of site.contextBuildings) {
    if (cb.hidden || cb.footprint.length < 3) continue;
    const b = polygonBounds(cb.footprint);
    if (Math.hypot(b.cx, b.cz) > 150) continue;
    const proj = projectRing(cb.footprint, flowX, flowZ, perpX, perpZ);
    obstacles.push({
      baseElev: 0,
      topY: cb.height,
      ownHeight: cb.height,
      minAlong: proj.minAlong,
      maxAlong: proj.maxAlong,
      minCross: proj.minCross,
      maxCross: proj.maxCross,
      cAlong: b.cx * flowX + b.cz * flowZ,
      cCross: b.cx * perpX + b.cz * perpZ,
      width: Math.max(1, proj.maxCross - proj.minCross),
      depth: Math.max(1, proj.maxAlong - proj.minAlong),
      isProposed: false,
      footprint: cb.footprint,
    });
  }

  // 5. Pedestrian wind velocity ratio grid across open spaces
  const bounds = polygonBounds(site.boundary);
  const span = Math.max(bounds.width, bounds.depth);
  const cellSize = Math.max(4, Math.min(8, Math.round(span / 20)));
  const cells: WindGridCell[] = [];
  let sumVr = 0;

  for (let x = bounds.minX + cellSize / 2; x <= bounds.maxX - cellSize / 2; x += cellSize) {
    for (let z = bounds.minZ + cellSize / 2; z <= bounds.maxZ - cellSize / 2; z += cellSize) {
      const pt: Point2D = [x, z];
      if (!pointInPolygon(pt, site.boundary)) continue;

      let covered = false;
      for (const pb of buildings) {
        if (pb.baseElevation > 0.5) continue;
        if (pointInPolygon(pt, pb.footprint)) {
          if (pb.hole && pointInPolygon(pt, pb.hole)) {
            covered = false;
          } else {
            covered = true;
            break;
          }
        }
      }
      if (covered) continue;

      const along = x * flowX + z * flowZ;
      const cross = x * perpX + z * perpZ;
      const vr = evaluateVelocityRatioAtPoint(x, z, along, cross, obstacles, buildings);
      cells.push({ x, z, velocityRatio: Number(vr.toFixed(3)) });
      sumVr += vr;
    }
  }

  const avgPedestrianVr =
    cells.length > 0 ? Number((sumVr / cells.length).toFixed(3)) : 0.75;

  // 6. Generate 3D Wind Streamlines at pedestrian (3.5m) & mid-level (12m) elevations
  const streamlines: WindStreamline[] = [];
  const heights = [3.5, 12.0];
  const tracksPerHeight = 9;
  const steps = 18;
  const alongStart = siteProj.minAlong - 22;
  const alongEnd = siteProj.maxAlong + 22;
  const crossStart = siteProj.minCross - 10;
  const crossEnd = siteProj.maxCross + 10;
  const proposedObstacles = obstacles.filter((o) => o.isProposed);

  for (const baseY of heights) {
    for (let t = 0; t < tracksPerHeight; t++) {
      const frac = tracksPerHeight > 1 ? t / (tracksPerHeight - 1) : 0.5;
      const seedCross = crossStart + frac * (crossEnd - crossStart);
      const pts: [number, number, number][] = [];
      let vrAccum = 0;

      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const along = alongStart + u * (alongEnd - alongStart);
        let crossOffset = 0;
        let yOffset = 0;

        for (const obs of proposedObstacles) {
          if (baseY < obs.baseElev - 1.5 || baseY > obs.topY + 1.5) continue;
          const halfD = obs.depth / 2;
          const halfW = obs.width / 2;
          const da = (along - obs.cAlong) / (halfD + 9);
          const dc = (seedCross - obs.cCross) / (halfW + 7);
          if (Math.abs(da) < 1.5 && Math.abs(dc) < 1.35) {
            const sign = seedCross >= obs.cCross ? 1 : -1;
            const env = Math.exp(-(da * da) * 1.45) * Math.max(0, 1 - Math.abs(dc) / 1.35);
            crossOffset += sign * env * (halfW * 0.78 + 4.5);
            if (Math.abs(seedCross - obs.cCross) < halfW * 0.5 && obs.topY - baseY < 16) {
              yOffset += env * Math.min(5.5, Math.max(1.2, (obs.topY - baseY) * 0.4));
            }
          }
        }

        const cFinal = seedCross + crossOffset;
        const x = along * flowX + cFinal * perpX;
        const z = along * flowZ + cFinal * perpZ;
        const y = Number((baseY + yOffset).toFixed(2));
        pts.push([Number(x.toFixed(2)), y, Number(z.toFixed(2))]);

        const localVr = evaluateVelocityRatioAtPoint(x, z, along, cFinal, obstacles, buildings);
        vrAccum += localVr;
      }

      const avgStreamVr = Number(
        Math.max(0.1, Math.min(1.4, (vrAccum / (steps + 1)) * (baseY > 8 ? 1.12 : 1.0))).toFixed(3)
      );
      streamlines.push({
        points: pts,
        velocityRatio: avgStreamVr,
      });
    }
  }

  return {
    computedAt: Date.now(),
    windDirectionDeg: Number(activeDeg.toFixed(1)),
    windLabel: activeLabel,
    frontalAreaRatio,
    frontalAreaStatus,
    podiumPermeabilityPct,
    breezewayClearWidthM,
    avgPedestrianVr,
    cells,
    cellSize,
    streamlines,
    directionalFar,
  };
}

/**
 * Map pedestrian wind velocity ratio (0.1..1.2) to architectural AVA color ramp:
 * deep purple stagnant -> teal moderate -> bright cyan/emerald breezy.
 */
export function windVrToHex(vr: number): string {
  const v = Math.max(0.1, Math.min(1.2, vr));
  const t = (v - 0.1) / 1.1;
  if (t < 0.3) {
    return lerpColor('#4c1d95', '#7c3aed', t / 0.3);
  }
  if (t < 0.62) {
    return lerpColor('#7c3aed', '#0d9488', (t - 0.3) / 0.32);
  }
  if (t < 0.85) {
    return lerpColor('#0d9488', '#06b6d4', (t - 0.62) / 0.23);
  }
  return lerpColor('#06b6d4', '#34d399', (t - 0.85) / 0.15);
}

function lerpColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * clamped);
  const g = Math.round(ag + (bg - ag) * clamped);
  const bl = Math.round(ab + (bb - ab) * clamped);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}
