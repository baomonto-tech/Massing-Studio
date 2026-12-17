import type { Point2D, ProposedBuilding, TypePlanSettings, UnitTemplate } from '../types/studio';
import {
  makeRectPolygon,
  orientedBoundingBox,
  pointInPolygon,
  polygonArea,
} from './geo';

export type FloorplanCorridorTypology = 'point-block' | 'single-loaded' | 'double-loaded';

export const DEFAULT_TYPE_PLAN_SETTINGS: TypePlanSettings = {
  mode: 'auto',
  ccDistanceM: 7.2,
  startGableLengthM: 8.5,
  endGableLengthM: 8.5,
  singleExitDistM: 15,
  doubleExitDistM: 30,
  corePlacement: 'distributed',
  corridorWidthM: 1.8,
  balconyWidthM: 1.5,
  balconySide: 'left',
};

export interface FloorplanCell {
  id: string;
  unitTypeId: string;
  name: string;
  color: string;
  areaSqm: number;
  polygon: Point2D[];
}

export interface BuildingFloorplanLayout {
  buildingId: string;
  corridorTypology: FloorplanCorridorTypology;
  effectiveMode: 'sectional' | 'corridor' | 'gallery';
  cores: Point2D[][];
  corridors: Point2D[][];
  balconies: Point2D[][];
  unitsPerFloor: FloorplanCell[];
  residentialFloors: number;
  totalGeometricUnits: number;
  coreAreaPerFloorSqm: number;
  corridorAreaPerFloorSqm: number;
  netUnitAreaPerFloorSqm: number;
  widthSuitability: {
    galleryOk: boolean;
    sectionalOk: boolean;
    corridorOk: boolean;
    obbDepthM: number;
  };
  unitDistribution: Array<{
    unitTypeId: string;
    name: string;
    targetPct: number;
    currentPct: number;
    deltaPct: number;
    countPerFloor: number;
  }>;
}

/**
 * Geometrically subdivide a ProposedBuilding's typical floorplate into circulation cores,
 * corridors / external galleries, and individual bounded apartment unit polygons matching
 * UnitTemplate min/max bounds and Hektar Type Plan parameters.
 */
export function solveBuildingFloorplan(
  building: ProposedBuilding,
  unitMix: UnitTemplate[]
): BuildingFloorplanLayout {
  const obb = orientedBoundingBox(building.footprint);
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

  const width = Math.max(6, obb.width);
  const depth = Math.max(6, obb.depth);
  const tp: TypePlanSettings = { ...DEFAULT_TYPE_PLAN_SETTINGS, ...building.typePlan };

  const widthSuitability = {
    galleryOk: depth >= 7 && depth <= 13.5,
    sectionalOk: depth >= 11 && depth <= 19.5,
    corridorOk: depth >= 13.5 && depth <= 24.5,
    obbDepthM: Number(depth.toFixed(1)),
  };

  let effectiveMode: 'sectional' | 'corridor' | 'gallery';
  if (tp.mode !== 'auto') {
    effectiveMode = tp.mode;
  } else if (width < 26 && depth < 26) {
    effectiveMode = 'sectional';
  } else if (depth < 14) {
    effectiveMode = 'gallery';
  } else {
    effectiveMode = 'corridor';
  }

  const corridorTypology: FloorplanCorridorTypology =
    effectiveMode === 'sectional' && width < 26 && depth < 26
      ? 'point-block'
      : effectiveMode === 'gallery'
        ? 'single-loaded'
        : 'double-loaded';

  const insideBuilding = (pt: Point2D): boolean => {
    if (!pointInPolygon(pt, building.footprint)) return false;
    if (building.hole && building.hole.length >= 3 && pointInPolygon(pt, building.hole)) {
      return false;
    }
    return true;
  };

  // 1. Place vertical circulation cores along spine (respecting corePlacement & single/double exit distances)
  const exitSpan = Math.max(12, tp.doubleExitDistM || 30);
  const coreCount =
    tp.corePlacement === 'distributed'
      ? Math.max(1, Math.ceil(width / exitSpan))
      : 1;
  const coreW = Math.min(6.4, Math.max(4.0, width * 0.16));
  const coreD = Math.min(5.6, Math.max(3.6, depth * 0.28));
  const cores: Point2D[][] = [];

  for (let i = 0; i < coreCount; i++) {
    let u = 0;
    if (tp.corePlacement === 'start') {
      u = -width / 2 + Math.min(width * 0.35, Math.max(coreW * 0.65, tp.singleExitDistM * 0.35));
    } else if (tp.corePlacement === 'end') {
      u = width / 2 - Math.min(width * 0.35, Math.max(coreW * 0.65, tp.singleExitDistM * 0.35));
    } else {
      u = coreCount === 1 ? 0 : -width / 2 + ((i + 0.5) * width) / coreCount;
    }

    const v =
      corridorTypology === 'single-loaded'
        ? tp.balconySide === 'right'
          ? depth / 2 - coreD / 2 - 0.5
          : -depth / 2 + coreD / 2 + 0.5
        : 0;
    const worldCenter = toWorld(u, v);
    if (insideBuilding(worldCenter)) {
      cores.push(makeRectPolygon(worldCenter[0], worldCenter[1], coreW, coreD, obb.angleRad));
    } else {
      const wingCenter = toWorld(u, -depth * 0.34);
      cores.push(
        makeRectPolygon(wingCenter[0], wingCenter[1], coreW * 0.85, coreD * 0.75, obb.angleRad)
      );
    }
  }

  // 2. Corridor strip(s) & optional external Gallery balcony strip
  const corridors: Point2D[][] = [];
  const balconies: Point2D[][] = [];
  const corrWidth =
    corridorTypology === 'point-block'
      ? 0
      : Math.max(1.2, Math.min(4.0, tp.corridorWidthM || 1.8));
  if (corrWidth > 0) {
    const cV0 =
      corridorTypology === 'single-loaded'
        ? tp.balconySide === 'right'
          ? depth / 2 - corrWidth
          : -depth / 2
        : -corrWidth / 2;
    const cV1 = cV0 + corrWidth;
    const corrPoly = rectInObb(-width / 2 + 0.4, width / 2 - 0.4, cV0, cV1);
    if (insideBuilding(toWorld(0, (cV0 + cV1) / 2))) {
      corridors.push(corrPoly);
    }
  }

  if (effectiveMode === 'gallery' && tp.balconyWidthM > 0.2) {
    const bw = Math.min(4.0, tp.balconyWidthM);
    const bV0 = tp.balconySide === 'right' ? depth / 2 : -depth / 2 - bw;
    const bV1 = bV0 + bw;
    balconies.push(rectInObb(-width / 2 + 0.2, width / 2 - 0.2, bV0, bV1));
  }

  // 3. Partition remaining facade bands into individual apartment cells honoring min/max m² bounds
  const activeMix = unitMix.filter((u) => u.targetShare > 0);
  const fallbackMix: UnitTemplate[] =
    activeMix.length > 0
      ? activeMix
      : [
          {
            id: 'std-1b',
            name: '1-Bed',
            rooms: '1BR',
            areaSqm: 48,
            minAreaSqm: 42,
            maxAreaSqm: 56,
            targetShare: 100,
            color: '#60a5fa',
          },
        ];

  const totalShare = fallbackMix.reduce((s, u) => s + u.targetShare, 0) || 100;
  const unitDeck: UnitTemplate[] = [];
  for (const tpl of fallbackMix) {
    const weight = Math.max(1, Math.round((tpl.targetShare / totalShare) * 10));
    for (let k = 0; k < weight; k++) unitDeck.push(tpl);
  }

  const wallMargin = 0.35;
  const bands: Array<{ v0: number; v1: number }> =
    corridorTypology === 'single-loaded'
      ? tp.balconySide === 'right'
        ? [{ v0: -depth / 2 + wallMargin, v1: depth / 2 - corrWidth - 0.1 }]
        : [{ v0: -depth / 2 + corrWidth + 0.1, v1: depth / 2 - wallMargin }]
      : corridorTypology === 'double-loaded'
        ? [
            { v0: -depth / 2 + wallMargin, v1: -corrWidth / 2 - 0.1 },
            { v0: corrWidth / 2 + 0.1, v1: depth / 2 - wallMargin },
          ]
        : [
            { v0: -depth / 2 + wallMargin, v1: -0.2 },
            { v0: 0.2, v1: depth / 2 - wallMargin },
          ];

  const unitsPerFloor: FloorplanCell[] = [];
  let deckIdx = 0;
  let cellSeq = 0;
  const customTypePlan = Boolean(building.typePlan);

  for (const band of bands) {
    const bandDepth = Math.max(3.5, band.v1 - band.v0);
    let uCursor = -width / 2 + wallMargin;
    const uEnd = width / 2 - wallMargin;
    let isFirstInBand = true;

    while (uCursor + 3.2 < uEnd) {
      const tpl = unitDeck[deckIdx % unitDeck.length];
      deckIdx++;
      const minA = tpl.minAreaSqm ?? tpl.areaSqm * 0.85;
      const maxA = tpl.maxAreaSqm ?? tpl.areaSqm * 1.15;
      const targetA = Math.max(minA, Math.min(maxA, tpl.areaSqm));
      let bayWidth = Math.max(3.6, Math.min(14, targetA / bandDepth));

      if (customTypePlan) {
        if (isFirstInBand && tp.startGableLengthM >= 4) {
          bayWidth = Math.min(14, Math.max(3.8, tp.startGableLengthM));
        } else if (uEnd - uCursor <= tp.endGableLengthM + 2.5 && tp.endGableLengthM >= 4) {
          bayWidth = uEnd - uCursor;
        } else if (tp.ccDistanceM >= 4) {
          bayWidth = Math.max(3.6, Math.min(14, (bayWidth + tp.ccDistanceM) * 0.5));
        }
      }
      isFirstInBand = false;

      if (uEnd - (uCursor + bayWidth) < 3.4) {
        bayWidth = uEnd - uCursor;
      }

      const u0 = uCursor;
      const u1 = Math.min(uEnd, uCursor + bayWidth);
      uCursor = u1;

      const centerWorld = toWorld((u0 + u1) / 2, (band.v0 + band.v1) / 2);
      if (!insideBuilding(centerWorld)) continue;
      const hitsCore = cores.some((corePoly) => pointInPolygon(centerWorld, corePoly));
      if (hitsCore) continue;

      const cellPoly = rectInObb(u0 + 0.12, u1 - 0.12, band.v0 + 0.12, band.v1 - 0.12);
      const areaSqm = polygonArea(cellPoly);
      if (areaSqm < 14) continue;

      cellSeq++;
      unitsPerFloor.push({
        id: `${building.id}-u-${cellSeq}`,
        unitTypeId: tpl.id,
        name: tpl.name,
        color: tpl.color,
        areaSqm: Number(areaSqm.toFixed(1)),
        polygon: cellPoly,
      });
    }
  }

  const floors = Math.max(1, Math.round(building.floors));
  const hasResGround =
    building.groundFloorUse === 'residential' || building.groundFloorUse === 'mixed';
  const hasResUpper =
    building.upperFloorsUse === 'residential' || building.upperFloorsUse === 'mixed';
  const residentialFloors =
    (hasResGround ? 1 : 0) + (hasResUpper ? Math.max(0, floors - 1) : 0);

  const coreAreaPerFloorSqm = cores.reduce((s, p) => s + polygonArea(p), 0);
  const corridorAreaPerFloorSqm = corridors.reduce((s, p) => s + polygonArea(p), 0);
  const netUnitAreaPerFloorSqm = unitsPerFloor.reduce((s, u) => s + u.areaSqm, 0);

  const totalCells = Math.max(1, unitsPerFloor.length);
  const unitDistribution = fallbackMix.map((tpl) => {
    const countPerFloor = unitsPerFloor.filter((u) => u.unitTypeId === tpl.id).length;
    const targetPct = Math.round((tpl.targetShare / totalShare) * 100);
    const currentPct = unitsPerFloor.length > 0 ? Math.round((countPerFloor / totalCells) * 100) : 0;
    return {
      unitTypeId: tpl.id,
      name: tpl.name,
      targetPct,
      currentPct,
      deltaPct: currentPct - targetPct,
      countPerFloor,
    };
  });

  return {
    buildingId: building.id,
    corridorTypology,
    effectiveMode,
    cores,
    corridors,
    balconies,
    unitsPerFloor,
    residentialFloors,
    totalGeometricUnits: unitsPerFloor.length * residentialFloors,
    coreAreaPerFloorSqm: Number(coreAreaPerFloorSqm.toFixed(1)),
    corridorAreaPerFloorSqm: Number(corridorAreaPerFloorSqm.toFixed(1)),
    netUnitAreaPerFloorSqm: Number(netUnitAreaPerFloorSqm.toFixed(1)),
    widthSuitability,
    unitDistribution,
  };
}
