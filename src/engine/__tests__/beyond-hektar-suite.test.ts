import { describe, expect, it } from 'vitest';
import type { BriefDepartmentItem, ProposedBuilding, Scenario, SiteSurface, ViewCorridor } from '../../types/studio';
import {
  autoFitBuildingsToBrief,
  parseClientBriefCsv,
  parseClientBriefXlsx,
  PRESET_CAMPUS_MLP_BRIEF,
  reconcileBriefWithBuildings,
} from '../briefSync';
import { computeCarbonAndSolarSummary, evaluateViewCorridors } from '../carbon';
import { buildArchitectural2DPlanDxfString } from '../dxf';
import { buildIFC4String, buildOBJString, buildRhino3dmBytes } from '../exporters';
import { makeRectPolygon } from '../geo';
import { computeScenarioKPIs } from '../kpi';
import { parseIfcToMassing, parseObjToMassing, parseRhino3dmToMassing } from '../modelImporter';
import { buildA3CompetitionBoardPdfBytes, buildCompetitionPptxBytes } from '../pptxExport';
import {
  buildSiteFromPreset,
  DEFAULT_HK_FINANCE,
  DEFAULT_UNIT_MIX,
  SITE_PRESETS,
} from '../presets';
import { buildExcelWorkbookBytes, buildZipArchiveBytes, readZipEntries } from '../xlsxExport';

function makeKaiTakScenarioFixture() {
  const preset = SITE_PRESETS[0];
  const site = buildSiteFromPreset(preset);
  const parkingSurface: SiteSurface = {
    id: 'surf-pk-test',
    name: 'Visitor Parking Lot',
    kind: 'parking',
    polygon: makeRectPolygon(-40, 40, 32, 24, 0),
    parkingKind: 'surface',
    levels: 1,
    parkingParams: {
      layout: 'double-rows',
      spotAngleDeg: 60,
      aisleWidthM: 6.5,
      spotWidthM: 2.5,
      spotDepthM: 5.0,
      maxSpotsPerRow: 0,
    },
  };
  const scenario: Scenario = {
    id: 'scen-bh-1',
    name: 'Option A · Beyond Hektar',
    description: 'Kai Tak test scenario with surface parking & brief',
    createdAt: 1700000000000,
    buildings: preset.starterBuildings,
    requirements: preset.defaultRequirements,
    unitMix: DEFAULT_UNIT_MIX,
    financialAssumptions: DEFAULT_HK_FINANCE,
    surfaces: [parkingSurface],
  };
  const kpis = computeScenarioKPIs(
    site,
    scenario.buildings,
    scenario.requirements,
    scenario.unitMix,
    scenario.financialAssumptions,
    scenario.surfaces
  );
  return { site, scenario, kpis };
}

describe('Beyond Hektar Expansion Tracks 1–6 Test Suite', () => {
  it('Track 1: Model Importer reconstructs Wavefront .obj, ISO IFC4 (+ voids), and auto-centers geodetic coords', () => {
    const { site, scenario, kpis } = makeKaiTakScenarioFixture();

    // 1. OBJ round-trip
    const objStr = buildOBJString(site, scenario, false);
    const objParsed = parseObjToMassing(objStr, { targetCenter: [0, 0] });
    expect(objParsed.buildings.length).toBeGreaterThanOrEqual(3);
    const tower1 = objParsed.buildings.find((b) => b.name.includes('Tower 1'));
    expect(tower1).toBeDefined();
    expect(tower1!.floors).toBeGreaterThanOrEqual(15);

    // 2. IFC4 round-trip preserving courtyard voids & storeys
    const ifcStr = buildIFC4String(site, scenario, kpis);
    const ifcParsed = parseIfcToMassing(ifcStr, { targetCenter: [0, 0] });
    expect(ifcParsed.buildings.length).toBe(scenario.buildings.length);
    const podium = ifcParsed.buildings.find((b) => b.name.includes('Podium'));
    expect(podium?.hole).toBeDefined();
    expect(podium!.hole!.length).toBeGreaterThanOrEqual(3);

    // 3. Large HK1980 Grid auto-centering
    const farObj = `
o FarTower_L1
v 835000 0 819000
v 835020 0 819000
v 835020 0 819020
v 835000 0 819020
v 835000 12 819000
v 835020 12 819000
v 835020 12 819020
v 835000 12 819020
f 1 2 3 4
f 5 6 7 8
`;
    const farRes = parseObjToMassing(farObj, { targetCenter: [0, 0] });
    expect(farRes.buildings.length).toBe(1);
    expect(farRes.autoCenteredOffset).toBeDefined();
    expect(Math.abs(farRes.buildings[0].footprint[0][0])).toBeLessThan(50);
  });

  it('Track 2: Client Area Schedule CSV/XLSX parser, reconciliation & autoFitBuildingsToBrief', async () => {
    const csv = [
      'Code,Department Name,Phase,Use,NOFA (m2),GFA (m2)',
      'RES-A,Residential Core Wings,1A,residential,18000,24000',
      'ACAD-B,Phase 1B Academic Wing,1B,civic,9000,12500',
    ].join('\n');
    const parsedCsv = parseClientBriefCsv(csv);
    expect(parsedCsv).toHaveLength(2);
    expect(parsedCsv[0].code).toBe('RES-A');
    expect(parsedCsv[1].phase).toBe('1B');
    expect(parsedCsv[1].use).toBe('civic');

    // Minimal .xlsx ZIP archive round-trip via readZipEntries + parseClientBriefXlsx
    const enc = new TextEncoder();
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>Code</t></is></c><c r="B1" t="inlineStr"><is><t>Name</t></is></c><c r="C1" t="inlineStr"><is><t>Phase</t></is></c><c r="D1" t="inlineStr"><is><t>Use</t></is></c><c r="E1" t="inlineStr"><is><t>GFA</t></is></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>FENG</t></is></c><c r="B2" t="inlineStr"><is><t>Engineering</t></is></c><c r="C2" t="inlineStr"><is><t>1A</t></is></c><c r="D2" t="inlineStr"><is><t>civic</t></is></c><c r="E2"><v>21000</v></c></row>
</sheetData></worksheet>`;
    const xlsxBytes = buildZipArchiveBytes([
      { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheetXml) },
    ]);
    const parsedXlsx = await parseClientBriefXlsx(xlsxBytes);
    expect(parsedXlsx).toHaveLength(1);
    expect(parsedXlsx[0].code).toBe('FENG');
    expect(parsedXlsx[0].targetGfaSqm).toBe(21000);

    const { site, scenario } = makeKaiTakScenarioFixture();
    const brief: BriefDepartmentItem[] = PRESET_CAMPUS_MLP_BRIEF.slice(0, 2);
    const before = reconcileBriefWithBuildings(scenario.buildings, scenario.requirements, brief);
    expect(before.totalTargetGfaSqm).toBe(brief[0].targetGfaSqm + brief[1].targetGfaSqm);

    const fitted = autoFitBuildingsToBrief(site, scenario.buildings, scenario.requirements, brief);
    expect(fitted.length).toBeGreaterThanOrEqual(scenario.buildings.length);
    const after = reconcileBriefWithBuildings(fitted, scenario.requirements, brief);
    expect(after.totalDesignedGfaSqm).toBeGreaterThan(20000);
  });

  it('Track 5: BEAM Plus Embodied Carbon ordering, Rooftop PV & View-Corridor sightline piercing', () => {
    const { site, scenario, kpis } = makeKaiTakScenarioFixture();
    const rc = computeCarbonAndSolarSummary(site, scenario.buildings, kpis.totalGfaSqm, 'rc-concrete');
    const mic = computeCarbonAndSolarSummary(site, scenario.buildings, kpis.totalGfaSqm, 'mic-modular');
    const timber = computeCarbonAndSolarSummary(site, scenario.buildings, kpis.totalGfaSqm, 'hybrid-timber');

    expect(rc.embodiedIntensityKgPerSqm).toBeGreaterThan(mic.embodiedIntensityKgPerSqm);
    expect(mic.embodiedIntensityKgPerSqm).toBeGreaterThan(timber.embodiedIntensityKgPerSqm);
    expect(timber.beamPlusGrade).toBe('Platinum');
    expect(rc.annualPvMwh).toBeGreaterThan(100);

    const tallBlock: ProposedBuilding = {
      id: 'b-tall-sight',
      name: 'Tall Intruder',
      typology: 'tower',
      footprint: makeRectPolygon(0, 0, 24, 24),
      floors: 24,
      floorHeight: 3.5,
      groundFloorHeight: 5.0,
      groundFloorUse: 'commercial',
      upperFloorsUse: 'residential',
      roofStyle: 'flat',
      coreRatio: 0.2,
      locked: false,
      baseElevation: 0,
    };
    const corridor: ViewCorridor = {
      id: 'vc-test',
      name: 'Ridgeline Test',
      observer: [-100, 0],
      observerElevM: 2,
      target: [100, 0],
      maxAngleDeg: 14,
      halfWidthDeg: 20,
      enabled: true,
    };
    const pierced = evaluateViewCorridors([tallBlock], [corridor]);
    expect(pierced.results[0].passed).toBe(false);
    expect(pierced.allPiercedBuildingIds.has('b-tall-sight')).toBe(true);

    const cleared = evaluateViewCorridors([{ ...tallBlock, floors: 4 }], [corridor]);
    expect(cleared.results[0].passed).toBe(true);
  });

  it('Track 3: Pure-TS OpenXML .pptx 6-slide deck & 2-page A3 Landscape Competition Board .pdf', async () => {
    const { site, scenario, kpis } = makeKaiTakScenarioFixture();

    const pptxBytes = buildCompetitionPptxBytes(site, [scenario], scenario.id);
    const entries = await readZipEntries(pptxBytes);
    expect(entries.has('[Content_Types].xml')).toBe(true);
    expect(entries.has('ppt/presentation.xml')).toBe(true);
    for (let i = 1; i <= 6; i++) {
      expect(entries.has(`ppt/slides/slide${i}.xml`)).toBe(true);
    }
    const slide1Xml = new TextDecoder().decode(entries.get('ppt/slides/slide1.xml')!);
    expect(slide1Xml).toContain(site.name);

    const pdfBytes = buildA3CompetitionBoardPdfBytes(site, scenario, kpis);
    const pdfStr = new TextDecoder('latin1').decode(pdfBytes);
    expect(pdfStr.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfStr).toContain('/MediaBox [0 0 1191 842]');
    expect(pdfStr).toContain('/Count 2');
    expect(pdfStr).toContain('SHEET A-01');
    expect(pdfStr).toContain('SHEET A-02');
  });

  it('Track 6: Layered 2D Architectural Floorplan DXF emits A-CORE, A-CORRIDOR, A-UNIT & A-PARK-BAY', () => {
    const { site, scenario, kpis } = makeKaiTakScenarioFixture();
    const dxf = buildArchitectural2DPlanDxfString(site, scenario, kpis);

    expect(dxf).toContain('AC1015');
    expect(dxf).toContain('A-SITE-BNDY');
    expect(dxf).toContain('A-BLDG-OUTLINE');
    expect(dxf).toContain('A-CORE');
    expect(dxf).toContain('A-CORRIDOR');
    expect(dxf).toContain('A-UNIT');
    expect(dxf).toContain('A-PARK-BAY');
    expect(dxf).toContain('LWPOLYLINE');
  });

  it('Track 1 + 3 + 5 Hardening: Rhino .3dm WASM round-trip (Mesh + Extrusion), embedded PNG .pptx & Carbon .xlsx rows', async () => {
    const { site, scenario, kpis } = makeKaiTakScenarioFixture();

    // 1. Rhino .3dm WASM round-trip (exported meshes with UserStrings)
    const threeDmBytes = await buildRhino3dmBytes(site, scenario, false);
    expect(threeDmBytes.byteLength).toBeGreaterThan(2000);
    const parsed3dm = await parseRhino3dmToMassing(threeDmBytes, { targetCenter: [0, 0] });
    expect(parsed3dm.buildings.length).toBeGreaterThanOrEqual(3);
    const importedT1 = parsed3dm.buildings.find((b) => b.name.includes('Tower 1'));
    expect(importedT1).toBeDefined();
    expect(importedT1!.floors).toBeGreaterThanOrEqual(15);

    // 2. Native Rhino Extrusion (.toBrep -> vertices().get(i).location) without embind BindingError
    const rhinoModule = await import('rhino3dm');
    const rhino = await rhinoModule.default();
    const doc = new rhino.File3dm();
    const curve = new rhino.PolylineCurve([
      [0, 0, 0],
      [20, 0, 0],
      [20, 15, 0],
      [0, 15, 0],
      [0, 0, 0],
    ]);
    const ext = rhino.Extrusion.create(curve, 18, true);
    const attrs = new rhino.ObjectAttributes();
    attrs.name = 'Native_Rhino_Extrusion';
    doc.objects().addExtrusion(ext, attrs);
    const nativeBytes = doc.toByteArray();
    (doc as unknown as { delete?: () => void }).delete?.();

    const parsedExt = await parseRhino3dmToMassing(nativeBytes);
    expect(parsedExt.buildings).toHaveLength(1);
    expect(parsedExt.buildings[0].name).toBe('Native Rhino Extrusion');
    expect(parsedExt.buildings[0].floors).toBeGreaterThanOrEqual(5);

    // 3. Embedded 1x1 PNG in PPTX deck writes media/image1.png and valid <p:pic> + <p:txStyles>
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const pptxWithImg = buildCompetitionPptxBytes(site, [scenario], scenario.id, tinyPngDataUrl);
    const pptxEntries = await readZipEntries(pptxWithImg);
    expect(pptxEntries.has('ppt/media/image1.png')).toBe(true);
    const slide1 = new TextDecoder().decode(pptxEntries.get('ppt/slides/slide1.xml')!);
    expect(slide1).toContain('<p:pic>');
    const masterXml = new TextDecoder().decode(pptxEntries.get('ppt/slideMasters/slideMaster1.xml')!);
    expect(masterXml).toContain('<p:txStyles>');

    // 4. Excel .xlsx workbook includes Sustainability / BEAM Plus Carbon & Solar PV rows
    const xlsxBytes = buildExcelWorkbookBytes(site, scenario, kpis);
    const xlsxEntries = await readZipEntries(xlsxBytes);
    const sheet1 = new TextDecoder().decode(xlsxEntries.get('xl/worksheets/sheet1.xml')!);
    expect(sheet1).toContain('BEAM Plus Carbon Grade');
    expect(sheet1).toContain('Annual Solar PV Generation');
  });
});
