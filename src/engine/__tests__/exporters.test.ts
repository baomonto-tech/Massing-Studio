import { describe, expect, it } from 'vitest';
import type { Scenario, SiteDefinition } from '../../types/studio';
import { buildDxfString, parseDxfToPolygons } from '../dxf';
import {
  buildCSVString,
  buildFeasibilityReportHTML,
  buildGeoJSONObject,
  buildIFC4String,
  buildOBJString,
  generateIfcGuid,
} from '../exporters';
import { makeRectPolygon, polygonArea, polygonBounds } from '../geo';
import { computeScenarioKPIs } from '../kpi';
import {
  buildSiteFromPreset,
  DEFAULT_HK_FINANCE,
  DEFAULT_UNIT_MIX,
  SITE_PRESETS,
} from '../presets';

function makeKaiTakFixture(): {
  site: SiteDefinition;
  scenario: Scenario;
  kpis: ReturnType<typeof computeScenarioKPIs>;
} {
  const preset = SITE_PRESETS[0]; // Kai Tak Waterfront Parcel (podium with hole + stepped tower + flat tower + slab)
  const site = buildSiteFromPreset(preset);
  const scenario: Scenario = {
    id: 'scen-kaitak-1',
    name: 'MLP Option A',
    description: 'Podium + Twin Towers with Courtyard',
    createdAt: 1700000000000,
    buildings: preset.starterBuildings,
    requirements: preset.defaultRequirements,
    unitMix: DEFAULT_UNIT_MIX,
    financialAssumptions: DEFAULT_HK_FINANCE,
    daylight: {
      computedAt: 1700000000000,
      dateLabel: 'Mar 21 (Equinox)',
      avgCourtyardSunHours: 4.35,
      avgCourtyardSvf: 0.62,
      pctMeeting2h: 88,
      pctMeeting4h: 64,
      maxSunHours: 10.5,
      cells: [],
      cellSize: 6,
      buildingSunScores: {},
      buildingVdfScores: {},
      avgVdfPct: 16.4,
      pctFacadesMeeting8Vdf: 92,
      pctFacadesMeeting4Vdf: 98,
    },
    wind: {
      computedAt: 1700000000000,
      windDirectionDeg: 75,
      windLabel: 'ENE Annual Prevailing',
      frontalAreaRatio: 0.31,
      frontalAreaStatus: 'good',
      podiumPermeabilityPct: 26.5,
      breezewayClearWidthM: 18.4,
      avgPedestrianVr: 0.54,
      cells: [],
      cellSize: 8,
      streamlines: [],
      directionalFar: [],
    },
  };
  const kpis = computeScenarioKPIs(
    site,
    scenario.buildings,
    scenario.requirements,
    scenario.unitMix,
    scenario.financialAssumptions
  );
  return { site, scenario, kpis };
}

describe('DXF Export & Import Interoperability (dxf.ts)', () => {
  it('buildDxfString emits valid R2000 ASCII DXF with required layers and entities', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    const dxf = buildDxfString(site, scenario, kpis);

    expect(dxf).toContain('SECTION');
    expect(dxf).toContain('AC1015');
    expect(dxf).toContain('TABLES');
    expect(dxf).toContain('ENTITIES');
    expect(dxf).toContain('LWPOLYLINE');
    expect(dxf).toContain('3DFACE');
    expect(dxf).toContain('TEXT');
    expect(dxf).toContain('SITE_BOUNDARY');
    expect(dxf).toContain('SETBACK_ENVELOPE');
    expect(dxf).toContain('PODIUM_FOOTPRINT');
    expect(dxf).toContain('TOWER_FOOTPRINT');
    expect(dxf).toContain('COURTYARD_HOLE');
    expect(dxf).toContain('CONTEXT_BUILDINGS');
    expect(dxf).toContain('3DFACE_MASSING');
    expect(dxf).toContain('ANNOTATIONS');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
  });

  it('round-trips buildDxfString cleanly through parseDxfToPolygons', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    // Strip context buildings so bounds match the site parcel tightly for exact round-trip check
    const cleanSite: SiteDefinition = { ...site, contextBuildings: [] };
    const dxf = buildDxfString(cleanSite, scenario, kpis);
    const parsed = parseDxfToPolygons(dxf);

    expect(parsed.polygons.length).toBeGreaterThanOrEqual(6);

    const sitePoly = parsed.polygons.find((p) => p.layer === 'SITE_BOUNDARY');
    expect(sitePoly).toBeDefined();
    expect(sitePoly!.points).toHaveLength(cleanSite.boundary.length);
    expect(polygonArea(sitePoly!.points)).toBeCloseTo(polygonArea(cleanSite.boundary), 1);

    const origBounds = polygonBounds(cleanSite.boundary);
    expect(parsed.bounds.width).toBeCloseTo(origBounds.width, 1);
    expect(parsed.bounds.depth).toBeCloseTo(origBounds.depth, 1);

    // Centered around [0, 0]
    const parsedSiteBounds = polygonBounds(sitePoly!.points);
    expect(Math.abs(parsedSiteBounds.cx)).toBeLessThan(0.01);
    expect(Math.abs(parsedSiteBounds.cz)).toBeLessThan(0.01);

    expect(parsed.polygons.some((p) => p.layer === 'PODIUM_FOOTPRINT')).toBe(true);
    expect(parsed.polygons.some((p) => p.layer === 'TOWER_FOOTPRINT')).toBe(true);
    expect(parsed.polygons.some((p) => p.layer === 'COURTYARD_HOLE')).toBe(true);
  });

  it('parses legacy POLYLINE/VERTEX/SEQEND in millimeters and centers coordinates around [0,0]', () => {
    // 80m x 60m parcel offset at (500000mm, 200000mm) in millimeter units ($INSUNITS = 4)
    const legacyDxf = [
      '0', 'SECTION',
      '2', 'HEADER',
      '9', '$INSUNITS',
      '70', '4',
      '0', 'ENDSEC',
      '0', 'SECTION',
      '2', 'ENTITIES',
      '0', 'POLYLINE',
      '8', 'LOT_BOUNDARY',
      '70', '1',
      '0', 'VERTEX', '10', '500000', '20', '200000',
      '0', 'VERTEX', '10', '580000', '20', '200000',
      '0', 'VERTEX', '10', '580000', '20', '260000',
      '0', 'VERTEX', '10', '500000', '20', '260000',
      '0', 'SEQEND',
      '0', 'ENDSEC',
      '0', 'EOF',
    ].join('\n');

    const res = parseDxfToPolygons(legacyDxf);
    expect(res.polygons).toHaveLength(1);
    expect(res.polygons[0].layer).toBe('LOT_BOUNDARY');
    expect(res.bounds.width).toBeCloseTo(80, 3);
    expect(res.bounds.depth).toBeCloseTo(60, 3);

    const b = polygonBounds(res.polygons[0].points);
    expect(b.cx).toBeCloseTo(0, 3);
    expect(b.cz).toBeCloseTo(0, 3);
    expect(polygonArea(res.polygons[0].points)).toBeCloseTo(4800, 1);
  });
});

describe('IFC4 BIM Exporter (buildIFC4String)', () => {
  it('generates valid RFC-4122 IFC Base64 GUIDs with leading char strictly in 0..3', () => {
    const guidRegex = /^[0-3][0-9A-Za-z_$]{21}$/;
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const g = generateIfcGuid();
      expect(g).toMatch(guidRegex);
      seen.add(g);
    }
    expect(seen.size).toBe(100);
  });

  it('emits valid ISO-10303-21 IFC4 STEP with courtyard voids, stepped floors, georeferencing & Pset_HK_MLPCompliance', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    const ifc = buildIFC4String(site, scenario, kpis);

    expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'));");
    expect(ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);

    // Courtyard podium emits IFCARBITRARYPROFILEDEFWITHVOIDS
    expect(ifc).toContain('IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,#');

    // Every single IFC GUID emitted across all entities is valid (22 chars, leading char 0..3)
    const entityGuidMatches = Array.from(
      ifc.matchAll(
        /(?:IFCPROJECT|IFCSITE|IFCBUILDING|IFCBUILDINGSTOREY|IFCBUILDINGELEMENTPROXY|IFCPROPERTYSET|IFCRELAGGREGATES|IFCRELDEFINESBYPROPERTIES|IFCRELCONTAINEDINSPATIALSTRUCTURE)\('([^']+)'/g
      )
    );
    expect(entityGuidMatches.length).toBeGreaterThan(30);
    for (const m of entityGuidMatches) {
      expect(m[1]).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/);
    }

    // IFCSITE contains DMS tuples for Kai Tak [114.2055, 22.3185] -> RefLatitude (22,19,6,600000), RefLongitude (114,12,19,800000)
    const siteLine = ifc.split('\n').find((l) => l.includes('=IFCSITE('));
    expect(siteLine).toBeDefined();
    expect(siteLine).toContain('(22,19,6,600000)');
    expect(siteLine).toContain('(114,12,19,800000)');

    // Comprehensive Pset_HK_MLPCompliance attached on IFCSITE & Pset_MassingStudio on IFCBUILDING
    expect(ifc).toContain("'Pset_HK_MLPCompliance'");
    expect(ifc).toContain("'DomesticPR'");
    expect(ifc).toContain("'NonDomesticPR'");
    expect(ifc).toContain("'PodiumSiteCoveragePct'");
    expect(ifc).toContain("'TowerSiteCoveragePct'");
    expect(ifc).toContain("'SBDGPassed'");
    expect(ifc).toContain("'GreeneryOverallPct'");
    expect(ifc).toContain("'ResidualLandValueMillions'");
    expect(ifc).toContain("'ProfitOnCostPct'");
    expect(ifc).toContain("'RefLatitudeDeg'");
    expect(ifc).toContain("'RefLongitudeDeg'");
    expect(ifc).toContain("'Pset_MassingStudio'");
  });

  it('scales stepped-roof top 2 floors in IFC4 geometry to match Viewport3D 1:1', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    // Single 6-floor stepped tower 20x20 centered at [0,0]
    const steppedScenario: Scenario = {
      ...scenario,
      buildings: [
        {
          id: 'b-step',
          name: 'Stepped Tower',
          typology: 'tower',
          footprint: makeRectPolygon(0, 0, 20, 20, 0), // vertices at +/-10
          floors: 6,
          floorHeight: 3.0,
          groundFloorHeight: 4.0,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'stepped',
          coreRatio: 0.2,
          locked: false,
          baseElevation: 0,
        },
      ],
    };
    const ifc = buildIFC4String(site, steppedScenario, kpis);
    // Base floors have +/-10.000, 5th floor has 0.89 * 10 = +/-8.900, 6th floor has 0.78 * 10 = +/-7.800
    expect(ifc).toContain('IFCCARTESIANPOINT((10.000,10.000))');
    expect(ifc).toContain('IFCCARTESIANPOINT((8.900,8.900))');
    expect(ifc).toContain('IFCCARTESIANPOINT((7.800,7.800))');
  });
});

describe('GeoJSON, CSV, OBJ & Board-Ready MLP HTML Dossier Exporters', () => {
  it('buildGeoJSONObject emits valid closed WGS84 Polygon rings with properties', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    const fc = buildGeoJSONObject(site, scenario, kpis);

    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features.length).toBe(scenario.buildings.length + 2); // site + setback + buildings

    const siteFeat = fc.features.find((f) => f.properties?.role === 'site');
    expect(siteFeat).toBeDefined();
    expect(siteFeat!.properties?.siteAreaSqm).toBe(Math.round(kpis.siteAreaSqm));

    for (const feat of fc.features) {
      expect(feat.geometry.type).toBe('Polygon');
      for (const ring of feat.geometry.coordinates) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        const first = ring[0];
        const last = ring[ring.length - 1];
        expect(first[0]).toBeCloseTo(last[0], 9);
        expect(first[1]).toBeCloseTo(last[1], 9);
        // Valid WGS84 bounds around Hong Kong
        expect(first[0]).toBeGreaterThan(114.1);
        expect(first[0]).toBeLessThan(114.3);
        expect(first[1]).toBeGreaterThan(22.2);
        expect(first[1]).toBeLessThan(22.4);
      }
    }

    // Courtyard podium has 2 rings (outer + inner hole)
    const podiumFeat = fc.features.find((f) => f.properties?.id === 'b-podium');
    expect(podiumFeat).toBeDefined();
    expect(podiumFeat!.geometry.coordinates).toHaveLength(2);
  });

  it('buildCSVString includes site summary, SBDG, finance, building schedule, and unit mix', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    const csv = buildCSVString(site, scenario, kpis);

    expect(csv).toContain(site.name);
    expect(csv).toContain('Overall FAR');
    expect(csv).toContain('Domestic PR');
    expect(csv).toContain('SBDG Separation');
    expect(csv).toContain('Residual Land Value');
    expect(csv).toContain('Tower 1 (West)');
    expect(csv).toContain('Retail & Clubhouse Podium');
    expect(csv).toContain('Unit Type');
    expect(csv).toContain('2-Bed');
  });

  it('buildFeasibilityReportHTML embeds SVG Master Layout Plan, B(P)R, SBDG, Daylight, Wind, and Financial tables', () => {
    const { site, scenario, kpis } = makeKaiTakFixture();
    const html = buildFeasibilityReportHTML(site, scenario, kpis);

    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<svg ');
    expect(html).toContain('fill-rule="evenodd"'); // courtyard cutout
    expect(html).toContain('Site Boundary');
    expect(html).toContain('North Arrow');
    expect(html).toContain('Scale Bar');
    expect(html).toContain('B(P)R First Schedule');
    expect(html).toContain('SBDG (PNAP APP-152)');
    expect(html).toContain('APP-151 10% GFA Concession Cap Pool');
    expect(html).toContain('Vertical Daylight Factor (VDF)');
    expect(html).toContain('Air Ventilation Assessment (AVA)');
    expect(html).toContain('Financial Pro-Forma');
    expect(html).toContain('Residual Land Value (RLV)');
    expect(html).toContain('Building Schedule');
    expect(html).toContain('Unit Mix Distribution');
  });

  it('buildOBJString generates unified floor-by-floor 3D meshes including stepped and OBB gabled roofs', () => {
    const { site, scenario } = makeKaiTakFixture();
    const withGabled: Scenario = {
      ...scenario,
      buildings: [
        ...scenario.buildings,
        {
          id: 'b-gable-rot',
          name: 'Rotated Gabled Villa',
          typology: 'slab',
          footprint: makeRectPolygon(-35, 25, 22, 12, Math.PI / 6),
          floors: 3,
          floorHeight: 3.1,
          groundFloorHeight: 4.0,
          groundFloorUse: 'commercial',
          upperFloorsUse: 'residential',
          roofStyle: 'gabled',
          coreRatio: 0.18,
          locked: false,
          baseElevation: 0,
        },
      ],
    };
    const obj = buildOBJString(site, withGabled, false);
    expect(obj).toContain('o Tower_1_(West)_L1');
    expect(obj).toContain('o Tower_1_(West)_L18');
    expect(obj).toContain('o Rotated_Gabled_Villa_Roof');
    expect(obj).toContain('v ');
    expect(obj).toContain('f ');
  });
});
