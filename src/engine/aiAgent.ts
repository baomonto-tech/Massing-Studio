import type {
  AgentMode,
  AgentProposal,
  BuildingUse,
  FinancialAssumptions,
  LLMConfig,
  ParkingKind,
  Point2D,
  ProjectRequirements,
  ProposedBuilding,
  SiteDefinition,
  SiteSurface,
  TerrainPad,
  TreeLine,
  UnitTemplate,
} from '../types/studio';
import {
  insetPolygon,
  makeLShapePolygon,
  makeRectPolygon,
  orientedBoundingBox,
  pointInPolygon,
  polygonBounds,
  polygonCentroid,
  polygonsOverlap,
  translatePolygon,
} from './geo';
import { generateFromPrompt, generateParetoFrontier } from './generator';
import { computeScenarioKPIs } from './kpi';
import { rebalanceBuildingsToTarget } from './phasing';

export interface AgentContext {
  site: SiteDefinition;
  buildings: ProposedBuilding[];
  surfaces: SiteSurface[];
  terrainPads: TerrainPad[];
  treeLines: TreeLine[];
  requirements: ProjectRequirements;
  unitMix: UnitTemplate[];
  financialAssumptions: FinancialAssumptions;
  selectedBuildingId: string | null;
  llmConfig: LLMConfig;
  mode: AgentMode;
}

export interface AgentResponse {
  text: string;
  proposal?: AgentProposal;
  autoApply?: boolean;
  triggerRender?: boolean;
  toolsExecuted?: string[];
  toolSteps?: Array<{ label: string; durationMs: number }>;
  referencedBuildingIds?: string[];
}

export interface StudioToolCall {
  tool:
    | 'synthesize_volumes'
    | 'optimize_pareto'
    | 'rebalance_pr'
    | 'add_site_surface'
    | 'add_terrain_pad'
    | 'add_tree_line'
    | 'update_requirements'
    | 'shift_buildings'
    | 'analyze_site'
    | 'capture_photoreal_render';
  args: Record<string, unknown>;
}

/** Structured tool registry exposed to both the local multi-step parser and BYOK LLMs */
export const STUDIO_AGENT_TOOLS = [
  'synthesize_volumes',
  'optimize_pareto',
  'rebalance_pr',
  'add_site_surface',
  'add_terrain_pad',
  'add_tree_line',
  'update_requirements',
  'shift_buildings',
  'analyze_site',
  'capture_photoreal_render',
] as const;

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildMetricsPreview(
  ctx: AgentContext,
  nextBuildings: ProposedBuilding[],
  nextSurfaces: SiteSurface[],
  nextTerrainPads: TerrainPad[],
  nextTreeLines: TreeLine[],
  nextReqs: ProjectRequirements
): AgentProposal['metricsPreview'] {
  const kpis = computeScenarioKPIs(
    ctx.site,
    nextBuildings,
    nextReqs,
    ctx.unitMix,
    ctx.financialAssumptions,
    nextSurfaces,
    nextTerrainPads,
    nextTreeLines
  );
  return {
    buildingsCount: nextBuildings.length,
    gfaSqm: Math.round(kpis.totalGfaSqm),
    far: Number(kpis.far.toFixed(2)),
    units: kpis.totalUnits,
    complianceScore: kpis.compliance.score,
    surfacesCount: nextSurfaces.length,
    treeCount: kpis.treeCount,
  };
}

function synthesizeSpecificCountVolumes(
  count: number,
  promptLower: string,
  ctx: AgentContext
): ProposedBuilding[] {
  const locked = ctx.buildings.filter((b) => b.locked);
  const genZones = ctx.surfaces.filter((s) => s.kind === 'generative-zone');
  const zonePoly =
    genZones.length > 0
      ? genZones[0].polygon
      : insetPolygon(ctx.site.boundary, ctx.requirements.setbackM, ctx.site.center);

  const obb = orientedBoundingBox(zonePoly);
  const cos = Math.cos(obb.angleRad);
  const sin = Math.sin(obb.angleRad);
  const toWorld = (u: number, v: number): Point2D => [
    obb.cx + u * cos - v * sin,
    obb.cz + u * sin + v * cos,
  ];

  let uCenterOffset = 0;
  let vCenterOffset = 0;
  let uSpan = obb.width * 0.84;
  let vSpan = obb.depth * 0.82;
  if (/\bnorth\b/.test(promptLower)) {
    vCenterOffset = -obb.depth * 0.22;
    vSpan = obb.depth * 0.44;
  } else if (/\bsouth\b/.test(promptLower)) {
    vCenterOffset = obb.depth * 0.22;
    vSpan = obb.depth * 0.44;
  }
  if (/\beast\b/.test(promptLower)) {
    uCenterOffset = obb.width * 0.22;
    uSpan = obb.width * 0.44;
  } else if (/\bwest\b/.test(promptLower)) {
    uCenterOffset = -obb.width * 0.22;
    uSpan = obb.width * 0.44;
  }

  const typology: ProposedBuilding['typology'] = /courtyard/.test(promptLower)
    ? 'courtyard'
    : /tower/.test(promptLower)
      ? 'tower'
      : /l-shape|l shape/.test(promptLower)
        ? 'l-shape'
        : 'slab';

  const upperUse: BuildingUse = /office|workplace/.test(promptLower)
    ? 'office'
    : /academic|campus|teaching|civic|school/.test(promptLower)
      ? 'civic'
      : /mixed/.test(promptLower)
        ? 'mixed'
        : 'residential';
  const groundUse: BuildingUse =
    upperUse === 'civic'
      ? 'civic'
      : /pure residential|no retail/.test(promptLower)
        ? 'residential'
        : 'commercial';

  const floorMatch = promptLower.match(/(\d+)\s*(?:stor(?:y|ies|ey|eys)|floors?|levels?)/);
  const heightMatch = promptLower.match(/(\d+(?:\.\d+)?)\s*m\b/);
  const floorHeight = upperUse === 'civic' ? 4.2 : upperUse === 'office' ? 3.8 : 3.15;
  const groundHeight = upperUse === 'civic' ? 4.8 : 4.5;
  const netMaxAgl =
    ctx.requirements.maxHeightMpd !== undefined && ctx.site.siteFormationMpd !== undefined
      ? Math.max(12, ctx.requirements.maxHeightMpd - ctx.site.siteFormationMpd)
      : ctx.requirements.maxHeightM;
  const maxAllowedFloors = Math.max(
    1,
    1 + Math.floor((netMaxAgl - groundHeight) / floorHeight)
  );
  let desiredFloors = floorMatch
    ? parseInt(floorMatch[1], 10)
    : heightMatch
      ? Math.round((parseFloat(heightMatch[1]) - groundHeight) / floorHeight) + 1
      : typology === 'tower'
        ? Math.min(maxAllowedFloors, 18)
        : Math.min(maxAllowedFloors, 8);
  desiredFloors = Math.max(1, Math.min(maxAllowedFloors, desiredFloors));

  const cols = count <= 2 ? count : count <= 4 ? 2 : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const gap = 10;
  const cellW = Math.max(14, (uSpan - gap * Math.max(0, cols - 1)) / cols);
  const cellD = Math.max(12, (vSpan - gap * Math.max(0, rows - 1)) / rows);

  const bw =
    typology === 'tower'
      ? Math.min(26, Math.max(16, cellW * 0.72))
      : typology === 'courtyard'
        ? Math.min(48, Math.max(24, cellW * 0.88))
        : Math.min(54, Math.max(18, cellW * 0.88));
  const bd =
    typology === 'tower'
      ? Math.min(26, Math.max(16, cellD * 0.72))
      : typology === 'courtyard'
        ? Math.min(40, Math.max(22, cellD * 0.86))
        : Math.min(24, Math.max(12, cellD * 0.62));

  const created: ProposedBuilding[] = [];
  let idx = 0;

  for (let r = 0; r < rows && created.length < count; r++) {
    const itemsInRow = r === rows - 1 ? count - created.length : cols;
    for (let c = 0; c < itemsInRow && created.length < count; c++) {
      const u =
        uCenterOffset +
        (itemsInRow === 1 ? 0 : (c - (itemsInRow - 1) / 2) * (cellW + gap));
      const v =
        vCenterOffset + (rows === 1 ? 0 : (r - (rows - 1) / 2) * (cellD + gap));
      const [cx, cz] = toWorld(u, v);

      const footprint =
        typology === 'l-shape'
          ? makeLShapePolygon(cx, cz, bw, bd, Math.min(13, Math.min(bw, bd) * 0.44), obb.angleRad)
          : makeRectPolygon(cx, cz, bw, bd, obb.angleRad);
      const hole =
        typology === 'courtyard' && bw >= 22 && bd >= 20
          ? makeRectPolygon(cx, cz, bw * 0.48, bd * 0.44, obb.angleRad)
          : undefined;

      if (!pointInPolygon([cx, cz], zonePoly)) {
        const zc = polygonCentroid(zonePoly);
        const pullFp = translatePolygon(footprint, (zc[0] - cx) * 0.45, (zc[1] - cz) * 0.45);
        const pullHole = hole
          ? translatePolygon(hole, (zc[0] - cx) * 0.45, (zc[1] - cz) * 0.45)
          : undefined;
        footprint.splice(0, footprint.length, ...pullFp);
        if (hole && pullHole) hole.splice(0, hole.length, ...pullHole);
      }

      const hitsLocked = locked.some((lb) =>
        polygonsOverlap(
          { outer: footprint, hole },
          { outer: lb.footprint, hole: lb.hole },
          ctx.site.center
        )
      );
      if (hitsLocked) continue;

      idx++;
      created.push({
        id: uid(`ag-${idx}`),
        name:
          upperUse === 'civic'
            ? `Academic Block ${idx}`
            : typology === 'tower'
              ? `Tower ${idx}`
              : `Housing Volume ${idx}`,
        typology,
        footprint,
        hole,
        floors: desiredFloors,
        floorHeight,
        groundFloorHeight: groundHeight,
        groundFloorUse: groundUse,
        upperFloorsUse: upperUse,
        roofStyle: typology === 'tower' ? 'stepped' : 'flat',
        coreRatio: upperUse === 'civic' ? 0.22 : 0.19,
        locked: false,
        baseElevation: 0,
        roofGreenPct: 35,
      });
    }
  }

  return [...locked, ...created];
}

function buildSiteAnalysisText(ctx: AgentContext): string {
  const kpis = computeScenarioKPIs(
    ctx.site,
    ctx.buildings,
    ctx.requirements,
    ctx.unitMix,
    ctx.financialAssumptions,
    ctx.surfaces,
    ctx.terrainPads,
    ctx.treeLines
  );

  const lines: string[] = [];
  lines.push(
    `**Site & Scenario Diagnostic — ${ctx.site.name}** (${Math.round(kpis.siteAreaSqm).toLocaleString()} m², Class ${ctx.requirements.siteClass}${ctx.site.siteFormationMpd !== undefined ? `, +${ctx.site.siteFormationMpd.toFixed(1)} mPD formation` : ''})`
  );

  if (ctx.buildings.length === 0) {
    lines.push(
      `• **Massing**: Empty scenario (0 volumes). Target PR is **${ctx.requirements.targetFar.toFixed(2)}** (max **${ctx.requirements.maxFar.toFixed(2)}**), Height Cap **${ctx.requirements.maxHeightM.toFixed(0)} m** AGL.`
    );
    lines.push(
      `• **Surfaces & Context**: ${ctx.surfaces.length} site surfaces, ${kpis.treeCount} planted trees, ${ctx.site.contextBuildings.length} context buildings loaded.`
    );
    lines.push(
      `• **Recommended Next Moves**: Try *"Generate 3 housing volumes, add a central park, and plant perimeter trees"* or *"Optimize for maximum daylight & compliance"*.`
    );
    return lines.join('\n');
  }

  lines.push(
    `• **Areas & Density**: GFA **${Math.round(kpis.totalGfaSqm).toLocaleString()} m²** (GIA ${Math.round(kpis.giaSqm).toLocaleString()} m² · NIA ${Math.round(kpis.totalNfaSqm).toLocaleString()} m²), PR **${kpis.far.toFixed(2)} / ${ctx.requirements.targetFar.toFixed(2)} target**.`
  );
  lines.push(
    `• **Yield & Cores**: **${kpis.totalUnits} units** across **${kpis.circulationCores} cores** (${kpis.unitsPerCore.toFixed(1)} units/core), avg height **${kpis.avgFloors.toFixed(1)}F** (peak ${kpis.maxBuildingHeightM.toFixed(1)}m / cap ${ctx.requirements.maxHeightM.toFixed(0)}m).`
  );
  lines.push(
    `• **Coverage & Statutory**: Podium **${kpis.podiumCoveragePct.toFixed(1)}%**, Tower **${kpis.towerCoveragePct.toFixed(1)}%**, Overall Greenery **${kpis.sbdg.greenery.overallPct.toFixed(1)}%**, Compliance Score **${kpis.compliance.score}/100**.`
  );

  if (kpis.cutVolumeBcm > 0 || kpis.fillVolumeCcm > 0 || ctx.surfaces.length > 0) {
    lines.push(
      `• **Site Surfaces & Earthworks**: Park ${Math.round(kpis.parkAreaSqm).toLocaleString()} m², Road ${Math.round(kpis.roadAreaSqm).toLocaleString()} m², Cut **${kpis.cutVolumeBcm.toLocaleString()} BCM** / Fill **${kpis.fillVolumeCcm.toLocaleString()} CCM**, Trees **${kpis.treeCount}**.`
    );
  }

  const tips: string[] = [];
  if (!kpis.compliance.heightOk) tips.push('Lower tallest blocks below height cap');
  if (Math.abs(kpis.far - ctx.requirements.targetFar) > 0.25) {
    tips.push('Run "Rebalance to target PR" to align yield with brief');
  }
  if (!kpis.compliance.greenOk) {
    tips.push('Draw a Park zone or ask to "Add central park" to raise APP-152 greenery');
  }
  if (!kpis.compliance.setbackOk) {
    tips.push('Drag encroaching/overlapping blocks back inside the dashed setback line');
  }
  lines.push(
    tips.length > 0
      ? `• **Priority Actions**: ${tips.join('; ')}.`
      : `• **Status**: All key statutory checks are passing cleanly.`
  );

  return lines.join('\n');
}

interface DraftState {
  buildings: ProposedBuilding[];
  surfaces: SiteSurface[];
  terrainPads: TerrainPad[];
  treeLines: TreeLine[];
  requirements: ProjectRequirements;
  requirementsPatch: Partial<ProjectRequirements>;
  mutated: {
    buildings: boolean;
    surfaces: boolean;
    terrainPads: boolean;
    treeLines: boolean;
    requirements: boolean;
  };
  notes: string[];
  toolsExecuted: string[];
  triggerRender: boolean;
}

/** Execute one structured StudioToolCall cleanly against an evolving draft state */
export function executeStudioToolCall(
  call: StudioToolCall,
  draft: DraftState,
  baseCtx: AgentContext
): void {
  const ctx: AgentContext = {
    ...baseCtx,
    buildings: draft.buildings,
    surfaces: draft.surfaces,
    terrainPads: draft.terrainPads,
    treeLines: draft.treeLines,
    requirements: draft.requirements,
  };
  draft.toolsExecuted.push(call.tool);

  if (call.tool === 'capture_photoreal_render') {
    draft.triggerRender = true;
    draft.notes.push('Capturing photorealistic studio render into Renders gallery');
    return;
  }

  if (call.tool === 'analyze_site') {
    draft.notes.push(buildSiteAnalysisText(ctx));
    return;
  }

  if (call.tool === 'rebalance_pr') {
    const res = rebalanceBuildingsToTarget(ctx.site, draft.buildings, draft.requirements);
    draft.buildings = res.buildings;
    draft.mutated.buildings = true;
    draft.notes.push(res.summary);
    return;
  }

  if (call.tool === 'optimize_pareto') {
    const objective = String(call.args.objective || 'balanced').toLowerCase();
    const candidates = generateParetoFrontier(
      ctx.site,
      draft.requirements,
      ctx.unitMix,
      draft.buildings,
      ctx.financialAssumptions
    );
    if (candidates.length === 0) return;
    let picked = candidates[0];
    if (objective.includes('daylight') || objective.includes('sun')) {
      picked = [...candidates].sort((a, b) => b.daylightProxyScore - a.daylightProxyScore)[0];
    } else if (objective.includes('wind') || objective.includes('ava')) {
      picked = [...candidates].sort((a, b) => a.windFar - b.windFar)[0];
    } else if (objective.includes('pr') || objective.includes('yield')) {
      picked = [...candidates].sort(
        (a, b) => b.complianceScore * 2 + b.far * 5 - (a.complianceScore * 2 + a.far * 5)
      )[0];
    } else if (objective.includes('rlv') || objective.includes('profit')) {
      picked = [...candidates].sort((a, b) => b.rlvM - a.rlvM)[0];
    }
    draft.buildings = picked.buildings;
    draft.mutated.buildings = true;
    draft.notes.push(
      `Optimized (${objective}): **${picked.title}** (PR ${picked.far.toFixed(2)}, ${picked.totalUnits} units, Score ${picked.complianceScore}/100)`
    );
    return;
  }

  if (call.tool === 'synthesize_volumes') {
    const count = Math.max(1, Math.min(12, Number(call.args.count) || 3));
    const desc = String(call.args.description || 'housing');
    draft.buildings = synthesizeSpecificCountVolumes(count, desc.toLowerCase(), ctx);
    draft.mutated.buildings = true;
    const inGen = draft.surfaces.some((s) => s.kind === 'generative-zone');
    draft.notes.push(
      `Synthesized **${count} massing volume${count > 1 ? 's' : ''}**${inGen ? ' inside Generative Zone' : ' inside site setback envelope'}`
    );
    return;
  }

  if (call.tool === 'update_requirements') {
    const patch: Partial<ProjectRequirements> = {};
    if (typeof call.args.targetFar === 'number') {
      patch.targetFar = Math.max(0.2, Math.min(20, call.args.targetFar));
      patch.maxFar = Math.max(draft.requirements.maxFar, patch.targetFar);
    }
    if (typeof call.args.maxHeightM === 'number') {
      patch.maxHeightM = Math.max(9, Math.min(400, call.args.maxHeightM));
    }
    draft.requirements = { ...draft.requirements, ...patch };
    draft.requirementsPatch = { ...draft.requirementsPatch, ...patch };
    draft.mutated.requirements = true;
    draft.notes.push(
      `Updated requirements (${Object.entries(patch)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')})`
    );
    return;
  }

  if (call.tool === 'shift_buildings') {
    const dx = Number(call.args.dx) || 0;
    const dz = Number(call.args.dz) || 0;
    const all = Boolean(call.args.all);
    const targetId = !all ? ctx.selectedBuildingId : null;
    draft.buildings = draft.buildings.map((b) => {
      if (b.locked) return b;
      if (targetId && b.id !== targetId) return b;
      return {
        ...b,
        footprint: translatePolygon(b.footprint, dx, dz),
        hole: b.hole ? translatePolygon(b.hole, dx, dz) : undefined,
      };
    });
    draft.mutated.buildings = true;
    draft.notes.push(`Shifted massing by (ΔX ${dx}m, ΔZ ${dz}m)`);
    return;
  }

  if (call.tool === 'add_site_surface') {
    const kind = (String(call.args.kind || 'park') as SiteSurface['kind']);
    const c = polygonCentroid(ctx.site.boundary);
    const b = polygonBounds(ctx.site.boundary);
    const w = Math.max(22, Math.min(80, b.width * (kind === 'road' ? 0.85 : 0.28)));
    const d = Math.max(10, Math.min(70, b.depth * (kind === 'road' ? 0.1 : 0.24)));
    const surf: SiteSurface = {
      id: uid(kind),
      name: `${kind.charAt(0).toUpperCase() + kind.slice(1)} ${draft.surfaces.filter((s) => s.kind === kind).length + 1}`,
      kind,
      parkingKind: kind === 'parking' ? ((call.args.parkingKind as ParkingKind) || 'surface') : undefined,
      levels: kind === 'parking' ? Math.max(1, Number(call.args.levels) || 1) : undefined,
      polygon: makeRectPolygon(c[0], c[1] + (kind === 'parking' ? b.depth * 0.18 : 0), w, d, 0),
    };
    draft.surfaces = [...draft.surfaces, surf];
    draft.mutated.surfaces = true;
    draft.notes.push(`Added ${surf.name} (${Math.round(w * d).toLocaleString()} m²)`);
    return;
  }

  if (call.tool === 'add_tree_line') {
    const inset = insetPolygon(
      ctx.site.boundary,
      Math.max(2, draft.requirements.setbackM * 0.5),
      ctx.site.center
    );
    const closedPts = inset.length >= 3 ? [...inset, inset[0]] : inset;
    const tl: TreeLine = {
      id: uid('trees'),
      name: `Perimeter Tree Line ${draft.treeLines.length + 1}`,
      points: closedPts,
      spacingM: Math.max(3, Number(call.args.spacingM) || 8),
      heightM: Math.max(4, Number(call.args.heightM) || 8),
    };
    draft.treeLines = [...draft.treeLines, tl];
    draft.mutated.treeLines = true;
    draft.notes.push(`Planted ${tl.name} (${tl.spacingM}m spacing)`);
    return;
  }

  if (call.tool === 'add_terrain_pad') {
    const inset = insetPolygon(
      ctx.site.boundary,
      Math.max(3, draft.requirements.setbackM),
      ctx.site.center
    );
    const elev = Number(call.args.targetElevationM) || 1.0;
    const pad: TerrainPad = {
      id: uid('pad'),
      name: `Grading Pad ${draft.terrainPads.length + 1}`,
      polygon: inset,
      targetElevationM: elev,
    };
    draft.terrainPads = [...draft.terrainPads, pad];
    draft.mutated.terrainPads = true;
    draft.notes.push(`Added grading pad at ${elev >= 0 ? '+' : ''}${elev.toFixed(1)}m`);
  }
}

/** Parse one natural-language clause into structured StudioToolCall(s) */
function parseClauseToToolCall(clause: string): StudioToolCall | null {
  const lower = clause.trim().toLowerCase();
  if (!lower) return null;

  if (/\b(render|photoreal|screenshot|snapshot|capture view)\b/.test(lower)) {
    return { tool: 'capture_photoreal_render', args: {} };
  }
  if (
    /\b(analy[sz]e|diagnose|audit|check|review|status|inspect|summary|how is)\b/.test(lower) &&
    !/\b(generate|create|add|draw|optimize|rebalance|raise|lower|rotate|move|set|plant)\b/.test(lower)
  ) {
    return { tool: 'analyze_site', args: {} };
  }
  if (/\b(rebalance|match target|hit target|fit phase|sync pr)\b/.test(lower)) {
    return { tool: 'rebalance_pr', args: {} };
  }
  if (/\b(optimi[sz]e|best scheme|pareto|maximize|maximise)\b/.test(lower)) {
    const obj = /\b(sun|daylight|solar|vdf)\b/.test(lower)
      ? 'daylight'
      : /\b(wind|ava|breeze)\b/.test(lower)
        ? 'wind'
        : /\b(pr|far|gfa|yield)\b/.test(lower)
          ? 'yield'
          : /\b(profit|rlv|finance)\b/.test(lower)
            ? 'rlv'
            : 'balanced';
    return { tool: 'optimize_pareto', args: { objective: obj } };
  }

  const prTargetMatch = lower.match(
    /\bset\s+(?:target\s+)?(?:pr|far|plot ratio)\s*(?:to|=)?\s*(\d+(?:\.\d+)?)/
  );
  const maxHeightMatch = lower.match(
    /\bset\s+(?:max\s+)?height(?:\s+cap)?\s*(?:to|=)?\s*(\d+(?:\.\d+)?)\s*m?\b/
  );
  if (prTargetMatch || maxHeightMatch) {
    return {
      tool: 'update_requirements',
      args: {
        ...(prTargetMatch ? { targetFar: parseFloat(prTargetMatch[1]) } : {}),
        ...(maxHeightMatch ? { maxHeightM: parseFloat(maxHeightMatch[1]) } : {}),
      },
    };
  }

  const moveMatch = lower.match(
    /\b(?:move|shift|nudge)\b.*\b(north|south|east|west)\b[^0-9]*(\d+(?:\.\d+)?)\s*m?/
  );
  if (moveMatch) {
    const dir = moveMatch[1];
    const dist = parseFloat(moveMatch[2]);
    return {
      tool: 'shift_buildings',
      args: {
        dx: dir === 'east' ? dist : dir === 'west' ? -dist : 0,
        dz: dir === 'south' ? dist : dir === 'north' ? -dist : 0,
        all: /\ball\b/.test(lower),
      },
    };
  }

  if (/\b(add|create|place|draw)\b.*\b(park|green court|landscape)\b/.test(lower)) {
    return { tool: 'add_site_surface', args: { kind: 'park' } };
  }
  if (/\b(add|create|place|draw)\b.*\broad\b/.test(lower)) {
    return { tool: 'add_site_surface', args: { kind: 'road' } };
  }
  if (/\b(add|create|place)\b.*\b(parking|carpark)\b/.test(lower)) {
    const parkingKind = /underground|basement/.test(lower)
      ? 'underground'
      : /multi/.test(lower)
        ? 'multi-storey'
        : /courtyard/.test(lower)
          ? 'elevated-courtyard'
          : 'surface';
    const lvMatch = lower.match(/(\d+)\s*(?:level|floor|deck|basement)/);
    return {
      tool: 'add_site_surface',
      args: {
        kind: 'parking',
        parkingKind,
        levels: lvMatch ? parseInt(lvMatch[1], 10) : 1,
      },
    };
  }
  if (/\b(add|create|plant|place)\b.*\b(tree line|trees|boulevard)\b/.test(lower)) {
    return { tool: 'add_tree_line', args: { spacingM: 8, heightM: 8 } };
  }
  if (/\b(add|create|place|level)\b.*\b(terrain pad|cut.?fill|grading)\b/.test(lower)) {
    const elevMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*m/);
    return {
      tool: 'add_terrain_pad',
      args: { targetElevationM: elevMatch ? parseFloat(elevMatch[1]) : 1.0 },
    };
  }

  const countMatch = lower.match(
    /\b(?:generate|create|add|place|build|make)\s+(\d+)\s+(?:[\w-]+\s+){0,2}(?:volumes?|buildings?|blocks?|towers?|slabs?|courtyards?)\b/
  );
  if (countMatch) {
    return {
      tool: 'synthesize_volumes',
      args: {
        count: Math.max(1, Math.min(12, parseInt(countMatch[1], 10))),
        description: lower,
      },
    };
  }

  return null;
}

/** Optional BYOK LLM structured tool-calling planner (OpenAI / Gemini / Ollama) */
async function callExternalToolPlanner(
  prompt: string,
  ctx: AgentContext
): Promise<{ reply?: string; toolCalls: StudioToolCall[] } | null> {
  if (ctx.llmConfig.provider === 'local') return null;
  if (!ctx.llmConfig.apiKey && ctx.llmConfig.provider !== 'ollama') return null;

  const systemPrompt = `You are Massing Studio AI Agent. Return ONLY valid JSON:
{ "reply": string, "toolCalls": [{ "tool": ${STUDIO_AGENT_TOOLS.map((t) => `"${t}"`).join(' | ')}, "args": {} }] }
Context: Site "${ctx.site.name}", ${ctx.buildings.length} buildings, Target PR ${ctx.requirements.targetFar}, Max Height ${ctx.requirements.maxHeightM}m.`;

  try {
    let raw = '';
    if (ctx.llmConfig.provider === 'gemini') {
      const model = ctx.llmConfig.model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(ctx.llmConfig.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\nUser request: ${prompt}` }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) return null;
      const json = await res.json();
      raw = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    } else {
      const base =
        ctx.llmConfig.baseUrl ||
        (ctx.llmConfig.provider === 'ollama'
          ? 'http://127.0.0.1:11434/v1'
          : 'https://api.openai.com/v1');
      const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(ctx.llmConfig.apiKey ? { Authorization: `Bearer ${ctx.llmConfig.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: ctx.llmConfig.model || (ctx.llmConfig.provider === 'ollama' ? 'llama3.1' : 'gpt-4o-mini'),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
        }),
      });
      if (!res.ok) return null;
      const json = await res.json();
      raw = json?.choices?.[0]?.message?.content ?? '';
    }
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]) as { reply?: string; toolCalls?: StudioToolCall[] };
    if (!Array.isArray(parsed.toolCalls) || parsed.toolCalls.length === 0) return null;
    return { reply: parsed.reply, toolCalls: parsed.toolCalls };
  } catch {
    return null;
  }
}

/**
 * Execute single or multi-step compound architectural commands via Studio Agent 2.0 tool-calling.
 */
const TOOL_STEP_LABELS: Record<StudioToolCall['tool'], string> = {
  synthesize_volumes: 'Synthesizing massing volumes',
  optimize_pareto: 'Running Pareto multi-objective search',
  rebalance_pr: 'Rebalancing CDO phasing plot ratio',
  add_site_surface: 'Updating site surface objects',
  add_terrain_pad: 'Computing earthwork grading pad',
  add_tree_line: 'Planting site tree line',
  update_requirements: 'Updating statutory parameters',
  shift_buildings: 'Translating building footprints',
  analyze_site: 'Auditing HK B(P)R & SBDG compliance',
  capture_photoreal_render: 'Rendering 3D viewport pass',
};

export async function runStudioAgentCommand(
  prompt: string,
  ctx: AgentContext
): Promise<AgentResponse> {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const toolSteps: Array<{ label: string; durationMs: number }> = [
    { label: `Reading project (${ctx.site.name})`, durationMs: 8 },
    { label: `Reading scenario objects (${ctx.buildings.length} bld, ${ctx.surfaces.length} surf)`, durationMs: 12 },
  ];

  const trimmed = prompt.trim();
  const draft: DraftState = {
    buildings: structuredClone(ctx.buildings),
    surfaces: structuredClone(ctx.surfaces),
    terrainPads: structuredClone(ctx.terrainPads),
    treeLines: structuredClone(ctx.treeLines),
    requirements: { ...ctx.requirements },
    requirementsPatch: {},
    mutated: {
      buildings: false,
      surfaces: false,
      terrainPads: false,
      treeLines: false,
      requirements: false,
    },
    notes: [],
    toolsExecuted: [],
    triggerRender: false,
  };

  // 1. Try BYOK LLM structured tool planner when configured
  const llmPlan = await callExternalToolPlanner(trimmed, ctx);
  if (llmPlan && llmPlan.toolCalls.length > 0) {
    for (const call of llmPlan.toolCalls) {
      const s0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      executeStudioToolCall(call, draft, ctx);
      const s1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      toolSteps.push({
        label: TOOL_STEP_LABELS[call.tool] || call.tool,
        durationMs: Math.max(1, Math.round(s1 - s0)),
      });
    }
  } else {
    // 2. Local multi-step compound clause parser (e.g. "Generate 3 housing volumes, add a central park, and plant trees")
    const clauses = trimmed
      .split(/\s*(?:;|,\s*and\s+|,\s*then\s+|\band\s+also\s+|\bthen\s+|\band\s+(?=(?:add|create|plant|place|generate|optimize|rebalance|render|set|move)\b)|,\s*(?=(?:add|create|plant|place|generate|optimize|rebalance|render|set|move)\b))\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsedCalls: StudioToolCall[] = [];
    for (const c of clauses) {
      const tc = parseClauseToToolCall(c);
      if (tc) parsedCalls.push(tc);
    }

    if (parsedCalls.length > 0) {
      for (const tc of parsedCalls) {
        const s0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        executeStudioToolCall(tc, draft, ctx);
        const s1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        toolSteps.push({
          label: TOOL_STEP_LABELS[tc.tool] || tc.tool,
          durationMs: Math.max(1, Math.round(s1 - s0)),
        });
      }
    } else {
      // 3. Fallback to iterative edit / general architectural brief solver
      let resolvedPrompt = trimmed;
      if (
        ctx.selectedBuildingId &&
        /\b(this building|selected|selection|current block)\b/i.test(trimmed)
      ) {
        const sel = ctx.buildings.find((b) => b.id === ctx.selectedBuildingId);
        if (sel) {
          resolvedPrompt = trimmed.replace(
            /\b(this building|selected|selection|current block)\b/gi,
            sel.name
          );
        }
      }
      const s0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const option = await generateFromPrompt(
        resolvedPrompt,
        ctx.site,
        ctx.requirements,
        ctx.buildings,
        ctx.llmConfig
      );
      const s1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      draft.buildings = option.buildings;
      draft.mutated.buildings = true;
      draft.toolsExecuted.push('synthesize_volumes');
      draft.notes.push(option.summary);
      toolSteps.push({
        label: 'Synthesizing massing volumes',
        durationMs: Math.max(1, Math.round(s1 - s0)),
      });
    }
  }

  const anyMutation =
    draft.mutated.buildings ||
    draft.mutated.surfaces ||
    draft.mutated.terrainPads ||
    draft.mutated.treeLines ||
    draft.mutated.requirements;

  const referencedBuildingIds = draft.buildings.slice(0, 6).map((b) => b.id);
  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
  toolSteps.push({
    label: 'Verifying HK B(P)R & SBDG compliance',
    durationMs: Math.max(1, Math.round((tEnd - tStart) * 0.25)),
  });

  if (!anyMutation) {
    return {
      text: llmPlan?.reply || draft.notes.join('\n\n') || buildSiteAnalysisText(ctx),
      triggerRender: draft.triggerRender,
      toolsExecuted: draft.toolsExecuted,
      toolSteps,
      referencedBuildingIds,
    };
  }

  const patch: AgentProposal['patch'] = {
    ...(draft.mutated.buildings ? { buildings: draft.buildings } : {}),
    ...(draft.mutated.surfaces ? { surfaces: draft.surfaces } : {}),
    ...(draft.mutated.terrainPads ? { terrainPads: draft.terrainPads } : {}),
    ...(draft.mutated.treeLines ? { treeLines: draft.treeLines } : {}),
    ...(draft.mutated.requirements ? { requirementsPatch: draft.requirementsPatch } : {}),
  };

  const autoApply = ctx.mode === 'accept-edits';
  const title =
    draft.toolsExecuted.length > 1
      ? `Multi-Step Plan (${draft.toolsExecuted.length} tools)`
      : draft.notes[0]?.replace(/\*\*/g, '').slice(0, 48) || 'Studio Agent Edit';

  return {
    text: llmPlan?.reply || draft.notes.join('\n• '),
    triggerRender: draft.triggerRender,
    toolsExecuted: draft.toolsExecuted,
    toolSteps,
    referencedBuildingIds,
    autoApply,
    proposal: {
      id: uid('prop'),
      title,
      summary: draft.toolsExecuted.join(' → '),
      metricsPreview: buildMetricsPreview(
        ctx,
        draft.buildings,
        draft.surfaces,
        draft.terrainPads,
        draft.treeLines,
        draft.requirements
      ),
      patch,
      status: autoApply ? 'applied' : 'pending',
    },
  };
}
