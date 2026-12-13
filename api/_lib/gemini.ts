// Thin fetch-based Gemini embeddings + generation client, usable from the
// Worker and from Node scripts (no SDK dependency). See
// docs/recommendations-v2.md.

import { normalizeVector } from "../../lib/plotlist/embeddingUtils";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../../lib/plotlist/embeddingDoc";
import { ApiError } from "./errors";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
// batchEmbedContents accepts up to 100 requests per call.
export const GEMINI_EMBED_BATCH_LIMIT = 100;

export type EmbeddingTaskType =
  | "RETRIEVAL_DOCUMENT"
  | "RETRIEVAL_QUERY"
  | "SEMANTIC_SIMILARITY";

type EmbedOptions = {
  apiKey?: string;
  taskType: EmbeddingTaskType;
  model?: string;
  dimensions?: number;
  maxAttempts?: number;
  interactive?: boolean;
};

function resolveApiKey(explicit?: string) {
  const apiKey = explicit ?? process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }
  return apiKey;
}

// Character-based estimate (~4 chars/token for this kind of English metadata
// text). Used for spend accounting only — billing truth lives with Google.
export function estimateEmbeddingTokens(text: string) {
  return Math.ceil(text.length / 4);
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function callWithRetry(url: string, body: unknown, maxAttempts: number, interactive: boolean) {
  const payload = JSON.stringify(body);
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), interactive ? 4500 : 30_000);
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
        signal: controller.signal,
      });
      if (response.ok) return await response.json() as any;
      await response.body?.cancel();
    } catch (error) {
      if (attempt >= maxAttempts || (interactive && controller.signal.aborted)) throw error;
    } finally {
      clearTimeout(timer);
    }
    const status = response?.status;
    const quota = status === 429;
    if (attempt >= maxAttempts || (status && status < 500 && status !== 408 && !quota) ||
        (interactive && quota)) {
      throw new Error(`Gemini embed failed (${status ?? "network"})`);
    }
    const backoff = interactive ? 150 : quota
      ? Math.min(20_000 * attempt, 120_000)
      : Math.min(1000 * 2 ** (attempt - 1), 15_000);
    await sleep(backoff + Math.floor(Math.random() * (interactive ? 100 : 500)));
  }
}

// Embeds up to GEMINI_EMBED_BATCH_LIMIT texts per API call and returns unit
// vectors (Gemini only pre-normalizes full-dimension output, so truncated
// dimensions must be re-normalized client-side).
export async function embedTexts(texts: string[], options: EmbedOptions): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }
  const apiKey = resolveApiKey(options.apiKey);
  const model = options.model ?? EMBEDDING_MODEL;
  const dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
  const maxAttempts = options.maxAttempts ?? 5;
  const url = `${GEMINI_BASE_URL}/models/${model}:batchEmbedContents?key=${apiKey}`;

  const vectors: number[][] = [];
  for (let offset = 0; offset < texts.length; offset += GEMINI_EMBED_BATCH_LIMIT) {
    const chunk = texts.slice(offset, offset + GEMINI_EMBED_BATCH_LIMIT);
    const payload = {
      requests: chunk.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        // Embedding 2 uses instructions in the input. Keep stored v2
        // documents and calibrated facet texts byte-for-byte stable.
        ...(model === "gemini-embedding-2" ? {} : { taskType: options.taskType }),
        outputDimensionality: dimensions,
      })),
    };
    const result = await callWithRetry(url, payload, maxAttempts, options.interactive === true);
    const embeddings = Array.isArray(result?.embeddings) ? result.embeddings : [];
    if (embeddings.length !== chunk.length) {
      throw new Error(
        `Gemini embed returned ${embeddings.length} embeddings for ${chunk.length} inputs`,
      );
    }
    for (const embedding of embeddings) {
      const values: number[] = Array.isArray(embedding?.values) ? embedding.values : [];
      if (values.length !== dimensions) {
        throw new Error(`Gemini embed returned ${values.length} dims (expected ${dimensions})`);
      }
      if (!values.every(Number.isFinite) || !values.some((value) => value !== 0)) {
        throw new Error("Gemini returned an invalid embedding");
      }
      vectors.push(normalizeVector(values));
    }
  }
  return vectors;
}

export async function embedText(text: string, options: EmbedOptions) {
  const [vector] = await embedTexts([text], options);
  return vector;
}

// Apply the search instruction only at query time. The stored v2 facet
// vectors have their own calibration against the existing catalog.
export function embedSearchQuery(query: string) {
  const text = query.replace(/\s+/g, " ").trim();
  if (!text) throw new Error("Empty embedding query");
  return embedText(`task: search result | query: ${text}`, {
    taskType: "RETRIEVAL_QUERY", interactive: true, maxAttempts: 2,
  });
}

// ── Structured generation (Ask Plotlist) ────────────────────────────────────

// The 2.5-era models 404 for this project's key ("no longer available to new
// users", verified 2026-07-25), so Ask runs on the 3.5 fast tier.
const GENERATION_MODEL = "gemini-3.5-flash-lite";
const GENERATION_FALLBACK_MODEL = "gemini-3.5-flash";

function extractJsonText(result: any): string {
  const parts = result?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
    .join("");
}

// One structured-output call: system + user prompt constrained by a Gemini
// responseSchema (OpenAPI-ish subset, uppercase type names). Retries the
// generation once on a JSON parse failure, then surfaces a 502 the ask
// pipeline can catch and degrade from. `model` overrides the default fast
// tier for callers whose output is globally cached (catch-up briefs) and so
// can afford a stronger model per generation.
export async function generateJson<T>(args: {
  system: string;
  user: string;
  schema: object;
  maxOutputTokens?: number;
  model?: string;
}): Promise<T> {
  const apiKey = resolveApiKey();
  const body = {
    systemInstruction: { parts: [{ text: args.system }] },
    contents: [{ role: "user", parts: [{ text: args.user }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: args.schema,
      temperature: 0.4,
      maxOutputTokens: args.maxOutputTokens ?? 1024,
    },
  };

  // Parsing and explanations are optional. Bound the total time spent on
  // them, including retries, so a stalled response cannot strand the picks.
  // Long-form catch-up generation explicitly supplies its own model.
  const signal = AbortSignal.timeout(args.model ? 30_000 : 6_000);
  const payload = JSON.stringify(body);
  const request = (model: string) => fetch(
    `${GEMINI_BASE_URL}/models/${model}:generateContent?key=${apiKey}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: payload, signal },
  );
  let lastError: Error | null = null;
  let model = args.model ?? GENERATION_MODEL;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let response = await request(model);
    if (response.status === 404 && model !== GENERATION_FALLBACK_MODEL) {
      await response.body?.cancel();
      model = GENERATION_FALLBACK_MODEL;
      response = await request(model);
    }
    if (!response.ok) {
      await response.body?.cancel();
      lastError = new Error(`Gemini generate failed (${response.status})`);
      if (response.status >= 500) continue;
      break;
    }
    const result = (await response.json()) as any;
    const usage = result?.usageMetadata;
    console.info(
      "[ask] llm",
      model,
      `prompt=${usage?.promptTokenCount ?? "?"}`,
      `output=${usage?.candidatesTokenCount ?? "?"}`,
      `total=${usage?.totalTokenCount ?? "?"}`,
    );
    try {
      return JSON.parse(extractJsonText(result)) as T;
    } catch {
      lastError = new Error("Invalid structured response");
    }
  }
  throw new ApiError(
    502,
    "ask_generation_failed",
    "The recommendation model returned an unusable response",
    lastError?.message,
  );
}
