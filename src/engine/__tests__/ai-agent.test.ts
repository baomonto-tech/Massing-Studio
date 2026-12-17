import { describe, expect, it } from 'vitest';
import { runStudioAgentCommand } from '../aiAgent';
import { buildSiteFromPreset, DEFAULT_UNIT_MIX, SITE_PRESETS } from '../presets';
import { makeRectPolygon } from '../geo';
import type { SiteSurface } from '../../types/studio';

describe('Studio AI Agent Synthesizer & Approval Modes', () => {
  const kaiTak = SITE_PRESETS[0];
  const site = buildSiteFromPreset(kaiTak);

  const baseCtx = {
    site,
    buildings: kaiTak.starterBuildings,
    surfaces: [] as SiteSurface[],
    terrainPads: [],
    treeLines: [],
    requirements: kaiTak.defaultRequirements,
    unitMix: DEFAULT_UNIT_MIX,
    financialAssumptions: kaiTak.defaultFinance,
    selectedBuildingId: kaiTak.starterBuildings[0].id,
    llmConfig: { provider: 'local' as const, apiKey: '', baseUrl: '', model: '' },
    mode: 'ask-approval' as const,
  };

  it('synthesizes N requested housing volumes inside a generative zone & respects Read-only vs Accept edits', async () => {
    const genZone: SiteSurface = {
      id: 'gz-1',
      name: 'South Parcel Zone',
      kind: 'generative-zone',
      polygon: makeRectPolygon(0, 10, 80, 60),
    };

    const resAsk = await runStudioAgentCommand('Generate 3 housing volumes on my site', {
      ...baseCtx,
      buildings: [],
      surfaces: [genZone],
      mode: 'ask-approval',
    });

    expect(resAsk.proposal).toBeDefined();
    expect(resAsk.proposal?.patch.buildings).toHaveLength(3);
    expect(resAsk.proposal?.status).toBe('pending');
    expect(resAsk.autoApply).toBe(false);

    const resAuto = await runStudioAgentCommand('Generate 4 towers', {
      ...baseCtx,
      buildings: [],
      mode: 'accept-edits',
    });

    expect(resAuto.proposal?.patch.buildings).toHaveLength(4);
    expect(resAuto.proposal?.status).toBe('applied');
    expect(resAuto.autoApply).toBe(true);
  });

  it('produces read-only site diagnostic, Pareto optimization, surface creation, and render triggers', async () => {
    const diag = await runStudioAgentCommand('Analyze my site', {
      ...baseCtx,
      mode: 'read-only',
    });
    expect(diag.proposal).toBeUndefined();
    expect(diag.text).toContain('Areas & Density');

    const parkRes = await runStudioAgentCommand('Add a central park', baseCtx);
    expect(parkRes.proposal?.patch.surfaces?.some((s) => s.kind === 'park')).toBe(true);

    const optRes = await runStudioAgentCommand('Optimize for maximum daylight & compliance', baseCtx);
    expect(optRes.proposal?.patch.buildings?.length).toBeGreaterThan(0);

    const rndRes = await runStudioAgentCommand('Render my scenario', baseCtx);
    expect(rndRes.triggerRender).toBe(true);
  });
});
