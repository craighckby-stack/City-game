/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Adapted from craighckby-stack/V1 (src/lib/pipeline/llm/gemini-direct.ts)
 * Uses @google/genai SDK with per-model circuit-breaker cascade + optional GEMINI_PROXY_BASE_URL.
 */
import { GoogleGenAI } from "@google/genai";

export const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";

// Valid, non-deprecated model cascade (mirrors V1's per-model circuit-breaker cascade)
export const GEMINI_MODEL_CASCADE = [
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

const CIRCUIT_BREAKER_COOLDOWN_MS = 15_000;
const CIRCUIT_BREAKER_COOLDOWN_MAX_MS = 10 * 60 * 1000;
const MAX_RETRIES = 2;
const RETRY_DELAYS_MS = [500, 1500];
const JITTER_MS = 200;

export interface GeminiCallResult {
  ok: boolean;
  content: string;
  error?: string;
  status?: number;
  retryAfterSeconds?: number;
  latencyMs: number;
  model: string;
  errorKind?:
    | "location-block"
    | "quota"
    | "auth"
    | "network"
    | "model-not-found"
    | "blocked-content"
    | "empty"
    | "transient"
    | "http"
    | "not-configured";
  retries?: number;
}

const __geminiSharedSlot = globalThis as unknown as {
  __geminiDirectShared?: {
    modelCircuitBreakers: Map<string, number>;
    lastUsedAt: string | null;
    lastError: string | null;
  };
};

if (!__geminiSharedSlot.__geminiDirectShared) {
  __geminiSharedSlot.__geminiDirectShared = {
    modelCircuitBreakers: new Map<string, number>(),
    lastUsedAt: null,
    lastError: null,
  };
}

const shared = __geminiSharedSlot.__geminiDirectShared;

function breakerClear(model: string): boolean {
  const until = shared.modelCircuitBreakers.get(model);
  if (!until) return true;
  if (Date.now() >= until) {
    shared.modelCircuitBreakers.delete(model);
    return true;
  }
  return false;
}

function tripBreaker(model: string, cooldownMsOverride?: number | null): void {
  let ms = CIRCUIT_BREAKER_COOLDOWN_MS;
  if (typeof cooldownMsOverride === "number" && cooldownMsOverride > 0) {
    ms = Math.min(Math.max(cooldownMsOverride, CIRCUIT_BREAKER_COOLDOWN_MS), CIRCUIT_BREAKER_COOLDOWN_MAX_MS);
  }
  shared.modelCircuitBreakers.set(model, Date.now() + ms);
}

export function geminiHealthSnapshot() {
  const breakers: Record<string, number> = {};
  for (const [model, until] of shared.modelCircuitBreakers) {
    if (until > Date.now()) breakers[model] = until;
  }
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY)?.trim();
  return {
    configured: Boolean(apiKey),
    disabled: process.env.GEMINI_DISABLED === "true",
    proxyConfigured: Boolean(process.env.GEMINI_PROXY_BASE_URL?.trim()),
    model: process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    breakers,
    lastUsedAt: shared.lastUsedAt,
    lastError: shared.lastError,
  };
}

function sleep(ms: number): Promise<void> {
  const jitter = Math.floor(Math.random() * JITTER_MS);
  return new Promise((r) => setTimeout(r, ms + jitter));
}

export function parseGeminiErrorDetails(error: any): {
  status: number;
  message: string;
  retryAfterMs: number | null;
  errorKind: GeminiCallResult["errorKind"];
} {
  const rawMessage = error?.message || String(error || "Unknown Gemini error");
  let status = Number(error?.status || error?.code || 0);
  let retryAfterMs: number | null = null;

  try {
    const jsonMatch = rawMessage.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      const errObj = parsed?.error || parsed;
      if (!status && errObj?.code) status = Number(errObj.code);
      if (Array.isArray(errObj?.details)) {
        for (const detail of errObj.details) {
          const raw = detail?.retryDelay ?? detail?.retryDelay_v2;
          if (typeof raw === "string") {
            const m = /^(\d+(?:\.\d+)?)\s*(s|ms)$/i.exec(raw.trim());
            if (m) {
              const val = Number.parseFloat(m[1]);
              const unit = m[2].toLowerCase();
              if (Number.isFinite(val) && val >= 0) {
                retryAfterMs = unit === "s" ? val * 1000 : val;
              }
            }
          }
        }
      }
    }
  } catch {}

  if (!status && /429|RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) status = 429;
  if (!status && /403|PERMISSION_DENIED/i.test(rawMessage)) status = 403;
  if (!status && /400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(rawMessage)) status = 400;
  if (!status && /404|NOT_FOUND/i.test(rawMessage)) status = 404;
  if (!status && /503|UNAVAILABLE|overloaded/i.test(rawMessage)) status = 503;
  if (!status || status < 400 || status >= 600) status = 500;

  if (status === 429 && retryAfterMs === null) {
    const retryMatch = rawMessage.match(/retry in\s+([\d.]+)s/i);
    if (retryMatch) {
      retryAfterMs = Math.ceil(Number(retryMatch[1])) * 1000;
    }
  }

  let errorKind: GeminiCallResult["errorKind"] = "http";
  if (/FAILED_PRECONDITION/i.test(rawMessage) && /location/i.test(rawMessage)) {
    errorKind = "location-block";
  } else if (status === 401 || status === 403 || status === 400) {
    errorKind = "auth";
  } else if (status === 429) {
    errorKind = "quota";
  } else if (status === 404 || /not found|deprecated|discontinued/i.test(rawMessage)) {
    errorKind = "model-not-found";
  } else if (status === 502 || status === 503 || status === 504 || /overloaded|temporarily/i.test(rawMessage)) {
    errorKind = "transient";
  }

  return { status, message: rawMessage, retryAfterMs, errorKind };
}

async function callGeminiOnce(
  apiKey: string,
  model: string,
  opts: {
    systemPrompt: string;
    userPrompt: string;
    responseSchema?: Record<string, unknown>;
    temperature?: number;
  },
  started: number
): Promise<{
  result: GeminiCallResult;
  transient: boolean;
  overload: boolean;
  retryAfterMs: number | null;
}> {
  const proxyBase = process.env.GEMINI_PROXY_BASE_URL?.replace(/\/$/, "");

  try {
    // Optional geo-bypass direct REST proxy from V1 (when GEMINI_PROXY_BASE_URL is set)
    if (proxyBase) {
      const url = `${proxyBase}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const generationConfig: Record<string, unknown> = {};
      if (opts.responseSchema) {
        generationConfig.responseMimeType = "application/json";
        generationConfig.responseSchema = opts.responseSchema;
      }
      if (opts.temperature !== undefined && !model.startsWith("gemini-4")) {
        generationConfig.temperature = opts.temperature;
      }
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: opts.systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: opts.userPrompt }] }],
          generationConfig,
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw { status: res.status, message: errText };
      }
      const data: any = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!text.trim()) {
        return {
          result: {
            ok: false,
            content: "",
            error: "Gemini returned empty response",
            status: 502,
            latencyMs: Math.round(performance.now() - started),
            model,
            errorKind: "empty",
          },
          transient: false,
          overload: false,
          retryAfterMs: null,
        };
      }
      return {
        result: {
          ok: true,
          content: text,
          status: 200,
          latencyMs: Math.round(performance.now() - started),
          model,
        },
        transient: false,
        overload: false,
        retryAfterMs: null,
      };
    }

    // Standard @google/genai SDK call
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const config: Record<string, unknown> = {
      systemInstruction: opts.systemPrompt,
    };
    if (opts.responseSchema) {
      config.responseMimeType = "application/json";
      config.responseSchema = opts.responseSchema;
    }
    if (opts.temperature !== undefined && !model.startsWith("gemini-4")) {
      config.temperature = opts.temperature;
    }

    const response = await ai.models.generateContent({
      model,
      contents: opts.userPrompt,
      config,
    });

    const text = response?.text || "";
    if (!text.trim()) {
      return {
        result: {
          ok: false,
          content: "",
          error: "Gemini returned empty response",
          status: 502,
          latencyMs: Math.round(performance.now() - started),
          model,
          errorKind: "empty",
        },
        transient: false,
        overload: false,
        retryAfterMs: null,
      };
    }

    return {
      result: {
        ok: true,
        content: text,
        status: 200,
        latencyMs: Math.round(performance.now() - started),
        model,
      },
      transient: false,
      overload: false,
      retryAfterMs: null,
    };
  } catch (error: any) {
    const parsed = parseGeminiErrorDetails(error);
    const transient = parsed.errorKind === "transient";
    const overload = parsed.errorKind === "quota" || parsed.errorKind === "transient";
    return {
      result: {
        ok: false,
        content: "",
        error: parsed.message,
        status: parsed.status,
        retryAfterSeconds: parsed.retryAfterMs ? Math.ceil(parsed.retryAfterMs / 1000) : undefined,
        latencyMs: Math.round(performance.now() - started),
        model,
        errorKind: parsed.errorKind,
      },
      transient,
      overload,
      retryAfterMs: parsed.retryAfterMs,
    };
  }
}

export async function geminiDirectComplete(opts: {
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
}): Promise<GeminiCallResult> {
  const started = performance.now();

  if (process.env.GEMINI_DISABLED === "true") {
    return {
      ok: false,
      content: "",
      error: "Gemini disabled (GEMINI_DISABLED=true)",
      status: 503,
      latencyMs: 0,
      model: "",
      errorKind: "not-configured",
    };
  }

  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY)?.trim();
  const primaryModel = opts.model?.trim() || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return {
      ok: false,
      content: "",
      error: "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in Settings > Secrets.",
      status: 503,
      latencyMs: 0,
      model: primaryModel,
      errorKind: "not-configured",
    };
  }

  const cascade = Array.from(new Set([primaryModel, ...GEMINI_MODEL_CASCADE]));
  const modelsToTry = cascade.filter((m) => breakerClear(m));

  if (modelsToTry.length === 0) {
    let minWaitMs = 15_000;
    for (const m of cascade) {
      const until = shared.modelCircuitBreakers.get(m);
      if (until && until > Date.now()) {
        minWaitMs = Math.min(minWaitMs, until - Date.now());
      }
    }
    const retryAfterSeconds = Math.max(1, Math.ceil(minWaitMs / 1000));
    return {
      ok: false,
      content: "",
      error: `All Gemini cascade models are in rate-limit cooldown. Retrying in ${retryAfterSeconds}s.`,
      status: 429,
      retryAfterSeconds,
      latencyMs: 0,
      model: primaryModel,
      errorKind: "quota",
      retries: 0,
    };
  }

  let lastResult: GeminiCallResult | null = null;
  let totalAttemptsUsed = 0;

  for (const modelCandidate of modelsToTry) {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      totalAttemptsUsed++;
      const { result, transient, overload, retryAfterMs } = await callGeminiOnce(
        apiKey,
        modelCandidate,
        opts,
        started
      );
      lastResult = result;

      if (result.ok) {
        shared.lastUsedAt = new Date().toISOString();
        shared.lastError = null;
        return { ...result, retries: totalAttemptsUsed - 1 };
      }

      if (result.errorKind === "location-block" || result.errorKind === "auth" || result.errorKind === "empty") {
        shared.lastError = (result.error || "Gemini error").slice(0, 200);
        return { ...result, retries: totalAttemptsUsed - 1 };
      }

      if (result.errorKind === "model-not-found") {
        break; // try next model in cascade
      }

      if (overload) {
        if (transient && attempt < MAX_RETRIES) {
          await sleep(RETRY_DELAYS_MS[attempt] ?? 1500);
          continue;
        }
        tripBreaker(modelCandidate, retryAfterMs);
        break; // try next model in cascade
      }

      shared.lastError = (result.error || "Gemini error").slice(0, 200);
      return { ...result, retries: totalAttemptsUsed - 1 };
    }
  }

  shared.lastError = (lastResult?.error || "Gemini cascade exhausted").slice(0, 200);
  return { ...(lastResult as GeminiCallResult), retries: totalAttemptsUsed - 1 };
}
