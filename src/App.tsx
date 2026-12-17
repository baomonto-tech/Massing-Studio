import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { AgentSidebar } from './components/AgentSidebar';
import { BottomDock } from './components/BottomDock';
import { Viewport3D } from './components/Viewport3D';
import { RightInspector } from './components/RightInspector';
import { SiteFinderModal } from './components/SiteFinderModal';
import { CompareModal } from './components/CompareModal';
import { ExportModal } from './components/ExportModal';
import { SettingsModal } from './components/SettingsModal';
import { ShareModal } from './components/ShareModal';
import { ProjectsModal } from './components/ProjectsModal';
import { ImportModelModal } from './components/ImportModelModal';
import { useStudioStore } from './store/useStudioStore';
import type { Scenario, SiteDefinition } from './types/studio';

export const App: React.FC = () => {
  const toastMessage = useStudioStore((s) => s.toastMessage);
  const agentDock = useStudioStore((s) => s.agentDock);
  const activeModal = useStudioStore((s) => s.activeModal);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

  // Auto-load shared project from companion server when URL has ?project=<id>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const projId = params.get('project');
    if (!projId) return;
    fetch(`/api/projects/${encodeURIComponent(projId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { site?: SiteDefinition; scenarios?: Scenario[] } | null) => {
        if (data?.site && Array.isArray(data.scenarios) && data.scenarios.length > 0) {
          useStudioStore.getState().importProjectJSON(data.site, data.scenarios);
        }
      })
      .catch(() => {
        // Standalone offline mode — ignore
      });
  }, []);

  // Global keyboard shortcuts for architectural studio workflow
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const st = useStudioStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        st.copySelectedBuildings();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        st.pasteClipboardBuildings();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        st.selectAllBuildings();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        st.setActiveModal(st.activeModal === 'shortcuts' ? null : 'shortcuts');
        return;
      }
      if (k === 'q') st.setAgentOpen(!st.agentOpen);
      else if (k === 'escape') {
        if (st.toolMode !== 'select') st.setToolMode('select');
        else st.selectBuilding(null);
      } else if (k === 'v') st.setToolMode('select');
      else if (k === 'o') st.setToolMode('rotate');
      else if (k === 'b') st.setToolMode('draw-detailed-building');
      else if (k === 'e') st.setToolMode('edit-vertices');
      else if (k === 'm') st.setToolMode('measure');
      else if (k === 'x') {
        const nextEnabled = !st.sectionCut.enabled;
        st.updateSectionCut({ enabled: nextEnabled });
        st.showToast(nextEnabled ? '3D Section Cut enabled (X)' : '3D Section Cut disabled');
      } else if (k === 'r' && st.toolMode === 'select') st.setToolMode('draw-rect');
      else if (k === 'p' && st.toolMode === 'select') st.setToolMode('draw-polygon');
      else if (k === 'c') st.setToolMode('place-courtyard');
      else if (k === 's') st.setToolMode('place-slab');
      else if (k === 't') st.setToolMode('place-tower');
      else if (k === 'l' && st.toolMode === 'select') st.setToolMode('place-lshape');
      else if (e.key === 'Enter' && st.toolMode === 'select' && !st.activeModal) {
        st.setToolMode(st.lastDrawingTool);
      } else if (
        (k === 'delete' || k === 'backspace') &&
        st.toolMode === 'select' &&
        st.selectedBuildingIds.length > 0
      ) {
        if (st.selectedBuildingIds.length > 1) st.deleteBuildings(st.selectedBuildingIds);
        else if (st.selectedBuildingId) st.deleteBuilding(st.selectedBuildingId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#f4f5f7] text-slate-900">
      <TopBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {agentDock === 'left' && <AgentSidebar />}
        <main className="relative min-w-0 flex-1">
          <Viewport3D />
          <BottomDock />
        </main>
        {agentDock === 'right' && <AgentSidebar />}
        <RightInspector />
      </div>

      {/* Modals */}
      <SiteFinderModal />
      <CompareModal />
      <ExportModal />
      <SettingsModal />
      <ShareModal />
      <ProjectsModal />
      <ImportModelModal />

      {/* Keyboard Shortcuts Modal (4 Hektar Categories) */}
      {activeModal === 'shortcuts' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4.5 w-4.5 text-emerald-700" />
                <h2 className="text-sm font-bold text-slate-900">Keyboard &amp; Mouse Shortcuts</h2>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-4 p-5 text-xs sm:grid-cols-2">
              {(
                [
                  {
                    group: 'Navigation',
                    items: [
                      ['Left / Right Drag', 'Orbit Camera'],
                      ['Middle / Space+Drag', 'Pan Scene'],
                      ['Scroll / Pinch', 'Zoom Towards Cursor'],
                    ],
                  },
                  {
                    group: 'General',
                    items: [
                      ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
                      ['Ctrl+C / Ctrl+V', 'Copy / Paste Buildings'],
                      ['Ctrl+A / Esc', 'Select All / Deselect'],
                      ['Q / ? / X', 'AI Agent / Shortcuts / Section Cut'],
                    ],
                  },
                  {
                    group: 'Drawing Tools',
                    items: [
                      ['B / P / L', 'Detailed Spine / Switch Polygon / Spine'],
                      ['0–9 + Enter', 'Type Width [m] or Storeys Live'],
                      ['Arrow L / U / R', 'Spine Align Left / Center / Right'],
                      ['Backspace / Esc', 'Undo Draw Point / Cancel Tool'],
                    ],
                  },
                  {
                    group: 'Selection & Editing',
                    items: [
                      ['Alt+Drag Roof/Wall', 'Direct Push-Pull Floors or Wall'],
                      ['V / O / E / M', 'Select / Rotate / Vertices / Measure'],
                      ['Enter (in Select)', 'Reactivate Previous Drawing Tool'],
                      ['Del / Backspace', 'Delete Selected Object(s)'],
                    ],
                  },
                ] as const
              ).map((sec) => (
                <div key={sec.group} className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                  <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                    {sec.group}
                  </div>
                  {sec.items.map(([keyLabel, desc]) => (
                    <div
                      key={keyLabel}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5"
                    >
                      <span className="text-slate-600">{desc}</span>
                      <kbd className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800">
                        {keyLabel}
                      </kbd>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="pointer-events-none fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

export default App;
