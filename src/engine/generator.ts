import type {
  BuildingUse,
  FinancialAssumptions,
  GenerativeZoneParams,
  LLMConfig,
  LngLat,
  Point2D,
  ProjectRequirements,
  ProposedBuilding,
  RoofStyle,
  SiteDefinition,
  SiteSurface,
  UnitTemplate,
} from '../types/studio';
import {
  insetPolygon,
  makeLShapePolygon,
  makeRectPolygon,
  makeUShapePolygon,
  orientedBoundingBox,
  pointInPolygon,
  polygonArea,
  polygonAreaWithHole,
  polygonBounds,
  polygonCentroid,
  polygonEncroachesBoundary,
  polygonsOverlap,
  rotatePolygon,
  type OrientedBoundingBox,
} from './geo';
import { computeBuildingOwnHeight, computeBuildingTotalHeight, distributeUnits } from './kpi';
import { computeSbdgReport } from './sbdg';
import { computeFinancialSummary } from './finance';
import { DEFAULT_HK_FINANCE, DEFAULT_INTL_FINANCE } from './presets';
import { computeDirectionalFrontalAreaRatio, computeWindAnalysis } from './wind';

export type GenerativeStrategy =
  | 'courtyard'
  | 'solar-slabs'
  | 'podium-towers'
  | 'urban-blocks'
  | 'point-towers'
  | 'stepped-terraces';

export interface GeneratedOption {
  id: string;
  title: string;
  strategy: GenerativeStrategy;
  summary: string;
  buildings: ProposedBuilding[];
}

export interface ParetoCandidate extends GeneratedOption {
  variantLabel: string;
  far: number;
  totalGfaSqm: number;
  totalUnits: number;
  maxHeightM: number;
  siteCoveragePct: number;
  sbdgPermeabilityPct: number;
  windFar: number;
  daylightProxyScore: number; // 0..100
  environmentalScore: number; // 0..100
  profitOnCostPct: number;
  rlvM: number;
  complianceScore: number; // 0..100
  isParetoOptimal: boolean;
}

export interface StrategyOverrides {
  groundUse?: BuildingUse;
  upperUse?: BuildingUse;
  roofStyle?: RoofStyle;
  targetFar?: number;
  maxHeightM?: number;
  desiredFloors?: number;
  /** Extra rotation offset in radians relative to parcel OBB angle */
  rotationOffsetRad?: number;
  /** Spacing multiplier (e.g. 0.9 compact, 1.2 breezy) */
  spacingFactor?: number;
  /** Footprint scale multiplier (e.g. 0.85 slender, 1.05 dense) */
  footprintScale?: number;
  /** Enable sky gardens on taller blocks */
  enableSkyGarden?: boolean;
  /** Override default roof greenery percentage */
  roofGreenPct?: number;
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampFloors(
  desiredFloors: number,
  floorHeight: number,
  groundHeight: number,
  baseElev: number,
  maxHeightM: number
): number {
  const avail = Math.max(0, maxHeightM - baseElev - groundHeight);
  const maxFloors = 1 + Math.floor(avail / Math.max(2.4, floorHeight));
  return Math.max(1, Math.min(maxFloors, Math.round(desiredFloors)));
}

/** Map OBB-local (u along length, v along depth) coordinates into site world [x, z] */
function obbToWorld(obb: OrientedBoundingBox, u: number, v: number, angleRad: number): Point2D {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return [obb.cx + u * cos - v * sin, obb.cz + u * sin + v * cos];
}

function makeObbRect(
  obb: OrientedBoundingBox,
  u: number,
  v: number,
  width: number,
  depth: number,
  angleRad: number,
  extraRotRad = 0
): Point2D[] {
  const [cx, cz] = obbToWorld(obb, u, v, angleRad);
  return makeRectPolygon(cx, cz, width, depth, angleRad + extraRotRad);
}

function makeObbLShape(
  obb: OrientedBoundingBox,
  u: number,
  v: number,
  width: number,
  depth: number,
  wingWidth: number,
  angleRad: number,
  extraRotRad = 0
): Point2D[] {
  const [cx, cz] = obbToWorld(obb, u, v, angleRad);
  return makeLShapePolygon(cx, cz, width, depth, wingWidth, angleRad + extraRotRad);
}

/**
 * Strict footprint containment & non-overlap validation:
 * - Centroid and vertices fit cleanly inside `buildable` (with zero significant encroachment)
 * - Zero overlap against any locked building or already-placed building sharing the same vertical tier.
 */
function footprintFitsStrict(
  fp: Point2D[],
  hole: Point2D[] | undefined,
  baseElev: number,
  estTopY: number,
  buildable: Point2D[],
  lockedBuildings: ProposedBuilding[],
  placedBuildings: ProposedBuilding[],
  origin: LngLat
): boolean {
  if (fp.length < 3 || polygonArea(fp) < 25) return false;
  const c = polygonCentroid(fp);
  if (!pointInPolygon(c, buildable)) return false;

  // All corners must lie inside buildable (with fallback Turf encroachment check for non-convex edges)
  for (const pt of fp) {
    if (!pointInPolygon(pt, buildable)) return false;
  }
  if (polygonEncroachesBoundary(fp, buildable, origin)) return false;

  const checkTierOverlap = (other: ProposedBuilding): boolean => {
    const otherTop = computeBuildingTotalHeight(other);
    const sameTier = baseElev < otherTop - 0.15 && other.baseElevation < estTopY - 0.15;
    if (!sameTier) return false;
    return polygonsOverlap(
      { outer: fp, hole },
      { outer: other.footprint, hole: other.hole },
      origin
    );
  };

  for (const lb of lockedBuildings) {
    if (checkTierOverlap(lb)) return false;
  }
  for (const pb of placedBuildings) {
    if (checkTierOverlap(pb)) return false;
  }

  return true;
}

/**
 * Attempt to place an OBB-aligned rectangle strictly inside `buildable` with zero overlap,
 * scaling down gracefully if an irregular or tapered parcel corner clips the full size.
 */
function fitObbRect(
  obb: OrientedBoundingBox,
  u: number,
  v: number,
  width: number,
  depth: number,
  angleRad: number,
  extraRotRad: number,
  baseElev: number,
  estTopY: number,
  buildable: Point2D[],
  locked: ProposedBuilding[],
  placed: ProposedBuilding[],
  origin: LngLat,
  minDim = 10
): { fp: Point2D[]; width: number; depth: number } | null {
  const scales = [1.0, 0.92, 0.84, 0.76, 0.68];
  for (const s of scales) {
    const w = width * s;
    const d = depth * s;
    if (w < minDim || d < minDim) continue;
    const fp = makeObbRect(obb, u, v, w, d, angleRad, extraRotRad);
    if (footprintFitsStrict(fp, undefined, baseElev, estTopY, buildable, locked, placed, origin)) {
      return { fp, width: w, depth: d };
    }
  }
  return null;
}

function fitObbLShape(
  obb: OrientedBoundingBox,
  u: number,
  v: number,
  width: number,
  depth: number,
  wingWidth: number,
  angleRad: number,
  extraRotRad: number,
  baseElev: number,
  estTopY: number,
  buildable: Point2D[],
  locked: ProposedBuilding[],
  placed: ProposedBuilding[],
  origin: LngLat
): Point2D[] | null {
  const scales = [1.0, 0.92, 0.84, 0.76];
  for (const s of scales) {
    const w = width * s;
    const d = depth * s;
    const wing = Math.max(9, wingWidth * s);
    if (w < 18 || d < 18) continue;
    const fp = makeObbLShape(obb, u, v, w, d, wing, angleRad, extraRotRad);
    if (footprintFitsStrict(fp, undefined, baseElev, estTopY, buildable, locked, placed, origin)) {
      return fp;
    }
  }
  return null;
}

/**
 * Generate a parametric massing option for a specific urban typology.
 * Aligns massing cleanly to the parcel's Oriented Bounding Box (OBB) principal axis,
 * respects setback envelope, target FAR, max height, and strictly avoids locked buildings.
 */
export function generateMassingByStrategy(
  site: SiteDefinition,
  requirements: ProjectRequirements,
  existingBuildings: ProposedBuilding[],
  strategy: GenerativeStrategy,
  overrides?: StrategyOverrides
): GeneratedOption {
  const locked = existingBuildings.filter((b) => b.locked);
  const siteArea = Math.max(100, polygonArea(site.boundary));
  const buildable = insetPolygon(site.boundary, requirements.setbackM, site.center);
  const obb = orientedBoundingBox(buildable);
  const baseAngle = obb.angleRad;
  const rotOffset = overrides?.rotationOffsetRad ?? 0;
  const spacingFactor = Math.max(0.75, Math.min(1.45, overrides?.spacingFactor ?? 1.0));
  const fpScale = Math.max(0.72, Math.min(1.12, overrides?.footprintScale ?? 1.0));

  const maxH = overrides?.maxHeightM ?? requirements.maxHeightM;
  const targetFar = overrides?.targetFar ?? requirements.targetFar;
  const gfUse: BuildingUse = overrides?.groundUse ?? 'commercial';
  const upUse: BuildingUse = overrides?.upperUse ?? 'residential';
  const floorH = upUse === 'office' ? 3.5 : 3.15;
  const gfH = gfUse === 'commercial' ? 4.5 : 3.4;
  const defaultRoofGreen = overrides?.roofGreenPct ?? 35;

  // Target remaining GFA after accounting for locked buildings
  const lockedGfa = locked.reduce(
    (acc, lb) => acc + polygonAreaWithHole(lb.footprint, lb.hole) * lb.floors,
    0
  );
  const targetTotalGfa = Math.max(600, siteArea * targetFar - lockedGfa);

  const generated: ProposedBuilding[] = [];

  if (strategy === 'courtyard') {
    const outerW = Math.max(24, obb.width * 0.88 * fpScale);
    const outerD = Math.max(24, obb.depth * 0.86 * fpScale);
    const wingDepth = Math.max(11, Math.min(15.5, Math.min(outerW, outerD) * 0.24));

    const fittedOuter =
      locked.length === 0
        ? fitObbRect(
            obb,
            0,
            0,
            outerW,
            outerD,
            baseAngle,
            rotOffset,
            0,
            maxH,
            buildable,
            locked,
            generated,
            site.center,
            20
          )
        : null;

    if (fittedOuter && fittedOuter.width > wingDepth * 2 + 8 && fittedOuter.depth > wingDepth * 2 + 8) {
      const holeW = Math.max(10, fittedOuter.width - wingDepth * 2);
      const holeD = Math.max(10, fittedOuter.depth - wingDepth * 2);
      const hole = makeObbRect(obb, 0, Math.min(2, holeD * 0.06), holeW, holeD, baseAngle, rotOffset);
      const fpArea = Math.max(200, polygonAreaWithHole(fittedOuter.fp, hole));
      const neededFloors = overrides?.desiredFloors ?? targetTotalGfa / fpArea;
      const floors = clampFloors(neededFloors, floorH, gfH, 0, maxH);

      generated.push({
        id: uid('court'),
        name: 'Perimeter Courtyard Block',
        typology: 'courtyard',
        footprint: fittedOuter.fp,
        hole,
        floors,
        floorHeight: floorH,
        groundFloorHeight: gfH,
        groundFloorUse: gfUse,
        upperFloorsUse: upUse,
        roofStyle: overrides?.roofStyle ?? 'flat',
        coreRatio: 0.19,
        locked: false,
        baseElevation: 0,
        roofGreenPct: Math.max(defaultRoofGreen, 40),
        hasSkyGarden: Boolean(overrides?.enableSkyGarden && floors >= 10),
      });
    } else {
      // Split courtyard into OBB-aligned perimeter wings avoiding locked buildings
      const wingSpecs = [
        {
          name: 'North Courtyard Wing',
          u: 0,
          v: -obb.depth * 0.5 + wingDepth * 0.55 + 1.5,
          w: obb.width * 0.86 * fpScale,
          d: wingDepth,
        },
        {
          name: 'South Courtyard Wing',
          u: 0,
          v: obb.depth * 0.5 - wingDepth * 0.55 - 1.5,
          w: obb.width * 0.82 * fpScale,
          d: wingDepth,
        },
        {
          name: 'West Courtyard Wing',
          u: -obb.width * 0.5 + wingDepth * 0.55 + 1.5,
          v: 0,
          w: wingDepth,
          d: Math.max(14, obb.depth - wingDepth * 2.4 - 6),
        },
        {
          name: 'East Courtyard Wing',
          u: obb.width * 0.5 - wingDepth * 0.55 - 1.5,
          v: 0,
          w: wingDepth,
          d: Math.max(14, obb.depth - wingDepth * 2.4 - 6),
        },
      ];

      const accepted: Array<{ name: string; fp: Point2D[] }> = [];
      for (const spec of wingSpecs) {
        const fitted = fitObbRect(
          obb,
          spec.u,
          spec.v,
          spec.w,
          spec.d,
          baseAngle,
          rotOffset,
          0,
          maxH,
          buildable,
          locked,
          accepted.map((a) => ({
            id: 'tmp',
            name: a.name,
            typology: 'slab' as const,
            footprint: a.fp,
            floors: 6,
            floorHeight: floorH,
            groundFloorHeight: gfH,
            groundFloorUse: gfUse,
            upperFloorsUse: upUse,
            roofStyle: 'flat' as const,
            coreRatio: 0.18,
            locked: false,
            baseElevation: 0,
          })),
          site.center
        );
        if (fitted) accepted.push({ name: spec.name, fp: fitted.fp });
      }

      const totalWingFp = accepted.reduce((s, a) => s + polygonArea(a.fp), 0);
      const floors = clampFloors(
        overrides?.desiredFloors ?? targetTotalGfa / Math.max(200, totalWingFp),
        floorH,
        gfH,
        0,
        maxH
      );

      for (const acc of accepted) {
        generated.push({
          id: uid('wing'),
          name: acc.name,
          typology: 'slab',
          footprint: acc.fp,
          floors,
          floorHeight: floorH,
          groundFloorHeight: gfH,
          groundFloorUse: gfUse,
          upperFloorsUse: upUse,
          roofStyle: overrides?.roofStyle ?? 'flat',
          coreRatio: 0.18,
          locked: false,
          baseElevation: 0,
          roofGreenPct: defaultRoofGreen,
          hasSkyGarden: Boolean(overrides?.enableSkyGarden && floors >= 10),
        });
      }
    }

    return {
      id: uid('opt'),
      title: 'Perimeter Courtyard',
      strategy,
      summary: 'OBB-aligned perimeter courtyard framing a sheltered central green garden.',
      buildings: [...locked, ...generated],
    };
  }

  if (strategy === 'solar-slabs') {
    const slabDepth = Math.max(11.5, Math.min(15.5, obb.depth * 0.2 * fpScale));
    const spacing = Math.max(15, slabDepth * 1.25 * spacingFactor);
    const count = Math.max(
      2,
      Math.min(4, Math.floor((obb.depth + spacing * 0.8) / (slabDepth + spacing)))
    );
    const totalSpan = count * slabDepth + (count - 1) * spacing;
    const startV = -Math.min(obb.depth * 0.48, totalSpan / 2) + slabDepth / 2;
    const stepV = count > 1 ? (Math.min(obb.depth * 0.94, totalSpan) - slabDepth) / (count - 1) : 0;
    const slabWidth = Math.max(20, obb.width * 0.84 * fpScale);

    const estFpTotal = count * slabWidth * slabDepth * 0.92;
    const baseFloors = overrides?.desiredFloors ?? targetTotalGfa / Math.max(200, estFpTotal);

    for (let i = 0; i < count; i++) {
      const v = count === 1 ? 0 : startV + i * stepV;
      // Step heights down along +v (southward in OBB frame since angleRad in (-pi/2, pi/2])
      const solarFactor = 1.15 - (i / Math.max(1, count - 1)) * 0.3;
      const w = slabWidth * (i % 2 === 0 ? 0.96 : 0.86);
      const uShift = i % 2 === 0 ? -1.5 : 2.0;
      const floors = clampFloors(baseFloors * solarFactor, floorH, gfH, 0, maxH);
      const estTop = gfH + Math.max(0, floors - 1) * floorH;

      const fitted = fitObbRect(
        obb,
        uShift,
        v,
        w,
        slabDepth,
        baseAngle,
        rotOffset,
        0,
        estTop,
        buildable,
        locked,
        generated,
        site.center
      );
      if (!fitted) continue;

      generated.push({
        id: uid('slab'),
        name: `Solar Slab ${String.fromCharCode(65 + i)}`,
        typology: 'slab',
        footprint: fitted.fp,
        floors,
        floorHeight: floorH,
        groundFloorHeight: gfH,
        groundFloorUse: i === count - 1 ? gfUse : 'residential',
        upperFloorsUse: upUse,
        roofStyle: overrides?.roofStyle ?? 'flat',
        coreRatio: 0.17,
        locked: false,
        baseElevation: 0,
        roofGreenPct: Math.max(defaultRoofGreen, 45),
        hasSkyGarden: Boolean(overrides?.enableSkyGarden && floors >= 10),
      });
    }

    return {
      id: uid('opt'),
      title: 'Solar-Stepped Slabs',
      strategy,
      summary: 'Street-aligned linear slabs stepping down southward for winter sun and cross-breezes.',
      buildings: [...locked, ...generated],
    };
  }

  if (strategy === 'podium-towers') {
    const podiumW = Math.max(28, obb.width * 0.86 * fpScale);
    const podiumD = Math.max(24, obb.depth * 0.74 * fpScale);
    const podiumFloors = Math.min(3, Math.max(1, Math.floor(maxH / 28) + 1));
    const podiumH = 4.8 + Math.max(0, podiumFloors - 1) * 4.2;

    const fittedPodium = fitObbRect(
      obb,
      0,
      -obb.depth * 0.03,
      podiumW,
      podiumD,
      baseAngle,
      rotOffset,
      0,
      podiumH,
      buildable,
      locked,
      generated,
      site.center,
      20
    );

    let effectivePodiumW = podiumW;
    let effectivePodiumD = podiumD;
    let podiumGfa = 0;
    let towerBaseElev = 0;

    if (fittedPodium) {
      effectivePodiumW = fittedPodium.width;
      effectivePodiumD = fittedPodium.depth;
      const hasCourtyard = effectivePodiumW > 46 && effectivePodiumD > 36;
      const podiumHole = hasCourtyard
        ? makeObbRect(
            obb,
            0,
            -obb.depth * 0.01,
            effectivePodiumW * 0.4,
            effectivePodiumD * 0.34,
            baseAngle,
            rotOffset
          )
        : undefined;
      podiumGfa = polygonAreaWithHole(fittedPodium.fp, podiumHole) * podiumFloors;
      towerBaseElev = podiumH;

      generated.push({
        id: uid('podium'),
        name: 'Commercial Podium',
        typology: 'podium-tower',
        footprint: fittedPodium.fp,
        hole: podiumHole,
        floors: podiumFloors,
        floorHeight: 4.2,
        groundFloorHeight: 4.8,
        groundFloorUse: 'commercial',
        upperFloorsUse: 'commercial',
        roofStyle: 'flat',
        coreRatio: 0.18,
        locked: false,
        baseElevation: 0,
        roofGreenPct: Math.max(defaultRoofGreen, 55),
      });
    }

    const towerCount = effectivePodiumW > 76 && spacingFactor <= 1.15 ? 3 : 2;
    const towerW = Math.max(
      16,
      Math.min(24, (effectivePodiumW / (towerCount * 1.48 * Math.sqrt(spacingFactor))) * fpScale)
    );
    const towerD = Math.max(16, Math.min(22, effectivePodiumD * 0.44 * fpScale));
    const remainGfa = Math.max(800, targetTotalGfa - podiumGfa);
    const towerFloorsBase =
      overrides?.desiredFloors ?? remainGfa / Math.max(250, towerCount * towerW * towerD);

    for (let i = 0; i < towerCount; i++) {
      const spanU = Math.max(towerW + 8, effectivePodiumW - towerW - 8);
      const u = towerCount > 1 ? (i / (towerCount - 1) - 0.5) * spanU : 0;
      const vOff = i % 2 === 0 ? -effectivePodiumD * 0.18 : effectivePodiumD * 0.14;
      const floors = clampFloors(
        towerFloorsBase * (1 + (i % 2 === 0 ? 0.1 : -0.08)),
        floorH,
        floorH,
        towerBaseElev,
        maxH
      );
      const estTop = towerBaseElev + floors * floorH;

      const fittedTower = fitObbRect(
        obb,
        u,
        vOff,
        towerW,
        towerD,
        baseAngle,
        rotOffset,
        towerBaseElev,
        estTop,
        buildable,
        locked,
        generated,
        site.center,
        14
      );
      if (!fittedTower) continue;

      generated.push({
        id: uid('tower'),
        name: `Tower ${String.fromCharCode(65 + i)}`,
        typology: 'tower',
        footprint: fittedTower.fp,
        floors,
        floorHeight: floorH,
        groundFloorHeight: floorH,
        groundFloorUse: upUse,
        upperFloorsUse: upUse,
        roofStyle: overrides?.roofStyle ?? 'stepped',
        coreRatio: 0.21,
        locked: false,
        baseElevation: towerBaseElev,
        roofGreenPct: defaultRoofGreen,
        hasSkyGarden: overrides?.enableSkyGarden ?? floors >= 15,
      });
    }

    return {
      id: uid('opt'),
      title: 'Podium + Towers',
      strategy,
      summary: 'High-density mixed-use podium with staggered OBB-aligned residential/office towers.',
      buildings: [...locked, ...generated],
    };
  }

  if (strategy === 'point-towers') {
    const cols = obb.width > 64 * Math.sqrt(spacingFactor) ? 2 : 1;
    const rows = obb.depth > 54 * Math.sqrt(spacingFactor) ? 2 : 1;
    const count = Math.max(2, cols * rows);
    const towerSize = Math.max(
      15,
      Math.min(
        23,
        Math.min(obb.width / (cols + 0.9 * spacingFactor), obb.depth / (rows + 0.9 * spacingFactor)) *
          fpScale
      )
    );
    const baseFloors =
      overrides?.desiredFloors ?? targetTotalGfa / Math.max(250, count * towerSize * towerSize);

    // If 1x1 grid would only place 1 tower, place 2 diagonally staggered towers along u
    const slots: Array<{ u: number; v: number }> = [];
    if (cols === 1 && rows === 1) {
      const offU = Math.min(obb.width * 0.24, towerSize * 0.85 * spacingFactor);
      const offV = Math.min(obb.depth * 0.14, towerSize * 0.45);
      slots.push({ u: -offU, v: -offV }, { u: offU, v: offV });
    } else {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u =
            cols === 1
              ? 0
              : (-0.5 + (0.26 + (c / Math.max(1, cols - 1)) * 0.48)) * obb.width;
          const v =
            rows === 1
              ? 0
              : (-0.5 + (0.26 + (r / Math.max(1, rows - 1)) * 0.48)) * obb.depth;
          slots.push({ u, v });
        }
      }
    }

    slots.forEach((slot, idx) => {
      const heightVar = 1 + ((idx % 3) - 1) * 0.14;
      const floors = clampFloors(baseFloors * heightVar, floorH, gfH, 0, maxH);
      const estTop = gfH + Math.max(0, floors - 1) * floorH;
      const fitted = fitObbRect(
        obb,
        slot.u,
        slot.v,
        towerSize,
        towerSize,
        baseAngle,
        rotOffset,
        0,
        estTop,
        buildable,
        locked,
        generated,
        site.center,
        13
      );
      if (!fitted) return;

      generated.push({
        id: uid('pt'),
        name: `Point Tower ${generated.length + 1}`,
        typology: 'tower',
        footprint: fitted.fp,
        floors,
        floorHeight: floorH,
        groundFloorHeight: gfH,
        groundFloorUse: gfUse,
        upperFloorsUse: upUse,
        roofStyle: overrides?.roofStyle ?? 'flat',
        coreRatio: 0.21,
        locked: false,
        baseElevation: 0,
        roofGreenPct: Math.max(defaultRoofGreen, 30),
        hasSkyGarden: overrides?.enableSkyGarden ?? floors >= 16,
      });
    });

    return {
      id: uid('opt'),
      title: 'Point Towers in Park',
      strategy,
      summary: 'Slender street-aligned point towers maximizing ground green space and wind corridors.',
      buildings: [...locked, ...generated],
    };
  }

  if (strategy === 'stepped-terraces') {
    const wings = obb.width > 56 ? 3 : 2;
    const wingW = Math.max(15, (obb.width * 0.26 * fpScale) / Math.sqrt(spacingFactor));
    const wingD = Math.max(20, obb.depth * 0.72 * fpScale);
    const estFp = wings * wingW * wingD * 0.88;
    const baseFloors = overrides?.desiredFloors ?? targetTotalGfa / Math.max(250, estFp);

    for (let i = 0; i < wings; i++) {
      const frac = wings > 1 ? i / (wings - 1) - 0.5 : 0;
      const u = frac * Math.max(wingW + 6, obb.width - wingW - 8);
      const v = (i - (wings - 1) / 2) * 3.5;
      const d = wingD * (0.86 + (i === 1 ? 0.12 : 0));
      const floors = clampFloors(baseFloors * (0.76 + i * 0.2), floorH, gfH, 0, maxH);
      const estTop = gfH + Math.max(0, floors - 1) * floorH;

      const fitted = fitObbRect(
        obb,
        u,
        v,
        wingW,
        d,
        baseAngle,
        rotOffset,
        0,
        estTop,
        buildable,
        locked,
        generated,
        site.center,
        12
      );
      if (!fitted) continue;

      generated.push({
        id: uid('step'),
        name: `Terrace Block ${i + 1}`,
        typology: 'slab',
        footprint: fitted.fp,
        floors,
        floorHeight: floorH,
        groundFloorHeight: gfH,
        groundFloorUse: gfUse,
        upperFloorsUse: upUse,
        roofStyle: 'stepped',
        coreRatio: 0.19,
        locked: false,
        baseElevation: 0,
        roofGreenPct: Math.max(defaultRoofGreen, 55),
        hasSkyGarden: Boolean(overrides?.enableSkyGarden && floors >= 10),
      });
    }

    return {
      id: uid('opt'),
      title: 'Stepped Terraces',
      strategy,
      summary: 'Cascading OBB-aligned green roof terraces stepping across the parcel profile.',
      buildings: [...locked, ...generated],
    };
  }

  // Default: urban-blocks (paired OBB-aligned L-shapes framing a diagonal public plaza)
  const w1 = Math.max(24, obb.width * 0.46 * fpScale);
  const d1 = Math.max(24, obb.depth * 0.64 * fpScale);
  const wing = Math.max(11, Math.min(15.5, Math.min(w1, d1) * 0.34));
  const sepU = obb.width * Math.min(0.24, 0.2 * spacingFactor);
  const sepV = obb.depth * 0.08;

  const fp1 = fitObbLShape(
    obb,
    -sepU,
    -sepV,
    w1,
    d1,
    wing,
    baseAngle,
    rotOffset,
    0,
    maxH,
    buildable,
    locked,
    generated,
    site.center
  );

  const tempPlaced: ProposedBuilding[] = fp1
    ? [
        {
          id: 'tmp-1',
          name: 'tmp',
          typology: 'l-shape',
          footprint: fp1,
          floors: 6,
          floorHeight: floorH,
          groundFloorHeight: gfH,
          groundFloorUse: gfUse,
          upperFloorsUse: upUse,
          roofStyle: 'flat',
          coreRatio: 0.19,
          locked: false,
          baseElevation: 0,
        },
      ]
    : [];

  const fp2 = fitObbLShape(
    obb,
    sepU,
    sepV,
    w1,
    d1,
    wing,
    baseAngle,
    rotOffset + Math.PI,
    0,
    maxH,
    buildable,
    locked,
    tempPlaced,
    site.center
  );

  const totalFp = (fp1 ? polygonArea(fp1) : 0) + (fp2 ? polygonArea(fp2) : 0);
  const baseFloors = overrides?.desiredFloors ?? targetTotalGfa / Math.max(300, totalFp);

  if (fp1) {
    const floors = clampFloors(baseFloors * 1.08, floorH, gfH, 0, maxH);
    generated.push({
      id: uid('lblock'),
      name: 'Northwest Urban L-Block',
      typology: 'l-shape',
      footprint: fp1,
      floors,
      floorHeight: floorH,
      groundFloorHeight: gfH,
      groundFloorUse: gfUse,
      upperFloorsUse: upUse,
      roofStyle: overrides?.roofStyle ?? 'flat',
      coreRatio: 0.19,
      locked: false,
      baseElevation: 0,
      roofGreenPct: defaultRoofGreen,
      hasSkyGarden: Boolean(overrides?.enableSkyGarden && floors >= 12),
    });
  }
  if (fp2) {
    const floors = clampFloors(baseFloors * 0.92, floorH, gfH, 0, maxH);
    generated.push({
      id: uid('lblock'),
      name: 'Southeast Urban L-Block',
      typology: 'l-shape',
      footprint: fp2,
      floors,
      floorHeight: floorH,
      groundFloorHeight: gfH,
      groundFloorUse: gfUse,
      upperFloorsUse: upUse,
      roofStyle: overrides?.roofStyle ?? 'stepped',
      coreRatio: 0.19,
      locked: false,
      baseElevation: 0,
      roofGreenPct: Math.max(defaultRoofGreen, 40),
      hasSkyGarden: Boolean(overrides?.enableSkyGarden && floors >= 12),
    });
  }

  return {
    id: uid('opt'),
    title: 'Paired Urban L-Blocks',
    strategy: 'urban-blocks',
    summary: 'Two interlocking street-aligned L-blocks framing a sunny diagonal public plaza.',
    buildings: [...locked, ...generated],
  };
}

/** Generate a full gallery of 6 diverse architectural options for the current site */
export function generateAllOptions(
  site: SiteDefinition,
  requirements: ProjectRequirements,
  existingBuildings: ProposedBuilding[]
): GeneratedOption[] {
  const strategies: GenerativeStrategy[] = [
    'courtyard',
    'solar-slabs',
    'podium-towers',
    'urban-blocks',
    'point-towers',
    'stepped-terraces',
  ];
  return strategies.map((s) => generateMassingByStrategy(site, requirements, existingBuildings, s));
}

/**
 * Fast, deterministic multi-objective evaluator for a single Pareto candidate.
 */
function evaluateParetoCandidate(
  option: GeneratedOption,
  variantLabel: string,
  site: SiteDefinition,
  requirements: ProjectRequirements,
  unitMix: UnitTemplate[],
  financeAssumptions: FinancialAssumptions,
  buildable: Point2D[]
): ParetoCandidate {
  const siteAreaSqm = Math.max(100, polygonArea(site.boundary));
  let groundFpSqm = 0;
  let totalGfaSqm = 0;
  let domesticGfaSqm = 0;
  let commercialGfaSqm = 0;
  let officeGfaSqm = 0;
  let residentialNfaSqm = 0;
  let commercialNfaSqm = 0;
  let officeNfaSqm = 0;
  let podiumGfaSqm = 0;
  let towerGfaSqm = 0;
  let maxHeightM = 0;
  let totalUnits = 0;
  let encroachments = 0;
  let skyGardenCount = 0;
  let steppedCount = 0;

  const totalBreakdown: Record<string, number> = {};
  for (const tpl of unitMix) totalBreakdown[tpl.id] = 0;

  for (const b of option.buildings) {
    const fpArea = polygonAreaWithHole(b.footprint, b.hole);
    const floors = Math.max(1, Math.round(b.floors));
    const topY = computeBuildingTotalHeight(b);
    maxHeightM = Math.max(maxHeightM, topY);

    if (b.baseElevation < 0.5) groundFpSqm += fpArea;
    if (b.hasSkyGarden) skyGardenCount++;
    if (b.roofStyle === 'stepped') steppedCount++;

    const effectiveFloors = b.roofStyle === 'stepped' && floors >= 5 ? floors - 0.35 : floors;
    const gfa = fpArea * effectiveFloors;
    const effRatio = Math.max(0.5, Math.min(0.95, 1 - b.coreRatio));

    if (topY <= 15.5) podiumGfaSqm += gfa;
    else towerGfaSqm += gfa;

    const gfGfa = fpArea;
    const upperGfa = Math.max(0, gfa - gfGfa);

    let bRes = 0;
    let bCom = 0;
    let bOff = 0;
    const addUse = (use: BuildingUse, area: number) => {
      if (use === 'residential') bRes += area;
      else if (use === 'commercial') bCom += area;
      else if (use === 'office') bOff += area;
      else if (use === 'mixed') {
        bRes += area * 0.65;
        bCom += area * 0.35;
      }
    };
    addUse(b.groundFloorUse, gfGfa);
    addUse(b.upperFloorsUse, upperGfa);

    const bResNfa = bRes * effRatio;
    const { totalUnits: bUnits, breakdown } = distributeUnits(bResNfa, unitMix);

    totalGfaSqm += gfa;
    domesticGfaSqm += bRes;
    commercialGfaSqm += bCom;
    officeGfaSqm += bOff;
    residentialNfaSqm += bResNfa;
    commercialNfaSqm += bCom * effRatio;
    officeNfaSqm += bOff * effRatio;
    totalUnits += bUnits;
    for (const k of Object.keys(breakdown)) {
      totalBreakdown[k] = (totalBreakdown[k] || 0) + breakdown[k];
    }

    if (polygonEncroachesBoundary(b.footprint, buildable, site.center)) {
      encroachments++;
    }
  }

  const clampedGroundFp = Math.min(siteAreaSqm, groundFpSqm);
  const siteCoveragePct = (clampedGroundFp / siteAreaSqm) * 100;
  const openSpaceSqm = Math.max(0, siteAreaSqm - clampedGroundFp);
  const openSpacePct = (openSpaceSqm / siteAreaSqm) * 100;
  const far = totalGfaSqm / siteAreaSqm;
  const domesticPr = domesticGfaSqm / siteAreaSqm;

  let estimatedResidents = 0;
  for (const tpl of unitMix) {
    const count = totalBreakdown[tpl.id] || 0;
    const factor =
      tpl.areaSqm < 42 ? 1.2 : tpl.areaSqm < 62 ? 1.7 : tpl.areaSqm < 88 ? 2.5 : 3.4;
    estimatedResidents += count * factor;
  }
  estimatedResidents = Math.round(estimatedResidents);

  const sbdg = computeSbdgReport(site, option.buildings, requirements, {
    siteAreaSqm,
    openSpaceSqm,
    openSpacePct,
    totalGfaSqm,
    domesticGfaSqm,
    domesticPr,
    totalUnits,
    estimatedResidents,
    maxBuildingHeightM: maxHeightM,
  });

  // Representative SBDG permeability across active building zones
  const activeZones = sbdg.zones.filter((z) => z.continuousLengthM > 0);
  const sbdgPermeabilityPct =
    activeZones.length > 0
      ? Math.min(
          ...activeZones.map((z) => Math.min(z.plane1PermeabilityPct, z.plane2PermeabilityPct))
        )
      : 100;

  // Wind Frontal Area Ratio along prevailing wind + fast pedestrian wind proxy
  const windFar = computeDirectionalFrontalAreaRatio(
    siteAreaSqm,
    option.buildings,
    site.prevailingWindDeg
  );
  const windSummary = computeWindAnalysis(site, option.buildings, site.prevailingWindDeg);

  // Daylight proxy score (0..100): open sky exposure + inter-building canyon spacing + low FAR_theta + stepped/solar bonus
  const openSkyScore = Math.min(40, openSpacePct * 0.62);
  const gapRatio =
    sbdg.minInterBuildingGapM !== null
      ? Math.min(1, sbdg.minInterBuildingGapM / Math.max(18, maxHeightM * 0.55))
      : Math.min(1, openSpacePct / 50);
  const spacingScore = gapRatio * 28;
  const slendernessScore = Math.max(0, 1 - Math.min(1, windFar / 0.85)) * 22;
  const articulationBonus =
    (option.strategy === 'solar-slabs' ? 6 : 0) +
    Math.min(4, steppedCount * 1.5 + skyGardenCount * 1.5);
  const daylightProxyScore = Number(
    Math.max(10, Math.min(98, openSkyScore + spacingScore + slendernessScore + articulationBonus)).toFixed(1)
  );

  // Combined environmental score (Daylight + AVA Wind)
  const windScore = Math.max(
    5,
    Math.min(
      100,
      Math.max(0, 1 - windFar / 0.85) * 48 +
        Math.min(1, windSummary.avgPedestrianVr / 0.85) * 32 +
        (windSummary.podiumPermeabilityPct / 100) * 20
    )
  );
  const environmentalScore = Number((0.55 * daylightProxyScore + 0.45 * windScore).toFixed(1));

  // Financial Pro-Forma
  const parkingBays =
    requirements.jurisdiction === 'hk-bpr' && sbdg.hkpsg.hkpsgParkingRequired > 0
      ? sbdg.hkpsg.hkpsgParkingRequired
      : Math.ceil(totalUnits * requirements.parkingPerUnit);

  const finance = computeFinancialSummary(
    {
      totalGfaSqm,
      residentialNfaSqm,
      commercialNfaSqm,
      officeNfaSqm,
      podiumGfaSqm,
      towerGfaSqm,
      parkingBays,
    },
    financeAssumptions
  );

  // Compliance score (0..100)
  const checks = [
    maxHeightM <= requirements.maxHeightM + 0.25,
    far <= requirements.maxFar + 0.08 && far >= requirements.targetFar * 0.6,
    siteCoveragePct <= requirements.maxCoveragePct + 0.5,
    sbdg.greenery.passed,
    sbdg.separationPassed,
    sbdg.evaClearancePassed,
    encroachments === 0,
  ];
  const complianceScore = Math.round((checks.filter(Boolean).length / checks.length) * 100);

  return {
    ...option,
    variantLabel,
    far: Number(far.toFixed(2)),
    totalGfaSqm: Math.round(totalGfaSqm),
    totalUnits,
    maxHeightM: Number(maxHeightM.toFixed(1)),
    siteCoveragePct: Number(siteCoveragePct.toFixed(1)),
    sbdgPermeabilityPct: Number(sbdgPermeabilityPct.toFixed(1)),
    windFar: Number(windFar.toFixed(3)),
    daylightProxyScore,
    environmentalScore,
    profitOnCostPct: Number(finance.profitOnCostPct.toFixed(1)),
    rlvM: Number(finance.residualLandValueM.toFixed(1)),
    complianceScore,
    isParetoOptimal: false,
  };
}

/**
 * Multi-objective Pareto Frontier Optimizer:
 * Sweeps 24 diverse candidate schemes across all 6 parametric strategies x 4 morphological variants
 * (Balanced, High-Yield, Eco-Breezeway, Slender Sky-Garden), evaluates each deterministically on
 * Yield (FAR/Units), Environmental Quality (Daylight + AVA Wind), and Compliance/Financial RLV,
 * and marks true non-dominated Pareto-optimal designs.
 */
export function generateParetoFrontier(
  site: SiteDefinition,
  requirements: ProjectRequirements,
  unitMix: UnitTemplate[],
  existingBuildings: ProposedBuilding[],
  financeAssumptions?: FinancialAssumptions
): ParetoCandidate[] {
  const finance =
    financeAssumptions ??
    (requirements.jurisdiction === 'hk-bpr' ? DEFAULT_HK_FINANCE : DEFAULT_INTL_FINANCE);
  const buildable = insetPolygon(site.boundary, requirements.setbackM, site.center);

  const strategies: GenerativeStrategy[] = [
    'courtyard',
    'solar-slabs',
    'podium-towers',
    'urban-blocks',
    'point-towers',
    'stepped-terraces',
  ];

  const variants: Array<{ label: string; overrides: StrategyOverrides }> = [
    {
      label: 'Balanced',
      overrides: {
        targetFar: requirements.targetFar,
        spacingFactor: 1.0,
        footprintScale: 0.98,
        roofGreenPct: 35,
      },
    },
    {
      label: 'High-Yield',
      overrides: {
        targetFar: Math.min(requirements.maxFar, requirements.targetFar * 1.15),
        spacingFactor: 0.88,
        footprintScale: 1.04,
        roofGreenPct: 30,
      },
    },
    {
      label: 'Eco-Breezeway',
      overrides: {
        targetFar: requirements.targetFar * 0.86,
        spacingFactor: 1.22,
        footprintScale: 0.86,
        enableSkyGarden: true,
        roofGreenPct: 60,
      },
    },
    {
      label: 'Slender Sky-Garden',
      overrides: {
        targetFar: requirements.targetFar * 0.96,
        spacingFactor: 1.12,
        footprintScale: 0.82,
        rotationOffsetRad: (8 * Math.PI) / 180,
        enableSkyGarden: true,
        roofGreenPct: 50,
      },
    },
  ];

  const candidates: ParetoCandidate[] = [];

  for (const strategy of strategies) {
    for (const v of variants) {
      const opt = generateMassingByStrategy(
        site,
        requirements,
        existingBuildings,
        strategy,
        v.overrides
      );
      if (opt.buildings.length === 0) continue;
      const evaluated = evaluateParetoCandidate(
        {
          ...opt,
          title: `${opt.title} (${v.label})`,
        },
        v.label,
        site,
        requirements,
        unitMix,
        finance,
        buildable
      );
      candidates.push(evaluated);
    }
  }

  // Compute true non-dominated Pareto frontier across 3 objectives (all maximized):
  // Obj 1: Yield (FAR)
  // Obj 2: Environmental Performance (Daylight + AVA Wind score)
  // Obj 3: Compliance & Financial Feasibility (complianceScore + normalized RLV / PoC)
  const maxRlv = Math.max(1, ...candidates.map((c) => c.rlvM));
  const objectives = candidates.map((c) => {
    const rlvNorm = Math.max(0, c.rlvM / maxRlv) * 40;
    const pocBonus = Math.max(-10, Math.min(20, c.profitOnCostPct * 0.5));
    return [
      c.far,
      c.environmentalScore,
      c.complianceScore * 0.6 + rlvNorm * 0.7 + pocBonus,
    ] as const;
  });

  const eps = 1e-6;
  for (let i = 0; i < candidates.length; i++) {
    let dominated = false;
    const oi = objectives[i];
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const oj = objectives[j];
      const geAll = oj[0] >= oi[0] - eps && oj[1] >= oi[1] - eps && oj[2] >= oi[2] - eps;
      const gtAny = oj[0] > oi[0] + eps || oj[1] > oi[1] + eps || oj[2] > oi[2] + eps;
      if (geAll && gtAny) {
        dominated = true;
        break;
      }
    }
    candidates[i].isParetoOptimal = !dominated;
  }

  // Sort Pareto-optimal candidates first, ordered by balanced composite score
  candidates.sort((a, b) => {
    if (a.isParetoOptimal !== b.isParetoOptimal) return a.isParetoOptimal ? -1 : 1;
    const scoreA = a.complianceScore * 0.4 + a.environmentalScore * 0.35 + a.far * 5;
    const scoreB = b.complianceScore * 0.4 + b.environmentalScore * 0.35 + b.far * 5;
    return scoreB - scoreA;
  });

  return candidates;
}

/**
 * Attempt to interpret a natural-language prompt as an iterative edit command
 * on existing unlocked buildings (e.g., "raise tower by 4 floors", "lower podium",
 * "rotate 15 degrees", "add sky garden"). Returns null if prompt is a full-site brief.
 */
function tryApplyIterativePromptEdit(
  prompt: string,
  existingBuildings: ProposedBuilding[]
): GeneratedOption | null {
  if (existingBuildings.length === 0) return null;
  const lower = prompt.toLowerCase().trim();

  // Do not hijack full-site generation briefs
  if (/\b(generate|create a new|design a|new scheme|new masterplan|full site|replace all)\b/.test(lower)) {
    return null;
  }

  const isRaise = /\b(raise|lift|heighten|increase|taller|add\s+\d+\s*(?:floors?|stor(?:y|ies|ey|eys)|levels?))\b/.test(
    lower
  );
  const isLower = /\b(lower|reduce|drop|shorten|shorter|remove\s+\d+\s*(?:floors?|stor(?:y|ies|ey|eys)|levels?))\b/.test(
    lower
  );
  const setFloorsMatch = lower.match(
    /\bset\b.*\bto\s+(\d+)\s*(?:floors?|stor(?:y|ies|ey|eys)|levels?)/
  );
  const rotateMatch = lower.match(
    /\b(?:rotate|turn|spin)\b[^-\d]*(-?\d+(?:\.\d+)?)\s*(?:deg|degrees|°)?/
  );
  const isSkyGarden = /\b(?:add|enable|include)\b.*\bsky\s*garden/.test(lower);
  const isGreenRoof = /\b(?:add|increase|set)\b.*\b(?:green\s*roof|roof\s*green)/.test(lower);
  const roofEditMatch = lower.match(
    /\b(?:make|change|set|convert)\b.*\b(stepped|gabled|pitched|flat)\b/
  );

  if (
    !isRaise &&
    !isLower &&
    !setFloorsMatch &&
    !rotateMatch &&
    !isSkyGarden &&
    !isGreenRoof &&
    !roofEditMatch
  ) {
    return null;
  }

  // Select target unlocked buildings by name keywords or typology keywords
  const unlocked = existingBuildings.filter((b) => !b.locked);
  if (unlocked.length === 0) return null;

  const targetIds = new Set<string>();

  // 1. Direct name matching (e.g. "tower 1", "west", "east", "podium", "harbour", "villa")
  for (const b of unlocked) {
    const bName = b.name.toLowerCase();
    if (lower.includes(bName)) {
      targetIds.add(b.id);
      continue;
    }
    // Check numbered tower/slab/block mentions like "tower 1", "tower 2", "slab a"
    const numMatch = bName.match(/(tower|slab|block)\s*([a-z0-9]+)/);
    if (numMatch && lower.includes(`${numMatch[1]} ${numMatch[2]}`)) {
      targetIds.add(b.id);
    }
    if (
      (lower.includes('west') && bName.includes('west')) ||
      (lower.includes('east') && bName.includes('east')) ||
      (lower.includes('north') && bName.includes('north')) ||
      (lower.includes('south') && bName.includes('south'))
    ) {
      targetIds.add(b.id);
    }
  }

  // 2. Typology matching if no specific named building was matched
  if (targetIds.size === 0) {
    const wantPodium = /\bpodium\b/.test(lower);
    const wantTower = /\btowers?\b/.test(lower);
    const wantSlab = /\bslabs?\b/.test(lower);
    const wantCourtyard = /\bcourtyard\b/.test(lower);
    const wantLShape = /\bl-?shape|l-?block\b/.test(lower);

    for (const b of unlocked) {
      const bName = b.name.toLowerCase();
      if (wantPodium && (b.typology === 'podium-tower' || bName.includes('podium'))) {
        targetIds.add(b.id);
      } else if (wantTower && (b.typology === 'tower' || bName.includes('tower'))) {
        targetIds.add(b.id);
      } else if (wantSlab && (b.typology === 'slab' || bName.includes('slab'))) {
        targetIds.add(b.id);
      } else if (wantCourtyard && (b.typology === 'courtyard' || bName.includes('courtyard'))) {
        targetIds.add(b.id);
      } else if (wantLShape && (b.typology === 'l-shape' || bName.includes('l-block'))) {
        targetIds.add(b.id);
      }
    }
  }

  // 3. Fallback: apply to all unlocked buildings
  if (targetIds.size === 0) {
    for (const b of unlocked) targetIds.add(b.id);
  }

  const floorDeltaMatch = lower.match(
    /(?:by|add|remove)\s+(\d+)\s*(?:floors?|stor(?:y|ies|ey|eys)|levels?)/
  );
  const genericNumMatch = lower.match(/(\d+)\s*(?:floors?|stor(?:y|ies|ey|eys)|levels?)/);
  const floorDelta = floorDeltaMatch
    ? parseInt(floorDeltaMatch[1], 10)
    : genericNumMatch
      ? parseInt(genericNumMatch[1], 10)
      : 1;

  // Track height changes on podiums so towers perched on them shift cleanly
  const podiumHeightDeltas: Array<{ oldTop: number; deltaH: number }> = [];
  const actions: string[] = [];

  const updated = existingBuildings.map((b) => {
    if (b.locked || !targetIds.has(b.id)) return b;
    const next: ProposedBuilding = {
      ...b,
      footprint: b.footprint.map(([x, z]) => [x, z] as Point2D),
      hole: b.hole ? b.hole.map(([x, z]) => [x, z] as Point2D) : undefined,
    };

    const oldOwnH = computeBuildingOwnHeight(b);

    if (setFloorsMatch) {
      next.floors = Math.max(1, Math.min(80, parseInt(setFloorsMatch[1], 10)));
      actions.push(`set ${next.name} to ${next.floors}F`);
    } else if (isRaise) {
      next.floors = Math.max(1, Math.min(80, next.floors + floorDelta));
      actions.push(`raised ${next.name} by ${floorDelta}F`);
    } else if (isLower) {
      next.floors = Math.max(1, next.floors - floorDelta);
      actions.push(`lowered ${next.name} by ${floorDelta}F`);
    }

    const newOwnH = computeBuildingOwnHeight(next);
    if (
      Math.abs(newOwnH - oldOwnH) > 0.01 &&
      (next.typology === 'podium-tower' || next.baseElevation < 0.5)
    ) {
      podiumHeightDeltas.push({ oldTop: b.baseElevation + oldOwnH, deltaH: newOwnH - oldOwnH });
    }

    if (rotateMatch) {
      let deg = parseFloat(rotateMatch[1]);
      if (/\b(counter-?clockwise|ccw|left)\b/.test(lower)) deg = -Math.abs(deg);
      const rad = (deg * Math.PI) / 180;
      const pivot = polygonCentroid(next.footprint);
      next.footprint = rotatePolygon(next.footprint, rad, pivot);
      if (next.hole) next.hole = rotatePolygon(next.hole, rad, pivot);
      actions.push(`rotated ${next.name} by ${deg}°`);
    }

    if (isSkyGarden) {
      next.hasSkyGarden = true;
      next.roofGreenPct = Math.max(next.roofGreenPct ?? 25, 45);
      actions.push(`added sky garden to ${next.name}`);
    }

    if (isGreenRoof) {
      const pctMatch = lower.match(/(\d+)\s*%/);
      const targetPct = pctMatch
        ? Math.max(0, Math.min(100, parseInt(pctMatch[1], 10)))
        : Math.min(100, Math.max(55, (next.roofGreenPct ?? 25) + 25));
      next.roofGreenPct = targetPct;
      actions.push(`set ${next.name} roof greenery to ${targetPct}%`);
    }

    if (roofEditMatch) {
      const styleWord = roofEditMatch[1];
      next.roofStyle =
        styleWord === 'stepped'
          ? 'stepped'
          : styleWord === 'flat'
            ? 'flat'
            : 'gabled';
      actions.push(`set ${next.name} roof to ${next.roofStyle}`);
    }

    return next;
  });

  // Keep elevated unlocked towers flush on top of any resized podium
  if (podiumHeightDeltas.length > 0) {
    for (let i = 0; i < updated.length; i++) {
      const b = updated[i];
      if (b.locked || b.baseElevation < 1.0) continue;
      for (const pd of podiumHeightDeltas) {
        if (Math.abs(b.baseElevation - pd.oldTop) < 0.6) {
          updated[i] = {
            ...b,
            baseElevation: Math.max(0, Number((b.baseElevation + pd.deltaH).toFixed(2))),
          };
          break;
        }
      }
    }
  }

  return {
    id: uid('edit'),
    title: 'Iterative Prompt Edit',
    strategy: 'urban-blocks',
    summary: `Applied edit (${actions.slice(0, 3).join(', ')}${actions.length > 3 ? ` +${actions.length - 3} more` : ''})`,
    buildings: updated,
  };
}

/**
 * Parse natural-language architectural brief locally (or via optional LLM API)
 * and produce a tailored massing option obeying locked buildings & site constraints.
 * Also supports direct iterative edits on existing unlocked buildings.
 */
export async function generateFromPrompt(
  prompt: string,
  site: SiteDefinition,
  requirements: ProjectRequirements,
  existingBuildings: ProposedBuilding[],
  llmConfig: LLMConfig
): Promise<GeneratedOption> {
  // 1. Check for direct iterative edit commands on existing buildings first
  const iterativeEdit = tryApplyIterativePromptEdit(prompt, existingBuildings);
  if (iterativeEdit) {
    return iterativeEdit;
  }

  const lower = prompt.toLowerCase();

  // 2. If user configured an external LLM or local Ollama, call it for structured layout JSON
  if (llmConfig.provider !== 'local' && (llmConfig.apiKey || llmConfig.provider === 'ollama')) {
    try {
      const llmResult = await callLLMForMassing(
        prompt,
        site,
        requirements,
        existingBuildings,
        llmConfig
      );
      if (llmResult) return llmResult;
    } catch (err) {
      console.warn('LLM request failed, falling back to local parametric brief solver:', err);
    }
  }

  // 3. Local architectural brief parser
  let strategy: GenerativeStrategy = 'urban-blocks';
  if (/courtyard|perimeter|donut|block around/.test(lower)) strategy = 'courtyard';
  else if (/podium|retail base|shopping|mixed-use tower/.test(lower)) strategy = 'podium-towers';
  else if (/point tower|park|high.?rise|skyscraper|slender/.test(lower)) strategy = 'point-towers';
  else if (/slab|linear|parallel|bar|solar|daylight|sun/.test(lower)) strategy = 'solar-slabs';
  else if (/stepped|terrace|cascade|green roof/.test(lower)) strategy = 'stepped-terraces';

  const farMatch = lower.match(/(?:far|plot ratio|density)\s*(?:of|around|to|:|=)?\s*(\d+(?:\.\d+)?)/);
  const heightMatch = lower.match(/(?:max height|height|under|below)\s*(?:of|to|:|=)?\s*(\d+(?:\.\d+)?)\s*m/);
  const floorMatch = lower.match(/(\d+)\s*(?:stor(?:y|ies|ey|eys)|floors?|levels?)/);

  const groundUse: BuildingUse = /no retail|all residential|pure residential/.test(lower)
    ? 'residential'
    : /office/.test(lower) && !/retail/.test(lower)
      ? 'office'
      : 'commercial';

  const upperUse: BuildingUse = /office|workplace|commercial tower/.test(lower)
    ? 'office'
    : /mixed/.test(lower)
      ? 'mixed'
      : 'residential';

  const roofStyle: RoofStyle = /gable|pitched/.test(lower)
    ? 'gabled'
    : /stepped|terrace/.test(lower)
      ? 'stepped'
      : 'flat';

  const option = generateMassingByStrategy(site, requirements, existingBuildings, strategy, {
    groundUse,
    upperUse,
    roofStyle,
    targetFar: farMatch ? parseFloat(farMatch[1]) : undefined,
    maxHeightM: heightMatch ? parseFloat(heightMatch[1]) : undefined,
    desiredFloors: floorMatch ? parseInt(floorMatch[1], 10) : undefined,
    enableSkyGarden: /sky\s*garden|breezeway|green/.test(lower),
  });

  return {
    ...option,
    title: `Prompt: ${option.title}`,
    summary: `Generated from brief ("${prompt.slice(0, 72)}${prompt.length > 72 ? '…' : ''}")`,
  };
}

async function callLLMForMassing(
  prompt: string,
  site: SiteDefinition,
  requirements: ProjectRequirements,
  existingBuildings: ProposedBuilding[],
  llmConfig: LLMConfig
): Promise<GeneratedOption | null> {
  const locked = existingBuildings.filter((b) => b.locked);
  const buildable = insetPolygon(site.boundary, requirements.setbackM, site.center);
  const b = polygonBounds(buildable);
  const obb = orientedBoundingBox(buildable);

  const systemPrompt = `You are an architectural massing engine. Return ONLY valid JSON matching:
{
  "title": string,
  "summary": string,
  "buildings": [
    {
      "name": string,
      "typology": "slab" | "courtyard" | "tower" | "l-shape" | "podium-tower",
      "cx": number,
      "cz": number,
      "width": number,
      "depth": number,
      "rotationDeg": number,
      "floors": number,
      "floorHeight": number,
      "groundFloorHeight": number,
      "groundFloorUse": "residential" | "commercial" | "office" | "mixed",
      "upperFloorsUse": "residential" | "commercial" | "office" | "mixed",
      "roofStyle": "flat" | "gabled" | "stepped",
      "baseElevation": number,
      "hasCourtyardHole": boolean
    }
  ]
}
Keep all footprints strictly inside buildable bounds: x in [${b.minX.toFixed(1)}, ${b.maxX.toFixed(1)}], z in [${b.minZ.toFixed(1)}, ${b.maxZ.toFixed(1)}]. Parcel orientation: ${((obb.angleRad * 180) / Math.PI).toFixed(1)} deg. Max height: ${requirements.maxHeightM}m. Target FAR: ${requirements.targetFar}.`;

  let rawText = '';

  if (llmConfig.provider === 'gemini') {
    const model = llmConfig.model || 'gemini-2.0-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(llmConfig.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${systemPrompt}\n\nUser brief: ${prompt}` }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  } else {
    const baseUrl =
      llmConfig.baseUrl ||
      (llmConfig.provider === 'ollama' ? 'http://127.0.0.1:11434/v1' : 'https://api.openai.com/v1');
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(llmConfig.apiKey ? { Authorization: `Bearer ${llmConfig.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: llmConfig.model || (llmConfig.provider === 'ollama' ? 'llama3.1' : 'gpt-4o-mini'),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
        temperature: 0.4,
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    rawText = json?.choices?.[0]?.message?.content ?? '';
  }

  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  const parsed = JSON.parse(jsonMatch[0]) as {
    title?: string;
    summary?: string;
    buildings?: Array<{
      name: string;
      typology: ProposedBuilding['typology'];
      cx: number;
      cz: number;
      width: number;
      depth: number;
      rotationDeg?: number;
      floors: number;
      floorHeight?: number;
      groundFloorHeight?: number;
      groundFloorUse?: BuildingUse;
      upperFloorsUse?: BuildingUse;
      roofStyle?: RoofStyle;
      baseElevation?: number;
      hasCourtyardHole?: boolean;
    }>;
  };

  if (!parsed.buildings || parsed.buildings.length === 0) return null;

  const newBuildings: ProposedBuilding[] = parsed.buildings.map((item, idx) => {
    const rot = ((item.rotationDeg ?? (obb.angleRad * 180) / Math.PI) * Math.PI) / 180;
    const w = Math.max(10, Math.min(b.width, item.width || 22));
    const d = Math.max(10, Math.min(b.depth, item.depth || 16));
    const fp =
      item.typology === 'l-shape'
        ? makeLShapePolygon(item.cx || 0, item.cz || 0, w, d, Math.min(14, w * 0.4), rot)
        : makeRectPolygon(item.cx || 0, item.cz || 0, w, d, rot);
    const hole = item.hasCourtyardHole
      ? makeRectPolygon(item.cx || 0, item.cz || 0, w * 0.52, d * 0.48, rot)
      : undefined;

    return {
      id: uid(`ai-${idx}`),
      name: item.name || `AI Block ${idx + 1}`,
      typology: item.typology || 'slab',
      footprint: fp,
      hole,
      floors: Math.max(1, Math.min(60, Math.round(item.floors || 6))),
      floorHeight: item.floorHeight || 3.15,
      groundFloorHeight: item.groundFloorHeight || 4.2,
      groundFloorUse: item.groundFloorUse || 'commercial',
      upperFloorsUse: item.upperFloorsUse || 'residential',
      roofStyle: item.roofStyle || 'flat',
      coreRatio: 0.2,
      locked: false,
      baseElevation: item.baseElevation || 0,
      roofGreenPct: 30,
    };
  });

  return {
    id: uid('ai-opt'),
    title: parsed.title || 'AI Generated Concept',
    strategy: 'urban-blocks',
    summary: parsed.summary || `AI layout generated for "${prompt}"`,
    buildings: [...locked, ...newBuildings],
  };
}

/**
 * Subdivide a large Generative Zone into smaller OBB-aligned sub-zones separated by divisionGapM
 * access corridors, matching Hektar's Zone Subdivision tool.
 */
export function subdivideGenerativeZone(
  zone: SiteSurface,
  divisionGapM = 15,
  minGridM = 60,
  maxGridM = 120
): { subZones: SiteSurface[]; accessRoads: SiteSurface[] } {
  const obb = orientedBoundingBox(zone.polygon);
  const targetCell = Math.max(30, (minGridM + maxGridM) / 2);
  const gap = Math.max(2, Math.min(40, divisionGapM));

  const cols = Math.max(1, Math.min(4, Math.round(obb.width / (targetCell + gap))));
  const rows = Math.max(1, Math.min(4, Math.round(obb.depth / (targetCell + gap))));
  if (cols === 1 && rows === 1) {
    return { subZones: [zone], accessRoads: [] };
  }

  const cellW = Math.max(20, (obb.width - gap * (cols - 1)) / cols);
  const cellD = Math.max(20, (obb.depth - gap * (rows - 1)) / rows);
  const subZones: SiteSurface[] = [];
  const accessRoads: SiteSurface[] = [];
  const cos = Math.cos(obb.angleRad);
  const sin = Math.sin(obb.angleRad);
  const toW = (u: number, v: number): Point2D => [
    obb.cx + u * cos - v * sin,
    obb.cz + u * sin + v * cos,
  ];

  let count = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cu = -obb.width / 2 + cellW / 2 + c * (cellW + gap);
      const cv = -obb.depth / 2 + cellD / 2 + r * (cellD + gap);
      const centerW = toW(cu, cv);
      if (!pointInPolygon(centerW, zone.polygon)) continue;
      count++;
      subZones.push({
        ...zone,
        id: `${zone.id}-sub-${count}`,
        name: `${zone.name}.${count}`,
        polygon: makeRectPolygon(centerW[0], centerW[1], cellW, cellD, obb.angleRad),
        genParams: zone.genParams ? { ...zone.genParams } : undefined,
      });
    }
  }

  for (let c = 0; c < cols - 1; c++) {
    const ru = -obb.width / 2 + cellW + gap / 2 + c * (cellW + gap);
    const rw = toW(ru, 0);
    accessRoads.push({
      id: `${zone.id}-rd-v-${c + 1}`,
      name: `${zone.name} Road V${c + 1}`,
      kind: 'road',
      roadWidthM: Math.min(16, Math.max(6, gap * 0.7)),
      polygon: makeRectPolygon(rw[0], rw[1], Math.min(16, Math.max(6, gap * 0.7)), obb.depth * 0.96, obb.angleRad),
    });
  }
  for (let r = 0; r < rows - 1; r++) {
    const rv = -obb.depth / 2 + cellD + gap / 2 + r * (cellD + gap);
    const rw = toW(0, rv);
    accessRoads.push({
      id: `${zone.id}-rd-h-${r + 1}`,
      name: `${zone.name} Road H${r + 1}`,
      kind: 'road',
      roadWidthM: Math.min(16, Math.max(6, gap * 0.7)),
      polygon: makeRectPolygon(rw[0], rw[1], obb.width * 0.96, Math.min(16, Math.max(6, gap * 0.7)), obb.angleRad),
    });
  }

  return { subZones: subZones.length > 0 ? subZones : [zone], accessRoads };
}

/**
 * Generate parametric massing & optional integrated UG/Podium parking strictly inside
 * a drawn Generative Zone polygon, honoring checked Typologies, Floors/SCR ranges, SVF/Sun priority,
 * allowed wing widths, and floor-to-floor heights.
 */
export function generateZoneWithSurfaces(
  site: SiteDefinition,
  zone: SiteSurface,
  requirements: ProjectRequirements,
  existingBuildings: ProposedBuilding[],
  existingSurfaces: SiteSurface[] = []
): GeneratedOption & { parkingSurfaces: SiteSurface[]; nextSurfaces: SiteSurface[] } {
  const params: GenerativeZoneParams = zone.genParams ?? {
    strategy: 'urban-blocks',
    targetFar: requirements.targetFar,
    maxFloors: Math.min(20, Math.max(4, Math.floor(requirements.maxHeightM / 3.3))),
    buildingDepthM: 16,
    spacingM: 12,
    rotationOffsetDeg: 0,
  };

  // Preserve buildings outside the zone OR locked inside the zone
  const kept = existingBuildings.filter(
    (b) => b.locked || !pointInPolygon(polygonCentroid(b.footprint), zone.polygon)
  );
  const lockedInside = kept.filter((b) =>
    pointInPolygon(polygonCentroid(b.footprint), zone.polygon)
  );

  const zoneSite: SiteDefinition = {
    ...site,
    boundary: zone.polygon,
  };
  const zoneAreaSqm = Math.max(100, polygonArea(zone.polygon));
  const floorH = params.floorHeightM ?? 3.2;
  const gfH = params.firstFloorHeightM ?? 4.2;
  const zoneMaxH = Math.min(
    requirements.maxHeightM,
    params.maxHeightM ?? gfH + Math.max(0, params.maxFloors - 1) * floorH
  );

  const zoneReqs: ProjectRequirements = {
    ...requirements,
    setbackM: Math.min(2.5, requirements.setbackM),
    targetFar: params.targetFar,
    maxHeightM: zoneMaxH,
  };

  const priority = params.priority ?? 'targets';
  const spacingMult =
    priority === 'targets-svf' ? 1.25 : priority === 'targets-sun' ? 1.18 : 1.0;
  const spacingFactor = Math.max(0.75, Math.min(1.5, (params.spacingM / 12) * spacingMult));
  const allowedW = params.allowedWidthsM?.length
    ? params.allowedWidthsM.reduce((a, b) => a + b, 0) / params.allowedWidthsM.length
    : params.buildingDepthM;
  const footprintScale = Math.max(0.68, Math.min(1.3, allowedW / 16));

  // Map checked multi-select typologies into candidate strategies
  const typologies = params.enabledTypologies ?? [];
  const strategyCandidates: GenerativeStrategy[] = [];
  if (typologies.includes('point')) strategyCandidates.push('point-towers');
  if (typologies.includes('slab')) strategyCandidates.push('solar-slabs');
  if (typologies.includes('l-shaped') || typologies.includes('u-shaped')) {
    strategyCandidates.push('urban-blocks');
  }
  if (typologies.includes('o-shaped')) strategyCandidates.push('courtyard');
  if (strategyCandidates.length === 0) strategyCandidates.push(params.strategy);

  const minFl = Math.max(1, params.minFloors ?? 2);
  const maxFl = Math.max(minFl, params.maxFloors);
  const minScr = params.minScr ?? 0.12;
  const maxScr = params.maxScr ?? 0.65;

  let bestGenerated: GeneratedOption | null = null;
  let bestScore = -Infinity;

  for (const strat of strategyCandidates) {
    const cand = generateMassingByStrategy(zoneSite, zoneReqs, lockedInside, strat, {
      targetFar: params.targetFar,
      desiredFloors:
        params.rangeMode === 'scr' ? undefined : Math.round((minFl + maxFl) * 0.65),
      maxHeightM: zoneMaxH,
      spacingFactor,
      footprintScale,
      rotationOffsetRad: (params.rotationOffsetDeg * Math.PI) / 180,
    });

    // Apply U-shaped geometry when user specifically checked u-shaped without l-shaped
    let normalizedBlds = cand.buildings.map((b) => {
      if (lockedInside.some((lb) => lb.id === b.id)) return b;
      const clampedFloors = Math.max(minFl, Math.min(maxFl, b.floors));
      let fp = b.footprint;
      if (typologies.includes('u-shaped') && !typologies.includes('l-shaped') && b.typology === 'l-shape') {
        const obb = orientedBoundingBox(b.footprint);
        fp = makeUShapePolygon(obb.cx, obb.cz, obb.width, obb.depth, Math.min(13, allowedW), obb.angleRad);
      }
      return {
        ...b,
        footprint: fp,
        floors: clampedFloors,
        floorHeight: floorH,
        groundFloorHeight: gfH,
      };
    });

    const newlyCreated = normalizedBlds.filter((gb) => !lockedInside.some((lb) => lb.id === gb.id));
    const genGfa = newlyCreated.reduce(
      (sum, b) => sum + polygonAreaWithHole(b.footprint, b.hole) * b.floors,
      0
    );
    const genFp = newlyCreated.reduce((sum, b) => sum + polygonAreaWithHole(b.footprint, b.hole), 0);
    const actualFar = genGfa / zoneAreaSqm;
    const actualScr = genFp / zoneAreaSqm;
    const scrPenalty =
      actualScr < minScr
        ? (minScr - actualScr) * 40
        : actualScr > maxScr
          ? (actualScr - maxScr) * 45
          : 0;
    const farDiff = Math.abs(actualFar - params.targetFar) * 20;
    const envBonus =
      priority === 'targets-svf'
        ? (1 - actualScr) * 25
        : priority === 'targets-sun'
          ? (strat === 'solar-slabs' || strat === 'stepped-terraces' ? 18 : 6) + (1 - actualScr) * 15
          : 0;
    const score = 100 - farDiff - scrPenalty + envBonus + (newlyCreated.length > 0 ? 10 : -50);

    if (score > bestScore) {
      bestScore = score;
      normalizedBlds = normalizedBlds.map((b) =>
        lockedInside.some((lb) => lb.id === b.id) ? b : { ...b }
      );
      bestGenerated = { ...cand, buildings: normalizedBlds };
    }
  }

  const chosen =
    bestGenerated ??
    generateMassingByStrategy(zoneSite, zoneReqs, lockedInside, params.strategy);

  const newlyCreated = chosen.buildings.filter(
    (gb) => !lockedInside.some((lb) => lb.id === gb.id)
  );

  // Synthesize integrated UG / Podium parking surface inside zone when parkingRatioPerApt > 0
  const autoTag = `auto-pkg-${zone.id}`;
  const cleanedSurfaces = existingSurfaces.filter((s) => s.id !== autoTag);
  const parkingSurfaces: SiteSurface[] = [];
  const ratio = params.parkingRatioPerApt ?? 0;
  const pModes = params.parkingModes ?? [];
  if (ratio > 0 && pModes.length > 0 && newlyCreated.length > 0) {
    const estUnits = newlyCreated.reduce(
      (s, b) =>
        b.upperFloorsUse === 'residential' || b.upperFloorsUse === 'mixed'
          ? s + (polygonAreaWithHole(b.footprint, b.hole) * b.floors * 0.78) / 56
          : s,
      0
    );
    const reqBays = Math.max(8, Math.round(estUnits * ratio));
    const obb = orientedBoundingBox(zone.polygon);
    const pkgMode = pModes.includes('underground')
      ? 'underground'
      : pModes.includes('podium')
        ? 'multi-storey'
        : 'surface';
    const pkgW = Math.max(18, Math.min(obb.width * 0.8, 64));
    const pkgD = Math.max(16, Math.min(obb.depth * 0.7, 44));
    const levels = Math.max(1, Math.min(4, Math.ceil((reqBays * 30) / Math.max(300, pkgW * pkgD))));
    parkingSurfaces.push({
      id: autoTag,
      name: `${zone.name} Parking (${pkgMode === 'underground' ? 'UG' : pkgMode === 'multi-storey' ? 'POD' : 'Surf'})`,
      kind: 'parking',
      parkingKind: pkgMode,
      levels,
      baysEstimate: reqBays,
      polygon: makeRectPolygon(obb.cx, obb.cz, pkgW, pkgD, obb.angleRad),
    });
  }

  return {
    id: uid('gz-opt'),
    title: `${zone.name} (${chosen.strategy})`,
    strategy: chosen.strategy,
    summary: `Generated ${newlyCreated.length} block${newlyCreated.length === 1 ? '' : 's'}${parkingSurfaces.length > 0 ? ' + parking deck' : ''} inside ${zone.name}`,
    buildings: [...kept, ...newlyCreated],
    parkingSurfaces,
    nextSurfaces: [...cleanedSurfaces, ...parkingSurfaces],
  };
}

export function generateMassingInZone(
  site: SiteDefinition,
  zone: SiteSurface,
  requirements: ProjectRequirements,
  existingBuildings: ProposedBuilding[]
): GeneratedOption {
  const res = generateZoneWithSurfaces(site, zone, requirements, existingBuildings);
  return {
    id: res.id,
    title: res.title,
    strategy: res.strategy,
    summary: res.summary,
    buildings: res.buildings,
  };
}
