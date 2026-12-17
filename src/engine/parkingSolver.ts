import type { ParkingLayoutParams, Point2D, SiteSurface } from '../types/studio';
import { orientedBoundingBox, pointInPolygon } from './geo';

export interface ParkingLayoutResult {
  stalls: Point2D[][];
  aisles: Point2D[][];
  baysPerLevel: number;
  levels: number;
  totalBays: number;
}

export const DEFAULT_PARKING_PARAMS: ParkingLayoutParams = {
  layout: 'double-rows',
  spotAngleDeg: 90,
  aisleWidthM: 6.5,
  spotWidthM: 2.5,
  spotDepthM: 5.0,
  maxSpotsPerRow: 0,
};

/**
 * Geometrically pack parking bays (90°/75°/60°/45°/30°, Perimeter or Double rows,
 * custom stall dimensions, driving aisles, and optional middle-row fire/landscape breaks)
 * aligned to the parking polygon's Oriented Bounding Box (OBB), clipping stalls strictly inside.
 */
export function solveParkingLayout(surface: SiteSurface): ParkingLayoutResult {
  const levels = Math.max(1, Math.round(surface.levels ?? 1));
  if (surface.kind !== 'parking' || surface.polygon.length < 3) {
    return { stalls: [], aisles: [], baysPerLevel: 0, levels, totalBays: 0 };
  }

  const p: ParkingLayoutParams = { ...DEFAULT_PARKING_PARAMS, ...surface.parkingParams };
  const spotW = Math.max(2.0, Math.min(4.0, p.spotWidthM));
  const spotD = Math.max(4.0, Math.min(7.0, p.spotDepthM));
  const aisleW = Math.max(5.5, Math.min(10.0, p.aisleWidthM));
  const angleDeg = p.spotAngleDeg;
  const theta = (angleDeg * Math.PI) / 180;
  const sinT = Math.max(0.45, Math.sin(theta));
  const cosT = Math.cos(theta);

  // Perpendicular row depth & along-aisle stall pitch for angled stalls
  const rowDepth = spotD * sinT + spotW * cosT * 0.5;
  const bayPitchU = spotW / sinT;
  const shearU = spotD * cosT;

  const obb = orientedBoundingBox(surface.polygon);
  const cos = Math.cos(obb.angleRad);
  const sin = Math.sin(obb.angleRad);
  const toWorld = (u: number, v: number): Point2D => [
    obb.cx + u * cos - v * sin,
    obb.cz + u * sin + v * cos,
  ];
  const rectInObb = (u0: number, u1: number, v0: number, v1: number): Point2D[] => [
    toWorld(u0, v0),
    toWorld(u1, v0),
    toWorld(u1, v1),
    toWorld(u0, v1),
  ];

  const makeAngledStall = (u0: number, vBase: number, vDir: 1 | -1): Point2D[] => {
    const dv = vDir * spotD * sinT;
    const uGap = 0.08;
    const uTip0 = u0 + uGap + shearU * (vDir > 0 ? 1 : -1);
    const uTip1 = u0 + bayPitchU - uGap + shearU * (vDir > 0 ? 1 : -1);
    return [
      toWorld(u0 + uGap, vBase),
      toWorld(u0 + bayPitchU - uGap, vBase),
      toWorld(uTip1, vBase + dv),
      toWorld(uTip0, vBase + dv),
    ];
  };

  const allCornersInside = (poly: Point2D[]): boolean =>
    poly.every((pt) => pointInPolygon(pt, surface.polygon));

  const stalls: Point2D[][] = [];
  const aisles: Point2D[][] = [];

  const uMin = -obb.width / 2 + 0.6;
  const uMax = obb.width / 2 - 0.6;
  const vMin = -obb.depth / 2 + 0.6;
  const vMax = obb.depth / 2 - 0.6;

  if (p.layout === 'perimeter') {
    // Top perimeter row
    let uCount = 0;
    for (let u = uMin; u + bayPitchU + Math.abs(shearU) <= uMax; ) {
      const bay = makeAngledStall(u, vMin, 1);
      if (allCornersInside(bay)) {
        stalls.push(bay);
        uCount++;
      }
      u += bayPitchU;
      if (p.maxSpotsPerRow > 0 && uCount > 0 && uCount % p.maxSpotsPerRow === 0) u += 2.5;
    }

    // Bottom perimeter row (if depth allows aisle in between)
    if (vMin + rowDepth + aisleW + rowDepth <= vMax) {
      let bCount = 0;
      for (let u = uMin; u + bayPitchU + Math.abs(shearU) <= uMax; ) {
        const bay = makeAngledStall(u, vMax, -1);
        if (allCornersInside(bay)) {
          stalls.push(bay);
          bCount++;
        }
        u += bayPitchU;
        if (p.maxSpotsPerRow > 0 && bCount > 0 && bCount % p.maxSpotsPerRow === 0) u += 2.5;
      }
    }

    // Left & Right end perpendicular stalls inside middle band
    const midV0 = vMin + rowDepth + 0.5;
    const midV1 = vMax - rowDepth - 0.5;
    if (midV1 - midV0 >= spotW) {
      for (let v = midV0; v + spotW <= midV1; v += spotW) {
        const leftBay = rectInObb(uMin, uMin + spotD, v + 0.08, v + spotW - 0.08);
        if (allCornersInside(leftBay) && stalls.every((s) => !pointInPolygon(leftBay[0], s))) {
          stalls.push(leftBay);
        }
        const rightBay = rectInObb(uMax - spotD, uMax, v + 0.08, v + spotW - 0.08);
        if (allCornersInside(rightBay) && stalls.every((s) => !pointInPolygon(rightBay[0], s))) {
          stalls.push(rightBay);
        }
      }
    }

    if (vMin + rowDepth < vMax - rowDepth) {
      aisles.push(
        rectInObb(
          uMin + Math.min(spotD + 0.5, (uMax - uMin) * 0.2),
          uMax - Math.min(spotD + 0.5, (uMax - uMin) * 0.2),
          vMin + rowDepth,
          vMax - rowDepth
        )
      );
    }
  } else {
    // Sweep double-loaded parking modules: [Stall rowDepth | Aisle aisleW | Stall rowDepth]
    let vCursor = vMin;
    while (vCursor + rowDepth <= vMax) {
      let r1Count = 0;
      for (let u = uMin; u + bayPitchU <= uMax; ) {
        const bay =
          angleDeg === 90
            ? rectInObb(u + 0.08, u + spotW - 0.08, vCursor, vCursor + spotD)
            : makeAngledStall(u, vCursor, 1);
        if (allCornersInside(bay)) {
          stalls.push(bay);
          r1Count++;
        }
        u += bayPitchU;
        if (p.maxSpotsPerRow > 0 && r1Count > 0 && r1Count % p.maxSpotsPerRow === 0) {
          u += 2.5;
        }
      }

      const aisleStart = vCursor + rowDepth;
      const aisleEnd = aisleStart + aisleW;
      if (aisleEnd <= vMax + 0.5) {
        aisles.push(rectInObb(uMin, uMax, aisleStart, Math.min(vMax, aisleEnd)));

        const row2Start = aisleEnd;
        if (row2Start + rowDepth <= vMax) {
          let r2Count = 0;
          for (let u = uMin; u + bayPitchU <= uMax; ) {
            const bay =
              angleDeg === 90
                ? rectInObb(u + 0.08, u + spotW - 0.08, row2Start, row2Start + spotD)
                : makeAngledStall(u, row2Start + rowDepth, -1);
            if (allCornersInside(bay)) {
              stalls.push(bay);
              r2Count++;
            }
            u += bayPitchU;
            if (p.maxSpotsPerRow > 0 && r2Count > 0 && r2Count % p.maxSpotsPerRow === 0) {
              u += 2.5;
            }
          }
          vCursor = row2Start + rowDepth + 0.5;
        } else {
          break;
        }
      } else {
        break;
      }
    }
  }

  const baysPerLevel = stalls.length;
  return {
    stalls,
    aisles,
    baysPerLevel,
    levels,
    totalBays: baysPerLevel * levels,
  };
}
