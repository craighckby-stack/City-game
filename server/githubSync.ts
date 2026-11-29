/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side GitHub Auto-Sync for SkyMetropolis Live Code Mutator.
 * Uses the GitHub Git Data REST API with server-only GITHUB_TOKEN so every
 * live mutation commits atomically to `main` on craighckby-stack/City-game
 * without requiring a local `.git` directory or storing secrets on disk.
 */
import type { GithubSyncStatus } from "../types";

const DEFAULT_REPO = "craighckby-stack/City-game";
const DEFAULT_BRANCH = "main";
const GITHUB_API_BASE = "https://api.github.com";
const REPO_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]+$/;
const REQUEST_TIMEOUT_MS = 20_000;

export interface GithubSyncFileInput {
  path: string;
  content: string | null; // null deletes file from tree
}

export interface GithubSyncResult {
  synced: boolean;
  skipped?: boolean;
  sha?: string;
  url?: string;
  error?: string;
}

const __ghSlot = globalThis as unknown as {
  __githubSyncShared?: {
    lastCommitSha: string | null;
    lastCommitUrl: string | null;
    lastSyncedAt: string | null;
    lastError: string | null;
  };
};

if (!__ghSlot.__githubSyncShared) {
  __ghSlot.__githubSyncShared = {
    lastCommitSha: null,
    lastCommitUrl: null,
    lastSyncedAt: null,
    lastError: null,
  };
}

const ghState = __ghSlot.__githubSyncShared!;

function resolveTarget(): { repo: string; branch: string; valid: boolean } {
  const rawRepo = process.env.GITHUB_REPO?.trim() || DEFAULT_REPO;
  const rawBranch = process.env.GITHUB_BRANCH?.trim() || DEFAULT_BRANCH;
  const repoValid = REPO_RE.test(rawRepo) && !rawRepo.includes("..");
  const branchValid = BRANCH_RE.test(rawBranch) && !rawBranch.includes("..");
  return {
    repo: repoValid ? rawRepo : DEFAULT_REPO,
    branch: branchValid ? rawBranch : DEFAULT_BRANCH,
    valid: repoValid && branchValid,
  };
}

export function getGithubSyncStatus(): GithubSyncStatus {
  const token = process.env.GITHUB_TOKEN?.trim();
  const { repo, branch } = resolveTarget();
  return {
    configured: Boolean(token),
    repo,
    branch,
    lastCommitSha: ghState.lastCommitSha,
    lastCommitUrl: ghState.lastCommitUrl,
    lastSyncedAt: ghState.lastSyncedAt,
    lastError: ghState.lastError,
  };
}

async function ghFetch<T>(
  token: string,
  apiPath: string,
  init: RequestInit = {}
): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
  try {
    const res = await fetch(`${GITHUB_API_BASE}${apiPath}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "SkyMetropolis-LiveMutator",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      const msg = typeof json?.message === "string" ? json.message : `GitHub API error (${res.status})`;
      return { ok: false, status: res.status, message: msg };
    }
    return { ok: true, data: json as T };
  } catch (err: any) {
    return {
      ok: false,
      status: 503,
      message: err?.message || "GitHub network request failed",
    };
  }
}

async function commitOnce(
  token: string,
  repo: string,
  branch: string,
  files: GithubSyncFileInput[],
  message: string
): Promise<{ ok: true; sha: string; url: string } | { ok: false; status: number; message: string }> {
  const encodedBranch = branch.split("/").map(encodeURIComponent).join("/");

  // 1. Fetch current branch HEAD commit SHA
  const refRes = await ghFetch<{ object: { sha: string } }>(
    token,
    `/repos/${repo}/git/ref/heads/${encodedBranch}`
  );
  if (refRes.ok === false) return refRes;
  const headCommitSha = refRes.data.object?.sha;
  if (!headCommitSha) {
    return { ok: false, status: 500, message: `Missing HEAD SHA for branch ${branch}` };
  }

  // 2. Fetch commit to get base tree SHA
  const commitRes = await ghFetch<{ tree: { sha: string } }>(
    token,
    `/repos/${repo}/git/commits/${headCommitSha}`
  );
  if (commitRes.ok === false) return commitRes;
  const baseTreeSha = commitRes.data.tree?.sha;
  if (!baseTreeSha) {
    return { ok: false, status: 500, message: "Missing base tree SHA on HEAD commit" };
  }

  // 3. Create blobs for each modified/created file
  const treeEntries: Array<{
    path: string;
    mode: string;
    type: string;
    sha: string | null;
  }> = [];

  for (const file of files) {
    const cleanPath = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!cleanPath || cleanPath.includes("..")) continue;

    if (file.content === null) {
      treeEntries.push({
        path: cleanPath,
        mode: "100644",
        type: "blob",
        sha: null,
      });
      continue;
    }

    const blobRes = await ghFetch<{ sha: string }>(token, `/repos/${repo}/git/blobs`, {
      method: "POST",
      body: JSON.stringify({
        content: Buffer.from(file.content, "utf8").toString("base64"),
        encoding: "base64",
      }),
    });
    if (blobRes.ok === false) return blobRes;

    treeEntries.push({
      path: cleanPath,
      mode: "100644",
      type: "blob",
      sha: blobRes.data.sha,
    });
  }

  if (treeEntries.length === 0) {
    return { ok: false, status: 400, message: "No valid files to sync." };
  }

  // 4. Create new tree on top of base_tree
  const treeRes = await ghFetch<{ sha: string }>(token, `/repos/${repo}/git/trees`, {
    method: "POST",
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });
  if (treeRes.ok === false) return treeRes;

  // 5. Create commit
  const newCommitRes = await ghFetch<{ sha: string; html_url?: string }>(
    token,
    `/repos/${repo}/git/commits`,
    {
      method: "POST",
      body: JSON.stringify({
        message: message.slice(0, 500),
        tree: treeRes.data.sha,
        parents: [headCommitSha],
      }),
    }
  );
  if (newCommitRes.ok === false) return newCommitRes;
  const newSha = newCommitRes.data.sha;

  // 6. Fast-forward branch ref
  const patchRefRes = await ghFetch<{ object: { sha: string } }>(
    token,
    `/repos/${repo}/git/refs/heads/${encodedBranch}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        sha: newSha,
        force: false,
      }),
    }
  );
  if (patchRefRes.ok === false) return patchRefRes;

  return {
    ok: true,
    sha: newSha,
    url: `https://github.com/${repo}/commit/${newSha}`,
  };
}

export async function commitFilesToGithubMain(input: {
  files: GithubSyncFileInput[];
  message: string;
}): Promise<GithubSyncResult> {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    return {
      synced: false,
      skipped: true,
      error: "GITHUB_TOKEN is not configured in Settings > Secrets.",
    };
  }

  const { repo, branch } = resolveTarget();
  let attemptRes = await commitOnce(token, repo, branch, input.files, input.message);

  // Retry once on fast-forward race (409/422)
  if (attemptRes.ok === false && (attemptRes.status === 409 || attemptRes.status === 422)) {
    attemptRes = await commitOnce(token, repo, branch, input.files, input.message);
  }

  if (attemptRes.ok === false) {
    ghState.lastError = attemptRes.message.slice(0, 240);
    return {
      synced: false,
      error: attemptRes.message,
    };
  }

  ghState.lastCommitSha = attemptRes.sha;
  ghState.lastCommitUrl = attemptRes.url;
  ghState.lastSyncedAt = new Date().toISOString();
  ghState.lastError = null;

  return {
    synced: true,
    sha: attemptRes.sha,
    url: attemptRes.url,
  };
}
