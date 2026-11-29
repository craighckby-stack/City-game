/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import { completeWithLlmChain, getLlmStatusSnapshot } from "./server/llmRouter";
import { getGenomeSnapshot, evolveGenome, resetGenome } from "./server/genome";
import { getGithubSyncStatus } from "./server/githubSync";
import {
  listEditableFiles,
  readWorkspaceFile,
  writeWorkspaceFile,
  getCodeMutatorSnapshot,
  evolveCodeLive,
  revertCodeMutation,
  syncWorkspaceFilesToGithub,
} from "./server/codeMutator";

class BoundedMap<K, V> extends Map<K, V> {
  maxEntries: number;
  constructor(maxEntries: number) {
    super();
    this.maxEntries = maxEntries;
  }
  set(key: K, value: V): this {
    if (this.has(key)) {
      this.delete(key);
    } else if (this.size >= this.maxEntries) {
      const oldest = this.keys().next().value;
      if (oldest !== undefined) this.delete(oldest);
    }
    return super.set(key, value);
  }
}


function stripHttpOptions(val: any): any {
  if (!val || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(stripHttpOptions);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (
      k === "httpOptions" ||
      k === "http_options" ||
      k === "__proto__" ||
      k === "constructor" ||
      k === "prototype" ||
      k === "cachedContent" ||
      k === "cached_content" ||
      k === "fileSearch" ||
      k === "file_search" ||
      k === "corpora" ||
      k === "semanticRetriever" ||
      k === "semantic_retriever"
    ) continue;
    if ((k === "fileData" || k === "file_data") && v && typeof v === "object") {
      const rawU = (v as any).fileUri ?? (v as any).file_uri;
      const u = typeof rawU === "string" ? rawU.trim() : "";
      if (!/^https:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(u)) continue;
    }
    out[k] = stripHttpOptions(v);
  }
  return out;
}


const MODEL_UPGRADES: Record<string, string> = {
  "gemini-2.5-flash": "gemini-3-flash-preview",
  "gemini-2.5-pro": "gemini-3.1-pro-preview",
  "gemini-3-pro-preview": "gemini-3.1-pro-preview",
  "gemini-2.0-flash": "gemini-3-flash-preview",
  "gemini-2.0-flash-exp": "gemini-3-flash-preview",
};

const ALLOWED_MODEL_RE = /^(?!.*\.\.)(?:models\/)?(?:gemini-|imagen-|veo-|lyria-|learnlm-|text-embedding-|gemini-embedding-)[a-zA-Z0-9._-]+$/;

function resolveModel(model?: string): string {
  const candidate = !model ? "gemini-3-flash-preview" : MODEL_UPGRADES[model] || model;
  if (!ALLOWED_MODEL_RE.test(candidate)) {
    throw new Error(`Disallowed model: ${candidate}`);
  }
  return candidate;
}

function serializeGenerateContentResponse(r: any) {
  return {
    candidates: r?.candidates,
    promptFeedback: r?.promptFeedback,
    usageMetadata: r?.usageMetadata,
    modelVersion: r?.modelVersion,
    responseId: r?.responseId,
    text: r?.text,
    functionCalls: r?.functionCalls,
    data: r?.data,
    executableCode: r?.executableCode,
    codeExecutionResult: r?.codeExecutionResult,
  };
}

const chats = new BoundedMap<string, any>(200);
const videoOps = new BoundedMap<string, { op: any; ownerKey: string }>(100);

function getClientKey(req: any): string {
  const raw = req?.headers?.["x-client-id"];
  if (typeof raw === "string" && /^[a-zA-Z0-9_-]{8,128}$/.test(raw.trim())) {
    return `cid:${raw.trim()}`;
  }
  const xffParts = String(req?.headers?.["x-forwarded-for"] || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const xff = xffParts.length >= 2 ? xffParts[xffParts.length - 2] : (xffParts[0] || "");
  return `ip:${xff || req?.ip || req?.socket?.remoteAddress || "unknown"}`;
}

let upstreamCooldownUntil = 0;

function parseGeminiError(error: any): { status: number; message: string; retryAfterSeconds?: number } {
  const rawMessage = error?.message || String(error || "Unknown error");
  let status = Number(error?.status || error?.code || 0);
  let retryAfterSeconds: number | undefined;

  try {
    const jsonMatch = rawMessage.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      const errObj = parsed?.error || parsed;
      if (!status && errObj?.code) status = Number(errObj.code);
      if (Array.isArray(errObj?.details)) {
        for (const detail of errObj.details) {
          if (typeof detail?.retryDelay === "string") {
            const secMatch = detail.retryDelay.match(/(\d+)/);
            if (secMatch) retryAfterSeconds = Number(secMatch[1]);
          }
        }
      }
    }
  } catch {}

  if (!status && /429|RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) status = 429;
  if (!status && /403|PERMISSION_DENIED/i.test(rawMessage)) status = 403;
  if (!status && /400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(rawMessage)) status = 400;
  if (!status && /404|NOT_FOUND/i.test(rawMessage)) status = 404;
  if (!status || status < 400 || status >= 600) status = 500;

  if (status === 429 && !retryAfterSeconds) {
    const retryMatch = rawMessage.match(/retry in\s+([\d.]+)s/i);
    retryAfterSeconds = retryMatch ? Math.ceil(Number(retryMatch[1])) : 30;
  }

  return { status, message: rawMessage, retryAfterSeconds };
}

function createAiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 2);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === "object") {
      req.body = stripHttpOptions(req.body);
    }
    next();
  });

  for (const dir of ["examples", "assets", "public"]) {
    const dirPath = path.join(process.cwd(), dir);
    if (fs.existsSync(dirPath)) {
      app.use(`/${dir}`, express.static(dirPath));
    }
  }

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/llm/status", (_req, res) => {
    res.json(getLlmStatusSnapshot());
  });

  // --- Genome Loop: rules-level mutation endpoints ---
  app.get("/api/genome", (_req, res) => {
    res.json(getGenomeSnapshot());
  });

  app.post("/api/genome/evolve", async (req, res): Promise<any> => {
    try {
      const b = req.body || {};
      const result = await evolveGenome({
        stats: {
          day: Number(b.day) || 1,
          money: Number(b.money) || 0,
          population: Number(b.population) || 0,
        },
        buildingCounts:
          b.buildingCounts && typeof b.buildingCounts === "object" && !Array.isArray(b.buildingCounts)
            ? b.buildingCounts
            : {},
        provider: typeof b.provider === "string" ? b.provider : undefined,
        nvidiaModel: typeof b.nvidiaModel === "string" ? b.nvidiaModel : undefined,
        geminiModel: typeof b.geminiModel === "string" ? b.geminiModel : undefined,
      });
      return res.json(result);
    } catch (error: any) {
      console.error("[Backend] /api/genome/evolve error:", error);
      return res.status(500).json({ error: error?.message || "Genome evolution failed." });
    }
  });

  app.post("/api/genome/reset", (_req, res) => {
    res.json(resetGenome());
  });

  // --- Live Code Mutator: unrestricted file-level self-modification endpoints ---
  app.get("/api/code/files", (_req, res) => {
    res.json({ files: listEditableFiles() });
  });

  app.get("/api/code/file", (req, res): any => {
    const filePath = typeof req.query.path === "string" ? req.query.path : "";
    const file = readWorkspaceFile(filePath);
    if (!file) {
      return res.status(404).json({ error: "File not found or not editable." });
    }
    return res.json(file);
  });

  app.post("/api/code/file", async (req, res): Promise<any> => {
    try {
      const b = req.body || {};
      const result = await writeWorkspaceFile({
        path: String(b.path || ""),
        content: typeof b.content === "string" ? b.content : "",
        verify: b.verify !== false,
        reasoning: typeof b.reasoning === "string" ? b.reasoning : undefined,
      });
      return res.status(result.applied ? 200 : 400).json(result);
    } catch (error: any) {
      console.error("[Backend] /api/code/file error:", error);
      return res.status(500).json({ error: error?.message || "Failed to write file." });
    }
  });

  app.get("/api/code/status", (_req, res) => {
    res.json(getCodeMutatorSnapshot());
  });

  app.post("/api/code/evolve", async (req, res): Promise<any> => {
    try {
      const b = req.body || {};
      const result = await evolveCodeLive({
        stats: {
          day: Number(b.day) || 1,
          money: Number(b.money) || 0,
          population: Number(b.population) || 0,
        },
        eraName: typeof b.eraName === "string" ? b.eraName : undefined,
        buildingCounts:
          b.buildingCounts && typeof b.buildingCounts === "object" && !Array.isArray(b.buildingCounts)
            ? b.buildingCounts
            : {},
        targetFiles: Array.isArray(b.targetFiles) ? b.targetFiles.map(String) : undefined,
        instruction: typeof b.instruction === "string" ? b.instruction : undefined,
        skipVerify: Boolean(b.skipVerify),
        provider: typeof b.provider === "string" ? b.provider : undefined,
        nvidiaModel: typeof b.nvidiaModel === "string" ? b.nvidiaModel : undefined,
        geminiModel: typeof b.geminiModel === "string" ? b.geminiModel : undefined,
      });
      return res.json(result);
    } catch (error: any) {
      console.error("[Backend] /api/code/evolve error:", error);
      return res.status(500).json({ error: error?.message || "Live code evolution failed." });
    }
  });

  app.post("/api/code/revert", async (req, res): Promise<any> => {
    try {
      const run = req.body?.run !== undefined ? Number(req.body.run) : undefined;
      const result = await revertCodeMutation(Number.isFinite(run) ? run : undefined);
      return res.status(result.reverted ? 200 : 400).json(result);
    } catch (error: any) {
      console.error("[Backend] /api/code/revert error:", error);
      return res.status(500).json({ error: error?.message || "Failed to revert code mutation." });
    }
  });

  app.post("/api/code/github/sync", async (req, res): Promise<any> => {
    try {
      const b = req.body || {};
      const result = await syncWorkspaceFilesToGithub({
        path: typeof b.path === "string" ? b.path : undefined,
        paths: Array.isArray(b.paths) ? b.paths.map(String) : undefined,
        message: typeof b.message === "string" ? b.message : undefined,
      });
      if (result.skipped) {
        return res.status(503).json(result);
      }
      return res.status(result.synced ? 200 : 400).json(result);
    } catch (error: any) {
      console.error("[Backend] /api/code/github/sync error:", error);
      return res.status(500).json({ error: error?.message || "Failed to sync files to GitHub." });
    }
  });

  app.post("/api/code/github/config", async (req, res): Promise<any> => {
    try {
      const { token, repo, branch } = req.body || {};
      if (typeof token === "string") {
        process.env.GITHUB_TOKEN = token.trim();
      }
      if (typeof repo === "string" && repo.trim()) {
        process.env.GITHUB_REPO = repo.trim();
      }
      if (typeof branch === "string" && branch.trim()) {
        process.env.GITHUB_BRANCH = branch.trim();
      }
      return res.json({ success: true, status: getGithubSyncStatus() });
    } catch (error: any) {
      console.error("[Backend] /api/code/github/config error:", error);
      return res.status(500).json({ error: error?.message || "Failed to update GitHub config." });
    }
  });

  app.post("/api/llm/generate", async (req, res): Promise<any> => {
    try {
      const { provider, nvidiaModel, geminiModel, systemPrompt, userPrompt, responseSchema, temperature } = req.body || {};
      const result = await completeWithLlmChain({
        provider,
        nvidiaModel,
        geminiModel,
        systemPrompt: typeof systemPrompt === "string" ? systemPrompt : "",
        userPrompt: typeof userPrompt === "string" ? userPrompt : "",
        responseSchema: responseSchema && typeof responseSchema === "object" ? responseSchema : undefined,
        temperature: typeof temperature === "number" ? temperature : undefined,
      });

      if (result.ok === true) {
        return res.json(result.data);
      }

      const errResult = result as { ok: false; status: number; error: string; retryAfterSeconds?: number };
      if (errResult.status === 429) {
        console.warn(`[Backend] /api/llm/generate rate limited (429): ${errResult.error}`);
      } else if (errResult.status === 503) {
        console.warn(`[Backend] /api/llm/generate unavailable (503): ${errResult.error}`);
      } else {
        console.error(`[Backend] /api/llm/generate error (${errResult.status}):`, errResult.error);
      }
      return res.status(errResult.status).json({
        error: errResult.error,
        status: errResult.status,
        retryAfterSeconds: errResult.retryAfterSeconds,
      });
    } catch (error: any) {
      console.error("[Backend] /api/llm/generate unexpected error:", error);
      return res.status(500).json({ error: error?.message || "Failed to generate LLM response.", status: 500 });
    }
  });

  app.post("/api/generate-content", async (req, res): Promise<any> => {
    try {
      const now = Date.now();
      if (now < upstreamCooldownUntil) {
        const retryAfterSeconds = Math.max(1, Math.ceil((upstreamCooldownUntil - now) / 1000));
        return res.status(429).json({
          error: `Gemini API rate limit cooldown active. Retrying in ${retryAfterSeconds}s.`,
          status: 429,
          retryAfterSeconds,
        });
      }

      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
          status: 503,
        });
      }
      const ai = createAiClient(apiKey);
      const params = { ...req.body, model: resolveModel(req.body?.model) };
      const response = await ai.models.generateContent(params);
      return res.json(serializeGenerateContentResponse(response));
    } catch (error: any) {
      const parsed = parseGeminiError(error);
      if (parsed.status === 429) {
        const waitSec = Math.max(5, parsed.retryAfterSeconds || 30);
        upstreamCooldownUntil = Date.now() + waitSec * 1000;
        console.warn(`[Backend] /api/generate-content rate limited (429). Cooldown for ${waitSec}s.`);
      } else {
        console.error("[Backend] /api/generate-content error:", error);
      }
      return res.status(parsed.status).json({
        error: parsed.message || "Failed to generate content.",
        status: parsed.status,
        retryAfterSeconds: parsed.retryAfterSeconds,
      });
    }
  });

  app.post("/api/generate-content-stream", async (req, res): Promise<any> => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
          status: 503,
        });
      }
      const ai = createAiClient(apiKey);
      const params = { ...req.body, model: resolveModel(req.body?.model) };
      const stream = await ai.models.generateContentStream(params);
      res.setHeader("Content-Type", "application/x-ndjson");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      for await (const chunk of stream) {
        res.write(JSON.stringify(serializeGenerateContentResponse(chunk)) + "\n");
      }
      res.end();
    } catch (error: any) {
      console.error("[Backend] /api/generate-content-stream error:", error);
      if (!res.headersSent) {
        return res.status(500).json({ error: error.message || "Failed to stream content." });
      }
      res.end();
    }
  });

  app.post("/api/chat-message", async (req, res): Promise<any> => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
        });
      }
      const { sessionId, model, config, history, message, msgConfig } = req.body || {};
      const ai = new GoogleGenAI({ apiKey });
      const chatKey = sessionId ? `${getClientKey(req)}:${String(sessionId).slice(0, 128)}` : "";
      let chat = chatKey ? chats.get(chatKey) : undefined;
      if (!chat) {
        chat = ai.chats.create({
          model: resolveModel(model),
          config,
          history,
        });
        if (chatKey) chats.set(chatKey, chat);
      }
      const response = await chat.sendMessage({ message, config: msgConfig });
      return res.json(serializeGenerateContentResponse(response));
    } catch (error: any) {
      console.error("[Backend] /api/chat-message error:", error);
      return res.status(500).json({ error: error.message || "Failed to send chat message." });
    }
  });

  app.post("/api/chat-stream", async (req, res): Promise<any> => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
        });
      }
      const { sessionId, model, config, history, message, msgConfig } = req.body || {};
      const ai = new GoogleGenAI({ apiKey });
      const chatKey = sessionId ? `${getClientKey(req)}:${String(sessionId).slice(0, 128)}` : "";
      let chat = chatKey ? chats.get(chatKey) : undefined;
      if (!chat) {
        chat = ai.chats.create({
          model: resolveModel(model),
          config,
          history,
        });
        if (chatKey) chats.set(chatKey, chat);
      }
      const stream = await chat.sendMessageStream({ message, config: msgConfig });
      res.setHeader("Content-Type", "application/x-ndjson");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      for await (const chunk of stream) {
        res.write(JSON.stringify(serializeGenerateContentResponse(chunk)) + "\n");
      }
      res.end();
    } catch (error: any) {
      console.error("[Backend] /api/chat-stream error:", error);
      if (!res.headersSent) {
        return res.status(500).json({ error: error.message || "Failed to stream chat message." });
      }
      res.end();
    }
  });

  app.post("/api/generate-images", async (req, res): Promise<any> => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
        });
      }
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateImages({ ...req.body, model: resolveModel(req.body?.model || "imagen-3.0-generate-002") });
      return res.json(response);
    } catch (error: any) {
      console.error("[Backend] /api/generate-images error:", error);
      return res.status(500).json({ error: error.message || "Failed to generate images." });
    }
  });

  app.post("/api/generate-videos", async (req, res): Promise<any> => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
        });
      }
      const ai = new GoogleGenAI({ apiKey });
      const body = { ...req.body };
      delete body.video;
      if (body.video && typeof body.video === 'object') { const c = { ...body.video }; delete c.uri; delete c.videoUri; body.video = Object.keys(c).length ? c : undefined; }
      delete body.source;
      body.model = resolveModel(body.model || "veo-3.1-fast-generate-preview");
      const op = await ai.models.generateVideos(body);
      if (op.name) {
        videoOps.set(op.name, { op, ownerKey: getClientKey(req) });
      }
      return res.json({
        name: op.name,
        done: op.done,
        metadata: op.metadata,
        error: op.error,
        response: op.response,
      });
    } catch (error: any) {
      console.error("[Backend] /api/generate-videos error:", error);
      return res.status(500).json({ error: error.message || "Failed to start video generation." });
    }
  });

  app.post("/api/videos-operation", async (req, res): Promise<any> => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: "API key is not configured. Please add your GEMINI_API_KEY in Settings > Secrets.",
        });
      }
      const ai = new GoogleGenAI({ apiKey });
      const opName = req.body?.operation?.name;
      const storedOp = opName ? videoOps.get(opName) : undefined;
      if (!storedOp) {
        return res.status(404).json({ error: "Video operation not found on server." });
      }
      // storedOp is the { op, ownerKey } wrapper; the SDK wants the operation itself.
      const op = await ai.operations.getVideosOperation({ operation: storedOp.op });
      if (op.name) {
        videoOps.set(op.name, { op, ownerKey: getClientKey(req) });
      }
      const responseCopy = op.response ? JSON.parse(JSON.stringify(op.response)) : undefined;
      if (op.done && responseCopy?.generatedVideos) {
        for (const gv of responseCopy.generatedVideos) {
          if (gv.video?.uri) {
            gv.video.uri = `/api/video-download?uri=${encodeURIComponent(gv.video.uri)}`;
          }
        }
      }
      return res.json({
        name: op.name,
        done: op.done,
        metadata: op.metadata,
        error: op.error,
        response: responseCopy,
      });
    } catch (error: any) {
      console.error("[Backend] /api/videos-operation error:", error);
      return res.status(500).json({ error: error.message || "Failed to poll video operation." });
    }
  });

  app.get("/api/video-download", (_req, res) => {
    res.status(404).json({ error: "Video download is not enabled for this applet." });
  });

  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (process.env.NODE_ENV !== "production") {
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });
    app.use(viteServer.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(["/server.cjs", "/server.cjs.map"], (_req: any, res: any) => res.status(404).end());
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Backend] Server running on http://localhost:${PORT}`);
  });

  httpServer.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[Backend] Port ${PORT} is already in use.`);
      process.exit(1);
    }
    console.error("[Backend] HTTP server error:", err);
    process.exit(1);
  });

  const shutdown = async () => {
    try {
      await viteServer?.close();
    } catch {}
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

startServer();
