import type {
  InitProgressCallback,
  WebWorkerMLCEngine,
} from "@mlc-ai/web-llm";

import type { TabCompletionProvider, TabCompletionRequest, TabCompletionResult } from "./index.js";
import type { TabCompletionOutcome } from "./telemetry.js";
import {
  ATTR_CARET,
  ATTR_INSERT_LENGTH,
  ATTR_MODEL_ID,
  ATTR_OUTCOME,
  ATTR_PROVIDER,
  ATTR_VALUE_LENGTH,
  recordModelLoad,
  recordTabCompletion,
  SpanKind,
  startTimer,
  textAttributes,
  withSpan,
} from "./telemetry.js";
import { extractActiveToken } from "./tokenizer.js";

export const QWEN3_TAB_COMPLETION_MODEL_ID = "Qwen3-0.6B-q4f16_1-MLC";

const DEFAULT_SYSTEM_PROMPT = [
  "You generate tab-completion insertions for a text field.",
  "Return JSON only.",
  "The JSON must contain an `insertText` string with the exact text to insert at the caret.",
  "Do not repeat text that already exists before the caret.",
  "Keep the insertion short and useful, usually finishing the current word or adding a brief phrase.",
  "If there is no strong completion, return an empty string.",
].join(" ");

const TAB_COMPLETION_SCHEMA = JSON.stringify({
  type: "object",
  additionalProperties: false,
  required: ["insertText"],
  properties: {
    insertText: {
      type: "string",
      description: "Exact text to insert at the caret. Empty when no confident completion exists.",
    },
  },
});

export interface WebLLMTabCompletionOptions {
  modelId?: string;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  seed?: number;
  initProgressCallback?: InitProgressCallback;
  systemPrompt?: string;
  maxContextChars?: number;
  createWorker?: () => Worker;
}

export interface WebLLMTabCompletionProvider extends TabCompletionProvider {
  readonly modelId: string;
  preload(): Promise<void>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
}

function createDefaultWorker(): Worker {
  return new Worker(new URL("./qwen3.worker.js", import.meta.url), {
    type: "module",
  });
}

function clipTail(value: string, maxCharacters: number): string {
  if (value.length <= maxCharacters) {
    return value;
  }

  return value.slice(value.length - maxCharacters);
}

function clipHead(value: string, maxCharacters: number): string {
  if (value.length <= maxCharacters) {
    return value;
  }

  return value.slice(0, maxCharacters);
}

function getCaret(value: string, caret = value.length): number {
  return Math.max(0, Math.min(caret, value.length));
}

function getOverlapLength(prefix: string, insertText: string): number {
  const maxOverlap = Math.min(prefix.length, insertText.length, 256);

  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    if (prefix.slice(prefix.length - overlap) === insertText.slice(0, overlap)) {
      return overlap;
    }
  }

  return 0;
}

export function normalizeGeneratedInsertText(
  value: string,
  insertText: string,
  caret = value.length,
): string {
  const boundedCaret = getCaret(value, caret);
  const textBeforeCaret = value.slice(0, boundedCaret);
  const textAfterCaret = value.slice(boundedCaret);
  let normalized = insertText.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");

  if (normalized.length === 0) {
    return "";
  }

  const overlap = getOverlapLength(textBeforeCaret, normalized);
  if (overlap > 0) {
    normalized = normalized.slice(overlap);
  }

  if (normalized === textAfterCaret.slice(0, normalized.length)) {
    return "";
  }

  return normalized;
}

function parseInsertText(response: {
  choices: Array<{
    message: {
      content: string | null;
    };
  }>;
}): string | null {
  const content = response.choices[0]?.message.content;
  if (!content) {
    return null;
  }

  try {
    const parsed = JSON.parse(content) as { insertText?: unknown };
    return typeof parsed.insertText === "string" ? parsed.insertText : null;
  } catch {
    return null;
  }
}

function buildPromptInput(request: TabCompletionRequest, maxContextChars: number): string {
  const caret = getCaret(request.value, request.caret);
  const token = extractActiveToken(request.value, caret);
  const textBeforeCaret = request.value.slice(0, caret);
  const textAfterCaret = request.value.slice(caret);

  return JSON.stringify(
    {
      textBeforeCaret: clipTail(textBeforeCaret, maxContextChars),
      textAfterCaret: clipHead(textAfterCaret, Math.floor(maxContextChars / 4)),
      activeTokenPrefix: token.prefix,
      instruction:
        "Return JSON with a single insertText field describing the exact continuation to insert at the caret.",
    },
    null,
    2,
  );
}

class WebLLMTabCompletionProviderImpl implements WebLLMTabCompletionProvider {
  readonly modelId: string;

  readonly #options: Required<
    Pick<WebLLMTabCompletionOptions, "maxTokens" | "temperature" | "topP" | "seed" | "maxContextChars">
  > &
    Pick<WebLLMTabCompletionOptions, "createWorker" | "initProgressCallback" | "systemPrompt">;

  #enginePromise: Promise<WebWorkerMLCEngine> | null = null;
  #worker: Worker | null = null;
  #isGenerating = false;

  constructor(options: WebLLMTabCompletionOptions = {}) {
    this.modelId = options.modelId ?? QWEN3_TAB_COMPLETION_MODEL_ID;
    this.#options = {
      maxTokens: options.maxTokens ?? 48,
      temperature: options.temperature ?? 0.15,
      topP: options.topP ?? 0.9,
      seed: options.seed ?? 0,
      maxContextChars: options.maxContextChars ?? 800,
      createWorker: options.createWorker,
      initProgressCallback: options.initProgressCallback,
      systemPrompt: options.systemPrompt,
    };
  }

  async preload(): Promise<void> {
    await this.#getEngine();
  }

  async complete(request: TabCompletionRequest): Promise<TabCompletionResult | null> {
    if (request.value.trim().length === 0) {
      return null;
    }

    const elapsed = startTimer();
    let outcome: TabCompletionOutcome = "error";

    try {
      return await withSpan(
        "autocomplete.tab_completion.webllm",
        {
          kind: SpanKind.CLIENT,
          attributes: {
            [ATTR_PROVIDER]: "webllm",
            [ATTR_MODEL_ID]: this.modelId,
            [ATTR_VALUE_LENGTH]: request.value.length,
            [ATTR_CARET]: request.caret ?? request.value.length,
            "gen_ai.operation.name": "chat",
            "gen_ai.system": "webllm",
            "gen_ai.request.model": this.modelId,
            "gen_ai.request.max_tokens": this.#options.maxTokens,
            "gen_ai.request.temperature": this.#options.temperature,
            "gen_ai.request.top_p": this.#options.topP,
            ...textAttributes({ value: request.value }),
          },
        },
        async (span) => {
          const engine = await this.#getEngine();
          this.#isGenerating = true;
          let response;

          try {
            response = await engine.chat.completions.create({
              messages: [
                {
                  role: "system",
                  content: this.#options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
                },
                {
                  role: "user",
                  content: buildPromptInput(request, this.#options.maxContextChars),
                },
              ],
              max_tokens: this.#options.maxTokens,
              temperature: this.#options.temperature,
              top_p: this.#options.topP,
              seed: this.#options.seed,
              response_format: {
                type: "json_object",
                schema: TAB_COMPLETION_SCHEMA,
              },
              extra_body: {
                enable_thinking: false,
              },
            });
          } finally {
            this.#isGenerating = false;
          }

          if (response.usage) {
            span.setAttribute("gen_ai.usage.input_tokens", response.usage.prompt_tokens);
            span.setAttribute("gen_ai.usage.output_tokens", response.usage.completion_tokens);
          }

          const rawInsertText = parseInsertText(response);
          if (!rawInsertText) {
            outcome = "empty";
            span.setAttribute(ATTR_OUTCOME, outcome);
            return null;
          }

          const normalizedInsertText = normalizeGeneratedInsertText(
            request.value,
            rawInsertText,
            request.caret,
          );

          if (normalizedInsertText.length === 0) {
            outcome = "empty";
            span.setAttribute(ATTR_OUTCOME, outcome);
            return null;
          }

          outcome = "completed";
          span.setAttribute(ATTR_OUTCOME, outcome);
          span.setAttribute(ATTR_INSERT_LENGTH, normalizedInsertText.length);

          return {
            insertText: normalizedInsertText,
            modelId: this.modelId,
          };
        },
      );
    } finally {
      recordTabCompletion({
        provider: "webllm",
        outcome,
        durationMs: elapsed(),
        modelId: this.modelId,
      });
    }
  }

  async cancel(): Promise<void> {
    if (!this.#isGenerating || !this.#enginePromise) {
      return;
    }

    const engine = await this.#enginePromise;
    engine.interruptGenerate();
  }

  async dispose(): Promise<void> {
    if (this.#enginePromise) {
      try {
        const engine = await this.#enginePromise;
        await engine.unload();
      } finally {
        this.#enginePromise = null;
      }
    }

    if (this.#worker) {
      this.#worker.terminate();
      this.#worker = null;
    }
  }

  async #getEngine(): Promise<WebWorkerMLCEngine> {
    if (!this.#enginePromise) {
      const elapsed = startTimer();
      this.#enginePromise = withSpan(
        "autocomplete.model.load",
        {
          attributes: {
            [ATTR_PROVIDER]: "webllm",
            [ATTR_MODEL_ID]: this.modelId,
          },
        },
        async () => {
          if (typeof Worker === "undefined") {
            throw new Error("Web Workers are unavailable in this environment.");
          }

          if (typeof navigator === "undefined" || !("gpu" in navigator)) {
            throw new Error("WebGPU is required for WebLLM tab completion.");
          }

          const webllm = await import("@mlc-ai/web-llm");
          if (
            !webllm.prebuiltAppConfig.model_list.some(
              (model: { model_id: string }) => model.model_id === this.modelId,
            )
          ) {
            throw new Error(
              `Model "${this.modelId}" is not available in the current @mlc-ai/web-llm prebuilt model list.`,
            );
          }

          this.#worker = this.#options.createWorker?.() ?? createDefaultWorker();
          const engine = await webllm.CreateWebWorkerMLCEngine(this.#worker, this.modelId, {
            initProgressCallback: this.#options.initProgressCallback,
          });
          recordModelLoad({
            provider: "webllm",
            modelId: this.modelId,
            durationMs: elapsed(),
            success: true,
          });
          return engine;
        },
      ).catch((error) => {
        if (this.#worker) {
          this.#worker.terminate();
          this.#worker = null;
        }

        this.#enginePromise = null;
        recordModelLoad({
          provider: "webllm",
          modelId: this.modelId,
          durationMs: elapsed(),
          success: false,
        });
        throw error;
      });
    }

    return this.#enginePromise;
  }
}

export function createQwenTabCompletionProvider(
  options?: WebLLMTabCompletionOptions,
): WebLLMTabCompletionProvider {
  return new WebLLMTabCompletionProviderImpl(options);
}
