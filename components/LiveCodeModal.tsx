/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useState, useEffect, useCallback } from 'react';
import { CodeMutatorSnapshot, LiveFileEntry } from '../types';

interface LiveCodeModalProps {
  isOpen: boolean;
  onClose: () => void;
  codeSnapshot: CodeMutatorSnapshot | null;
  isMutatingCode: boolean;
  autoReloadCode: boolean;
  onToggleAutoReloadCode: (val: boolean) => void;
  onRunPromptedCodeEdit: (opts: { instruction?: string; targetFiles?: string[]; skipVerify?: boolean }) => Promise<any>;
  onRevertCodeMutation: (run?: number) => Promise<any>;
  onRefreshCodeStatus: () => Promise<void>;
  onNotifyClientReload: (files: string[]) => void;
}

const LiveCodeModal: React.FC<LiveCodeModalProps> = ({
  isOpen,
  onClose,
  codeSnapshot,
  isMutatingCode,
  autoReloadCode,
  onToggleAutoReloadCode,
  onRunPromptedCodeEdit,
  onRevertCodeMutation,
  onRefreshCodeStatus,
  onNotifyClientReload,
}) => {
  const [files, setFiles] = useState<LiveFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('components/IsoMap.tsx');
  const [fileContent, setFileContent] = useState<string>('');
  const [originalContent, setOriginalContent] = useState<string>('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [syncingGithub, setSyncingGithub] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [skipVerify, setSkipVerify] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'editor' | 'ledger'>('editor');

  const [ghTokenInput, setGhTokenInput] = useState('');
  const [ghRepoInput, setGhRepoInput] = useState(codeSnapshot?.github?.repo || 'craighckby-stack/City-game');
  const [ghBranchInput, setGhBranchInput] = useState(codeSnapshot?.github?.branch || 'main');
  const [savingGhConfig, setSavingGhConfig] = useState(false);

  const handleSaveGhConfig = async () => {
    setSavingGhConfig(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/code/github/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: ghTokenInput, repo: ghRepoInput, branch: ghBranchInput }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMessage({ type: 'ok', text: 'GitHub Token & Settings saved successfully! Auto-Push is now active.' });
        setGhTokenInput('');
        await onRefreshCodeStatus();
      } else {
        setStatusMessage({ type: 'err', text: data.error || 'Failed to save GitHub config' });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'err', text: err?.message || 'Network error saving GitHub config' });
    } finally {
      setSavingGhConfig(false);
    }
  };

  const loadFilesList = useCallback(async () => {
    try {
      const res = await fetch('/api/code/files');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.files)) {
        setFiles(data.files);
      }
    } catch {
      // Ignore
    }
  }, []);

  const loadFile = useCallback(async (filePath: string) => {
    setLoadingFile(true);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/code/file?path=${encodeURIComponent(filePath)}`);
      const data = await res.json();
      if (res.ok && typeof data?.content === 'string') {
        setFileContent(data.content);
        setOriginalContent(data.content);
      } else {
        setStatusMessage({ type: 'err', text: data?.error || 'Failed to read file.' });
      }
    } catch (e: any) {
      setStatusMessage({ type: 'err', text: e?.message || 'Failed to read file.' });
    } finally {
      setLoadingFile(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadFilesList();
    onRefreshCodeStatus();
    if (selectedPath) loadFile(selectedPath);
  }, [isOpen, loadFilesList, onRefreshCodeStatus, loadFile, selectedPath]);

  if (!isOpen) return null;

  const isDirty = fileContent !== originalContent;

  const handleSaveDirect = async () => {
    setSavingFile(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/code/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: selectedPath,
          content: fileContent,
          verify: !skipVerify,
          reasoning: `Manual live edit to ${selectedPath}`,
        }),
      });
      const data = await res.json();
      await onRefreshCodeStatus();
      if (res.ok && data?.applied) {
        setOriginalContent(fileContent);
        const ghNote = data.github?.synced && data.github?.sha
          ? ` & pushed to main (${String(data.github.sha).slice(0, 7)})`
          : '';
        setStatusMessage({
          type: 'ok',
          text: `Saved ${selectedPath} live (${data.entry?.verified ? 'tsc verified' : 'raw write'})${ghNote}.`,
        });
        if (data.clientReloadRecommended) {
          onNotifyClientReload([selectedPath]);
        }
      } else {
        setStatusMessage({ type: 'err', text: data?.error || 'Write rejected.' });
      }
    } catch (e: any) {
      setStatusMessage({ type: 'err', text: e?.message || 'Save failed.' });
    } finally {
      setSavingFile(false);
    }
  };

  const handlePushToGithub = async () => {
    setSyncingGithub(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/code/github/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: selectedPath,
          message: `chore(live-mutator): sync ${selectedPath} from Live Code Studio`,
        }),
      });
      const data = await res.json();
      await onRefreshCodeStatus();
      if (res.ok && data?.synced) {
        setStatusMessage({
          type: 'ok',
          text: `Pushed ${selectedPath} to ${codeSnapshot?.github?.repo || 'GitHub'} (${codeSnapshot?.github?.branch || 'main'}) @ ${String(data.sha || '').slice(0, 7)}.`,
        });
      } else {
        setStatusMessage({ type: 'err', text: data?.error || 'GitHub push failed.' });
      }
    } catch (e: any) {
      setStatusMessage({ type: 'err', text: e?.message || 'GitHub push failed.' });
    } finally {
      setSyncingGithub(false);
    }
  };

  const handleAiEditSelected = async () => {
    setStatusMessage(null);
    const data = await onRunPromptedCodeEdit({
      instruction: instruction.trim() || undefined,
      targetFiles: selectedPath ? [selectedPath] : undefined,
      skipVerify,
    });
    if (data?.applied) {
      setInstruction('');
      const ghNote = data.entry?.githubCommitSha
        ? ` · pushed to main (${String(data.entry.githubCommitSha).slice(0, 7)})`
        : '';
      setStatusMessage({
        type: 'ok',
        text: `AI edited ${data.entry?.files?.join(', ')}: ${data.entry?.reasoning || 'applied'}${ghNote}`,
      });
      if (selectedPath) loadFile(selectedPath);
    } else if (data?.scar) {
      setStatusMessage({ type: 'err', text: `Rolled back (scar #${data.scar.run}): ${data.scar.error}` });
    } else if (data?.message) {
      setStatusMessage({ type: 'err', text: data.message });
    }
  };

  const gh = codeSnapshot?.github;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-2 md:p-6 pointer-events-auto">
      <div className="w-full max-w-5xl h-[90vh] bg-slate-900 border border-cyan-500/40 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-white font-sans">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-800/90 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm md:text-base font-black tracking-tight text-cyan-300">
              Unrestricted Live Code Studio
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950 border border-cyan-600/50 text-cyan-200">
              {files.length} Files · Run #{codeSnapshot?.runCount ?? 0}
            </span>
            {gh && (
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                  gh.configured
                    ? 'bg-emerald-950/80 border-emerald-600/60 text-emerald-200'
                    : 'bg-amber-950/80 border-amber-600/60 text-amber-200'
                }`}
                title={gh.lastError || (gh.configured ? 'Every mutation auto-commits to main' : 'Add GITHUB_TOKEN in Settings > Secrets')}
              >
                {gh.repo} @ {gh.branch} · {gh.configured ? 'Auto-Push ON' : 'Add GITHUB_TOKEN'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <label className="flex items-center gap-1.5 text-[11px] font-mono text-amber-200 cursor-pointer bg-slate-950/70 px-2 py-1 rounded border border-slate-700">
              <input
                type="checkbox"
                checked={skipVerify}
                onChange={(e) => setSkipVerify(e.target.checked)}
                className="accent-amber-500"
              />
              <span>Raw Mode (Skip tsc)</span>
            </label>

            <label className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-200 cursor-pointer bg-slate-950/70 px-2 py-1 rounded border border-slate-700">
              <input
                type="checkbox"
                checked={autoReloadCode}
                onChange={(e) => onToggleAutoReloadCode(e.target.checked)}
                className="accent-emerald-500"
              />
              <span>Auto-Reload</span>
            </label>

            <div className="flex rounded-lg overflow-hidden border border-slate-600 text-[11px] font-bold">
              <button
                onClick={() => setActiveTab('editor')}
                className={`px-2.5 py-1 ${activeTab === 'editor' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300'}`}
              >
                Files &amp; AI Edit
              </button>
              <button
                onClick={() => setActiveTab('ledger')}
                className={`px-2.5 py-1 ${activeTab === 'ledger' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300'}`}
              >
                Ledger ({codeSnapshot?.ledger.length ?? 0}) &amp; Scars ({codeSnapshot?.scars.length ?? 0})
              </button>
            </div>

            <button
              onClick={onClose}
              className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-bold uppercase tracking-wider"
            >
              Close
            </button>
          </div>
        </div>

        {/* AI Prompt Bar */}
        <div className="px-4 py-2.5 bg-slate-950/70 border-b border-slate-800 flex flex-col md:flex-row gap-2 items-stretch md:items-center">
          <input
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={`Tell AI how to edit ${selectedPath || 'any file'} live (or leave blank for autonomous self-improvement)...`}
            className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 font-mono focus:outline-none focus:border-cyan-500"
          />
          <div className="flex gap-2 shrink-0">
            <button
              onClick={handleAiEditSelected}
              disabled={isMutatingCode}
              className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-bold uppercase tracking-wider"
            >
              {isMutatingCode ? 'Mutating Code...' : instruction.trim() ? 'AI Edit Live' : 'AI Auto-Evolve'}
            </button>
            <button
              onClick={() => onRevertCodeMutation()}
              disabled={!codeSnapshot?.ledger.some((e) => e.canRevert && !e.reverted)}
              className="px-3 py-1.5 rounded-lg bg-amber-700/80 hover:bg-amber-600 disabled:opacity-40 text-xs font-bold uppercase tracking-wider"
            >
              Undo Last
            </button>
          </div>
        </div>

        {statusMessage && (
          <div
            className={`px-4 py-1.5 text-xs font-mono border-b ${
              statusMessage.type === 'ok'
                ? 'bg-emerald-950/80 text-emerald-200 border-emerald-700/60'
                : 'bg-red-950/80 text-red-200 border-red-700/60'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {/* Body */}
        {activeTab === 'editor' ? (
          <div className="flex-1 flex flex-col md:flex-row min-h-0">
            {/* File Sidebar */}
            <div className="w-full md:w-64 max-h-36 md:max-h-full overflow-y-auto border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950/60 p-2 space-y-1 shrink-0">
              {files.map((f) => (
                <button
                  key={f.path}
                  onClick={() => setSelectedPath(f.path)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg font-mono text-[11px] flex items-center justify-between gap-2 transition-colors ${
                    selectedPath === f.path
                      ? 'bg-cyan-600/30 border border-cyan-500/60 text-white font-bold'
                      : 'text-slate-300 hover:bg-slate-800/70'
                  }`}
                >
                  <span className="truncate">{f.path}</span>
                  <span className="text-[9px] text-slate-500 shrink-0">{Math.ceil(f.size / 1024)}k</span>
                </button>
              ))}
            </div>

            {/* Code Editor */}
            <div className="flex-1 flex flex-col min-h-0 p-3 gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-mono text-xs text-cyan-200 truncate">
                  {selectedPath} {isDirty && <span className="text-amber-300">(unsaved)</span>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => loadFile(selectedPath)}
                    disabled={loadingFile}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-bold"
                  >
                    Reload Disk
                  </button>
                  <button
                    onClick={handlePushToGithub}
                    disabled={syncingGithub || loadingFile || !gh?.configured}
                    title={gh?.configured ? `Commit & push ${selectedPath} directly to ${gh.branch}` : 'Configure GITHUB_TOKEN in Settings > Secrets'}
                    className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-[11px] font-bold uppercase tracking-wider"
                  >
                    {syncingGithub ? 'Pushing...' : 'Push to main'}
                  </button>
                  <button
                    onClick={handleSaveDirect}
                    disabled={savingFile || loadingFile || !isDirty}
                    className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-[11px] font-bold uppercase tracking-wider"
                  >
                    {savingFile ? 'Saving...' : 'Save Live'}
                  </button>
                </div>
              </div>

              <textarea
                value={loadingFile ? 'Loading file...' : fileContent}
                onChange={(e) => setFileContent(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full bg-slate-950 border border-slate-700 rounded-xl p-3 font-mono text-[11px] leading-relaxed text-slate-100 resize-none focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 font-mono text-xs">
            {/* GitHub Token Config Card */}
            <div className="bg-slate-950 border border-cyan-500/50 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-cyan-300 font-bold uppercase tracking-wider flex items-center gap-2">
                  <span>GitHub Personal Access Token &amp; Sync Settings</span>
                  <span className={`text-[10px] px-2 py-0.5 rounded border ${gh?.configured ? 'bg-emerald-950 border-emerald-600 text-emerald-300' : 'bg-amber-950 border-amber-600 text-amber-300'}`}>
                    {gh?.configured ? 'Auto-Push ACTIVE' : 'Token Not Set'}
                  </span>
                </h3>
              </div>
              <p className="text-[11px] text-slate-300">
                Enter your GitHub Personal Access Token (<code className="text-cyan-200">ghp_...</code> or <code className="text-cyan-200">github_pat_...</code>) with repo scope to enable automatic commits of every live code mutation directly to your GitHub repository.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">GitHub Token</label>
                  <input
                    type="password"
                    placeholder={gh?.configured ? '•••••••••••••••• (configured)' : 'ghp_xxxxxxxxxxxx'}
                    value={ghTokenInput}
                    onChange={(e) => setGhTokenInput(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Repository (owner/repo)</label>
                  <input
                    type="text"
                    value={ghRepoInput}
                    onChange={(e) => setGhRepoInput(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Branch</label>
                  <input
                    type="text"
                    value={ghBranchInput}
                    onChange={(e) => setGhBranchInput(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-1">
                <button
                  onClick={handleSaveGhConfig}
                  disabled={savingGhConfig || !ghTokenInput.trim()}
                  className="px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-xs font-bold uppercase tracking-wider text-white shadow"
                >
                  {savingGhConfig ? 'Saving Token...' : 'Save Token & Enable Auto-Push'}
                </button>
              </div>
            </div>

            <div>
              <h3 className="text-cyan-300 font-bold uppercase tracking-wider mb-2">
                Applied Live Code Mutations ({codeSnapshot?.ledger.length ?? 0})
              </h3>
              <div className="space-y-2">
                {(!codeSnapshot || codeSnapshot.ledger.length === 0) && (
                  <p className="text-slate-500 italic">No file mutations recorded yet.</p>
                )}
                {[...(codeSnapshot?.ledger || [])].reverse().map((entry) => (
                  <div key={entry.run} className="bg-slate-950/80 border border-slate-700 rounded-xl p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-emerald-300">
                        Run #{entry.run} · {entry.leg.toUpperCase()} ({entry.model})
                        {entry.reverted && <span className="ml-2 text-amber-400">[REVERTED]</span>}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-400">
                          {entry.verified ? 'tsc ✓' : 'raw'} · {entry.latencyMs}ms
                        </span>
                        {entry.githubCommitUrl && entry.githubCommitSha && (
                          <a
                            href={entry.githubCommitUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-1.5 py-0.5 rounded bg-emerald-900/70 border border-emerald-600/50 text-[10px] font-bold text-emerald-200 hover:underline"
                          >
                            main ✓ {entry.githubCommitSha.slice(0, 7)}
                          </a>
                        )}
                        {!entry.githubCommitSha && entry.githubSyncError && (
                          <span className="text-[10px] text-amber-300" title={entry.githubSyncError}>
                            GH err
                          </span>
                        )}
                        {entry.canRevert && !entry.reverted && (
                          <button
                            onClick={() => onRevertCodeMutation(entry.run)}
                            className="px-2 py-0.5 rounded bg-amber-700/70 hover:bg-amber-600 text-[10px] font-bold text-white"
                          >
                            Revert
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-cyan-200">{entry.files.join(', ')}</div>
                    <p className="text-[11px] text-slate-200">{entry.reasoning}</p>
                    <p className="text-[10px] text-slate-400 truncate">{entry.diffPreview}</p>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-red-300 font-bold uppercase tracking-wider mb-2">
                Scars / Rolled-Back Mutations ({codeSnapshot?.scars.length ?? 0})
              </h3>
              <div className="space-y-2">
                {(!codeSnapshot || codeSnapshot.scars.length === 0) && (
                  <p className="text-slate-500 italic">No failed mutations yet.</p>
                )}
                {[...(codeSnapshot?.scars || [])].reverse().map((scar) => (
                  <div key={`${scar.run}-${scar.ts}`} className="bg-red-950/30 border border-red-800/60 rounded-xl p-3 space-y-1">
                    <div className="font-bold text-red-300">
                      Scar #{scar.run} · {scar.files.join(', ')} ({scar.model})
                    </div>
                    <p className="text-[11px] text-slate-300">{scar.reasoning}</p>
                    <pre className="text-[10px] text-red-200/90 whitespace-pre-wrap break-words">{scar.error}</pre>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default LiveCodeModal;
