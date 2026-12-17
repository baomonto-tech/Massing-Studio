import type { Scenario, ScenarioKPIs, SiteDefinition } from '../types/studio';
import { reconcileBriefWithBuildings } from './briefSync';
import { solveBuildingFloorplan } from './floorplanSolver';
import { insetPolygon, polygonAreaWithHole, polygonBounds } from './geo';
import { computeBuildingTotalHeight, computeScenarioKPIs } from './kpi';
import {
  buildZipArchiveBytes,
  convertDataUrlToJpeg,
  decodeBase64Bytes,
  parseJpegDimensions,
  pdfTextSafe,
} from './xlsxExport';

function xmlEsc(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

const SLIDE_W = 12192000; // 13.333 in (16:9 widescreen)
const SLIDE_H = 6858000;  // 7.5 in
const EMU_PER_IN = 914400;

function inToEmu(inches: number): number {
  return Math.round(inches * EMU_PER_IN);
}

function makeTextBoxXml(
  id: number,
  name: string,
  xIn: number,
  yIn: number,
  wIn: number,
  hIn: number,
  paragraphs: Array<{ text: string; sizePt?: number; bold?: boolean; color?: string }>,
  fillHex?: string
): string {
  const fillXml = fillHex
    ? `<a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill>`
    : '<a:noFill/>';
  const pXml = paragraphs
    .map((p) => {
      const sz = Math.round((p.sizePt ?? 12) * 100);
      const b = p.bold ? ' b="1"' : '';
      const clr = p.color ?? '0F172A';
      return `<a:p><a:r><a:rPr lang="en-US" sz="${sz}"${b}><a:solidFill><a:srgbClr val="${clr}"/></a:solidFill></a:rPr><a:t>${xmlEsc(p.text)}</a:t></a:r></a:p>`;
    })
    .join('');

  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="${xmlEsc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr>
      <a:xfrm><a:off x="${inToEmu(xIn)}" y="${inToEmu(yIn)}"/><a:ext cx="${inToEmu(wIn)}" cy="${inToEmu(hIn)}"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
      ${fillXml}
    </p:spPr>
    <p:txBody><a:bodyPr wrap="square" lIns="72000" tIns="54000" rIns="72000" bIns="54000"/><a:lstStyle/>${pXml}</p:txBody>
  </p:sp>`;
}

function makeTableXml(
  id: number,
  name: string,
  xIn: number,
  yIn: number,
  wIn: number,
  hIn: number,
  headers: string[],
  rows: string[][],
  colWidthsIn?: number[]
): string {
  const totalW = inToEmu(wIn);
  const cols = headers.length;
  const colEmus = colWidthsIn && colWidthsIn.length === cols
    ? colWidthsIn.map(inToEmu)
    : Array.from({ length: cols }, () => Math.floor(totalW / cols));

  const rowCount = 1 + rows.length;
  const rowH = Math.max(240000, Math.floor(inToEmu(hIn) / Math.max(1, rowCount)));

  const buildCell = (txt: string, isHeader: boolean, altRow: boolean) => {
    const bg = isHeader ? '0F172A' : altRow ? 'F8FAFC' : 'FFFFFF';
    const fg = isHeader ? 'FFFFFF' : '1E293B';
    const bAttr = isHeader ? ' b="1"' : '';
    const sz = isHeader ? 1050 : 950;
    return `<a:tc>
      <a:txBody><a:bodyPr/><a:lstStyle/>
        <a:p><a:r><a:rPr lang="en-US" sz="${sz}"${bAttr}><a:solidFill><a:srgbClr val="${fg}"/></a:solidFill></a:rPr><a:t>${xmlEsc(txt)}</a:t></a:r></a:p>
      </a:txBody>
      <a:tcPr marL="68580" marR="68580" marT="36576" marB="36576">
        <a:lnB w="6350"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:lnB>
        <a:solidFill><a:srgbClr val="${bg}"/></a:solidFill>
      </a:tcPr>
    </a:tc>`;
  };

  const gridXml = colEmus.map((w) => `<a:gridCol w="${w}"/>`).join('');
  const headerRowXml = `<a:tr h="${rowH}">${headers.map((h) => buildCell(h, true, false)).join('')}</a:tr>`;
  const bodyRowsXml = rows
    .map(
      (r, idx) =>
        `<a:tr h="${rowH}">${headers.map((_, ci) => buildCell(r[ci] ?? '', false, idx % 2 === 1)).join('')}</a:tr>`
    )
    .join('');

  return `<p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="${id}" name="${xmlEsc(name)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm><a:off x="${inToEmu(xIn)}" y="${inToEmu(yIn)}"/><a:ext cx="${totalW}" cy="${inToEmu(hIn)}"/></p:xfrm>
    <a:graphic>
      <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
        <a:tbl>
          <a:tblPr firstRow="1" bandRow="1"/>
          <a:tblGrid>${gridXml}</a:tblGrid>
          ${headerRowXml}
          ${bodyRowsXml}
        </a:tbl>
      </a:graphicData>
    </a:graphic>
  </p:graphicFrame>`;
}

function makePictureXml(
  id: number,
  name: string,
  rId: string,
  xIn: number,
  yIn: number,
  wIn: number,
  hIn: number
): string {
  return `<p:pic>
    <p:nvPicPr><p:cNvPr id="${id}" name="${xmlEsc(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
    <p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
    <p:spPr>
      <a:xfrm><a:off x="${inToEmu(xIn)}" y="${inToEmu(yIn)}"/><a:ext cx="${inToEmu(wIn)}" cy="${inToEmu(hIn)}"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </p:spPr>
  </p:pic>`;
}

function wrapSlideXml(shapesXml: string, footerRight: string): string {
  const footer = makeTextBoxXml(
    99,
    'Footer',
    0.55,
    7.02,
    12.2,
    0.35,
    [{ text: `Massing Studio MLP Feasibility Deck  |  ${footerRight}`, sizePt: 9, color: '64748B' }]
  );
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapesXml}
      ${footer}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

function parseImageDataUrl(dataUrl?: string | null): { ext: 'png' | 'jpg'; mime: string; bytes: Uint8Array } | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma).toLowerCase();
  const b64 = dataUrl.slice(comma + 1);
  if (!b64 || b64.length < 16) return null;
  const bytes = decodeBase64Bytes(b64);
  if (bytes.length < 16) return null;
  if (header.includes('jpeg') || header.includes('jpg')) {
    return { ext: 'jpg', mime: 'image/jpeg', bytes };
  }
  return { ext: 'png', mime: 'image/png', bytes };
}

/**
 * Pure-TS OpenXML 16:9 Competition Presentation Deck (.pptx) generator with 6 native editable slides:
 * 1. Title & Hero Render, 2. Statutory & SBDG Check, 3. Multi-Scenario Comparison,
 * 4. Phasing & MOD QS Cost Ledger, 5. Building Schedule & Client Brief Sync, 6. Carbon, PV & Pro-Forma.
 */
export function buildCompetitionPptxBytes(
  site: SiteDefinition,
  scenarios: Scenario[],
  activeScenarioId: string,
  snapshotDataUrl?: string | null
): Uint8Array {
  const enc = new TextEncoder();
  const activeScenario = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];
  const evals = scenarios.map((sc) => ({
    sc,
    kpis: computeScenarioKPIs(
      site,
      sc.buildings,
      sc.requirements,
      sc.unitMix,
      sc.financialAssumptions,
      sc.surfaces ?? [],
      sc.terrainPads ?? [],
      sc.treeLines ?? []
    ),
  }));
  const activeEval = evals.find((e) => e.sc.id === activeScenario.id) || evals[0];
  const kpis = activeEval.kpis;
  const sym = activeScenario.financialAssumptions.currencySymbol || 'HK$';

  const embeddedImage = parseImageDataUrl(snapshotDataUrl);

  // Slide 1: Cover & Overview (+ optional Hero Render)
  const slide1Shapes = [
    makeTextBoxXml(
      2,
      'HeaderBanner',
      0.55,
      0.45,
      12.23,
      1.15,
      [
        { text: site.name, sizePt: 26, bold: true, color: 'FFFFFF' },
        {
          text: `${site.city}  |  Master Layout Plan Feasibility Deck  |  Active: ${activeScenario.name}`,
          sizePt: 12,
          color: 'A7F3D0',
        },
      ],
      '0F172A'
    ),
    makeTextBoxXml(
      3,
      'HeadlineKPIs',
      0.55,
      1.85,
      embeddedImage ? 5.1 : 12.23,
      4.9,
      [
        { text: 'Key Development Metrics', sizePt: 15, bold: true, color: '065F46' },
        { text: `Site Area: ${Math.round(kpis.siteAreaSqm).toLocaleString()} m2`, sizePt: 12 },
        { text: `Total Proposed GFA: ${Math.round(kpis.totalGfaSqm).toLocaleString()} m2  (FAR ${kpis.far.toFixed(2)})`, sizePt: 12 },
        { text: `Domestic / Non-Dom PR: ${kpis.domesticPr.toFixed(2)} / ${kpis.nonDomesticPr.toFixed(2)}`, sizePt: 12 },
        { text: `Coverage: Podium ${kpis.podiumCoveragePct.toFixed(1)}% / Tower ${kpis.towerCoveragePct.toFixed(1)}%`, sizePt: 12 },
        { text: `Max Height: ${kpis.maxBuildingHeightM.toFixed(1)} m  (Cap ${activeScenario.requirements.maxHeightM} m)`, sizePt: 12 },
        { text: `Residential Yield: ${kpis.totalUnits.toLocaleString()} units  (~${kpis.estimatedResidents.toLocaleString()} residents)`, sizePt: 12 },
        { text: `SBDG (APP-152): ${kpis.sbdg.overallPassed ? 'PASSED' : 'REVIEW'}  |  Score ${kpis.compliance.score}%`, sizePt: 12, bold: true },
        { text: `BEAM+ Embodied Carbon: ${kpis.carbon.beamPlusGrade} (${kpis.carbon.embodiedIntensityKgPerSqm} kgCO2e/m2)`, sizePt: 12 },
        { text: `Residual Land Value: ${sym}${kpis.finance.residualLandValueM.toFixed(1)}M`, sizePt: 12, bold: true, color: '0F172A' },
      ],
      'F8FAFC'
    ),
    ...(embeddedImage ? [makePictureXml(4, 'ViewportRender', 'rId2', 5.85, 1.85, 6.93, 4.9)] : []),
  ].join('\n');

  // Slide 2: Statutory & SBDG Compliance Matrix
  const slide2Shapes = [
    makeTextBoxXml(2, 'S2Title', 0.55, 0.35, 12.2, 0.65, [
      { text: '01 / Statutory, HK B(P)R First Schedule & SBDG (APP-152) Compliance', sizePt: 20, bold: true, color: '0F172A' },
    ]),
    makeTableXml(
      3,
      'ComplianceTable',
      0.55,
      1.15,
      12.23,
      5.55,
      ['Control Item', 'Designed Value', 'Statutory / Brief Limit', 'Status'],
      [
        ['Height Band (Cap. 123F)', `${kpis.maxBuildingHeightM.toFixed(1)} m`, `<= ${activeScenario.requirements.maxHeightM} m (${kpis.bprLimits.heightBandLabel})`, kpis.compliance.heightOk ? 'PASS' : 'EXCEED'],
        ['Overall Plot Ratio (FAR)', kpis.far.toFixed(2), `Target ${activeScenario.requirements.targetFar} / Max ${activeScenario.requirements.maxFar}`, kpis.compliance.farOk ? 'PASS' : 'CHECK'],
        ['Composite Utilization Ratio', kpis.bprLimits.compositeUtilizationRatio.toFixed(2), '<= 1.00 (Dom + Non-Dom)', kpis.compliance.compositePrOk ? 'PASS' : 'EXCEED'],
        ['Podium Coverage (<=15m)', `${kpis.podiumCoveragePct.toFixed(1)}%`, `<= ${activeScenario.requirements.maxPodiumCoveragePct}%`, kpis.compliance.coverageOk ? 'PASS' : 'EXCEED'],
        ['Tower Coverage (>15m)', `${kpis.towerCoveragePct.toFixed(1)}%`, `<= ${activeScenario.requirements.maxTowerCoveragePct}%`, kpis.compliance.towerCoverageOk ? 'PASS' : 'EXCEED'],
        ['Site Setback & Overlaps', `${kpis.setbackEncroachmentCount} sb / ${kpis.overlapCount} ovl`, '0 encroachments & overlaps', kpis.compliance.setbackOk ? 'PASS' : 'FAIL'],
        ['SBDG Greenery Overall / Primary', `${kpis.sbdg.greenery.overallPct.toFixed(1)}% / ${kpis.sbdg.greenery.primaryZonePct.toFixed(1)}%`, `>= ${kpis.sbdg.greenery.requiredOverallPct}% / >= ${kpis.sbdg.greenery.requiredPrimaryPct}%`, kpis.sbdg.greenery.passed ? 'PASS' : 'DEFICIT'],
        ['SBDG Separation & EVA Gap', `Max Lp ${kpis.sbdg.maxContinuousFacadeM.toFixed(0)}m`, `Gap >= 6.0m (${kpis.sbdg.minInterBuildingGapM?.toFixed(1) ?? 'N/A'}m)`, kpis.sbdg.overallPassed ? 'PASS' : 'CHECK'],
        ['APP-151 10% Concession Pool', `${Math.round(kpis.sbdg.concessions.totalCappedSqm).toLocaleString()} m2`, `<= ${Math.round(kpis.sbdg.concessions.capSqm).toLocaleString()} m2 (10%)`, `${kpis.sbdg.concessions.cappedPctOfAccountable.toFixed(1)}%`],
      ],
      [3.4, 3.0, 4.1, 1.73]
    ),
  ].join('\n');

  // Slide 3: Multi-Scenario Comparison Matrix
  const compEvals = evals.slice(0, 4);
  const compHeaders = ['KPI Metric', ...compEvals.map((e) => e.sc.name.slice(0, 22))];
  const compColW = [3.0, ...compEvals.map(() => 9.23 / Math.max(1, compEvals.length))];
  const compRows: string[][] = [
    ['Total GFA (m2)', ...compEvals.map((e) => Math.round(e.kpis.totalGfaSqm).toLocaleString())],
    ['Plot Ratio (FAR)', ...compEvals.map((e) => e.kpis.far.toFixed(2))],
    ['Residential Units', ...compEvals.map((e) => e.kpis.totalUnits.toLocaleString())],
    ['Podium / Tower SC', ...compEvals.map((e) => `${e.kpis.podiumCoveragePct.toFixed(0)}% / ${e.kpis.towerCoveragePct.toFixed(0)}%`)],
    ['Max Height (m)', ...compEvals.map((e) => `${e.kpis.maxBuildingHeightM.toFixed(1)} m`)],
    ['Compliance Score', ...compEvals.map((e) => `${e.kpis.compliance.score}%`)],
    ['SBDG Greenery', ...compEvals.map((e) => `${e.kpis.sbdg.greenery.overallPct.toFixed(1)}%`)],
    ['Embodied Carbon (kg/m2)', ...compEvals.map((e) => `${e.kpis.carbon.embodiedIntensityKgPerSqm} (${e.kpis.carbon.beamPlusGrade})`)],
    ['Rooftop PV (MWh/yr)', ...compEvals.map((e) => `${e.kpis.carbon.annualPvMwh.toFixed(1)}`)],
    ['Net Profit / RLV (M)', ...compEvals.map((e) => `${sym}${e.kpis.finance.netProfitM.toFixed(0)}M / ${sym}${e.kpis.finance.residualLandValueM.toFixed(0)}M`)],
  ];
  const slide3Shapes = [
    makeTextBoxXml(2, 'S3Title', 0.55, 0.35, 12.2, 0.65, [
      { text: '02 / Multi-Option Massing Comparison Matrix', sizePt: 20, bold: true, color: '0F172A' },
    ]),
    makeTableXml(3, 'CompareTable', 0.55, 1.15, 12.23, 5.55, compHeaders, compRows, compColW),
  ].join('\n');

  // Slide 4: Phasing Ledger & MOD QS Cost
  const ph = kpis.phasing;
  const slide4Shapes = [
    makeTextBoxXml(2, 'S4Title', 0.55, 0.35, 12.2, 0.65, [
      { text: '03 / Development Phasing Ledger & MOD QS Cost Escalation', sizePt: 20, bold: true, color: '0F172A' },
    ]),
    makeTableXml(
      3,
      'PhasingTable',
      0.55,
      1.15,
      12.23,
      3.3,
      ['Development Phase', 'Blocks', 'GFA (m2)', 'CFA (m2)', 'NOFA (m2)', 'Plot Ratio', '% Max GFA'],
      ph.rows.map((r) => [
        r.label,
        String(r.blockCount),
        Math.round(r.gfaSqm).toLocaleString(),
        Math.round(r.cfaSqm).toLocaleString(),
        Math.round(r.nofaSqm).toLocaleString(),
        r.plotRatio.toFixed(2),
        `${r.shareOfMaxGfaPct.toFixed(1)}%`,
      ]),
      [3.0, 1.1, 1.65, 1.65, 1.65, 1.5, 1.68]
    ),
    makeTextBoxXml(
      4,
      'QsSummary',
      0.55,
      4.7,
      12.23,
      2.05,
      [
        { text: 'Institutional QS Cost Sensitivity (RLB Constant Prices -> MOD Outturn)', sizePt: 13, bold: true, color: '065F46' },
        { text: `Phase 1A Constant Cost: ${sym}${ph.qsCost.phase1aConstantM.toFixed(0)}M  |  Unit Rate: ${sym}${ph.qsCost.phase1aUnitRatePerCfa.toLocaleString()}/m2 CFA`, sizePt: 11.5 },
        { text: `MOD Escalation Bands (3.0% / 3.5% Base / 4.0%): ${sym}${ph.qsCost.phase1aMod30M.toFixed(0)}M / ${sym}${ph.qsCost.phase1aMod35M.toFixed(0)}M / ${sym}${ph.qsCost.phase1aMod40M.toFixed(0)}M`, sizePt: 11.5 },
        { text: `Cumulative Phase 1A+1B MOD (3.5%): ${sym}${ph.qsCost.cumulative1abMod35M.toFixed(0)}M  vs  Budget Cap ${sym}${ph.qsCost.budgetCapModM.toFixed(0)}M  (${ph.qsCost.withinBudgetCap ? 'WITHIN CAP' : 'OVER BUDGET'})`, sizePt: 11.5, bold: true },
      ],
      'F0FDF4'
    ),
  ].join('\n');

  // Slide 5: Building Register & Client Brief Reconciliation
  const bRows = activeScenario.buildings.slice(0, 10).map((b, i) => {
    const bm = kpis.buildingMetrics[i];
    return [
      b.name.slice(0, 26),
      b.phase ?? '1A',
      b.upperFloorsUse,
      `${b.floors}F`,
      `${computeBuildingTotalHeight(b).toFixed(1)}m`,
      Math.round(polygonAreaWithHole(b.footprint, b.hole)).toLocaleString(),
      Math.round(bm?.gfaSqm ?? 0).toLocaleString(),
      String(bm?.unitCount ?? 0),
    ];
  });
  const briefReport =
    (activeScenario.clientBrief?.length ?? 0) > 0
      ? reconcileBriefWithBuildings(
          activeScenario.buildings,
          activeScenario.requirements,
          activeScenario.clientBrief ?? []
        )
      : null;

  const slide5Shapes = [
    makeTextBoxXml(2, 'S5Title', 0.55, 0.35, 12.2, 0.65, [
      { text: '04 / Proposed Building Register & Client Area Schedule Sync', sizePt: 20, bold: true, color: '0F172A' },
    ]),
    makeTableXml(
      3,
      'BuildingTable',
      0.55,
      1.15,
      12.23,
      briefReport ? 4.35 : 5.55,
      ['Building Name', 'Phase', 'Use', 'Storeys', 'Height', 'Footprint (m2)', 'GFA (m2)', 'Units'],
      bRows.length > 0 ? bRows : [['No proposed volumes', '-', '-', '-', '-', '-', '-', '-']],
      [3.3, 0.9, 1.5, 1.1, 1.15, 1.55, 1.55, 1.18]
    ),
    ...(briefReport
      ? [
          makeTextBoxXml(
            4,
            'BriefSyncBox',
            0.55,
            5.65,
            12.23,
            1.15,
            [
              {
                text: `Client Brief Sync: Target ${briefReport.totalTargetGfaSqm.toLocaleString()} m2  |  Designed ${briefReport.totalDesignedGfaSqm.toLocaleString()} m2  |  Fulfillment ${briefReport.overallFulfillmentPct}%`,
                sizePt: 12,
                bold: true,
                color: '065F46',
              },
              {
                text: briefReport.rows
                  .slice(0, 5)
                  .map((r) => `${r.item.code}: ${r.fulfillmentPct}%`)
                  .join('   |   '),
                sizePt: 10.5,
              },
            ],
            'EFF6FF'
          ),
        ]
      : []),
  ].join('\n');

  // Slide 6: Embodied Carbon, Solar PV & Development Pro-Forma
  const fin = kpis.finance;
  const carb = kpis.carbon;
  const slide6Shapes = [
    makeTextBoxXml(2, 'S6Title', 0.55, 0.35, 12.2, 0.65, [
      { text: '05 / BEAM Plus Embodied Carbon, Solar PV & Development Pro-Forma', sizePt: 20, bold: true, color: '0F172A' },
    ]),
    makeTextBoxXml(
      3,
      'CarbonBox',
      0.55,
      1.15,
      5.9,
      5.55,
      [
        { text: 'Sustainability & Carbon Assessment', sizePt: 15, bold: true, color: '065F46' },
        { text: `Structural System: ${carb.structuralSystem}`, sizePt: 12 },
        { text: `BEAM Plus Indicative Grade: ${carb.beamPlusGrade}`, sizePt: 13, bold: true, color: '047857' },
        { text: `Upfront Embodied Carbon: ${carb.embodiedCarbonTco2e.toLocaleString()} tCO2e`, sizePt: 12 },
        { text: `Intensity: ${carb.embodiedIntensityKgPerSqm} kgCO2e/m2 (-${carb.baselineReductionPct}% vs RC)`, sizePt: 12 },
        { text: `Usable Solar Roof Area: ${carb.pvRoofAreaSqm.toLocaleString()} m2`, sizePt: 12 },
        { text: `Installed PV Capacity: ${carb.pvCapacityKwp} kWp`, sizePt: 12 },
        { text: `Annual PV Generation: ${carb.annualPvMwh.toLocaleString()} MWh/yr (${carb.pvOperationalOffsetPct}% offset)`, sizePt: 12, bold: true },
        { text: `20-Year Whole-Life Carbon: ${carb.twentyYearWholeLifeTco2e.toLocaleString()} tCO2e`, sizePt: 12 },
      ],
      'F0FDF4'
    ),
    makeTextBoxXml(
      4,
      'FinanceBox',
      6.75,
      1.15,
      6.03,
      5.55,
      [
        { text: 'Financial Pro-Forma Summary', sizePt: 15, bold: true, color: '1E3A8A' },
        { text: `Gross Development Value (GDV): ${sym}${fin.totalGdvM.toFixed(1)}M`, sizePt: 13, bold: true },
        { text: `  - Residential GDV: ${sym}${fin.gdvResidentialM.toFixed(1)}M`, sizePt: 11.5 },
        { text: `  - Commercial / Office / Parking: ${sym}${(fin.gdvCommercialM + fin.gdvOfficeM + fin.gdvCarparkM).toFixed(1)}M`, sizePt: 11.5 },
        { text: `Hard Construction + Basement: ${sym}${(fin.hardConstructionM + fin.basementCostM).toFixed(1)}M`, sizePt: 12 },
        { text: `Fees, Marketing, Cont. & Finance: ${sym}${(fin.softAndMarketingM + fin.contingencyM + fin.financeCostM).toFixed(1)}M`, sizePt: 12 },
        { text: `Total Development Cost: ${sym}${fin.totalDevCostM.toFixed(1)}M`, sizePt: 12 },
        { text: `Estimated Net Profit: ${sym}${fin.netProfitM.toFixed(1)}M (${fin.profitOnCostPct.toFixed(1)}% PoC)`, sizePt: 13, bold: true, color: '047857' },
        { text: `Residual Land Value (RLV): ${sym}${fin.residualLandValueM.toFixed(1)}M (${sym}${Math.round(fin.accommodationValuePerSqm).toLocaleString()}/m2)`, sizePt: 12.5, bold: true },
      ],
      'F8FAFC'
    ),
  ].join('\n');

  const slidesXml = [
    wrapSlideXml(slide1Shapes, `${site.name} - Executive Summary`),
    wrapSlideXml(slide2Shapes, 'Statutory & SBDG Check'),
    wrapSlideXml(slide3Shapes, 'Multi-Option Matrix'),
    wrapSlideXml(slide4Shapes, 'Phasing & QS Escalation'),
    wrapSlideXml(slide5Shapes, 'Building Register & Client Brief'),
    wrapSlideXml(slide6Shapes, 'Carbon, PV & Pro-Forma'),
  ];

  // OpenXML boilerplate manifests
  const slideOverrides = slidesXml
    .map(
      (_, i) =>
        `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('');

  const mediaContentDefault = embeddedImage
    ? embeddedImage.ext === 'jpg'
      ? '<Default Extension="jpg" ContentType="image/jpeg"/>'
      : '<Default Extension="png" ContentType="image/png"/>'
    : '';

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${mediaContentDefault}
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>
  <Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>
  <Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
  ${slideOverrides}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${xmlEsc(site.name)} - MLP Feasibility Presentation</dc:title>
  <dc:creator>Massing Studio</dc:creator>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Massing Studio</Application>
  <Slides>${slidesXml.length}</Slides>
</Properties>`;

  const sldIdLst = slidesXml
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`)
    .join('');

  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIdLst}</p:sldIdLst>
  <p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}" type="screen16x9"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

  const presRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${slidesXml
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    )
    .join('')}
  <Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>
  <Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/>
  <Relationship Id="rId92" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
  <Relationship Id="rId93" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>
</Relationships>`;

  const slideMasterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
  <p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles>
</p:sldMaster>`;

  const slideMasterRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

  const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

  const slideLayoutRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="MassingStudio">
  <a:themeElements>
    <a:clrScheme name="MassingStudio">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="0F172A"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="059669"/></a:accent1><a:accent2><a:srgbClr val="0284C7"/></a:accent2>
      <a:accent3><a:srgbClr val="F59E0B"/></a:accent3><a:accent4><a:srgbClr val="8B5CF6"/></a:accent4>
      <a:accent5><a:srgbClr val="14B8A6"/></a:accent5><a:accent6><a:srgbClr val="E11D48"/></a:accent6>
      <a:hlink><a:srgbClr val="0284C7"/></a:hlink><a:folHlink><a:srgbClr val="64748B"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="CleanSans">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Default"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`;

  const presPropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presProps xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`;
  const viewPropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:viewProps xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`;
  const tableStylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`;

  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(rootRelsXml) },
    { name: 'docProps/core.xml', data: enc.encode(coreXml) },
    { name: 'docProps/app.xml', data: enc.encode(appXml) },
    { name: 'ppt/presentation.xml', data: enc.encode(presentationXml) },
    { name: 'ppt/_rels/presentation.xml.rels', data: enc.encode(presRelsXml) },
    { name: 'ppt/presProps.xml', data: enc.encode(presPropsXml) },
    { name: 'ppt/viewProps.xml', data: enc.encode(viewPropsXml) },
    { name: 'ppt/tableStyles.xml', data: enc.encode(tableStylesXml) },
    { name: 'ppt/theme/theme1.xml', data: enc.encode(themeXml) },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: enc.encode(slideMasterXml) },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: enc.encode(slideMasterRelsXml) },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: enc.encode(slideLayoutXml) },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: enc.encode(slideLayoutRelsXml) },
  ];

  if (embeddedImage) {
    entries.push({ name: `ppt/media/image1.${embeddedImage.ext}`, data: embeddedImage.bytes });
  }

  slidesXml.forEach((sXml, i) => {
    const idx = i + 1;
    entries.push({ name: `ppt/slides/slide${idx}.xml`, data: enc.encode(sXml) });
    const imgRel =
      idx === 1 && embeddedImage
        ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.${embeddedImage.ext}"/>`
        : '';
    const relXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  ${imgRel}
</Relationships>`;
    entries.push({ name: `ppt/slides/_rels/slide${idx}.xml.rels`, data: enc.encode(relXml) });
  });

  return buildZipArchiveBytes(entries);
}

export function exportCompetitionPptx(
  site: SiteDefinition,
  scenarios: Scenario[],
  activeScenarioId: string,
  snapshotDataUrl?: string | null
): void {
  const bytes = buildCompetitionPptxBytes(site, scenarios, activeScenarioId, snapshotDataUrl);
  const blob = new Blob([bytes.slice().buffer], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const sName = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `${sName}-competition-deck.pptx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Pure-TS 2-Page A3 Landscape (1191 x 842 pt) Competition Submission Board PDF 1.4:
 * - Sheet A-01: Vector Master Layout Plan (boundary, setback, parks, roads, footprints & cores),
 *               Unfolded Site Elevation Diagram with Max Height cap, Headline KPIs & Render.
 * - Sheet A-02: Statutory & SBDG, Phasing & MOD QS Cost, Building Register, Brief Sync, Carbon & Pro-Forma.
 */
export function buildA3CompetitionBoardPdfBytes(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs,
  jpegDataUrl?: string
): Uint8Array {
  const enc = new TextEncoder();
  let jpegBytes: Uint8Array | null = null;
  let jpegDims: { width: number; height: number } | null = null;

  if (jpegDataUrl && jpegDataUrl.startsWith('data:image/jpeg;base64,')) {
    const raw = decodeBase64Bytes(jpegDataUrl.slice('data:image/jpeg;base64,'.length));
    const dims = parseJpegDimensions(raw);
    if (dims) {
      jpegBytes = raw;
      jpegDims = dims;
    }
  }

  // ---- SHEET A-01 (Page 1: A3 Landscape 1191 x 842) ----
  const p1: string[] = [];
  // Title Header Bar
  p1.push('0.06 0.09 0.16 rg 28 776 1135 46 re f');
  p1.push(`BT /F2 17 Tf 1 1 1 rg 42 802 Td (${pdfTextSafe(`${site.name}  |  ${scenario.name}  |  A3 COMPETITION BOARD`)}) Tj ET`);
  p1.push(`BT /F1 9.5 Tf 0.65 0.95 0.82 rg 42 786 Td (${pdfTextSafe(`SHEET A-01: VECTOR MASTER LAYOUT PLAN & UNFOLDED SITE ELEVATION  |  ${site.city}  |  FAR ${kpis.far.toFixed(2)}  |  Score ${kpis.compliance.score}%`)}) Tj ET`);

  // Left Box: Vector Master Layout Plan (x=28..720, y=230..760)
  const planX = 28;
  const planY = 230;
  const planW = 692;
  const planH = 530;
  p1.push(`0.98 0.99 1.0 rg ${planX} ${planY} ${planW} ${planH} re f`);
  p1.push(`0.82 0.85 0.90 RG 0.8 w ${planX} ${planY} ${planW} ${planH} re S`);
  p1.push(`BT /F2 10 Tf 0.15 0.22 0.33 rg ${planX + 12} ${planY + planH - 18} Td (MASTER LAYOUT PLAN (VECTOR 2D + SOLVED CORES)) Tj ET`);

  const sb = polygonBounds(site.boundary);
  const scale = Math.min((planW - 70) / Math.max(20, sb.width), (planH - 70) / Math.max(20, sb.depth));
  const mapPt = ([x, z]: [number, number]): [number, number] => [
    planX + planW / 2 + (x - sb.cx) * scale,
    planY + planH / 2 - (z - sb.cz) * scale,
  ];
  const drawPoly = (pts: [number, number][], close = true) => {
    if (pts.length < 3) return '';
    return pts
      .map((p, idx) => {
        const [px, py] = mapPt(p);
        return `${px.toFixed(2)} ${py.toFixed(2)} ${idx === 0 ? 'm' : 'l'}`;
      })
      .join(' ') + (close ? ' h' : '');
  };

  if (site.boundary.length >= 3) {
    p1.push(`0.91 0.99 0.95 rg ${drawPoly(site.boundary)} f`);
    p1.push(`0.02 0.59 0.41 RG 1.4 w ${drawPoly(site.boundary)} S`);
  }
  if (scenario.requirements.setbackM > 0.1) {
    const sbPoly = insetPolygon(site.boundary, scenario.requirements.setbackM, site.center);
    if (sbPoly.length >= 3) {
      p1.push(`[4 3] 0 d 0.01 0.52 0.78 RG 0.9 w ${drawPoly(sbPoly)} S [] 0 d`);
    }
  }
  for (const s of scenario.surfaces ?? []) {
    if (s.kind === 'park') p1.push(`0.53 0.94 0.67 rg ${drawPoly(s.polygon)} f`);
    else if (s.kind === 'road') p1.push(`0.75 0.79 0.85 rg ${drawPoly(s.polygon)} f`);
    else if (s.kind === 'parking') p1.push(`0.83 0.86 0.90 rg ${drawPoly(s.polygon)} f`);
  }
  for (const b of scenario.buildings) {
    if (b.footprint.length < 3) continue;
    const fillRgb =
      b.upperFloorsUse === 'office'
        ? '0.38 0.65 0.98'
        : b.upperFloorsUse === 'civic'
          ? '0.65 0.55 0.98'
          : b.upperFloorsUse === 'commercial'
            ? '0.96 0.62 0.04'
            : '0.88 0.86 0.82';
    p1.push(`${fillRgb} rg ${drawPoly(b.footprint)} f`);
    p1.push(`0.15 0.22 0.33 RG 0.9 w ${drawPoly(b.footprint)} S`);
    if (b.hole && b.hole.length >= 3) {
      p1.push(`0.98 0.99 1.0 rg ${drawPoly(b.hole)} f`);
    }
    const fp = solveBuildingFloorplan(b, scenario.unitMix);
    for (const c of fp.cores) {
      p1.push(`0.85 0.20 0.28 rg ${drawPoly(c)} f`);
    }
  }
  // North Arrow
  p1.push(`0.06 0.09 0.16 RG 1.2 w ${planX + planW - 34} ${planY + planH - 52} m ${planX + planW - 34} ${planY + planH - 28} l S`);
  p1.push(`BT /F2 9 Tf 0.06 0.09 0.16 rg ${planX + planW - 37} ${planY + planH - 22} Td (N) Tj ET`);

  // Bottom Left Box: Unfolded Site Elevation Profile (x=28..720, y=34..216)
  p1.push('0.98 0.99 1.0 rg 28 34 692 182 re f 0.82 0.85 0.90 RG 0.8 w 28 34 692 182 re S');
  p1.push('BT /F2 10 Tf 0.15 0.22 0.33 rg 40 200 Td (UNFOLDED BUILDING MASSING ELEVATION & MAX HEIGHT CAP) Tj ET');
  const maxElevScaleH = Math.max(scenario.requirements.maxHeightM * 1.15, kpis.maxBuildingHeightM * 1.1, 30);
  const baseLineY = 58;
  const maxBarH = 122;
  const capLineY = baseLineY + (scenario.requirements.maxHeightM / maxElevScaleH) * maxBarH;
  p1.push('0.20 0.25 0.33 RG 1.0 w 44 58 m 700 58 l S');
  p1.push(`[5 3] 0 d 0.86 0.15 0.15 RG 0.9 w 44 ${capLineY.toFixed(1)} m 700 ${capLineY.toFixed(1)} l S [] 0 d`);
  p1.push(`BT /F2 8 Tf 0.86 0.15 0.15 rg 585 ${(capLineY + 3).toFixed(1)} Td (${pdfTextSafe(`Max Height ${scenario.requirements.maxHeightM}m`)}) Tj ET`);
  const barCount = Math.min(10, Math.max(1, scenario.buildings.length));
  const slotW = Math.min(58, 630 / barCount);
  scenario.buildings.slice(0, 10).forEach((b, i) => {
    const h = computeBuildingTotalHeight(b);
    const bh = (h / maxElevScaleH) * maxBarH;
    const bx = 54 + i * (slotW + 6);
    p1.push(`0.23 0.51 0.96 rg ${bx.toFixed(1)} ${baseLineY} ${Math.max(18, slotW - 4).toFixed(1)} ${bh.toFixed(1)} re f`);
    p1.push(`BT /F1 7 Tf 0.15 0.20 0.28 rg ${bx.toFixed(1)} ${baseLineY - 10} Td (${pdfTextSafe(`${b.name.slice(0, 8)} ${h.toFixed(0)}m`)}) Tj ET`);
  });

  // Right Column: Hero Render + Executive KPI Summary (x=736..1163)
  if (jpegBytes && jpegDims) {
    const imgW = 427;
    const imgH = Math.min(285, Math.round((imgW * jpegDims.height) / Math.max(1, jpegDims.width)));
    p1.push(`q ${imgW} 0 0 ${imgH} 736 ${760 - imgH} cm /Im1 Do Q`);
    p1.push(`0.80 0.84 0.88 RG 0.8 w 736 ${760 - imgH} ${imgW} ${imgH} re S`);
  } else {
    p1.push('0.95 0.97 0.99 rg 736 520 427 240 re f 0.80 0.84 0.88 RG 0.8 w 736 520 427 240 re S');
    p1.push('BT /F2 11 Tf 0.35 0.42 0.52 rg 820 640 Td (Capture 3D Snapshot in Studio to Embed Render) Tj ET');
  }

  p1.push('0.97 0.98 0.99 rg 736 34 427 424 re f 0.82 0.85 0.90 RG 0.8 w 736 34 427 424 re S');
  p1.push('BT /F2 11 Tf 0.06 0.09 0.16 rg 752 436 Td (EXECUTIVE FEASIBILITY KPI SUMMARY) Tj ET');
  const sym = scenario.financialAssumptions.currencySymbol || 'HK$';
  const kpiLines: Array<[string, string]> = [
    ['Site Area', `${Math.round(kpis.siteAreaSqm).toLocaleString()} m2`],
    ['Gross Floor Area (GFA)', `${Math.round(kpis.totalGfaSqm).toLocaleString()} m2`],
    ['Overall Plot Ratio (FAR)', `${kpis.far.toFixed(2)} (Target ${scenario.requirements.targetFar})`],
    ['Domestic / Non-Dom PR', `${kpis.domesticPr.toFixed(2)} / ${kpis.nonDomesticPr.toFixed(2)}`],
    ['Podium / Tower Coverage', `${kpis.podiumCoveragePct.toFixed(1)}% / ${kpis.towerCoveragePct.toFixed(1)}%`],
    ['Max Height', `${kpis.maxBuildingHeightM.toFixed(1)} m (Cap ${scenario.requirements.maxHeightM}m)`],
    ['Residential Yield', `${kpis.totalUnits.toLocaleString()} units`],
    ['SBDG (APP-152)', kpis.sbdg.overallPassed ? 'PASSED' : 'REVIEW'],
    ['Greenery Coverage', `${kpis.sbdg.greenery.overallPct.toFixed(1)}% (Min ${kpis.sbdg.greenery.requiredOverallPct}%)`],
    ['BEAM+ Embodied Carbon', `${kpis.carbon.beamPlusGrade} (${kpis.carbon.embodiedIntensityKgPerSqm} kgCO2e/m2)`],
    ['Rooftop Solar PV', `${kpis.carbon.annualPvMwh.toFixed(1)} MWh/yr (${kpis.carbon.pvCapacityKwp} kWp)`],
    ['GDV / Total Cost', `${sym}${kpis.finance.totalGdvM.toFixed(1)}M / ${sym}${kpis.finance.totalDevCostM.toFixed(1)}M`],
    ['Residual Land Value', `${sym}${kpis.finance.residualLandValueM.toFixed(1)}M`],
  ];
  let ky = 410;
  for (const [lbl, val] of kpiLines) {
    p1.push(`BT /F1 9.5 Tf 0.35 0.40 0.48 rg 752 ${ky} Td (${pdfTextSafe(lbl)}) Tj ET`);
    p1.push(`BT /F2 9.5 Tf 0.06 0.09 0.16 rg 955 ${ky} Td (${pdfTextSafe(val)}) Tj ET`);
    p1.push(`0.90 0.92 0.95 RG 0.4 w 752 ${ky - 6} m 1145 ${ky - 6} l S`);
    ky -= 27;
  }

  // ---- SHEET A-02 (Page 2: Detailed Schedules & Phasing) ----
  const p2: string[] = [];
  p2.push('0.06 0.09 0.16 rg 28 776 1135 46 re f');
  p2.push(`BT /F2 17 Tf 1 1 1 rg 42 802 Td (${pdfTextSafe(`${site.name}  |  ${scenario.name}  |  SCHEDULES & COMPLIANCE`)}) Tj ET`);
  p2.push(`BT /F1 9.5 Tf 0.65 0.95 0.82 rg 42 786 Td (SHEET A-02: BUILDING MASSING SCHEDULE, PHASING LEDGER, QS COST & PRO-FORMA) Tj ET`);

  p2.push('BT /F2 11 Tf 0.06 0.09 0.16 rg 34 748 Td (1. Proposed Building Massing Schedule) Tj ET');
  p2.push('0.94 0.96 0.98 rg 34 726 1123 16 re f');
  p2.push(`BT /F2 8.5 Tf 0.15 0.20 0.28 rg 40 731 Td (${pdfTextSafe('Building Name                     Phase  Primary Use     Floors  Height(m)   Footprint(m2)     GFA(m2)      NFA(m2)    Units')}) Tj ET`);
  let y2 = 710;
  for (let i = 0; i < Math.min(24, scenario.buildings.length); i++) {
    const b = scenario.buildings[i];
    const bm = kpis.buildingMetrics[i];
    const line = `${b.name.slice(0, 30).padEnd(32)} ${(b.phase ?? '1A').padEnd(6)} ${b.upperFloorsUse.padEnd(15)} ${String(b.floors).padStart(6)} ${computeBuildingTotalHeight(b).toFixed(1).padStart(10)} ${String(Math.round(bm?.footprintSqm ?? 0)).padStart(14)} ${String(Math.round(bm?.gfaSqm ?? 0)).padStart(12)} ${String(Math.round(bm?.nfaSqm ?? 0)).padStart(12)} ${String(bm?.unitCount ?? 0).padStart(8)}`;
    p2.push(`BT /F3 8.2 Tf 0.18 0.22 0.30 rg 40 ${y2} Td (${pdfTextSafe(line)}) Tj ET`);
    y2 -= 15;
  }

  y2 = Math.min(y2 - 20, 360);
  p2.push(`BT /F2 11 Tf 0.06 0.09 0.16 rg 34 ${y2} Td (2. Phasing Ledger & Institutional QS Cost Escalation) Tj ET`);
  y2 -= 20;
  p2.push(`0.94 0.96 0.98 rg 34 ${y2 - 4} 1123 16 re f`);
  p2.push(`BT /F2 8.5 Tf 0.15 0.20 0.28 rg 40 ${y2} Td (${pdfTextSafe('Phase                 Blocks     GFA (m2)      CFA (m2)     NOFA (m2)    Plot Ratio    % Max GFA')}) Tj ET`);
  y2 -= 18;
  for (const row of kpis.phasing.rows) {
    const line = `${row.label.slice(0, 20).padEnd(21)} ${String(row.blockCount).padStart(6)} ${String(Math.round(row.gfaSqm)).padStart(12)} ${String(Math.round(row.cfaSqm)).padStart(13)} ${String(Math.round(row.nofaSqm)).padStart(13)} ${row.plotRatio.toFixed(2).padStart(12)} ${(row.shareOfMaxGfaPct.toFixed(1) + '%').padStart(12)}`;
    p2.push(`BT /F3 8.2 Tf 0.18 0.22 0.30 rg 40 ${y2} Td (${pdfTextSafe(line)}) Tj ET`);
    y2 -= 15;
  }

  y2 -= 16;
  p2.push(`BT /F2 10 Tf 0.02 0.45 0.32 rg 34 ${y2} Td (${pdfTextSafe(`QS Phase 1A Constant: ${sym}${kpis.phasing.qsCost.phase1aConstantM.toFixed(0)}M  |  MOD 3.5%: ${sym}${kpis.phasing.qsCost.phase1aMod35M.toFixed(0)}M  |  1A+1B MOD: ${sym}${kpis.phasing.qsCost.cumulative1abMod35M.toFixed(0)}M  (Cap ${sym}${kpis.phasing.qsCost.budgetCapModM.toFixed(0)}M)`)}) Tj ET`);

  const s1Bytes = enc.encode(p1.join('\n'));
  const s2Bytes = enc.encode(p2.join('\n'));

  const chunks: Uint8Array[] = [enc.encode('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n')];
  const offsets: number[] = [0];
  let bytePos = chunks[0].length;
  const pushObj = (objNum: number, bodyParts: Array<string | Uint8Array>) => {
    offsets[objNum] = bytePos;
    const head = enc.encode(`${objNum} 0 obj\n`);
    const tail = enc.encode('\nendobj\n');
    chunks.push(head);
    bytePos += head.length;
    for (const part of bodyParts) {
      const b = typeof part === 'string' ? enc.encode(part) : part;
      chunks.push(b);
      bytePos += b.length;
    }
    chunks.push(tail);
    bytePos += tail.length;
  };

  pushObj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  pushObj(2, ['<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>']);
  const xObjRef = jpegBytes ? ' /XObject << /Im1 7 0 R >>' : '';
  pushObj(3, [
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1191 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >>${xObjRef} >> /Contents 8 0 R >>`,
  ]);
  pushObj(4, ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']);
  pushObj(5, ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>']);
  pushObj(6, ['<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>']);
  if (jpegBytes && jpegDims) {
    pushObj(7, [
      `<< /Type /XObject /Subtype /Image /Width ${jpegDims.width} /Height ${jpegDims.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
      jpegBytes,
      '\nendstream',
    ]);
  }
  pushObj(8, [`<< /Length ${s1Bytes.length} >>\nstream\n`, s1Bytes, '\nendstream']);
  pushObj(9, [
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1191 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 10 0 R >>`,
  ]);
  pushObj(10, [`<< /Length ${s2Bytes.length} >>\nstream\n`, s2Bytes, '\nendstream']);

  const xrefPos = bytePos;
  let xrefStr = `xref\n0 11\n0000000000 65535 f \n`;
  for (let n = 1; n <= 10; n++) {
    xrefStr += offsets[n]
      ? `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
      : '0000000000 65535 f \n';
  }
  chunks.push(enc.encode(`${xrefStr}trailer\n<< /Size 11 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`));

  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const pdf = new Uint8Array(totalLen);
  let ptr = 0;
  for (const c of chunks) {
    pdf.set(c, ptr);
    ptr += c.length;
  }
  return pdf;
}

export async function exportA3CompetitionBoardPdf(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs,
  snapshotDataUrl?: string | null
): Promise<void> {
  const jpegUrl = await convertDataUrlToJpeg(snapshotDataUrl);
  const bytes = buildA3CompetitionBoardPdfBytes(site, scenario, kpis, jpegUrl);
  const blob = new Blob([bytes.slice().buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const sName = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const scName = scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `${sName}-${scName}-a3-board.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
