import { describe, expect, it } from 'vitest';
import { buildSiteFromPreset, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { computeSunHoursAnalysis } from '../daylight';
import { solveBuildingFloorplan } from '../floorplanSolver';
import { solveParkingLayout } from '../parkingSolver';
import { generateMassingInZone } from '../generator';
import {
  applyTerrainPadsToGrid,
  buildProceduralTerrainGrid,
  sampleTerrainHeight,
} from '../terrain';
import { buildFallbackHkLots, buildFallbackHkOzpZones } from '../hkGis';
import { runStudioAgentCommand } from '../aiAgent';
import {
  buildArchitecturalRenderPrompt,
  DEFAULT_PHOTOREAL_CONFIG,
  renderArchitecturalView,
} from '../photorealRenderer';
import { buildIFC4String } from '../exporters';
import { computeScenarioKPIs } from '../kpi';
import { makeRectPolygon } from '../geo';
import type { ProposedBuilding, Scenario, SiteSurface, TerrainPad } from '../../types/studio';

describe('5-Phase Roadmap Engines (VSC, Floorplans, Parking, 3D Terrain, HK GIS, Agent 2.0, Photoreal)', () => {
  const kaiTak = SITE_PRESETS[0];
  const site = buildSiteFromPreset(kaiTak);

  it('Phase 1: computes BRE 209 VSC% alongside APP-130 VDF% in daylight engine', () => {
    const dl = computeSunHoursAnalysis(site, kaiTak.starterBuildings, 6, 21);
    expect(dl.avgVscPct).toBeDefined();
    expect(dl.avgVscPct!).toBeGreaterThan(5);
    expect(dl.avgVscPct!).toBeLessThanOrEqual(39.62);
    expect(dl.pctFacadesMeeting27Vsc).toBeDefined();
    expect(Object.keys(dl.buildingVscScores ?? {}).length).toBe(kaiTak.starterBuildings.length);
  });

  it('Phase 2: geometrically partitions floorplates into cores, corridors, bounded units & emits IFCSPACE', () => {
    const slab: ProposedBuilding = {
      id: 'b-slab-test',
      name: 'Residential Lamella',
      typology: 'slab',
      footprint: makeRectPolygon(0, 0, 56, 16),
      floors: 10,
      floorHeight: 3.15,
      groundFloorHeight: 4.5,
      groundFloorUse: 'commercial',
      upperFloorsUse: 'residential',
      roofStyle: 'flat',
      coreRatio: 0.19,
      locked: false,
      baseElevation: 0,
    };

    const fp = solveBuildingFloorplan(slab, DEFAULT_UNIT_MIX);
    expect(fp.corridorTypology).toBe('double-loaded');
    expect(fp.cores.length).toBeGreaterThanOrEqual(2); // 56m / 30m HK MoE
    expect(fp.corridors.length).toBe(1);
    expect(fp.unitsPerFloor.length).toBeGreaterThanOrEqual(6);
    expect(fp.totalGeometricUnits).toBe(fp.unitsPerFloor.length * 9);

    const scenario: Scenario = {
      id: 'sc-ifc',
      name: 'IFC Floorplan Check',
      description: '',
      createdAt: Date.now(),
      buildings: [slab],
      requirements: kaiTak.defaultRequirements,
      unitMix: DEFAULT_UNIT_MIX,
      financialAssumptions: kaiTak.defaultFinance,
    };
    const kpis = computeScenarioKPIs(
      site,
      scenario.buildings,
      scenario.requirements,
      scenario.unitMix,
      scenario.financialAssumptions
    );
    const ifc = buildIFC4String(site, scenario, kpis);
    expect(ifc).toContain('IFCSPACE(');
  });

  it('Phase 2: packs 2.5m x 5.0m geometric parking bays and generates massing strictly inside a Generative Zone', () => {
    const pkgSurf: SiteSurface = {
      id: 'pkg-1',
      name: 'Multi-Storey Deck',
      kind: 'parking',
      parkingKind: 'multi-storey',
      levels: 2,
      polygon: makeRectPolygon(0, 0, 40, 22),
    };
    const layout = solveParkingLayout(pkgSurf);
    expect(layout.baysPerLevel).toBeGreaterThanOrEqual(20);
    expect(layout.totalBays).toBe(layout.baysPerLevel * 2);
    expect(layout.aisles.length).toBeGreaterThanOrEqual(1);

    const outsideBld: ProposedBuilding = {
      ...kaiTak.starterBuildings[0],
      id: 'b-outside',
      footprint: makeRectPolygon(-60, -40, 16, 16),
      locked: false,
    };
    const genZone: SiteSurface = {
      id: 'gz-east',
      name: 'East Parcel Zone',
      kind: 'generative-zone',
      polygon: makeRectPolygon(30, 10, 60, 50),
      genParams: {
        strategy: 'point-towers',
        targetFar: 4.5,
        maxFloors: 14,
        buildingDepthM: 18,
        spacingM: 12,
        rotationOffsetDeg: 0,
      },
    };
    const opt = generateMassingInZone(site, genZone, kaiTak.defaultRequirements, [outsideBld]);
    expect(opt.buildings.some((b) => b.id === 'b-outside')).toBe(true);
    expect(opt.buildings.length).toBeGreaterThan(1);
  });

  it('Phase 3: sculpts 3D terrain grid with cut/fill batters and provides HK CSDI Lots & OZP Zones', () => {
    const grid = buildProceduralTerrainGrid(site, 36);
    expect(grid.heights.length).toBe(36 * 36);
    expect(Number.isFinite(sampleTerrainHeight(grid, 0, 0))).toBe(true);

    const pads: TerrainPad[] = [
      {
        id: 'pad-1',
        name: 'Cut Basin',
        polygon: makeRectPolygon(0, 0, 40, 40),
        targetElevationM: -4.0,
      },
      {
        id: 'pad-2',
        name: 'Fill Terrace',
        polygon: makeRectPolygon(55, 0, 35, 35),
        targetElevationM: 4.5,
      },
    ];
    const { sculpted, cutBcm, fillCcm } = applyTerrainPadsToGrid(grid, pads);
    expect(sampleTerrainHeight(sculpted, 0, 0)).toBeCloseTo(-4.0, 0);
    expect(sampleTerrainHeight(sculpted, 55, 0)).toBeCloseTo(4.5, 0);
    expect(cutBcm).toBeGreaterThan(1000);
    expect(fillCcm).toBeGreaterThan(1000);

    const lots = buildFallbackHkLots(site);
    const ozp = buildFallbackHkOzpZones(site);
    expect(lots.length).toBeGreaterThanOrEqual(4);
    expect(ozp.some((z) => z.zoneCode === 'R(A)' || z.zoneCode === 'G/IC')).toBe(true);
  });

  it('Phase 4: executes multi-step compound AI Agent tool calls & photoreal render pipeline', async () => {
    const res = await runStudioAgentCommand(
      'Generate 3 housing volumes, add a central park, and plant perimeter trees',
      {
        site,
        buildings: [],
        surfaces: [],
        terrainPads: [],
        treeLines: [],
        requirements: kaiTak.defaultRequirements,
        unitMix: DEFAULT_UNIT_MIX,
        financialAssumptions: kaiTak.defaultFinance,
        selectedBuildingId: null,
        llmConfig: { provider: 'local', apiKey: '', baseUrl: '', model: '' },
        mode: 'ask-approval',
      }
    );

    expect(res.toolsExecuted).toEqual(['synthesize_volumes', 'add_site_surface', 'add_tree_line']);
    expect(res.proposal?.patch.buildings).toHaveLength(3);
    expect(res.proposal?.patch.surfaces?.some((s) => s.kind === 'park')).toBe(true);
    expect(res.proposal?.patch.treeLines?.length).toBe(1);

    const promptStr = buildArchitecturalRenderPrompt('terracotta-campus-dusk', {
      siteName: site.name,
      scenarioName: 'Option A',
      far: 5.0,
      buildingCount: 3,
    });
    expect(promptStr).toContain('terracotta');

    const rendered = await renderArchitecturalView(
      'data:image/png;base64,iVBORw0KGgo=',
      DEFAULT_PHOTOREAL_CONFIG,
      { siteName: site.name, scenarioName: 'Option A', far: 5.0, buildingCount: 3 }
    );
    expect(rendered.providerUsed).toContain('Local');
    expect(rendered.dataUrl).toContain('data:image/png');
  });
});
