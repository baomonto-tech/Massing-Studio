import { describe, expect, it } from 'vitest';
import {
  buildSpineFootprint,
  computeBuildingCores,
  computeCutAndFill,
  computeParkingBays,
  computeZonedStats,
  pushPullPolygonEdge,
  sampleTreeLinePositions,
} from '../siteObjects';
import { buildSiteFromPreset, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { computeScenarioKPIs } from '../kpi';
import { makeRectPolygon, polygonArea } from '../geo';
import type { SiteSurface, TerrainPad, TreeLine } from '../../types/studio';

describe('Hektar Site Objects, Spine Builder & Push/Pull Edge Engine', () => {
  const kaiTakPreset = SITE_PRESETS[0];
  const site = buildSiteFromPreset(kaiTakPreset);

  it('builds clean mitered footprints along straight and L-bent spines with left/center/right alignment', () => {
    const straight = buildSpineFootprint(
      [
        [0, 0],
        [40, 0],
      ],
      16,
      'center'
    );
    expect(straight).toHaveLength(4);
    expect(polygonArea(straight)).toBeCloseTo(40 * 16, 1);

    const leftAlign = buildSpineFootprint(
      [
        [0, 0],
        [30, 0],
      ],
      12,
      'left'
    );
    expect(polygonArea(leftAlign)).toBeCloseTo(30 * 12, 1);

    const bent = buildSpineFootprint(
      [
        [0, 0],
        [40, 0],
        [40, 35],
      ],
      14,
      'right'
    );
    expect(bent).toHaveLength(6);
    expect(polygonArea(bent)).toBeGreaterThan(750);
  });

  it('pushes and pulls individual polygon edges outward/inward and rejects degenerate flips', () => {
    const rect = makeRectPolygon(0, 0, 20, 10);
    const origArea = polygonArea(rect); // 200 m²
    const pushed = pushPullPolygonEdge(rect, 0, 5);
    expect(polygonArea(pushed)).toBeCloseTo(300, 1);

    const pulled = pushPullPolygonEdge(pushed, 0, -5);
    expect(polygonArea(pulled)).toBeCloseTo(origArea, 1);

    // Extreme negative delta that would invert/destroy polygon returns original unchanged
    const tinyOrFlipped = pushPullPolygonEdge(rect, 1, -25);
    expect(tinyOrFlipped).toEqual(rect);
  });

  it('computes Cut (BCM) & Fill (CCM), parking bays, tree lines & zoned KPIs', () => {
    const surfaces: SiteSurface[] = [
      {
        id: 'surf-park',
        name: 'Central Park',
        kind: 'park',
        polygon: makeRectPolygon(0, 0, 30, 20), // 600 m²
      },
      {
        id: 'surf-road',
        name: 'Loop Road',
        kind: 'road',
        polygon: makeRectPolygon(0, 35, 60, 8), // 480 m²
      },
      {
        id: 'surf-pkg',
        name: 'Multi-Storey Garage',
        kind: 'parking',
        parkingKind: 'multi-storey',
        levels: 3,
        polygon: makeRectPolygon(-35, 0, 20, 16), // 320 m² * 3 / 32 = 30 bays
      },
      {
        id: 'stat-zone-1',
        name: 'West Precinct',
        kind: 'statistics-zone',
        polygon: makeRectPolygon(-40, 0, 90, 90),
      },
    ];

    const pads: TerrainPad[] = [
      {
        id: 'pad-cut',
        name: 'Deep Cut Basin',
        polygon: makeRectPolygon(0, 0, 20, 20), // 400 m²
        targetElevationM: -4,
      },
      {
        id: 'pad-fill',
        name: 'Elevated Mound',
        polygon: makeRectPolygon(40, 0, 20, 20), // 400 m²
        targetElevationM: 4,
      },
    ];

    const treeLines: TreeLine[] = [
      {
        id: 'tl-1',
        name: 'Boulevard Trees',
        points: [
          [0, 0],
          [40, 0],
        ],
        spacingM: 10,
        heightM: 8,
      },
    ];

    expect(computeParkingBays(surfaces[2])).toBe(30);
    expect(sampleTreeLinePositions(treeLines[0])).toHaveLength(5);

    const cutFill = computeCutAndFill(site, pads);
    expect(cutFill.cutBcm).toBeGreaterThan(1000);
    expect(cutFill.fillCcm).toBeGreaterThan(500);

    const kpis = computeScenarioKPIs(
      site,
      kaiTakPreset.starterBuildings,
      kaiTakPreset.defaultRequirements,
      DEFAULT_UNIT_MIX,
      kaiTakPreset.defaultFinance,
      surfaces,
      pads,
      treeLines
    );

    expect(kpis.parkAreaSqm).toBeCloseTo(600, 1);
    expect(kpis.roadAreaSqm).toBeCloseTo(480, 1);
    expect(kpis.parkingByType.multiStorey).toBe(30);
    expect(kpis.treeCount).toBe(5);
    expect(kpis.cutVolumeBcm).toBe(cutFill.cutBcm);
    expect(kpis.fillVolumeCcm).toBe(cutFill.fillCcm);
    expect(kpis.giaSqm).toBeCloseTo(kpis.totalGfaSqm * 0.92, 1);
    expect(kpis.circulationCores).toBeGreaterThanOrEqual(kaiTakPreset.starterBuildings.length);
    expect(computeBuildingCores(kaiTakPreset.starterBuildings[0], 600)).toBeGreaterThanOrEqual(2);

    const zoneStats = computeZonedStats(
      kaiTakPreset.starterBuildings,
      kpis.buildingMetrics,
      surfaces
    );
    expect(zoneStats).toHaveLength(1);
    expect(kpis.zoneStats).toHaveLength(1);
  });
});
