import React, { useMemo } from 'react';
import {
  BarChart3,
  Camera,
  Home,
  Layers,
  Sliders,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { computeScenarioKPIs } from '../engine/kpi';
import { KpiMlpTab } from './inspector/KpiMlpTab';
import { PropertiesTab } from './inspector/PropertiesTab';
import { ObjectsLayersTab } from './inspector/ObjectsLayersTab';
import { ClientBriefTab, FinanceTab, UnitsTab } from './inspector/UnitsFinanceTabs';
import { GenerateParetoTab } from './inspector/GenerateParetoTab';
import { EnvironmentTab } from './inspector/EnvironmentTab';
import { RendersTab } from './inspector/RendersTab';

export const RightInspector: React.FC = () => {
  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);
  const inspectorTab = useStudioStore((s) => s.inspectorTab);
  const programSubTab = useStudioStore((s) => s.programSubTab);
  const setInspectorTab = useStudioStore((s) => s.setInspectorTab);
  const setProgramSubTab = useStudioStore((s) => s.setProgramSubTab);

  const scenario = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];

  const kpis = useMemo(
    () =>
      computeScenarioKPIs(
        site,
        scenario.buildings,
        scenario.requirements,
        scenario.unitMix,
        scenario.financialAssumptions,
        scenario.surfaces ?? [],
        scenario.terrainPads ?? [],
        scenario.treeLines ?? []
      ),
    [
      site,
      scenario.buildings,
      scenario.requirements,
      scenario.unitMix,
      scenario.financialAssumptions,
      scenario.surfaces,
      scenario.terrainPads,
      scenario.treeLines,
    ]
  );

  const tabs: Array<{ id: typeof inspectorTab; label: string; icon: React.ReactNode }> = [
    { id: 'kpi', label: 'KPIs', icon: <BarChart3 className="h-3.5 w-3.5" /> },
    { id: 'properties', label: 'Edit', icon: <Sliders className="h-3.5 w-3.5" /> },
    { id: 'layers', label: 'Layers', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'program', label: 'Program', icon: <Home className="h-3.5 w-3.5" /> },
    { id: 'pareto', label: 'Pareto', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: 'environment', label: 'Sun/Wind', icon: <Sun className="h-3.5 w-3.5" /> },
    { id: 'renders', label: 'Renders', icon: <Camera className="h-3.5 w-3.5" /> },
  ];

  return (
    <aside className="flex w-[388px] shrink-0 flex-col border-l border-slate-200 bg-white">
      {/* 7-Tab Strip */}
      <div className="grid grid-cols-7 gap-0.5 border-b border-slate-200 bg-slate-50/80 p-1">
        {tabs.map((t) => {
          const active = inspectorTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setInspectorTab(t.id)}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[10px] font-semibold transition ${
                active
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.icon}
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Modular Tab Body */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {inspectorTab === 'kpi' && <KpiMlpTab scenario={scenario} kpis={kpis} />}
        {inspectorTab === 'properties' && <PropertiesTab scenario={scenario} kpis={kpis} />}
        {inspectorTab === 'layers' && <ObjectsLayersTab scenario={scenario} />}
        {inspectorTab === 'program' && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
              <button
                onClick={() => setProgramSubTab('units')}
                className={`rounded-lg py-1.5 text-[11px] font-semibold transition ${
                  programSubTab === 'units'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Unit Mix
              </button>
              <button
                onClick={() => setProgramSubTab('brief')}
                className={`rounded-lg py-1.5 text-[11px] font-semibold transition ${
                  programSubTab === 'brief'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Client Brief
              </button>
              <button
                onClick={() => setProgramSubTab('finance')}
                className={`rounded-lg py-1.5 text-[11px] font-semibold transition ${
                  programSubTab === 'finance'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Pro-Forma
              </button>
            </div>
            {programSubTab === 'units' && <UnitsTab scenario={scenario} kpis={kpis} />}
            {programSubTab === 'brief' && <ClientBriefTab scenario={scenario} kpis={kpis} />}
            {programSubTab === 'finance' && <FinanceTab scenario={scenario} kpis={kpis} />}
          </div>
        )}
        {inspectorTab === 'pareto' && <GenerateParetoTab scenario={scenario} />}
        {inspectorTab === 'environment' && <EnvironmentTab scenario={scenario} kpis={kpis} />}
        {inspectorTab === 'renders' && <RendersTab scenario={scenario} />}
      </div>
    </aside>
  );
};
