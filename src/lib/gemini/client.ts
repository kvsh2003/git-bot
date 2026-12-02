import { GoogleGenAI } from "@google/genai";
import { getEnv } from "@/config/env";
import { logger } from "@/lib/logger";

let cachedClient: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  return Boolean(getEnv().GEMINI_API_KEY);
}

export function getGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  if (apiKeyOverride && apiKeyOverride.trim().length > 0) {
    return new GoogleGenAI({ apiKey: apiKeyOverride.trim() });
  }
  if (cachedClient) return cachedClient;
  const env = getEnv();
  if (!env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured");
  }
  cachedClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return cachedClient;
}

export function resetGeminiClientCache(): void {
  cachedClient = null;
}

export interface GeminiGenerateOptions {
  systemInstruction: string;
  userPrompt: string;
  model?: string;
  fallbackModel?: string;
  timeoutMs?: number;
  apiKeyOverride?: string;
}

export interface GeminiGenerateResult {
  text: string;
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  latencyMs: number;
}

async function callSingleModel(
  client: GoogleGenAI,
  model: string,
  systemInstruction: string,
  userPrompt: string,
  timeoutMs: number
): Promise<GeminiGenerateResult> {
  const startedAt = Date.now();

  const requestPromise = client.models.generateContent({
    model,
    contents: userPrompt,
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      temperature: 0.1,
    },
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Gemini request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
  });

  const response = await Promise.race([requestPromise, timeoutPromise]);
  const text = response.text ?? "";
  const usage = response.usageMetadata;

  return {
    text,
    modelUsed: model,
    inputTokens: usage?.promptTokenCount ?? 0,
    outputTokens: usage?.candidatesTokenCount ?? 0,
    totalTokens:
      usage?.totalTokenCount ??
      (usage?.promptTokenCount ?? 0) + (usage?.candidatesTokenCount ?? 0),
    latencyMs: Date.now() - startedAt,
  };
}

export async function generateStructuredJsonWithGemini(
  options: GeminiGenerateOptions
): Promise<GeminiGenerateResult> {
  const env = getEnv();
  const client = getGeminiClient(options.apiKeyOverride);
  const primaryModel = options.model || env.GEMINI_MODEL || "gemini-2.5-flash";
  const fallbackModel = options.fallbackModel || env.GEMINI_FALLBACK_MODEL;
  const timeoutMs = options.timeoutMs ?? 45_000;

  try {
    return await callSingleModel(
      client,
      primaryModel,
      options.systemInstruction,
      options.userPrompt,
      timeoutMs
    );
  } catch (primaryErr) {
    logger.warn(
      {
        primaryModel,
        fallbackModel,
        err: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
      },
      "Primary Gemini model call failed; checking fallback model"
    );
    if (fallbackModel && fallbackModel !== primaryModel) {
      return await callSingleModel(
        client,
        fallbackModel,
        options.systemInstruction,
        options.userPrompt,
        timeoutMs
      );
    }
    throw primaryErr;
  }
}

export async function checkGeminiModelAvailability(modelName: string): Promise<{
  available: boolean;
  displayName?: string;
  error?: string;
}> {
  if (!isGeminiConfigured()) {
    return { available: false, error: "GEMINI_API_KEY is not configured" };
  }
  try {
    const client = getGeminiClient();
    const info = await client.models.get({ model: modelName });
    return {
      available: Boolean(info?.name),
      displayName: info?.displayName || info?.name,
    };
  } catch (err) {
    return {
      available: false,
      error: err instanceof Error ? err.message : `Model ${modelName} unavailable`,
    };
  }
}

export async function testGeminiConnection(): Promise<{
  ok: boolean;
  model?: string;
  fallbackModel?: string;
  primaryAvailable?: boolean;
  fallbackAvailable?: boolean;
  structuredJsonValid?: boolean;
  tokensUsed?: number;
  latencyMs?: number;
  error?: string;
}> {
  if (!isGeminiConfigured()) {
    return { ok: false, error: "GEMINI_API_KEY is not configured" };
  }
  const env = getEnv();
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  const fallbackModel = env.GEMINI_FALLBACK_MODEL || "gemini-2.5-pro";
  const start = Date.now();

  try {
    const [primaryCheck, fallbackCheck] = await Promise.all([
      checkGeminiModelAvailability(model),
      fallbackModel && fallbackModel !== model
        ? checkGeminiModelAvailability(fallbackModel)
        : Promise.resolve({ available: true }),
    ]);

    const targetModel = primaryCheck.available
      ? model
      : fallbackCheck.available
        ? fallbackModel
        : model;

    // Minimal non-confidential synthetic code sample test (never private repo code)
    const client = getGeminiClient();
    const samplePrompt = [
      "Review this non-confidential synthetic sample function and return JSON only:",
      '{"status":"ok","riskLevel":"LOW","reviewScore":95,"summary":"brief summary"}',
      "",
      "```ts",
      "export function add(a: number, b: number): number { return a + b; }",
      "```",
    ].join("\n");

    const res = await client.models.generateContent({
      model: targetModel,
      contents: samplePrompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0,
        maxOutputTokens: 128,
      },
    });

    const text = (res.text || "").trim();
    let structuredJsonValid = false;
    try {
      const parsed = JSON.parse(
        text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")
      ) as Record<string, unknown>;
      structuredJsonValid = typeof parsed === "object" && parsed !== null;
    } catch {
      structuredJsonValid = false;
    }

    if (!text) {
      return {
        ok: false,
        model: targetModel,
        fallbackModel,
        primaryAvailable: primaryCheck.available,
        fallbackAvailable: fallbackCheck.available,
        error: "Empty response from Gemini API",
      };
    }

    return {
      ok: primaryCheck.available || fallbackCheck.available,
      model: targetModel,
      fallbackModel,
      primaryAvailable: primaryCheck.available,
      fallbackAvailable: fallbackCheck.available,
      structuredJsonValid,
      tokensUsed: res.usageMetadata?.totalTokenCount ?? 0,
      latencyMs: Date.now() - start,
      ...(!primaryCheck.available
        ? {
            error: `Primary model '${model}' is unavailable (${primaryCheck.error || "not found"}); fallback '${fallbackModel}' ${fallbackCheck.available ? "succeeded" : "also failed"}.`,
          }
        : {}),
    };
  } catch (err) {
    return {
      ok: false,
      model,
      fallbackModel,
      error: err instanceof Error ? err.message : "Gemini connection test failed",
    };
  }
}
