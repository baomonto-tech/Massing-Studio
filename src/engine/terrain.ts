import type {
  Point2D,
  SiteDefinition,
  TerrainGridData,
  TerrainPad,
} from '../types/studio';
import {
  lngLatToLocal,
  lngLatToTile,
  pointInPolygon,
  polygonBounds,
  tileToLngLatBounds,
} from './geo';
import { filletPolygonCorners, sampleExistingTerrainOffsetM } from './siteObjects';

/**
 * Build a local 3D topographic elevation grid around the site.
 * Keeps the buildable site parcel gently graded near datum (0m) while sculpting
 * realistic hills/slopes in the surrounding context (HK hillside / waterfront feel).
 */
export function buildProceduralTerrainGrid(
  site: SiteDefinition,
  resolution = 44
): TerrainGridData {
  const b = polygonBounds(site.boundary);
  const halfSpan = Math.max(220, Math.max(b.width, b.depth) * 1.45);
  const cols = Math.max(16, Math.min(80, resolution));
  const rows = cols;
  const minX = b.cx - halfSpan;
  const maxX = b.cx + halfSpan;
  const minZ = b.cz - halfSpan;
  const maxZ = b.cz + halfSpan;
  const heights: number[] = new Array(cols * rows).fill(0);

  const siteRadius = Math.max(40, Math.hypot(b.width, b.depth) * 0.56);

  for (let r = 0; r < rows; r++) {
    const z = minZ + (r / (rows - 1)) * (maxZ - minZ);
    for (let c = 0; c < cols; c++) {
      const x = minX + (c / (cols - 1)) * (maxX - minX);
      const dist = Math.hypot(x - b.cx, z - b.cz);
      const gentle = sampleExistingTerrainOffsetM(x, z);

      // Keep site interior subtly undulating (+/- 1.5m) for meaningful Cut/Fill;
      // rise into dramatic hillside contours north/northwest outside site perimeter
      const outsideFactor = Math.max(0, Math.min(1, (dist - siteRadius) / (halfSpan * 0.7)));
      const northSlope = Math.max(0, -(z - b.cz) / halfSpan);
      const ridge =
        outsideFactor *
        outsideFactor *
        (14 * northSlope + 6.5 * Math.sin(x * 0.012 + 0.5) * Math.cos(z * 0.011));

      const inSite = pointInPolygon([x, z], site.boundary);
      const h = inSite ? gentle * 0.45 : gentle + Math.max(-2.5, ridge);
      heights[r * cols + c] = Number(h.toFixed(3));
    }
  }

  return {
    cols,
    rows,
    minX,
    maxX,
    minZ,
    maxZ,
    heights,
    source: 'procedural',
  };
}

/**
 * Fetch real-world 3D elevation data from open AWS Terrarium DEM tiles (zoom 14),
 * normalized so the site center sits at local y = 0m. Gracefully falls back offline.
 */
export async function fetchTerrariumTerrainGrid(
  site: SiteDefinition,
  resolution = 44
): Promise<TerrainGridData> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return buildProceduralTerrainGrid(site, resolution);
  }

  try {
    const zoom = 14;
    const centerTile = lngLatToTile(site.center[0], site.center[1], zoom);
    const tileUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${centerTile.x}/${centerTile.y}.png`;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      const timer = setTimeout(() => reject(new Error('DEM timeout')), 4500);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('DEM load error'));
      };
      el.src = tileUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.width || 256;
    canvas.height = img.height || 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return buildProceduralTerrainGrid(site, resolution);
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    const tb = tileToLngLatBounds(centerTile.x, centerTile.y, zoom);
    const sw = lngLatToLocal([tb.west, tb.south], site.center);
    const ne = lngLatToLocal([tb.east, tb.north], site.center);

    const sampleDem = (x: number, z: number): number => {
      const u = Math.max(0, Math.min(0.999, (x - sw[0]) / Math.max(1, ne[0] - sw[0])));
      const v = Math.max(0, Math.min(0.999, (z - ne[1]) / Math.max(1, sw[1] - ne[1])));
      const px = Math.floor(u * (canvas.width - 1));
      const py = Math.floor(v * (canvas.height - 1));
      const idx = (py * canvas.width + px) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      return r * 256 + g + b / 256 - 32768;
    };

    const b = polygonBounds(site.boundary);
    const centerElev = sampleDem(b.cx, b.cz);
    const halfSpan = Math.max(220, Math.max(b.width, b.depth) * 1.45);
    const cols = Math.max(16, Math.min(72, resolution));
    const rows = cols;
    const minX = b.cx - halfSpan;
    const maxX = b.cx + halfSpan;
    const minZ = b.cz - halfSpan;
    const maxZ = b.cz + halfSpan;
    const heights: number[] = new Array(cols * rows).fill(0);

    for (let r = 0; r < rows; r++) {
      const z = minZ + (r / (rows - 1)) * (maxZ - minZ);
      for (let c = 0; c < cols; c++) {
        const x = minX + (c / (cols - 1)) * (maxX - minX);
        heights[r * cols + c] = Number((sampleDem(x, z) - centerElev).toFixed(3));
      }
    }

    return {
      cols,
      rows,
      minX,
      maxX,
      minZ,
      maxZ,
      heights,
      source: 'dem-terrarium',
    };
  } catch {
    return buildProceduralTerrainGrid(site, resolution);
  }
}

/** Bilinear elevation sampling at local coordinates [x, z] */
export function sampleTerrainHeight(grid: TerrainGridData, x: number, z: number): number {
  const u = ((x - grid.minX) / Math.max(1e-6, grid.maxX - grid.minX)) * (grid.cols - 1);
  const v = ((z - grid.minZ) / Math.max(1e-6, grid.maxZ - grid.minZ)) * (grid.rows - 1);
  const c0 = Math.max(0, Math.min(grid.cols - 1, Math.floor(u)));
  const r0 = Math.max(0, Math.min(grid.rows - 1, Math.floor(v)));
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = Math.max(0, Math.min(1, u - c0));
  const tz = Math.max(0, Math.min(1, v - r0));

  const h00 = grid.heights[r0 * grid.cols + c0];
  const h10 = grid.heights[r0 * grid.cols + c1];
  const h01 = grid.heights[r1 * grid.cols + c0];
  const h11 = grid.heights[r1 * grid.cols + c1];

  const top = h00 * (1 - tx) + h10 * tx;
  const bot = h01 * (1 - tx) + h11 * tx;
  return top * (1 - tz) + bot * tz;
}

function minDistToPolygonEdges(pt: Point2D, poly: Point2D[]): number {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const abx = b[0] - a[0];
    const abz = b[1] - a[1];
    const lenSq = abx * abx + abz * abz;
    const t =
      lenSq < 1e-6
        ? 0
        : Math.max(0, Math.min(1, ((pt[0] - a[0]) * abx + (pt[1] - a[1]) * abz) / lenSq));
    const px = a[0] + t * abx;
    const pz = a[1] + t * abz;
    const d = Math.hypot(pt[0] - px, pt[1] - pz);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Physically sculpt terrain grid vertices inside each TerrainPad to its targetElevationM
 * with inclinationPct-controlled cut/fill batter slopes, optional corner fillet radius,
 * and Cut / Fill / Cut & Fill modes, returning sculpted grid + exact BCM/CCM.
 */
export function applyTerrainPadsToGrid(
  baseGrid: TerrainGridData,
  pads: TerrainPad[]
): { sculpted: TerrainGridData; cutBcm: number; fillCcm: number } {
  if (!pads || pads.length === 0) {
    return { sculpted: baseGrid, cutBcm: 0, fillCcm: 0 };
  }

  const nextHeights = [...baseGrid.heights];
  const dx = (baseGrid.maxX - baseGrid.minX) / (baseGrid.cols - 1);
  const dz = (baseGrid.maxZ - baseGrid.minZ) / (baseGrid.rows - 1);
  const cellArea = dx * dz;
  const COMPACTION = 1.12;

  let cutBcm = 0;
  let fillCcm = 0;

  for (const pad of pads) {
    const effectivePoly = filletPolygonCorners(pad.polygon, pad.cornerRadiusM ?? 0);
    if (effectivePoly.length < 3) continue;
    const pb = polygonBounds(effectivePoly);
    const slopeRatio = Math.max(0.1, (pad.inclinationPct ?? 67) / 100);
    const batterWidth = Math.max(2.5, Math.abs(pad.targetElevationM) / slopeRatio + 2.5);
    const mode = pad.gradingMode ?? 'cut-and-fill';

    for (let r = 0; r < baseGrid.rows; r++) {
      const z = baseGrid.minZ + r * dz;
      if (z < pb.minZ - batterWidth || z > pb.maxZ + batterWidth) continue;
      for (let c = 0; c < baseGrid.cols; c++) {
        const x = baseGrid.minX + c * dx;
        if (x < pb.minX - batterWidth || x > pb.maxX + batterWidth) continue;

        const idx = r * baseGrid.cols + c;
        const origH = nextHeights[idx];
        const inside = pointInPolygon([x, z], effectivePoly);

        const targetAtCell =
          mode === 'cut-only'
            ? Math.min(origH, pad.targetElevationM)
            : mode === 'fill-only'
              ? Math.max(origH, pad.targetElevationM)
              : pad.targetElevationM;

        let sculptedH = origH;
        if (inside) {
          sculptedH = targetAtCell;
        } else {
          const edgeDist = minDistToPolygonEdges([x, z], effectivePoly);
          if (edgeDist < batterWidth) {
            const blend = 1 - edgeDist / batterWidth;
            const smooth = blend * blend * (3 - 2 * blend);
            sculptedH = origH * (1 - smooth) + targetAtCell * smooth;
          }
        }

        const diff = origH - sculptedH;
        if (diff > 0) cutBcm += diff * cellArea;
        else if (diff < 0) fillCcm += -diff * cellArea * COMPACTION;
        nextHeights[idx] = Number(sculptedH.toFixed(3));
      }
    }
  }

  return {
    sculpted: { ...baseGrid, heights: nextHeights },
    cutBcm: Math.round(cutBcm),
    fillCcm: Math.round(fillCcm),
  };
}
