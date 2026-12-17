import React, { useEffect, useState } from 'react';
import { Check, Cloud, Copy, FolderOpen, Link2, Share2, Trash2, X } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import type { Scenario, SiteDefinition } from '../types/studio';

interface SavedProjectMeta {
  id: string;
  name: string;
  city: string;
  scenarioCount: number;
  updatedAt: number;
}

export const ShareModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const site = useStudioStore((s) => s.site);
  const scenarios = useStudioStore((s) => s.scenarios);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const importProjectJSON = useStudioStore((s) => s.importProjectJSON);
  const showToast = useStudioStore((s) => s.showToast);

  const [serverAvailable, setServerAvailable] = useState<boolean | null>(null);
  const [savedList, setSavedList] = useState<SavedProjectMeta[]>([]);
  const [role, setRole] = useState<'viewer' | 'contributor'>('viewer');
  const [shareUrl, setShareUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (activeModal !== 'share') return;
    let cancelled = false;
    fetch('/api/projects')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('offline'))))
      .then((data: { projects?: SavedProjectMeta[] }) => {
        if (cancelled) return;
        setServerAvailable(true);
        setSavedList(data.projects ?? []);
      })
      .catch(() => {
        if (!cancelled) setServerAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeModal]);

  if (activeModal !== 'share') return null;

  const handleSaveToServer = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site, scenarios }),
      });
      if (!res.ok) throw new Error('Save failed');
      const data = (await res.json()) as { id: string };
      const url = `${window.location.origin}/?project=${encodeURIComponent(data.id)}&role=${role}`;
      setShareUrl(url);
      const listRes = await fetch('/api/projects');
      if (listRes.ok) {
        const listJson = (await listRes.json()) as { projects?: SavedProjectMeta[] };
        setSavedList(listJson.projects ?? []);
      }
      showToast('Saved project to server & generated share link');
    } catch {
      showToast('Companion server not reachable (run on server via npm run start:server)');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadFromServer = async (id: string) => {
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error('Not found');
      const data = (await res.json()) as { site: SiteDefinition; scenarios: Scenario[] };
      importProjectJSON(data.site, data.scenarios);
    } catch {
      showToast('Failed to load project from server');
    }
  };

  const handleDeleteFromServer = async (id: string) => {
    try {
      await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSavedList((prev) => prev.filter((p) => p.id !== id));
    } catch {
      // ignore
    }
  };

  const copyLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('Select and copy the link manually');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Share2 className="h-4.5 w-4.5 text-emerald-700" />
            <h2 className="text-sm font-bold text-slate-900">
              Share Project &amp; Studio Server Sync
            </h2>
          </div>
          <button
            onClick={() => setActiveModal(null)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          <div
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${
              serverAvailable
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            <span className="flex items-center gap-2 font-semibold">
              <Cloud className="h-4 w-4" />
              {serverAvailable === null
                ? 'Checking companion server…'
                : serverAvailable
                  ? 'Studio Server Connected (Multi-Project Storage Active)'
                  : 'Standalone Offline Mode (Deploy with docker compose up -d on your server)'}
            </span>
          </div>

          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
            <div className="font-bold text-slate-900">Share with a Link</div>
            <div className="flex items-center gap-2">
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'viewer' | 'contributor')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="viewer">Viewer (Read-only)</option>
                <option value="contributor">Contributor (Can edit)</option>
              </select>
              <button
                onClick={() => void handleSaveToServer()}
                disabled={!serverAvailable || busy}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-800 py-1.5 font-semibold text-white hover:bg-emerald-900 disabled:opacity-40"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>{busy ? 'Saving…' : 'Save & Create Share Link'}</span>
              </button>
            </div>
            {shareUrl && (
              <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5">
                <input
                  readOnly
                  value={shareUrl}
                  className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-emerald-950 focus:outline-none"
                />
                <button
                  onClick={() => void copyLink()}
                  className="rounded bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            )}
          </div>

          {savedList.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-slate-200 p-3.5">
              <div className="font-bold text-slate-900">Saved Server Projects ({savedList.length})</div>
              <div className="max-h-44 space-y-1.5 overflow-y-auto">
                {savedList.map((proj) => (
                  <div
                    key={proj.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900">{proj.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {proj.city} · {proj.scenarioCount} scenarios
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => void handleLoadFromServer(proj.id)}
                        className="flex items-center gap-1 rounded bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                      >
                        <FolderOpen className="h-3 w-3" /> Open
                      </button>
                      <button
                        onClick={() => void handleDeleteFromServer(proj.id)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
