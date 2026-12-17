import { describe, expect, it } from 'vitest';
import { buildExcelWorkbookBytes, buildOnePagePdfBytes } from '../xlsxExport';
import { buildSiteFromPreset, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { computeScenarioKPIs } from '../kpi';
import { makeRectPolygon } from '../geo';
import type { Scenario } from '../../types/studio';

describe('Pure OpenXML Excel (.xlsx) & One-Page PDF Exporter', () => {
  const preset = SITE_PRESETS[0];
  const site = buildSiteFromPreset(preset);
  const scenario: Scenario = {
    id: 'sc-export',
    name: 'Option A · Study',
    description: 'Verification scenario',
    createdAt: Date.now(),
    buildings: preset.starterBuildings,
    requirements: preset.defaultRequirements,
    unitMix: DEFAULT_UNIT_MIX,
    financialAssumptions: preset.defaultFinance,
    surfaces: [
      {
        id: 'p1',
        name: 'Central Park',
        kind: 'park',
        polygon: makeRectPolygon(0, 0, 25, 20),
      },
    ],
    terrainPads: [
      {
        id: 'tp1',
        name: 'Grading Pad',
        polygon: makeRectPolygon(0, 0, 20, 20),
        targetElevationM: 2.0,
      },
    ],
    treeLines: [
      {
        id: 'tl1',
        name: 'Street Trees',
        points: [
          [-20, 0],
          [20, 0],
        ],
        spacingM: 10,
        heightM: 8,
      },
    ],
  };

  it('builds a valid PKZIP OpenXML .xlsx package containing all 5 worksheets', () => {
    const kpis = computeScenarioKPIs(
      site,
      scenario.buildings,
      scenario.requirements,
      scenario.unitMix,
      scenario.financialAssumptions,
      scenario.surfaces,
      scenario.terrainPads,
      scenario.treeLines
    );

    const bytes = buildExcelWorkbookBytes(site, scenario, kpis);
    // PKZIP Local File Header signature 0x50 0x4B 0x03 0x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    // End of Central Directory signature 0x50 0x4B 0x05 0x06 near end
    const eocdOffset = bytes.length - 22;
    expect(bytes[eocdOffset]).toBe(0x50);
    expect(bytes[eocdOffset + 1]).toBe(0x4b);
    expect(bytes[eocdOffset + 2]).toBe(0x05);
    expect(bytes[eocdOffset + 3]).toBe(0x06);

    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain('[Content_Types].xml');
    expect(decoded).toContain('xl/workbook.xml');
    expect(decoded).toContain('xl/worksheets/sheet1.xml');
    expect(decoded).toContain('xl/worksheets/sheet5.xml');
    expect(decoded).toContain('Summary &amp; KPIs');
    expect(decoded).toContain('Grading Pad');
  });

  it('builds a valid one-page A4 PDF 1.4 feasibility summary with %PDF-1.4 header & %%EOF trailer', () => {
    const kpis = computeScenarioKPIs(
      site,
      scenario.buildings,
      scenario.requirements,
      scenario.unitMix,
      scenario.financialAssumptions,
      scenario.surfaces,
      scenario.terrainPads,
      scenario.treeLines
    );

    const pdfBytes = buildOnePagePdfBytes(site, scenario, kpis);
    const pdfText = new TextDecoder('latin1').decode(pdfBytes);

    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText.trim().endsWith('%%EOF')).toBe(true);
    expect(pdfText).toContain('/Type /Page');
    expect(pdfText).toContain('Massing Studio');
    expect(pdfText).toContain('Executive KPIs & Ratios');
  });
});
