import type { Scenario, ScenarioKPIs, SiteDefinition } from '../types/studio';
import { computeBuildingTotalHeight, computeEffectiveFloors } from './kpi';
import { computeCutAndFill, sampleTreeLinePositions } from './siteObjects';
import { polygonArea, polygonAreaWithHole } from './geo';

type CellValue = string | number | boolean | null | undefined;

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Package entries into an uncompressed valid PKZIP archive (STORE method 0). */
export function buildZipArchiveBytes(entries: ZipEntryInput[]): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // compression 0 (STORE)
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

/**
 * Extract entries from a PKZIP archive (.xlsx / .pptx / .zip) in both browser and Node.
 * Supports STORE (0) and DEFLATE (8).
 */
export async function readZipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const result = new Map<string, Uint8Array>();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();

  // Scan from end for End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  const inflateRaw = async (compressed: Uint8Array): Promise<Uint8Array> => {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      void writer.write(copy);
      void writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new Error('DecompressionStream is not available in this runtime.');
  };

  if (eocdOffset >= 0) {
    const cdSize = dv.getUint32(eocdOffset + 12, true);
    const cdOffset = dv.getUint32(eocdOffset + 16, true);
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);
    let ptr = cdOffset;
    while (ptr + 46 <= cdEnd && dv.getUint32(ptr, true) === 0x02014b50) {
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localOffset = dv.getUint32(ptr + 42, true);
      const name = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (localOffset + 30 > bytes.length || dv.getUint32(localOffset, true) !== 0x04034b50) continue;
      const lNameLen = dv.getUint16(localOffset + 26, true);
      const lExtraLen = dv.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      if (method === 0) {
        result.set(name, slice.slice());
      } else if (method === 8) {
        try {
          result.set(name, await inflateRaw(slice));
        } catch {
          // ignore unreadable entry
        }
      }
    }
    return result;
  }

  // Fallback linear local header scan
  let ptr = 0;
  while (ptr + 30 <= bytes.length && dv.getUint32(ptr, true) === 0x04034b50) {
    const method = dv.getUint16(ptr + 8, true);
    const compSize = dv.getUint32(ptr + 18, true);
    const nameLen = dv.getUint16(ptr + 26, true);
    const extraLen = dv.getUint16(ptr + 28, true);
    const name = dec.decode(bytes.subarray(ptr + 30, ptr + 30 + nameLen));
    const dataStart = ptr + 30 + nameLen + extraLen;
    const slice = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) result.set(name, slice.slice());
    else if (method === 8) {
      try {
        result.set(name, await inflateRaw(slice));
      } catch {
        // ignore
      }
    }
    ptr = dataStart + compSize;
  }
  return result;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIdxZeroBased: number): string {
  let n = colIdxZeroBased + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(rows: CellValue[][]): string {
  const rowXml = rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const isHeader = rIdx === 0;
      const cellXml = cells
        .map((val, cIdx) => {
          if (val === null || val === undefined || val === '') return '';
          const ref = `${colLetter(cIdx)}${rowNum}`;
          const styleAttr = isHeader ? ' s="1"' : '';
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
          }
          if (typeof val === 'boolean') {
            return `<c r="${ref}" t="b"${styleAttr}><v>${val ? 1 : 0}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t>${escapeXml(String(val))}</t></is></c>`;
        })
        .filter(Boolean)
        .join('');
      return `<row r="${rowNum}">${cellXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXml}</sheetData>
</worksheet>`;
}

/**
 * Pure TypeScript multi-sheet OpenXML Excel (.xlsx) workbook generator (5 sheets).
 */
export function buildExcelWorkbookBytes(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): Uint8Array {
  const enc = new TextEncoder();
  const req = scenario.requirements;
  const surfaces = scenario.surfaces ?? [];
  const pads = scenario.terrainPads ?? [];
  const treeLines = scenario.treeLines ?? [];
  const cutFill = computeCutAndFill(site, pads);

  const summaryRows: CellValue[][] = [
    ['Metric Group', 'KPI / Parameter', 'Value', 'Unit / Notes'],
    ['Project', 'Site Name', site.name, site.city],
    ['Project', 'Scenario Name', scenario.name, req.jurisdiction.toUpperCase()],
    ['Project', 'Site Area', Math.round(kpis.siteAreaSqm), 'm²'],
    ['Project', 'Site Formation Datum', site.siteFormationMpd ?? 0, 'mPD'],
    ['Areas', 'Gross Floor Area (GFA)', Math.round(kpis.totalGfaSqm), 'm²'],
    ['Areas', 'Gross Internal Area (GIA)', Math.round(kpis.giaSqm), 'm²'],
    ['Areas', 'Net Internal Area (NIA / NOFA)', Math.round(kpis.totalNfaSqm), 'm²'],
    ['Areas', 'Total Building Footprint', Math.round(kpis.totalFootprintSqm), 'm²'],
    ['Areas', 'Park Surface Area', Math.round(kpis.parkAreaSqm), 'm²'],
    ['Areas', 'Road Surface Area', Math.round(kpis.roadAreaSqm), 'm²'],
    ['Areas', 'Parking Coverage', Math.round(kpis.parkingCoverageSqm), 'm²'],
    ['Ratios', 'Overall Plot Ratio (FAR)', Number(kpis.far.toFixed(3)), `Target ${req.targetFar} / Max ${req.maxFar}`],
    ['Ratios', 'GIA / GFA', Number(kpis.giaToGfaPct.toFixed(1)), '%'],
    ['Ratios', 'NIA / GFA Efficiency', Number(kpis.niaToGfaPct.toFixed(1)), '%'],
    ['Ratios', 'Units / Circulation Core', Number(kpis.unitsPerCore.toFixed(2)), 'units/core'],
    ['Ratios', 'Podium Site Coverage (<=15m)', Number(kpis.podiumCoveragePct.toFixed(1)), '%'],
    ['Ratios', 'Tower Site Coverage (>15m)', Number(kpis.towerCoveragePct.toFixed(1)), '%'],
    ['Quantities', 'Residential Units', kpis.totalUnits, 'units'],
    ['Quantities', 'Average Unit Size (NFA)', Number(kpis.avgUnitSizeSqm.toFixed(1)), 'm²'],
    ['Quantities', 'Circulation Cores', kpis.circulationCores, 'cores'],
    ['Quantities', 'Average Storeys', Number(kpis.avgFloors.toFixed(1)), 'floors'],
    ['Quantities', 'Max Building Height', Number(kpis.maxBuildingHeightM.toFixed(1)), `m (Cap ${req.maxHeightM}m)`],
    ['Quantities', 'Planted Trees (Tree Lines)', kpis.treeCount, 'trees'],
    ['Parking', 'HKPSG Required Parking Bays', kpis.requiredParking, 'bays'],
    ['Parking', 'Surface Parking Bays', kpis.parkingByType.surface, 'bays'],
    ['Parking', 'Underground Parking Bays', kpis.parkingByType.underground, 'bays'],
    ['Parking', 'Multi-Storey Parking Bays', kpis.parkingByType.multiStorey, 'bays'],
    ['Parking', 'Elevated Courtyard Parking Bays', kpis.parkingByType.elevatedCourtyard, 'bays'],
    ['Cut & Fill', 'Earthwork Cut Volume', cutFill.cutBcm, 'BCM'],
    ['Cut & Fill', 'Earthwork Fill Volume', cutFill.fillCcm, 'CCM'],
    ['Sustainability', 'Structural System', kpis.carbon.structuralSystem, 'CIC Carbon Benchmark'],
    ['Sustainability', 'BEAM Plus Carbon Grade', kpis.carbon.beamPlusGrade, `-${kpis.carbon.baselineReductionPct}% vs RC`],
    ['Sustainability', 'Upfront Embodied Carbon', kpis.carbon.embodiedCarbonTco2e, 'tCO2e'],
    ['Sustainability', 'Embodied Carbon Intensity', kpis.carbon.embodiedIntensityKgPerSqm, 'kgCO2e/m² GFA'],
    ['Sustainability', 'Rooftop Solar PV Capacity', kpis.carbon.pvCapacityKwp, 'kWp'],
    ['Sustainability', 'Annual Solar PV Generation', kpis.carbon.annualPvMwh, `MWh/yr (${kpis.carbon.pvOperationalOffsetPct}% offset)`],
    ['Compliance', 'Statutory Compliance Score', kpis.compliance.score, '/ 100'],
  ];

  const buildingRows: CellValue[][] = [
    [
      'ID',
      'Block Name',
      'Phase',
      'Typology',
      'Ground Use',
      'Upper Use',
      'Floors',
      'Height (m AGL)',
      'Top (mPD)',
      'Footprint (m²)',
      'GFA (m²)',
      'NFA (m²)',
      'Units',
      'Locked',
    ],
    ...scenario.buildings.map((b, i) => {
      const m = kpis.buildingMetrics[i];
      const totalH = computeBuildingTotalHeight(b);
      const fp = polygonAreaWithHole(b.footprint, b.hole);
      const effFloors = computeEffectiveFloors(b);
      const topMpd = (site.siteFormationMpd ?? 0) + totalH;
      return [
        b.id,
        b.name,
        b.phase ?? '1A',
        b.typology,
        b.groundFloorUse,
        b.upperFloorsUse,
        b.floors,
        Number(totalH.toFixed(1)),
        Number(topMpd.toFixed(1)),
        Math.round(fp),
        Math.round(m?.gfaSqm ?? fp * effFloors),
        Math.round(m?.nfaSqm ?? fp * effFloors * (1 - b.coreRatio)),
        m?.unitCount ?? 0,
        b.locked ? 'Yes' : 'No',
      ];
    }),
  ];

  const phasingRows: CellValue[][] = [
    ['Phase', 'Blocks', 'Plot Ratio', 'GFA (m²)', 'CFA (m²)', 'NOFA (m²)', 'Academic GFA (m²)', 'Accomm GFA (m²)', 'Share of Max GFA (%)'],
    ...kpis.phasing.rows.map((r) => [
      r.label,
      r.blockCount,
      Number(r.plotRatio.toFixed(3)),
      r.gfaSqm,
      r.cfaSqm,
      r.nofaSqm,
      r.academicGfaSqm,
      r.accommGfaSqm,
      Number(r.shareOfMaxGfaPct.toFixed(1)),
    ]),
    [],
    ['QS Cost & Escalation Metric', 'Value', 'Unit / Notes'],
    ['Phase 1A Constant Cost', kpis.phasing.qsCost.phase1aConstantM, 'HK$M'],
    ['Phase 1A MOD @ 3.0% p.a.', kpis.phasing.qsCost.phase1aMod30M, 'HK$M'],
    ['Phase 1A MOD @ 3.5% p.a.', kpis.phasing.qsCost.phase1aMod35M, 'HK$M'],
    ['Phase 1A MOD @ 4.0% p.a.', kpis.phasing.qsCost.phase1aMod40M, 'HK$M'],
    ['Cumulative Phase 1A+1B MOD (3.5%)', kpis.phasing.qsCost.cumulative1abMod35M, 'HK$M'],
    ['Phase 1 MOD Budget Ceiling', kpis.phasing.qsCost.budgetCapModM, kpis.phasing.qsCost.withinBudgetCap ? 'Within Cap' : 'Over Cap'],
  ];

  const finance = kpis.finance;
  const programFinanceRows: CellValue[][] = [
    ['Unit Type', 'Target Size (m²)', 'Target Share (%)', 'Estimated Units'],
    ...scenario.unitMix.map((u) => [
      u.name,
      u.areaSqm,
      u.targetShare,
      kpis.unitBreakdown[u.id] ?? 0,
    ]),
    [],
    ['Financial Pro-Forma Line', 'Amount', 'Unit'],
    ['Gross Development Value (GDV)', Number(finance.totalGdvM.toFixed(2)), `${finance.currencySymbol}M`],
    ['Total Development Cost (TDC)', Number(finance.totalDevCostM.toFixed(2)), `${finance.currencySymbol}M`],
    ['Hard Construction Cost', Number(finance.hardConstructionM.toFixed(2)), `${finance.currencySymbol}M`],
    ['Net Development Profit', Number(finance.netProfitM.toFixed(2)), `${finance.currencySymbol}M`],
    ['Profit on Cost (PoC)', Number(finance.profitOnCostPct.toFixed(2)), '%'],
    ['Residual Land Value (RLV)', Number(finance.residualLandValueM.toFixed(2)), `${finance.currencySymbol}M`],
    ['Accommodation Value (AV)', Math.round(finance.accommodationValuePerSqm), `${finance.currencySymbol}/m²`],
  ];

  const surfaceCutRows: CellValue[][] = [
    ['Category', 'Name', 'Type / Elevation', 'Area (m²) / Trees', 'Cut (BCM) / Bays', 'Fill (CCM)'],
    ...surfaces.map((s) => [
      'Site Surface',
      s.name,
      s.kind === 'parking' ? `${s.kind} (${s.parkingKind ?? 'surface'}, ${s.levels ?? 1}L)` : s.kind,
      Math.round(polygonArea(s.polygon)),
      s.kind === 'parking' ? s.baysEstimate ?? 0 : '',
      '',
    ]),
    ...cutFill.padDetails.map((p) => [
      'Terrain Pad',
      p.name,
      `${p.targetElevationM >= 0 ? '+' : ''}${p.targetElevationM.toFixed(1)} m`,
      p.areaSqm,
      p.cutBcm,
      p.fillCcm,
    ]),
    ...treeLines.map((tl) => [
      'Tree Line',
      tl.name,
      `Spacing ${tl.spacingM}m · H ${tl.heightM}m`,
      sampleTreeLinePositions(tl).length,
      '',
      '',
    ]),
  ];

  const sheets = [
    { name: 'Summary & KPIs', xml: buildWorksheetXml(summaryRows) },
    { name: 'Building Register', xml: buildWorksheetXml(buildingRows) },
    { name: 'Phasing & QS Cost', xml: buildWorksheetXml(phasingRows) },
    { name: 'Unit Mix & Finance', xml: buildWorksheetXml(programFinanceRows) },
    { name: 'Surfaces & CutFill', xml: buildWorksheetXml(surfaceCutRows) },
  ];

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const entries: ZipEntryInput[] = [
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: enc.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: enc.encode(stylesXml) },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: enc.encode(s.xml),
    })),
  ];

  return buildZipArchiveBytes(entries);
}

export function exportToExcelXlsx(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs
): void {
  const bytes = buildExcelWorkbookBytes(site, scenario, kpis);
  const blob = new Blob([bytes.slice().buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const sName = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const scName = scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `${sName}-${scName}-schedule.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Escape text for PDF literal strings `( ... )` using clean ASCII fallback for non-Latin1 characters. */
export function pdfTextSafe(raw: string): string {
  const ascii = raw
    .replace(/m²/g, 'm2')
    .replace(/m³/g, 'm3')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7e]/g, ' ');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length * 3) / 4 - pad);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = chars.indexOf(clean[i]);
    const c2 = chars.indexOf(clean[i + 1]);
    const c3 = chars.indexOf(clean[i + 2]);
    const c4 = chars.indexOf(clean[i + 3]);
    out[p++] = (c1 << 2) | (c2 >> 4);
    if (c3 >= 0 && p < out.length) out[p++] = ((c2 & 15) << 4) | (c3 >> 2);
    if (c4 >= 0 && p < out.length) out[p++] = ((c3 & 3) << 6) | c4;
  }
  return out;
}

export function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return null;
}

/**
 * Pure TypeScript one-page executive A4 PDF 1.4 feasibility summary report builder.
 */
export function buildOnePagePdfBytes(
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

  const cmds: string[] = [];
  // Top dark slate banner (A4: 595 x 842 pt)
  cmds.push('0.06 0.09 0.16 rg 36 748 523 58 re f');
  cmds.push('0.20 0.83 0.60 rg 36 746 523 2 re f');
  cmds.push('BT /F2 15 Tf 1 1 1 rg 50 782 Td (' + pdfTextSafe(`Massing Studio — 1-Page Feasibility Report`) + ') Tj ET');
  cmds.push(
    'BT /F1 9 Tf 0.80 0.84 0.90 rg 50 764 Td (' +
      pdfTextSafe(
        `${site.name} (${site.city}) | Scenario: ${scenario.name} | Jurisd: ${scenario.requirements.jurisdiction.toUpperCase()} | Score: ${kpis.compliance.score}/100`
      ) +
      ') Tj ET'
  );

  let yCursor = 724;

  // Optional embedded JPEG viewport preview
  if (jpegBytes && jpegDims) {
    const imgW = 240;
    const imgH = Math.min(135, (imgW * jpegDims.height) / jpegDims.width);
    const imgX = 319;
    const imgY = 730 - imgH;
    cmds.push(`0.88 0.90 0.94 RG 0.8 w ${imgX - 1} ${imgY - 1} ${imgW + 2} ${imgH + 2} re S`);
    cmds.push(`q ${imgW.toFixed(1)} 0 0 ${imgH.toFixed(1)} ${imgX} ${imgY.toFixed(1)} cm /Im1 Do Q`);
  }

  const summaryLines = [
    `Site Area: ${Math.round(kpis.siteAreaSqm).toLocaleString()} m2 (Datum +${(site.siteFormationMpd ?? 0).toFixed(1)} mPD)`,
    `Total GFA: ${Math.round(kpis.totalGfaSqm).toLocaleString()} m2  |  Plot Ratio (FAR): ${kpis.far.toFixed(2)}`,
    `GIA: ${Math.round(kpis.giaSqm).toLocaleString()} m2 (${kpis.giaToGfaPct.toFixed(1)}%)  |  NIA: ${Math.round(kpis.totalNfaSqm).toLocaleString()} m2 (${kpis.niaToGfaPct.toFixed(1)}%)`,
    `Units: ${kpis.totalUnits.toLocaleString()} (Avg ${kpis.avgUnitSizeSqm.toFixed(1)} m2)  |  Cores: ${kpis.circulationCores} (${kpis.unitsPerCore.toFixed(1)}/core)`,
    `Coverage: Podium ${kpis.podiumCoveragePct.toFixed(1)}% / Tower ${kpis.towerCoveragePct.toFixed(1)}%  |  Max Height: ${kpis.maxBuildingHeightM.toFixed(1)}m`,
    `Greenery: ${kpis.sbdg.greenery.overallPct.toFixed(1)}% (Park ${Math.round(kpis.parkAreaSqm).toLocaleString()} m2)  |  Trees: ${kpis.treeCount}`,
    `Earthworks Cut / Fill: ${kpis.cutVolumeBcm.toLocaleString()} BCM / ${kpis.fillVolumeCcm.toLocaleString()} CCM`,
    `Pro-Forma GDV: ${kpis.finance.currencySymbol}${kpis.finance.totalGdvM.toFixed(1)}M  |  RLV: ${kpis.finance.currencySymbol}${kpis.finance.residualLandValueM.toFixed(1)}M`,
  ];

  cmds.push('BT /F2 11 Tf 0.06 0.09 0.16 rg 36 ' + yCursor + ' Td (Executive KPIs & Ratios) Tj ET');
  yCursor -= 18;
  for (const line of summaryLines) {
    cmds.push(`BT /F1 8.8 Tf 0.20 0.25 0.33 rg 36 ${yCursor} Td (${pdfTextSafe(line)}) Tj ET`);
    yCursor -= 15;
  }

  yCursor = Math.min(yCursor - 10, 560);
  cmds.push(`0.85 0.88 0.92 RG 0.6 w 36 ${yCursor + 8} m 559 ${yCursor + 8} l S`);
  cmds.push(`BT /F2 11 Tf 0.06 0.09 0.16 rg 36 ${yCursor - 6} Td (Statutory Compliance Snapshot) Tj ET`);
  yCursor -= 22;

  const checks: Array<[string, boolean, string]> = [
    ['Height Cap', kpis.compliance.heightOk, `${kpis.maxBuildingHeightM.toFixed(1)} / ${scenario.requirements.maxHeightM}m`],
    ['Plot Ratio (FAR)', kpis.compliance.farOk, `${kpis.far.toFixed(2)} / ${scenario.requirements.maxFar}`],
    ['Podium Coverage', kpis.compliance.coverageOk, `${kpis.podiumCoveragePct.toFixed(1)}%`],
    ['Tower Coverage', kpis.compliance.towerCoverageOk, `${kpis.towerCoveragePct.toFixed(1)}%`],
    ['APP-152 Greenery', kpis.compliance.greenOk, `${kpis.sbdg.greenery.overallPct.toFixed(1)}%`],
    ['Setback & Overlap', kpis.compliance.setbackOk, `${kpis.setbackEncroachmentCount} enc / ${kpis.overlapCount} ovl`],
  ];

  checks.forEach(([label, ok, val], idx) => {
    const colX = idx % 2 === 0 ? 36 : 310;
    const rowY = yCursor - Math.floor(idx / 2) * 16;
    const tag = ok ? 'PASS' : 'REVIEW';
    cmds.push(
      `BT /F1 8.8 Tf 0.15 0.20 0.28 rg ${colX} ${rowY} Td (${pdfTextSafe(`${label}: ${val} [${tag}]`)}) Tj ET`
    );
  });

  yCursor -= Math.ceil(checks.length / 2) * 16 + 18;
  cmds.push(`0.85 0.88 0.92 RG 0.6 w 36 ${yCursor + 8} m 559 ${yCursor + 8} l S`);
  cmds.push(`BT /F2 11 Tf 0.06 0.09 0.16 rg 36 ${yCursor - 6} Td (Proposed Building Massing Schedule) Tj ET`);
  yCursor -= 22;
  cmds.push(`0.94 0.96 0.98 rg 36 ${yCursor - 4} 523 15 re f`);
  cmds.push(
    `BT /F2 8 Tf 0.15 0.20 0.28 rg 40 ${yCursor} Td (${pdfTextSafe('Block                          Phase   Floors  Height(m)   Footprint(m2)     GFA(m2)     Units')}) Tj ET`
  );
  yCursor -= 16;

  const maxRows = Math.min(20, scenario.buildings.length);
  for (let i = 0; i < maxRows; i++) {
    const b = scenario.buildings[i];
    const m = kpis.buildingMetrics[i];
    const totalH = computeBuildingTotalHeight(b);
    const fp = Math.round(polygonAreaWithHole(b.footprint, b.hole));
    const gfa = Math.round(m?.gfaSqm ?? fp * computeEffectiveFloors(b));
    const line = `${b.name.slice(0, 26).padEnd(28)} ${(b.phase ?? '1A').padEnd(6)} ${String(b.floors).padStart(6)} ${totalH.toFixed(1).padStart(10)} ${String(fp).padStart(14)} ${String(gfa).padStart(11)} ${String(m?.unitCount ?? 0).padStart(9)}`;
    cmds.push(`BT /F3 7.6 Tf 0.20 0.24 0.32 rg 40 ${yCursor} Td (${pdfTextSafe(line)}) Tj ET`);
    yCursor -= 13;
  }

  if (scenario.buildings.length > maxRows) {
    cmds.push(
      `BT /F1 8 Tf 0.40 0.45 0.55 rg 40 ${yCursor} Td (${pdfTextSafe(`... +${scenario.buildings.length - maxRows} additional volumes exported in .xlsx workbook.`)}) Tj ET`
    );
  }

  cmds.push(
    `BT /F1 7.5 Tf 0.45 0.50 0.58 rg 36 28 Td (${pdfTextSafe(`Generated by Massing Studio on ${new Date().toISOString().slice(0, 10)}`)}) Tj ET`
  );

  const streamStr = cmds.join('\n');
  const streamBytes = enc.encode(streamStr);

  // Build valid PDF 1.4 objects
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
  pushObj(2, ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>']);
  const xObjRef = jpegBytes ? ' /XObject << /Im1 7 0 R >>' : '';
  pushObj(3, [
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >>${xObjRef} >> /Contents 8 0 R >>`,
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
  pushObj(8, [
    `<< /Length ${streamBytes.length} >>\nstream\n`,
    streamBytes,
    '\nendstream',
  ]);

  const maxObjNum = jpegBytes ? 8 : 6;
  const xrefPos = bytePos;
  let xrefStr = `xref\n0 9\n0000000000 65535 f \n`;
  for (let n = 1; n <= 8; n++) {
    if (n === 7 && maxObjNum < 7 && !offsets[7]) {
      xrefStr += '0000000000 65535 f \n';
    } else {
      xrefStr += `${String(offsets[n] ?? 0).padStart(10, '0')} 00000 n \n`;
    }
  }
  const trailer = `${xrefStr}trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  chunks.push(enc.encode(trailer));

  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const pdf = new Uint8Array(totalLen);
  let ptr = 0;
  for (const c of chunks) {
    pdf.set(c, ptr);
    ptr += c.length;
  }
  return pdf;
}

export async function convertDataUrlToJpeg(dataUrl?: string | null): Promise<string | undefined> {
  if (!dataUrl) return undefined;
  if (dataUrl.startsWith('data:image/jpeg;base64,')) return dataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return undefined;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(960, img.width || 640);
        canvas.height = Math.round((canvas.width * (img.height || 360)) / Math.max(1, img.width || 640));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = dataUrl;
  });
}

export async function exportOnePagePdfReport(
  site: SiteDefinition,
  scenario: Scenario,
  kpis: ScenarioKPIs,
  snapshotDataUrl?: string | null
): Promise<void> {
  const jpegUrl = await convertDataUrlToJpeg(snapshotDataUrl);
  const bytes = buildOnePagePdfBytes(site, scenario, kpis, jpegUrl);
  const blob = new Blob([bytes.slice().buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const sName = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const scName = scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `${sName}-${scName}-1page-report.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
