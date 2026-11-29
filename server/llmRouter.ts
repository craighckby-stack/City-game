/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified V1 LLM Router: NVIDIA NIM -> Gemini Cascade failover + manual provider selection.
 */
import { nvidiaComplete, nvidiaHealthSnapshot, toStandardJsonSchema } from "./nvidiaDirect";
import { geminiDirectComplete, geminiHealthSnapshot } from "./geminiDirect";

export type LlmProviderMode = "auto" | "nvidia" | "gemini";

export interface UnifiedLlmRequest {
  provider?: LlmProviderMode;
  nvidiaModel?: string;
  geminiModel?: string;
  systemPrompt: string;
  userPrompt: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxTokens?: number;
}

export interface UnifiedLlmResponse {
  text: string;
  providerUsed: "nvidia" | "gemini";
  modelUsed: string;
  latencyMs: number;
  fallbackFrom?: string;
}

const MODEL_ID_RE = /^[a-zA-Z0-9._/-]{1,120}$/;

function sanitizeModelId(val?: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  if (!trimmed || !MODEL_ID_RE.test(trimmed) || trimmed.includes("..")) return undefined;
  return trimmed;
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) {
    return fence[1].trim();
  }
  const objMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objMatch) {
    return objMatch[0];
  }
  return trimmed;
}

export function getLlmStatusSnapshot() {
  return {
    nvidia: nvidiaHealthSnapshot(),
    gemini: geminiHealthSnapshot(),
  };
}

export async function completeWithLlmChain(req: UnifiedLlmRequest): Promise<{
  ok: true;
  data: UnifiedLlmResponse;
} | {
  ok: false;
  status: number;
  error: string;
  retryAfterSeconds?: number;
}> {
  const provider: LlmProviderMode =
    req.provider === "nvidia" || req.provider === "gemini" ? req.provider : "auto";
  const nvidiaModel = sanitizeModelId(req.nvidiaModel);
  const geminiModel = sanitizeModelId(req.geminiModel);

  const systemPrompt = String(req.systemPrompt || "").slice(0, 16_000);
  const userPrompt = String(req.userPrompt || "").slice(0, 90_000);
  if (!userPrompt.trim()) {
    return { ok: false, status: 400, error: "userPrompt is required." };
  }

  let fallbackFrom: string | undefined;

  // --- Leg 1: NVIDIA NIM (when provider === "nvidia" or "auto") ---
  if (provider === "nvidia" || provider === "auto") {
    const nvSnap = nvidiaHealthSnapshot();
    if (nvSnap.configured && !nvSnap.disabled) {
      const guidedJson = req.responseSchema ? toStandardJsonSchema(req.responseSchema) : undefined;
      const schemaInstruction = guidedJson
        ? `${systemPrompt}\n\nRespond ONLY with valid JSON matching this schema:\n${JSON.stringify(guidedJson)}`
        : systemPrompt;

      const nvRes = await nvidiaComplete({
        model: nvidiaModel,
        systemPrompt: schemaInstruction,
        userPrompt,
        temperature: req.temperature ?? 0.3,
        maxTokens: req.maxTokens,
        guidedJson,
      });

      if (nvRes.ok) {
        const text = req.responseSchema ? extractJsonText(nvRes.content) : nvRes.content;
        return {
          ok: true,
          data: {
            text,
            providerUsed: "nvidia",
            modelUsed: nvRes.model,
            latencyMs: nvRes.latencyMs,
          },
        };
      }

      if (provider === "nvidia") {
        return {
          ok: false,
          status: nvRes.status || 502,
          error: nvRes.error || "NVIDIA NIM call failed.",
        };
      }

      fallbackFrom = `nvidia:${nvRes.errorKind || "error"}`;
    } else if (provider === "nvidia") {
      return {
        ok: false,
        status: 503,
        error: "NVIDIA_API_KEY is not configured on the server. Add NVIDIA_API_KEY in Settings > Secrets.",
      };
    }
  }

  // --- Leg 2: Gemini Direct Cascade (when provider === "gemini" or fallback from "auto") ---
  const gemRes = await geminiDirectComplete({
    model: geminiModel,
    systemPrompt,
    userPrompt,
    responseSchema: req.responseSchema,
    temperature: req.temperature,
  });

  if (gemRes.ok) {
    return {
      ok: true,
      data: {
        text: gemRes.content,
        providerUsed: "gemini",
        modelUsed: gemRes.model,
        latencyMs: gemRes.latencyMs,
        fallbackFrom,
      },
    };
  }

  return {
    ok: false,
    status: gemRes.status || 502,
    error: gemRes.error || "Gemini API call failed.",
    retryAfterSeconds: gemRes.retryAfterSeconds,
  };
}
