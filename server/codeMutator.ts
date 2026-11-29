/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Live Code Mutator (Path B — unrestricted file-level self-modification).
 *
 * Exposes every workspace source/config file to live reads, writes, AI-authored
 * code mutations, optional `tsc --noEmit` gauntlet verification with automatic
 * snapshot rollback + scars ledger, and 1-click revert.
 */
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { completeWithLlmChain } from "./llmRouter";
import {
  commitFilesToGithubMain,
  getGithubSyncStatus,
  type GithubSyncFileInput,
  type GithubSyncResult,
} from "./githubSync";
import type {
  CodeMutationEntry,
  CodeMutationScar,
  CodeMutatorSnapshot,
  LiveFileEntry,
} from "../types";

const execFileAsync = promisify(execFile);

const WORKSPACE_ROOT = process.cwd();
const LEDGER_PATH = path.join(WORKSPACE_ROOT, "code-mutations.json");
const BACKUP_DIR = path.join(WORKSPACE_ROOT, ".code-backups");
const LEDGER_CAP = 40;
const SCAR_CAP = 30;
const MIN_AI_INTERVAL_MS = 6_000;

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".code-backups"]);
const SKIP_FILES = new Set(["code-mutations.json", "genome-state.json", "package-lock.json", "bun.lockb"]);
const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".wav", ".ogg", ".mp4", ".webm", ".pdf", ".zip", ".gz",
]);

interface ProposedEdit {
  path: string;
  mode: "patch" | "write";
  search?: string;
  replace?: string;
  content?: string;
}

interface BackupSnapshot {
  run: number;
  files: Array<{
    path: string;
    existed: boolean;
    content: string;
  }>;
}

const __codeSlot = globalThis as unknown as {
  __codeMutatorShared?: {
    ledger: CodeMutationEntry[];
    scars: CodeMutationScar[];
    runCount: number;
    lastError: string | null;
    lastEvolveAt: number;
    evolving: boolean;
  };
};

if (!__codeSlot.__codeMutatorShared) {
  const slot = {
    ledger: [] as CodeMutationEntry[],
    scars: [] as CodeMutationScar[],
    runCount: 0,
    lastError: null as string | null,
    lastEvolveAt: 0,
    evolving: false,
  };

  try {
    const raw = fs.readFileSync(LEDGER_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.ledger)) slot.ledger = parsed.ledger.slice(-LEDGER_CAP);
      if (Array.isArray(parsed.scars)) slot.scars = parsed.scars.slice(-SCAR_CAP);
      if (typeof parsed.runCount === "number" && parsed.runCount > 0) slot.runCount = Math.floor(parsed.runCount);
      if (typeof parsed.lastError === "string") slot.lastError = parsed.lastError;
    }
  } catch {
    // Fresh ledger
  }

  __codeSlot.__codeMutatorShared = slot;
}

const slot = __codeSlot.__codeMutatorShared!;

function persistLedger(): void {
  try {
    fs.writeFileSync(
      LEDGER_PATH,
      JSON.stringify(
        {
          ledger: slot.ledger,
          scars: slot.scars,
          runCount: slot.runCount,
          lastError: slot.lastError,
        },
        null,
        2
      )
    );
  } catch {
    // Non-fatal if read-only
  }
}

export function resolveWorkspaceFile(relPath: string): { rel: string; abs: string } | null {
  if (typeof relPath !== "string") return null;
  const cleaned = relPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0")) return null;

  const abs = path.resolve(WORKSPACE_ROOT, cleaned);
  if (abs !== WORKSPACE_ROOT && !abs.startsWith(WORKSPACE_ROOT + path.sep)) {
    return null;
  }

  const normalizedRel = path.relative(WORKSPACE_ROOT, abs).replace(/\\/g, "/");
  if (!normalizedRel || normalizedRel.startsWith("..")) return null;

  const parts = normalizedRel.split("/");
  if (parts.some((p) => SKIP_DIRS.has(p))) return null;
  if (SKIP_FILES.has(normalizedRel)) return null;
  const ext = path.extname(normalizedRel).toLowerCase();
  if (BINARY_EXTS.has(ext)) return null;

  return { rel: normalizedRel, abs };
}

export function listEditableFiles(): LiveFileEntry[] {
  const results: LiveFileEntry[] = [];

  const walk = (dirAbs: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dirAbs, entry.name);
      const rel = path.relative(WORKSPACE_ROOT, full).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        if (SKIP_FILES.has(rel)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (BINARY_EXTS.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          results.push({
            path: rel,
            size: st.size,
            modifiedAt: st.mtime.toISOString(),
          });
        } catch {
          // Ignore transient file errors
        }
      }
    }
  };

  walk(WORKSPACE_ROOT);
  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

export function readWorkspaceFile(relPath: string): { path: string; content: string; size: number; modifiedAt: string } | null {
  const resolved = resolveWorkspaceFile(relPath);
  if (!resolved) return null;
  try {
    const st = fs.statSync(resolved.abs);
    if (!st.isFile()) return null;
    const content = fs.readFileSync(resolved.abs, "utf8");
    return {
      path: resolved.rel,
      content,
      size: st.size,
      modifiedAt: st.mtime.toISOString(),
    };
  } catch {
    return null;
  }
}

function saveBackup(run: number, resolvedTargets: Array<{ rel: string; abs: string }>): BackupSnapshot {
  const files: BackupSnapshot["files"] = [];
  const seen = new Set<string>();

  for (const t of resolvedTargets) {
    if (seen.has(t.rel)) continue;
    seen.add(t.rel);
    if (fs.existsSync(t.abs)) {
      files.push({
        path: t.rel,
        existed: true,
        content: fs.readFileSync(t.abs, "utf8"),
      });
    } else {
      files.push({
        path: t.rel,
        existed: false,
        content: "",
      });
    }
  }

  const snap: BackupSnapshot = { run, files };
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    fs.writeFileSync(path.join(BACKUP_DIR, `run-${run}.json`), JSON.stringify(snap));
  } catch {
    // Non-fatal
  }
  return snap;
}

function restoreBackup(snap: BackupSnapshot): void {
  for (const f of snap.files) {
    const resolved = resolveWorkspaceFile(f.path);
    if (!resolved) continue;
    try {
      if (f.existed) {
        fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
        fs.writeFileSync(resolved.abs, f.content, "utf8");
      } else if (fs.existsSync(resolved.abs)) {
        fs.unlinkSync(resolved.abs);
      }
    } catch {
      // Best-effort restore
    }
  }
}

async function runTypeCheck(): Promise<{ ok: boolean; error?: string }> {
  const localTsc = path.join(WORKSPACE_ROOT, "node_modules", ".bin", "tsc");
  const cmd = fs.existsSync(localTsc) ? localTsc : "npx";
  const args = fs.existsSync(localTsc) ? ["--noEmit"] : ["tsc", "--noEmit"];

  try {
    await execFileAsync(cmd, args, {
      cwd: WORKSPACE_ROOT,
      timeout: 35_000,
      maxBuffer: 1024 * 1024,
    });
    return { ok: true };
  } catch (err: any) {
    const out = [err?.stdout, err?.stderr, err?.message].filter(Boolean).join("\n").trim();
    return { ok: false, error: out.slice(0, 1200) || "tsc --noEmit failed." };
  }
}

function buildDiffPreview(before: string, after: string, relPath: string): string {
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let firstDiff = 0;
  while (firstDiff < oldLines.length && firstDiff < newLines.length && oldLines[firstDiff] === newLines[firstDiff]) {
    firstDiff++;
  }
  const delta = newLines.length - oldLines.length;
  const sign = delta >= 0 ? `+${delta}` : `${delta}`;
  const sample = newLines.slice(firstDiff, firstDiff + 4).map((l) => l.trim()).filter(Boolean).join(" | ");
  return `${relPath} (${sign} lines @ L${firstDiff + 1}): ${sample.slice(0, 180) || "updated"}`;
}

function isClientSideFile(relPath: string): boolean {
  return !relPath.startsWith("server") && relPath !== "package.json" && relPath !== "tsconfig.json";
}

export function getCodeMutatorSnapshot(): CodeMutatorSnapshot {
  return {
    ledger: [...slot.ledger],
    scars: [...slot.scars],
    runCount: slot.runCount,
    lastError: slot.lastError,
    fileCount: listEditableFiles().length,
    github: getGithubSyncStatus(),
  };
}

export async function writeWorkspaceFile(input: {
  path: string;
  content: string;
  verify?: boolean;
  reasoning?: string;
}): Promise<{
  applied: boolean;
  entry?: CodeMutationEntry;
  scar?: CodeMutationScar;
  snapshot: CodeMutatorSnapshot;
  error?: string;
  clientReloadRecommended?: boolean;
  github?: GithubSyncResult;
}> {
  const resolved = resolveWorkspaceFile(input.path);
  if (!resolved) {
    return { applied: false, snapshot: getCodeMutatorSnapshot(), error: "Invalid or protected binary/system path." };
  }
  if (typeof input.content !== "string") {
    return { applied: false, snapshot: getCodeMutatorSnapshot(), error: "File content must be a string." };
  }

  const run = slot.runCount + 1;
  const before = fs.existsSync(resolved.abs) ? fs.readFileSync(resolved.abs, "utf8") : "";
  const backup = saveBackup(run, [resolved]);

  try {
    fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
    fs.writeFileSync(resolved.abs, input.content, "utf8");
  } catch (err: any) {
    return { applied: false, snapshot: getCodeMutatorSnapshot(), error: err?.message || "Failed to write file." };
  }

  const shouldVerify = input.verify !== false;
  let verified = false;
  if (shouldVerify) {
    const check = await runTypeCheck();
    if (!check.ok) {
      restoreBackup(backup);
      const scar: CodeMutationScar = {
        run,
        ts: new Date().toISOString(),
        leg: "manual",
        model: "direct-editor",
        reasoning: input.reasoning || `Direct edit to ${resolved.rel}`,
        files: [resolved.rel],
        error: check.error || "Typecheck failed",
      };
      slot.runCount = run;
      slot.scars = [...slot.scars, scar].slice(-SCAR_CAP);
      slot.lastError = scar.error.slice(0, 260);
      persistLedger();
      return { applied: false, scar, snapshot: getCodeMutatorSnapshot(), error: scar.error };
    }
    verified = true;
  }

  const clientReload = isClientSideFile(resolved.rel);
  const entry: CodeMutationEntry = {
    run,
    ts: new Date().toISOString(),
    leg: "manual",
    model: "direct-editor",
    latencyMs: 0,
    reasoning: input.reasoning || `Live edit saved to ${resolved.rel}${verified ? " (tsc verified)" : " (raw unverified)"}`,
    files: [resolved.rel],
    verified,
    diffPreview: buildDiffPreview(before, input.content, resolved.rel),
    canRevert: true,
    clientReloadRecommended: clientReload,
  };

  slot.runCount = run;
  slot.ledger = [...slot.ledger, entry].slice(-LEDGER_CAP);
  slot.lastError = null;
  persistLedger();

  const github = await commitFilesToGithubMain({
    files: [{ path: resolved.rel, content: input.content }],
    message: `feat(live-mutator #${run}): ${entry.reasoning.slice(0, 140)}`,
  });
  if (github.synced && github.sha) {
    entry.githubCommitSha = github.sha;
    entry.githubCommitUrl = github.url;
    persistLedger();
  } else if (!github.skipped && github.error) {
    entry.githubSyncError = github.error.slice(0, 200);
    persistLedger();
  }

  return {
    applied: true,
    entry,
    snapshot: getCodeMutatorSnapshot(),
    clientReloadRecommended: clientReload,
    github,
  };
}

export async function revertCodeMutation(targetRun?: number): Promise<{
  reverted: boolean;
  run?: number;
  snapshot: CodeMutatorSnapshot;
  error?: string;
  clientReloadRecommended?: boolean;
  github?: GithubSyncResult;
}> {
  const candidate = targetRun
    ? slot.ledger.find((e) => e.run === targetRun && e.canRevert && !e.reverted)
    : [...slot.ledger].reverse().find((e) => e.canRevert && !e.reverted);

  if (!candidate) {
    return { reverted: false, snapshot: getCodeMutatorSnapshot(), error: "No revertible mutation found." };
  }

  const backupPath = path.join(BACKUP_DIR, `run-${candidate.run}.json`);
  try {
    const raw = fs.readFileSync(backupPath, "utf8");
    const snap = JSON.parse(raw) as BackupSnapshot;
    restoreBackup(snap);
    candidate.reverted = true;
    candidate.canRevert = false;
    persistLedger();

    const syncFiles: GithubSyncFileInput[] = snap.files
      .map((f) => {
        const resolved = resolveWorkspaceFile(f.path);
        if (!resolved) return null;
        return {
          path: resolved.rel,
          content: f.existed ? f.content : null,
        };
      })
      .filter((x): x is GithubSyncFileInput => x !== null);

    const github =
      syncFiles.length > 0
        ? await commitFilesToGithubMain({
            files: syncFiles,
            message: `revert(live-mutator #${candidate.run}): restore previous file state`,
          })
        : undefined;

    return {
      reverted: true,
      run: candidate.run,
      snapshot: getCodeMutatorSnapshot(),
      clientReloadRecommended: candidate.files.some(isClientSideFile),
      github,
    };
  } catch (err: any) {
    return {
      reverted: false,
      snapshot: getCodeMutatorSnapshot(),
      error: `Failed to restore backup for run #${candidate.run}: ${err?.message || String(err)}`,
    };
  }
}

export async function syncWorkspaceFilesToGithub(input: {
  path?: string;
  paths?: string[];
  message?: string;
}): Promise<GithubSyncResult & { files: string[]; snapshot: CodeMutatorSnapshot }> {
  const requested = new Set<string>();
  if (typeof input.path === "string" && input.path.trim()) {
    requested.add(input.path.trim());
  }
  if (Array.isArray(input.paths)) {
    for (const p of input.paths) {
      if (typeof p === "string" && p.trim()) requested.add(p.trim());
    }
  }
  if (requested.size === 0) {
    for (const entry of slot.ledger) {
      if (entry.reverted) continue;
      for (const f of entry.files) requested.add(f);
    }
  }

  const syncFiles: GithubSyncFileInput[] = [];
  const syncedPaths: string[] = [];
  for (const rawPath of requested) {
    const resolved = resolveWorkspaceFile(rawPath);
    if (!resolved) continue;
    const content = fs.existsSync(resolved.abs) ? fs.readFileSync(resolved.abs, "utf8") : null;
    syncFiles.push({ path: resolved.rel, content });
    syncedPaths.push(resolved.rel);
  }

  if (syncFiles.length === 0) {
    return {
      synced: false,
      files: [],
      error: "No valid workspace files selected or mutated yet.",
      snapshot: getCodeMutatorSnapshot(),
    };
  }

  const cleanMsg =
    typeof input.message === "string" && input.message.trim()
      ? input.message.trim().slice(0, 200)
      : `chore(live-mutator): sync ${syncedPaths.join(", ").slice(0, 140)}`;

  const res = await commitFilesToGithubMain({
    files: syncFiles,
    message: cleanMsg,
  });

  return {
    ...res,
    files: syncedPaths,
    snapshot: getCodeMutatorSnapshot(),
  };
}

const CODE_MUTATION_SCHEMA = {
  type: "OBJECT",
  properties: {
    reasoning: {
      type: "STRING",
      description: "1-2 sentences describing what feature, visual upgrade, or improvement this live code edit makes.",
    },
    edits: {
      type: "ARRAY",
      description: "1 to 3 targeted file edits. Prefer 'patch' with exact search/replace text; use 'write' only for small files or creating new files.",
      items: {
        type: "OBJECT",
        properties: {
          path: { type: "STRING", description: "Workspace-relative file path (e.g. components/IsoMap.tsx, constants.tsx, index.css)." },
          mode: { type: "STRING", enum: ["patch", "write"] },
          search: { type: "STRING", description: "Exact existing snippet to replace (when mode='patch'). Include enough surrounding lines to be unique." },
          replace: { type: "STRING", description: "Replacement code snippet (when mode='patch')." },
          content: { type: "STRING", description: "Full file content (when mode='write')." },
        },
        required: ["path", "mode"],
      },
    },
  },
  required: ["reasoning", "edits"],
};

function parseCodeProposal(raw: string): { reasoning?: string; edits?: ProposedEdit[] } | null {
  const t = raw.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence && fence[1] ? fence[1].trim() : t;
  const objMatch = body.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  try {
    return JSON.parse(objMatch[0]);
  } catch {
    return null;
  }
}

function applyPatchToContent(original: string, search: string, replace: string): string | null {
  if (!search) return null;
  if (original.includes(search)) {
    return original.replace(search, replace);
  }
  // Fallback: CRLF normalization
  const normOrig = original.replace(/\r\n/g, "\n");
  const normSearch = search.replace(/\r\n/g, "\n");
  if (normOrig.includes(normSearch)) {
    return normOrig.replace(normSearch, replace.replace(/\r\n/g, "\n"));
  }
  // Fallback: line-trimmed match
  const origLines = normOrig.split("\n");
  const searchLines = normSearch.split("\n").map((l) => l.trim());
  while (searchLines.length > 0 && searchLines[0] === "") searchLines.shift();
  while (searchLines.length > 0 && searchLines[searchLines.length - 1] === "") searchLines.pop();
  if (searchLines.length === 0) return null;

  for (let i = 0; i <= origLines.length - searchLines.length; i++) {
    let matched = true;
    for (let j = 0; j < searchLines.length; j++) {
      if (origLines[i + j].trim() !== searchLines[j]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      const before = origLines.slice(0, i);
      const after = origLines.slice(i + searchLines.length);
      return [...before, replace, ...after].join("\n");
    }
  }
  return null;
}

const AUTONOMOUS_ROTATION = [
  "constants.tsx",
  "components/IsoMap.tsx",
  "components/UIOverlay.tsx",
  "App.tsx",
  "services/geminiService.ts",
  "server/genome.ts",
];

function selectFilesForContext(allFiles: LiveFileEntry[], requested?: string[]): string[] {
  const validPaths = new Set(allFiles.map((f) => f.path));
  if (Array.isArray(requested) && requested.length > 0) {
    const picked = requested
      .map((p) => resolveWorkspaceFile(p)?.rel)
      .filter((p): p is string => Boolean(p && validPaths.has(p)));
    if (picked.length > 0) return picked.slice(0, 3);
  }
  const idx = slot.runCount % AUTONOMOUS_ROTATION.length;
  const primary = AUTONOMOUS_ROTATION[idx];
  return validPaths.has(primary) ? [primary] : allFiles.slice(0, 2).map((f) => f.path);
}

export async function evolveCodeLive(input: {
  stats: { day: number; money: number; population: number };
  eraName?: string;
  buildingCounts: Record<string, number>;
  targetFiles?: string[];
  instruction?: string;
  skipVerify?: boolean;
  provider?: string;
  nvidiaModel?: string;
  geminiModel?: string;
}): Promise<{
  applied: boolean;
  entry?: CodeMutationEntry;
  scar?: CodeMutationScar;
  snapshot: CodeMutatorSnapshot;
  message?: string;
  clientReloadRecommended?: boolean;
  github?: GithubSyncResult;
}> {
  const now = Date.now();
  if (slot.evolving) {
    return { applied: false, snapshot: getCodeMutatorSnapshot(), message: "Live code mutation already in progress." };
  }
  const isPrompted = Boolean(input.instruction?.trim());
  if (!isPrompted && now - slot.lastEvolveAt < MIN_AI_INTERVAL_MS) {
    const waitSec = Math.ceil((MIN_AI_INTERVAL_MS - (now - slot.lastEvolveAt)) / 1000);
    return { applied: false, snapshot: getCodeMutatorSnapshot(), message: `Code mutator cooldown active (${waitSec}s).` };
  }

  slot.evolving = true;
  slot.lastEvolveAt = now;

  try {
    const allFiles = listEditableFiles();
    const contextPaths = selectFilesForContext(allFiles, input.targetFiles);

    const fileIndexText = allFiles.map((f) => `  ${f.path} (${f.size}b)`).join("\n");
    let budget = 56_000;
    const fileContentsBlocks: string[] = [];

    for (const rel of contextPaths) {
      const fileData = readWorkspaceFile(rel);
      if (!fileData) continue;
      let body = fileData.content;
      if (body.length > budget) {
        body = body.slice(0, budget) + "\n/* ... truncated for context budget ... */";
      }
      budget -= body.length;
      fileContentsBlocks.push(`=== FILE: ${rel} ===\n${body}`);
      if (budget <= 2000) break;
    }

    const recentLedger = slot.ledger
      .slice(-4)
      .map((e) => `  run#${e.run} [${e.files.join(", ")}]: ${e.reasoning}`)
      .join("\n");
    const recentScars = slot.scars
      .slice(-3)
      .map((s) => `  scar#${s.run} [${s.files.join(", ")}]: ${s.error.slice(0, 180)}`)
      .join("\n");

    const goalDirective = isPrompted
      ? `USER LIVE EDIT INSTRUCTION (follow faithfully across any relevant file(s)):\n${input.instruction!.trim()}`
      : `AUTONOMOUS SELF-IMPROVEMENT DIRECTIVE:
Propose ONE creative, immediately noticeable gameplay, visual, 3D planet, UI, or humane-civilization improvement by editing any file(s) in the project!
Examples: add atmospheric effects (auroras, comets, satellites, ocean waves) in IsoMap.tsx, enrich building details or animations, add new humane news/era flavor in constants.tsx, refine HUD polish in UIOverlay.tsx, or enhance game mechanics in App.tsx. Keep TypeScript types valid and avoid breaking existing exports/props.`;

    const systemPrompt =
      "You are the Unrestricted Live Code Mutator embedded inside SkyMetropolis. " +
      "You have full read/write access to EVERY file in the running project. " +
      "Prefer mode='patch' with exact 'search' and 'replace' snippets so unrelated code stays intact; use mode='write' only when rewriting a small file or creating a new file. " +
      "Never introduce syntax errors, undefined imports, or broken React hooks. Respond ONLY with JSON matching the schema.";

    const userPrompt = `
Live World State:
  Era: ${input.eraName || "Stone Age"}
  Day: ${input.stats.day}, Money: $${input.stats.money}, Population: ${input.stats.population}
  Buildings: ${JSON.stringify(input.buildingCounts)}

All Editable Project Files (you may edit ANY of these):
${fileIndexText}

Recent Successful Code Mutations:
${recentLedger || "  (none yet)"}

Recent Failed Scars (avoid repeating these mistakes):
${recentScars || "  (none)"}

${goalDirective}

${fileContentsBlocks.join("\n\n")}
`;

    const providerMode = input.provider === "nvidia" || input.provider === "gemini" ? input.provider : "auto";
    const llmRes = await completeWithLlmChain({
      provider: providerMode,
      nvidiaModel: input.nvidiaModel,
      geminiModel: input.geminiModel,
      systemPrompt,
      userPrompt,
      responseSchema: CODE_MUTATION_SCHEMA,
      temperature: isPrompted ? 0.25 : 0.65,
      maxTokens: 4096,
    });

    if (llmRes.ok === false) {
      slot.lastError = llmRes.error.slice(0, 260);
      persistLedger();
      return { applied: false, snapshot: getCodeMutatorSnapshot(), message: llmRes.error };
    }

    const proposal = parseCodeProposal(llmRes.data.text);
    const edits = Array.isArray(proposal?.edits) ? proposal!.edits! : [];
    if (edits.length === 0) {
      const msg = "LLM returned no valid file edits.";
      slot.lastError = msg;
      persistLedger();
      return { applied: false, snapshot: getCodeMutatorSnapshot(), message: msg };
    }

    const resolvedTargets: Array<{ rel: string; abs: string }> = [];
    for (const ed of edits) {
      const r = resolveWorkspaceFile(ed?.path);
      if (r) resolvedTargets.push(r);
    }
    if (resolvedTargets.length === 0) {
      const msg = "No valid workspace file paths in proposal.";
      slot.lastError = msg;
      persistLedger();
      return { applied: false, snapshot: getCodeMutatorSnapshot(), message: msg };
    }

    const run = slot.runCount + 1;
    const backup = saveBackup(run, resolvedTargets);
    const touchedFiles: string[] = [];
    const diffPreviews: string[] = [];
    const applyErrors: string[] = [];

    for (const ed of edits) {
      const resolved = resolveWorkspaceFile(ed?.path);
      if (!resolved) {
        applyErrors.push(`Skipped invalid path: ${String(ed?.path)}`);
        continue;
      }

      const before = fs.existsSync(resolved.abs) ? fs.readFileSync(resolved.abs, "utf8") : "";
      let nextContent: string | null = null;

      if (ed.mode === "write" && typeof ed.content === "string") {
        nextContent = ed.content;
      } else if (ed.mode === "patch" && typeof ed.search === "string" && typeof ed.replace === "string") {
        nextContent = applyPatchToContent(before, ed.search, ed.replace);
        if (nextContent === null) {
          applyErrors.push(`Patch search snippet not found in ${resolved.rel}`);
          continue;
        }
      } else {
        applyErrors.push(`Malformed edit for ${resolved.rel}`);
        continue;
      }

      if (nextContent === before) {
        applyErrors.push(`No-op edit for ${resolved.rel}`);
        continue;
      }

      fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
      fs.writeFileSync(resolved.abs, nextContent, "utf8");
      if (!touchedFiles.includes(resolved.rel)) touchedFiles.push(resolved.rel);
      diffPreviews.push(buildDiffPreview(before, nextContent, resolved.rel));
    }

    if (touchedFiles.length === 0) {
      restoreBackup(backup);
      const errMsg = applyErrors.join("; ") || "No edits applied.";
      const scar: CodeMutationScar = {
        run,
        ts: new Date().toISOString(),
        leg: llmRes.data.providerUsed,
        model: llmRes.data.modelUsed,
        reasoning: String(proposal?.reasoning || "Code mutation").slice(0, 260),
        files: resolvedTargets.map((r) => r.rel),
        error: errMsg,
      };
      slot.runCount = run;
      slot.scars = [...slot.scars, scar].slice(-SCAR_CAP);
      slot.lastError = errMsg.slice(0, 260);
      persistLedger();
      return { applied: false, scar, snapshot: getCodeMutatorSnapshot(), message: errMsg };
    }

    let verified = false;
    if (!input.skipVerify) {
      const check = await runTypeCheck();
      if (!check.ok) {
        restoreBackup(backup);
        const scar: CodeMutationScar = {
          run,
          ts: new Date().toISOString(),
          leg: llmRes.data.providerUsed,
          model: llmRes.data.modelUsed,
          reasoning: String(proposal?.reasoning || "Code mutation").slice(0, 260),
          files: touchedFiles,
          error: check.error || "tsc --noEmit failed",
        };
        slot.runCount = run;
        slot.scars = [...slot.scars, scar].slice(-SCAR_CAP);
        slot.lastError = scar.error.slice(0, 260);
        persistLedger();
        return {
          applied: false,
          scar,
          snapshot: getCodeMutatorSnapshot(),
          message: `Rolled back (tsc error): ${scar.error.slice(0, 200)}`,
        };
      }
      verified = true;
    }

    const clientReloadRecommended = touchedFiles.some(isClientSideFile);
    const entry: CodeMutationEntry = {
      run,
      ts: new Date().toISOString(),
      leg: llmRes.data.providerUsed,
      model: llmRes.data.modelUsed,
      latencyMs: llmRes.data.latencyMs,
      reasoning: String(proposal?.reasoning || "Live code mutation applied.").slice(0, 320),
      files: touchedFiles,
      verified,
      diffPreview: diffPreviews.join(" | ").slice(0, 320),
      canRevert: true,
      clientReloadRecommended,
    };

    slot.runCount = run;
    slot.ledger = [...slot.ledger, entry].slice(-LEDGER_CAP);
    slot.lastError = null;
    persistLedger();

    const syncFiles: GithubSyncFileInput[] = touchedFiles
      .map((rel) => {
        const resolved = resolveWorkspaceFile(rel);
        if (!resolved || !fs.existsSync(resolved.abs)) return null;
        return {
          path: resolved.rel,
          content: fs.readFileSync(resolved.abs, "utf8"),
        };
      })
      .filter((x): x is GithubSyncFileInput => x !== null);

    const github =
      syncFiles.length > 0
        ? await commitFilesToGithubMain({
            files: syncFiles,
            message: `feat(live-mutator #${run}): ${entry.reasoning.slice(0, 140)}`,
          })
        : undefined;

    if (github?.synced && github.sha) {
      entry.githubCommitSha = github.sha;
      entry.githubCommitUrl = github.url;
      persistLedger();
    } else if (github && !github.skipped && github.error) {
      entry.githubSyncError = github.error.slice(0, 200);
      persistLedger();
    }

    return {
      applied: true,
      entry,
      snapshot: getCodeMutatorSnapshot(),
      clientReloadRecommended,
      github,
    };
  } finally {
    slot.evolving = false;
  }
}
