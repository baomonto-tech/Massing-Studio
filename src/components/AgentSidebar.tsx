import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bot,
  Building2,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type { AgentMode } from '../types/studio';

const EXAMPLE_REQUESTS = [
  'Generate 3 housing volumes on my site',
  'Analyze my site',
  'Optimize for maximum daylight & compliance',
  'Add central park',
  'Render my scenario',
];

export const AgentSidebar: React.FC = () => {
  const agentOpen = useStudioStore((s) => s.agentOpen);
  const agentDock = useStudioStore((s) => s.agentDock);
  const agentMode = useStudioStore((s) => s.agentMode);
  const agentMessages = useStudioStore((s) => s.agentMessages);
  const agentBusy = useStudioStore((s) => s.agentBusy);
  const scenarios = useStudioStore((s) => s.scenarios);
  const activeScenarioId = useStudioStore((s) => s.activeScenarioId);

  const setAgentOpen = useStudioStore((s) => s.setAgentOpen);
  const setAgentDock = useStudioStore((s) => s.setAgentDock);
  const setAgentMode = useStudioStore((s) => s.setAgentMode);
  const sendAgentPrompt = useStudioStore((s) => s.sendAgentPrompt);
  const applyAgentProposal = useStudioStore((s) => s.applyAgentProposal);
  const discardAgentProposal = useStudioStore((s) => s.discardAgentProposal);
  const clearAgentChat = useStudioStore((s) => s.clearAgentChat);
  const triggerRenderPack = useStudioStore((s) => s.triggerRenderPack);
  const selectBuilding = useStudioStore((s) => s.selectBuilding);

  const [draft, setDraft] = useState('');
  const [expandedTraceIds, setExpandedTraceIds] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeScenario = scenarios.find((s) => s.id === activeScenarioId) || scenarios[0];
  const renders = activeScenario.renders ?? [];

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [agentMessages.length, agentBusy]);

  if (!agentOpen) return null;

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!draft.trim() || agentBusy) return;
    const text = draft.trim();
    setDraft('');
    void sendAgentPrompt(text);
  };

  return (
    <aside
      className={`flex w-[320px] shrink-0 flex-col bg-white ${
        agentDock === 'left' ? 'border-r border-slate-200' : 'border-l border-slate-200'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-950 text-emerald-300">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <span className="text-xs font-bold text-slate-900">Studio AI Agent</span>
        </div>
        <div className="flex items-center gap-1">
          {agentMessages.length > 0 && (
            <button
              onClick={() => clearAgentChat()}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              title="Clear agent history"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={() => setAgentDock(agentDock === 'left' ? 'right' : 'left')}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title={agentDock === 'left' ? 'Dock to right' : 'Dock to left'}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setAgentOpen(false)}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title="Hide agent (Q)"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body / Transcript */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-3.5">
        {agentMessages.length === 0 ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-bold tracking-tight text-emerald-950">
                What are you trying to achieve?
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Synthesize volumes inside generative zones, diagnose HK compliance, add parks/trees,
                or capture studio views.
              </p>
            </div>

            <button
              onClick={() => triggerRenderPack('studio-gallery')}
              className="flex w-full items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-left transition hover:border-emerald-300 hover:bg-emerald-50"
            >
              <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-200/80 text-emerald-700">
                <Camera className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-900">Render this view</span>
                  <span className="rounded-full bg-emerald-800 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    Local
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
                  Save the active 3D view into your Renders gallery &amp; feasibility report.
                </p>
              </div>
            </button>

            <div>
              <div className="mb-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                Example Requests
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {EXAMPLE_REQUESTS.map((reqText) => (
                  <button
                    key={reqText}
                    onClick={() => void sendAgentPrompt(reqText)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-emerald-800"
                  >
                    <span className="truncate">{reqText}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {agentMessages.map((msg) => {
              const attachedSnap = msg.renderSnapshotId
                ? renders.find((r) => r.id === msg.renderSnapshotId)
                : undefined;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  {msg.role === 'assistant' && msg.toolSteps && msg.toolSteps.length > 0 && (
                    <div className="mb-1 w-full rounded-lg border border-slate-200/80 bg-slate-50/80 px-2.5 py-1 text-[10.5px] text-slate-600">
                      <button
                        onClick={() =>
                          setExpandedTraceIds((prev) =>
                            prev.includes(msg.id)
                              ? prev.filter((id) => id !== msg.id)
                              : [...prev, msg.id]
                          )
                        }
                        className="flex w-full items-center justify-between font-semibold text-slate-700"
                      >
                        <span className="flex items-center gap-1">
                          {expandedTraceIds.includes(msg.id) ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          <span>{msg.toolSteps.length} steps</span>
                        </span>
                        <span className="font-mono-num text-[9.5px] text-slate-400">
                          {(
                            msg.toolSteps.reduce((acc, st) => acc + st.durationMs, 0) / 1000
                          ).toFixed(2)}
                          s
                        </span>
                      </button>
                      {expandedTraceIds.includes(msg.id) && (
                        <div className="mt-1 space-y-0.5 border-t border-slate-200/70 pt-1">
                          {msg.toolSteps.map((st, sIdx) => (
                            <div
                              key={sIdx}
                              className="flex items-center justify-between gap-2 text-[10px] text-slate-500"
                            >
                              <span className="truncate">{st.label}</span>
                              <span className="font-mono-num shrink-0 text-[9px] text-slate-400">
                                {(st.durationMs / 1000).toFixed(2)}s
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    className={`max-w-[94%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-line ${
                      msg.role === 'user'
                        ? 'bg-emerald-900 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    {msg.text}
                  </div>

                  {msg.role === 'assistant' &&
                    msg.referencedBuildingIds &&
                    msg.referencedBuildingIds.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {msg.referencedBuildingIds.map((bid) => {
                          const targetB = activeScenario.buildings.find((b) => b.id === bid);
                          if (!targetB) return null;
                          return (
                            <button
                              key={bid}
                              onClick={() => selectBuilding(bid)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:border-emerald-400 hover:bg-emerald-50"
                            >
                              <Building2 className="h-2.5 w-2.5 text-emerald-700" />
                              <span className="max-w-[110px] truncate">{targetB.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                  {attachedSnap && (
                    <div className="mt-1.5 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                      <img
                        src={attachedSnap.dataUrl}
                        alt={attachedSnap.title}
                        className="h-32 w-full object-cover"
                      />
                      <div className="flex items-center justify-between px-2.5 py-1.5 text-[10px] text-slate-500">
                        <span className="truncate font-semibold text-slate-700">
                          {attachedSnap.title}
                        </span>
                        <span>{attachedSnap.cameraLabel}</span>
                      </div>
                    </div>
                  )}

                  {msg.proposal && (
                    <div className="mt-1.5 w-full rounded-xl border border-emerald-200 bg-white p-2.5 shadow-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">
                            {msg.proposal.title}
                          </div>
                          <div className="text-[11px] text-slate-500">{msg.proposal.summary}</div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                            msg.proposal.status === 'applied'
                              ? 'bg-emerald-100 text-emerald-800'
                              : msg.proposal.status === 'discarded'
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {msg.proposal.status}
                        </span>
                      </div>

                      <div className="mt-2 grid grid-cols-4 gap-1 rounded-lg bg-slate-50 p-1.5 text-center text-[10px]">
                        <div>
                          <div className="text-slate-400">PR</div>
                          <div className="font-mono-num font-bold text-slate-800">
                            {msg.proposal.metricsPreview.far.toFixed(2)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">GFA</div>
                          <div className="font-mono-num font-bold text-slate-800">
                            {(msg.proposal.metricsPreview.gfaSqm / 1000).toFixed(1)}k
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">Units</div>
                          <div className="font-mono-num font-bold text-slate-800">
                            {msg.proposal.metricsPreview.units}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">Score</div>
                          <div className="font-mono-num font-bold text-emerald-700">
                            {msg.proposal.metricsPreview.complianceScore}
                          </div>
                        </div>
                      </div>

                      {msg.proposal.status === 'pending' && agentMode !== 'read-only' && (
                        <div className="mt-2 flex items-center gap-1.5">
                          <button
                            onClick={() => applyAgentProposal(msg.id)}
                            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-700 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                          >
                            <Check className="h-3 w-3" />
                            <span>Apply Change</span>
                          </button>
                          <button
                            onClick={() => discardAgentProposal(msg.id)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                          >
                            Discard
                          </button>
                        </div>
                      )}
                      {msg.proposal.status === 'pending' && agentMode === 'read-only' && (
                        <div className="mt-1.5 text-[10px] text-slate-400 italic">
                          Read-only mode active — switch to &quot;Ask for approval&quot; to apply.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {agentBusy && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                <span>Evaluating massing &amp; statutory checks…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Prompt Composer */}
      <form onSubmit={handleSubmit} className="border-t border-slate-200 p-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2 focus-within:border-emerald-500 focus-within:bg-white">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={2}
            placeholder="Tell Studio Agent what you'd like to do…"
            className="w-full resize-none bg-transparent text-xs text-slate-800 placeholder-slate-400 focus:outline-none"
          />
          <div className="mt-1.5 flex items-center justify-between gap-1.5">
            <select
              aria-label="Agent approval mode"
              value={agentMode}
              onChange={(e) => setAgentMode(e.target.value as AgentMode)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
            >
              <option value="read-only">Read-only</option>
              <option value="ask-approval">Ask for approval</option>
              <option value="accept-edits">Accept edits</option>
            </select>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => triggerRenderPack('studio-gallery')}
                className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                title="Capture view to Renders gallery"
              >
                <Sparkles className="h-3 w-3 text-emerald-600" />
                <span>Render</span>
              </button>
              <button
                type="submit"
                disabled={!draft.trim() || agentBusy}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-800 text-white transition hover:bg-emerald-900 disabled:opacity-40"
                title="Send prompt"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </form>
    </aside>
  );
};
