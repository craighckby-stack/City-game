/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Adapted from craighckby-stack/V1 (src/lib/pipeline/llm/nvidia-direct.ts)
 */

const NVIDIA_BASE = "https://integrate.api.nvidia.com/v1/chat/completions";
const NVIDIA_CALL_TIMEOUT_MS = 120_000;
const MAX_RETRIES = 2;
const RETRY_DELAYS_MS = [500, 1500];
const JITTER_MS = 200;
const CIRCUIT_BREAKER_COOLDOWN_MS = 15_000;
const DEAD_COOLDOWN_MS = 10 * 60 * 1000;

export const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-bolt-e4b";

export interface NvidiaCallResult {
  ok: boolean;
  content: string;
  error?: string;
  status?: number;
  latencyMs: number;
  model: string;
  errorKind?:
    | "model-not-found"
    | "quota"
    | "auth"
    | "network"
    | "transient"
    | "empty"
    | "http"
    | "not-configured";
  retries?: number;
}

const __nvidiaSharedSlot = globalThis as unknown as {
  __nvidiaDirectShared?: {
    modelDeadUntil: Map<string, number>;
    modelCircuitBreakers: Map<string, number>;
    lastUsedAt: string | null;
    lastError: string | null;
  };
};

if (!__nvidiaSharedSlot.__nvidiaDirectShared) {
  __nvidiaSharedSlot.__nvidiaDirectShared = {
    modelDeadUntil: new Map(),
    modelCircuitBreakers: new Map(),
    lastUsedAt: null,
    lastError: null,
  };
}

const shared = __nvidiaSharedSlot.__nvidiaDirectShared;

function breakerClear(model: string): boolean {
  const until = shared.modelCircuitBreakers.get(model);
  if (!until) return true;
  if (Date.now() >= until) {
    shared.modelCircuitBreakers.delete(model);
    return true;
  }
  return false;
}

function tripBreaker(model: string): void {
  shared.modelCircuitBreakers.set(model, Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS);
}

export function nvidiaHealthSnapshot() {
  const breakers: Record<string, number> = {};
  for (const [m, until] of shared.modelCircuitBreakers) {
    if (until > Date.now()) breakers[m] = until;
  }
  const apiKey = process.env.NVIDIA_API_KEY?.trim();
  const model = process.env.NVIDIA_MODEL?.trim() || DEFAULT_NVIDIA_MODEL;
  return {
    configured: Boolean(apiKey),
    disabled: process.env.NVIDIA_DISABLED === "true",
    model,
    breakers,
    lastUsedAt: shared.lastUsedAt,
    lastError: shared.lastError,
  };
}

function sleep(ms: number): Promise<void> {
  const jitter = Math.floor(Math.random() * JITTER_MS);
  return new Promise((r) => setTimeout(r, ms + jitter));
}

function isTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function isTransientBody(errText: string): boolean {
  return /overloaded|temporarily|try again|rate limit/i.test(errText);
}

function classifyError(status: number | null, errText: string): NvidiaCallResult["errorKind"] {
  if (status === null) return "network";
  if (status === 410 || status === 404 || /end of life|no longer available/i.test(errText)) {
    return "model-not-found";
  }
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "quota";
  if (isTransientStatus(status) || isTransientBody(errText)) return "transient";
  return "http";
}

/** Convert Gemini-style uppercase Type enums ("OBJECT", "STRING", ...) to standard JSON Schema. */
export function toStandardJsonSchema(schema: any): Record<string, unknown> | undefined {
  if (!schema || typeof schema !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "type" && typeof v === "string") {
      out[k] = v.toLowerCase();
    } else if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v)) {
        props[pk] = toStandardJsonSchema(pv);
      }
      out[k] = props;
    } else if (k === "items" && v && typeof v === "object") {
      out[k] = toStandardJsonSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function callNvidiaOnce(
  apiKey: string,
  model: string,
  opts: {
    systemPrompt: string;
    userPrompt: string;
    temperature?: number;
    maxTokens?: number;
    guidedJson?: Record<string, unknown>;
  },
  started: number
): Promise<{ result: NvidiaCallResult; transient: boolean; overload: boolean }> {
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: opts.systemPrompt },
      { role: "user", content: opts.userPrompt },
    ],
    temperature: opts.temperature ?? 0.2,
  };
  if (opts.maxTokens !== undefined) body.max_tokens = opts.maxTokens;
  if (opts.guidedJson !== undefined) body.guided_json = opts.guidedJson;

  try {
    const res = await fetch(NVIDIA_BASE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(NVIDIA_CALL_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const kind = classifyError(res.status, errText);
      const transient = kind === "transient";
      const overload = kind === "quota" || kind === "transient";

      if (kind === "model-not-found") {
        shared.modelDeadUntil.set(model, Date.now() + DEAD_COOLDOWN_MS);
      }

      const friendlyError =
        kind === "model-not-found"
          ? `NVIDIA ${model} ${res.status} (model unavailable or end-of-life; 10m cooldown)`
          : `NVIDIA ${model} (${res.status}): ${errText.slice(0, 200)}`;

      return {
        result: {
          ok: false,
          content: "",
          error: friendlyError,
          status: res.status,
          latencyMs: Math.round(performance.now() - started),
          model,
          errorKind: kind,
        },
        transient,
        overload,
      };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };

    if (json.error?.message && !json.choices?.length) {
      return {
        result: {
          ok: false,
          content: "",
          error: `NVIDIA error: ${json.error.message}`,
          status: 500,
          latencyMs: Math.round(performance.now() - started),
          model,
          errorKind: "http",
        },
        transient: false,
        overload: false,
      };
    }

    const content = json.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) {
      return {
        result: {
          ok: false,
          content: "",
          error: "NVIDIA returned empty content",
          status: 502,
          latencyMs: Math.round(performance.now() - started),
          model,
          errorKind: "empty",
        },
        transient: false,
        overload: false,
      };
    }

    return {
      result: {
        ok: true,
        content,
        status: 200,
        latencyMs: Math.round(performance.now() - started),
        model,
      },
      transient: false,
      overload: false,
    };
  } catch (e: any) {
    return {
      result: {
        ok: false,
        content: "",
        error: `NVIDIA network error: ${e?.message || String(e)}`,
        status: 503,
        latencyMs: Math.round(performance.now() - started),
        model,
        errorKind: "network",
      },
      transient: true,
      overload: true,
    };
  }
}

export async function nvidiaComplete(opts: {
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  guidedJson?: Record<string, unknown>;
}): Promise<NvidiaCallResult> {
  const started = performance.now();

  if (process.env.NVIDIA_DISABLED === "true") {
    return {
      ok: false,
      content: "",
      error: "NVIDIA disabled (NVIDIA_DISABLED=true)",
      status: 503,
      latencyMs: 0,
      model: "",
      errorKind: "not-configured",
    };
  }

  const apiKey = process.env.NVIDIA_API_KEY?.trim();
  const model = opts.model?.trim() || process.env.NVIDIA_MODEL?.trim() || DEFAULT_NVIDIA_MODEL;

  if (!apiKey) {
    return {
      ok: false,
      content: "",
      error: "NVIDIA_API_KEY is not configured. Add NVIDIA_API_KEY in Settings > Secrets.",
      status: 503,
      latencyMs: 0,
      model,
      errorKind: "not-configured",
    };
  }

  const deadUntil = shared.modelDeadUntil.get(model) || 0;
  if (deadUntil > Date.now()) {
    const rem = Math.ceil((deadUntil - Date.now()) / 1000);
    return {
      ok: false,
      content: "",
      error: `NVIDIA model ${model} in dead-model cooldown (${rem}s remaining)`,
      status: 404,
      latencyMs: 0,
      model,
      errorKind: "model-not-found",
    };
  }

  if (!breakerClear(model)) {
    return {
      ok: false,
      content: "",
      error: `NVIDIA ${model} circuit breaker active (recent 429/503)`,
      status: 429,
      latencyMs: 0,
      model,
      errorKind: "quota",
    };
  }

  let lastResult: NvidiaCallResult | null = null;
  let totalAttemptsUsed = 0;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    totalAttemptsUsed++;
    const { result, transient, overload } = await callNvidiaOnce(apiKey, model, opts, started);
    lastResult = result;

    if (result.ok) {
      shared.lastUsedAt = new Date().toISOString();
      shared.lastError = null;
      return { ...result, retries: totalAttemptsUsed - 1 };
    }

    if (
      result.errorKind === "model-not-found" ||
      result.errorKind === "auth" ||
      result.errorKind === "empty" ||
      result.errorKind === "quota"
    ) {
      shared.lastError = (result.error || "NVIDIA error").slice(0, 200);
      if (overload) tripBreaker(model);
      return { ...result, retries: totalAttemptsUsed - 1 };
    }

    if (transient && attempt < MAX_RETRIES) {
      await sleep(RETRY_DELAYS_MS[attempt] ?? 1500);
      continue;
    }

    if (overload) tripBreaker(model);
    shared.lastError = (result.error || "NVIDIA error").slice(0, 200);
    return { ...result, retries: totalAttemptsUsed - 1 };
  }

  return { ...(lastResult as NvidiaCallResult), retries: totalAttemptsUsed - 1 };
}
