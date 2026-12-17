import type {
  BriefDepartmentItem,
  BuildingUse,
  DevelopmentPhase,
  Point2D,
  ProjectRequirements,
  ProposedBuilding,
  SiteDefinition,
} from '../types/studio';
import {
  insetPolygon,
  makeRectPolygon,
  polygonAreaWithHole,
  polygonBounds,
  polygonEncroachesBoundary,
  polygonsOverlap,
  scalePolygon,
} from './geo';
import { computeEffectiveFloors } from './kpi';
import { readZipEntries } from './xlsxExport';

export const PRESET_CAMPUS_MLP_BRIEF: BriefDepartmentItem[] = [
  {
    id: 'br-feng',
    code: 'FENG',
    name: 'Faculty of Engineering',
    phase: '1A',
    use: 'civic',
    targetNofaSqm: 14500,
    targetGfaSqm: 22600,
  },
  {
    id: 'br-fcms',
    code: 'FCMS',
    name: 'Faculty of Computing & Math Sciences',
    phase: '1A',
    use: 'office',
    targetNofaSqm: 10200,
    targetGfaSqm: 15900,
  },
  {
    id: 'br-fce',
    code: 'FCE',
    name: 'Faculty of Construction & Environment',
    phase: '1B',
    use: 'civic',
    targetNofaSqm: 9800,
    targetGfaSqm: 15200,
  },
  {
    id: 'br-hostel',
    code: 'HOSTEL',
    name: 'Student & Staff Hostel Quarters',
    phase: '1B',
    use: 'residential',
    targetNofaSqm: 11200,
    targetGfaSqm: 14800,
  },
  {
    id: 'br-hub',
    code: 'COMMONS',
    name: 'Central Commons & Retail Podium',
    phase: '1A',
    use: 'commercial',
    targetNofaSqm: 5800,
    targetGfaSqm: 7600,
  },
  {
    id: 'br-ph2',
    code: 'PH2-ACAD',
    name: 'Phase 2 Expansion Academic Wing',
    phase: '2',
    use: 'mixed',
    targetNofaSqm: 12000,
    targetGfaSqm: 18500,
  },
];

export const PRESET_COMMERCIAL_MLP_BRIEF: BriefDepartmentItem[] = [
  {
    id: 'br-res',
    code: 'RES-TWR',
    name: 'Private Residential Towers',
    phase: '1A',
    use: 'residential',
    targetNofaSqm: 44800,
    targetGfaSqm: 56000,
  },
  {
    id: 'br-ret',
    code: 'RETAIL-POD',
    name: 'Retail & Clubhouse Podium',
    phase: '1A',
    use: 'commercial',
    targetNofaSqm: 10500,
    targetGfaSqm: 13200,
  },
  {
    id: 'br-off',
    code: 'OFFICE-1B',
    name: 'Grade-A Office Tower',
    phase: '1B',
    use: 'office',
    targetNofaSqm: 18000,
    targetGfaSqm: 22800,
  },
];

function normalizePhase(raw: string): DevelopmentPhase {
  const s = raw.trim().toLowerCase();
  if (s.includes('1b') || s.includes('near')) return '1B';
  if (s === '2' || s.includes('ph2') || s.includes('phase 2') || s.includes('expan')) return '2';
  if (s.includes('fut') || s.includes('ult') || s.includes('res')) return 'future';
  return '1A';
}

function normalizeUse(raw: string): BuildingUse {
  const s = raw.trim().toLowerCase();
  if (s.includes('res') || s.includes('hostel') || s.includes('quart') || s.includes('flat')) {
    return 'residential';
  }
  if (s.includes('com') || s.includes('ret') || s.includes('f&b') || s.includes('mall')) {
    return 'commercial';
  }
  if (s.includes('off') || s.includes('work') || s.includes('lab')) return 'office';
  if (s.includes('mix')) return 'mixed';
  if (s.includes('park') || s.includes('car')) return 'parking';
  return 'civic';
}

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function rowsToBriefItems(rows: string[][]): BriefDepartmentItem[] {
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const findCol = (patterns: string[]): number =>
    header.findIndex((h) => patterns.some((p) => h.includes(p)));

  const colCode = findCol(['code', 'tag', 'faculty', 'dept']);
  const colName = findCol(['name', 'department', 'program', 'title', 'desc']);
  const colPhase = findCol(['phase', 'stage']);
  const colUse = findCol(['use', 'category', 'type']);
  const colNofa = findCol(['nofa', 'nia', 'net']);
  const colGfa = findCol(['gfa', 'cfa', 'gross']);

  const items: BriefDepartmentItem[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;
    const rawCode = colCode >= 0 ? row[colCode] : `DEPT-${r}`;
    const rawName = colName >= 0 ? row[colName] : rawCode;
    const gfa =
      colGfa >= 0 ? parseFloat(String(row[colGfa] || '0').replace(/[^0-9.-]/g, '')) || 0 : 0;
    const nofa =
      colNofa >= 0
        ? parseFloat(String(row[colNofa] || '0').replace(/[^0-9.-]/g, '')) || 0
        : Math.round(gfa * 0.72);
    const resolvedGfa = gfa > 0 ? gfa : Math.round(nofa / 0.72);
    if (resolvedGfa <= 0 && !rawName.trim()) continue;

    items.push({
      id: `br-${r}-${Math.random().toString(36).slice(2, 6)}`,
      code: (rawCode || `D${r}`).trim().toUpperCase().slice(0, 14),
      name: (rawName || rawCode || `Department ${r}`).trim(),
      phase: colPhase >= 0 ? normalizePhase(row[colPhase] || '1A') : '1A',
      use: colUse >= 0 ? normalizeUse(row[colUse] || rawName) : normalizeUse(rawName),
      targetNofaSqm: Math.round(nofa),
      targetGfaSqm: Math.round(resolvedGfa),
    });
  }
  return items;
}

/** Parse client area schedule from CSV or TSV text into BriefDepartmentItem rows. */
export function parseClientBriefCsv(text: string): BriefDepartmentItem[] {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const delim = lines[0].includes('\t') ? '\t' : ',';
  const rows = lines.map((l) => splitCsvLine(l, delim));
  return rowsToBriefItems(rows);
}

function unescapeXmlText(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/** Parse first matching sheet from an OpenXML `.xlsx` area schedule workbook. */
export async function parseClientBriefXlsx(bytes: Uint8Array): Promise<BriefDepartmentItem[]> {
  const entries = await readZipEntries(bytes);
  const dec = new TextDecoder();

  // Read sharedStrings if present
  const sharedStrings: string[] = [];
  const sstBytes = entries.get('xl/sharedStrings.xml');
  if (sstBytes) {
    const sstXml = dec.decode(sstBytes);
    const siMatches = sstXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const tParts = Array.from(m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((t) =>
        unescapeXmlText(t[1])
      );
      sharedStrings.push(tParts.join(''));
    }
  }

  // Prefer worksheets containing brief/program/schedule hints, else sheet1.xml
  const sheetNames = Array.from(entries.keys())
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort();
  if (sheetNames.length === 0) return [];

  for (const sheetPath of sheetNames) {
    const xml = dec.decode(entries.get(sheetPath)!);
    const parsedRows: string[][] = [];
    const rowMatches = xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g);
    for (const rm of rowMatches) {
      const rowArr: string[] = [];
      const cellMatches = rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g);
      for (const cm of cellMatches) {
        const attrs = cm[1];
        const inner = cm[2];
        const refMatch = attrs.match(/r="([A-Z]+\d+)"/i);
        const typeMatch = attrs.match(/t="([^"]+)"/);
        const cIdx = refMatch ? colRefToIndex(refMatch[1]) : rowArr.length;
        const cType = typeMatch ? typeMatch[1] : '';

        let val = '';
        if (cType === 'inlineStr') {
          const tMatch = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
          val = tMatch ? unescapeXmlText(tMatch[1]) : '';
        } else {
          const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          const rawV = vMatch ? vMatch[1] : '';
          if (cType === 's') {
            val = sharedStrings[Number(rawV)] ?? '';
          } else {
            val = unescapeXmlText(rawV);
          }
        }
        rowArr[cIdx] = val;
      }
      if (rowArr.some((x) => x && x.trim().length > 0)) {
        parsedRows.push(rowArr.map((v) => v ?? ''));
      }
    }

    const items = rowsToBriefItems(parsedRows);
    if (items.length > 0) return items;
  }

  return [];
}

export interface BriefRowReconciliation {
  item: BriefDepartmentItem;
  matchedBuildingIds: string[];
  designedGfaSqm: number;
  designedNofaSqm: number;
  deltaGfaSqm: number;
  fulfillmentPct: number;
  status: 'matched' | 'deficit' | 'surplus';
}

export interface BriefReconciliationReport {
  rows: BriefRowReconciliation[];
  totalTargetGfaSqm: number;
  totalDesignedGfaSqm: number;
  totalTargetNofaSqm: number;
  totalDesignedNofaSqm: number;
  overallDeltaGfaSqm: number;
  overallFulfillmentPct: number;
}

/**
 * Reconcile client department targets against active Scenario buildings using
 * facultyTag exact match first, falling back to matching (phase, upperFloorsUse).
 */
export function reconcileBriefWithBuildings(
  buildings: ProposedBuilding[],
  requirements: ProjectRequirements,
  brief: BriefDepartmentItem[]
): BriefReconciliationReport {
  const claimedIds = new Set<string>();

  const rows: BriefRowReconciliation[] = brief.map((item) => {
    const codeNorm = item.code.trim().toLowerCase();
    // 1. Direct facultyTag match
    let matched = buildings.filter(
      (b) => !claimedIds.has(b.id) && (b.facultyTag || '').trim().toLowerCase() === codeNorm
    );
    // 2. Name contains code or fallback by (phase, upperFloorsUse)
    if (matched.length === 0) {
      matched = buildings.filter(
        (b) =>
          !claimedIds.has(b.id) &&
          ((b.name.toLowerCase().includes(codeNorm) && codeNorm.length >= 2) ||
            ((b.phase ?? '1A') === item.phase && b.upperFloorsUse === item.use))
      );
    }

    let designedGfaSqm = 0;
    let designedNofaSqm = 0;
    const matchedIds: string[] = [];

    for (const b of matched) {
      claimedIds.add(b.id);
      matchedIds.push(b.id);
      const fp = polygonAreaWithHole(b.footprint, b.hole);
      const bGfa = fp * computeEffectiveFloors(b);
      const eff = Math.max(0.45, Math.min(0.92, 1 - (b.coreRatio ?? 1 - requirements.efficiencyRatio)));
      designedGfaSqm += bGfa;
      designedNofaSqm += bGfa * eff;
    }

    const target = Math.max(1, item.targetGfaSqm);
    const deltaGfaSqm = Math.round(designedGfaSqm - item.targetGfaSqm);
    const fulfillmentPct = Number(((designedGfaSqm / target) * 100).toFixed(1));
    const ratio = designedGfaSqm / target;
    const status: BriefRowReconciliation['status'] =
      ratio >= 0.94 && ratio <= 1.06 ? 'matched' : ratio < 0.94 ? 'deficit' : 'surplus';

    return {
      item,
      matchedBuildingIds: matchedIds,
      designedGfaSqm: Math.round(designedGfaSqm),
      designedNofaSqm: Math.round(designedNofaSqm),
      deltaGfaSqm,
      fulfillmentPct,
      status,
    };
  });

  const totalTargetGfaSqm = brief.reduce((s, r) => s + r.targetGfaSqm, 0);
  const totalDesignedGfaSqm = rows.reduce((s, r) => s + r.designedGfaSqm, 0);
  const totalTargetNofaSqm = brief.reduce((s, r) => s + r.targetNofaSqm, 0);
  const totalDesignedNofaSqm = rows.reduce((s, r) => s + r.designedNofaSqm, 0);
  const overallDeltaGfaSqm = totalDesignedGfaSqm - totalTargetGfaSqm;
  const overallFulfillmentPct =
    totalTargetGfaSqm > 0
      ? Number(((totalDesignedGfaSqm / totalTargetGfaSqm) * 100).toFixed(1))
      : 100;

  return {
    rows,
    totalTargetGfaSqm,
    totalDesignedGfaSqm,
    totalTargetNofaSqm,
    totalDesignedNofaSqm,
    overallDeltaGfaSqm,
    overallFulfillmentPct,
  };
}

/**
 * Auto-Fit Solver: adjusts unlocked building storeys (and slight footprint scale within buildable setback)
 * to meet client BriefDepartmentItem GFA targets, and spawns clean non-overlapping blocks for any
 * missing brief departments inside the buildable zone.
 */
export function autoFitBuildingsToBrief(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  requirements: ProjectRequirements,
  brief: BriefDepartmentItem[]
): ProposedBuilding[] {
  if (brief.length === 0) return buildings;

  const netMaxH =
    requirements.maxHeightMpd && site.siteFormationMpd !== undefined
      ? Math.max(12, requirements.maxHeightMpd - site.siteFormationMpd)
      : requirements.maxHeightM;

  const buildablePoly =
    requirements.setbackM > 0.1
      ? insetPolygon(site.boundary, requirements.setbackM, site.center)
      : site.boundary;
  const bBounds = polygonBounds(buildablePoly.length >= 3 ? buildablePoly : site.boundary);

  const report = reconcileBriefWithBuildings(buildings, requirements, brief);
  let nextBuildings: ProposedBuilding[] = buildings.map((b) => ({
    ...b,
    footprint: b.footprint.map((p) => [p[0], p[1]] as Point2D),
    hole: b.hole ? b.hole.map((p) => [p[0], p[1]] as Point2D) : undefined,
  }));

  for (const row of report.rows) {
    const targetGfa = row.item.targetGfaSqm;
    if (targetGfa <= 0) continue;

    if (row.matchedBuildingIds.length > 0) {
      const matched = nextBuildings.filter((b) => row.matchedBuildingIds.includes(b.id));
      const lockedGfa = matched
        .filter((b) => b.locked)
        .reduce((s, b) => s + polygonAreaWithHole(b.footprint, b.hole) * computeEffectiveFloors(b), 0);
      const unlocked = matched.filter((b) => !b.locked);
      if (unlocked.length === 0) continue;

      const remainingTarget = Math.max(200, targetGfa - lockedGfa);
      const currentUnlockedGfa = unlocked.reduce(
        (s, b) => s + polygonAreaWithHole(b.footprint, b.hole) * computeEffectiveFloors(b),
        0
      );
      const ratio = currentUnlockedGfa > 0 ? remainingTarget / currentUnlockedGfa : 1;

      for (const b of unlocked) {
        b.facultyTag = row.item.code;
        b.phase = row.item.phase;
        const maxFloorsForHeight = Math.max(
          1,
          Math.floor((netMaxH - b.baseElevation - b.groundFloorHeight) / Math.max(2.6, b.floorHeight)) + 1
        );
        const desiredFloors = Math.max(1, Math.round(b.floors * ratio));
        const clampedFloors = Math.max(1, Math.min(maxFloorsForHeight, desiredFloors));
        b.floors = clampedFloors;

        // If floors hit max height cap and still > 8% off, gently scale footprint if valid
        const fpArea = polygonAreaWithHole(b.footprint, b.hole);
        const currentShare = (fpArea * computeEffectiveFloors(b)) / Math.max(1, remainingTarget / unlocked.length);
        if (currentShare < 0.9 || currentShare > 1.12) {
          const scaleLinear = Math.max(0.82, Math.min(1.18, Math.sqrt(1 / Math.max(0.3, currentShare))));
          const candidateFp = scalePolygon(b.footprint, scaleLinear, scaleLinear);
          if (
            buildablePoly.length < 3 ||
            !polygonEncroachesBoundary(candidateFp, buildablePoly, site.center)
          ) {
            b.footprint = candidateFp;
            if (b.hole) b.hole = scalePolygon(b.hole, scaleLinear, scaleLinear);
          }
        }
      }
    } else {
      // Spawn a new building inside buildable polygon that matches targetGfaSqm
      const defaultFh = row.item.use === 'residential' ? 3.15 : row.item.use === 'office' ? 3.8 : 4.2;
      const defaultGfh = row.item.use === 'residential' ? 4.2 : 5.0;
      const maxFloors = Math.max(
        2,
        Math.min(12, Math.floor((netMaxH - defaultGfh) / defaultFh) + 1)
      );
      const idealFloors = Math.max(2, Math.min(maxFloors, Math.round(Math.sqrt(targetGfa / 90))));
      const neededFp = Math.max(180, Math.min(3600, targetGfa / idealFloors));
      const aspect = row.item.use === 'residential' ? 1.8 : 1.5;
      const w = Math.max(12, Math.min(bBounds.width * 0.6, Math.sqrt(neededFp * aspect)));
      const d = Math.max(12, Math.min(bBounds.depth * 0.45, neededFp / w));

      let placedFp: Point2D[] | null = null;
      const stepX = Math.max(8, w * 0.45);
      const stepZ = Math.max(8, d * 0.45);

      outer: for (let cz = bBounds.minZ + d * 0.6; cz <= bBounds.maxZ - d * 0.6; cz += stepZ) {
        for (let cx = bBounds.minX + w * 0.6; cx <= bBounds.maxX - w * 0.6; cx += stepX) {
          const cand = makeRectPolygon(cx, cz, w, d, 0);
          if (buildablePoly.length >= 3 && polygonEncroachesBoundary(cand, buildablePoly, site.center)) {
            continue;
          }
          const overlaps = nextBuildings.some((existing) =>
            polygonsOverlap({ outer: cand }, { outer: existing.footprint, hole: existing.hole }, site.center)
          );
          if (!overlaps) {
            placedFp = cand;
            break outer;
          }
        }
      }

      if (!placedFp) {
        placedFp = makeRectPolygon(bBounds.cx, bBounds.cz, Math.min(w, bBounds.width * 0.45), Math.min(d, bBounds.depth * 0.45), 0);
      }

      const finalFpArea = polygonAreaWithHole(placedFp);
      const finalFloors = Math.max(
        1,
        Math.min(maxFloors, Math.round(targetGfa / Math.max(100, finalFpArea)))
      );

      nextBuildings = [
        ...nextBuildings,
        {
          id: `b-fit-${Math.random().toString(36).slice(2, 7)}`,
          name: `${row.item.code} · ${row.item.name.slice(0, 22)}`,
          typology: row.item.use === 'residential' ? 'slab' : 'custom',
          footprint: placedFp,
          floors: finalFloors,
          floorHeight: defaultFh,
          groundFloorHeight: defaultGfh,
          groundFloorUse: row.item.use === 'residential' ? 'commercial' : row.item.use,
          upperFloorsUse: row.item.use,
          roofStyle: 'flat',
          coreRatio: row.item.use === 'residential' ? 0.19 : 0.21,
          locked: false,
          baseElevation: 0,
          phase: row.item.phase,
          facultyTag: row.item.code,
        },
      ];
    }
  }

  return nextBuildings;
}
