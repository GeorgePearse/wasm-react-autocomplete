import type { InferenceSession, Tensor as OnnxTensor } from "onnxruntime-web";

import type {
  TabCompletionProvider,
  TabCompletionRequest,
  TabCompletionResult,
} from "./index.js";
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
  startTimer,
  textAttributes,
  withSpan,
} from "./telemetry.js";

export interface OnnxVocabulary {
  tokens: readonly string[];
  padToken?: string;
  unknownToken?: string;
  beginToken?: string;
  endToken?: string;
}

export interface OnnxTabCompletionOptions {
  modelUrl: string | Uint8Array;
  vocabulary: OnnxVocabulary | string;
  modelId?: string;
  executionProvider?: "wasm" | "webgpu";
  inputIdsName?: string;
  attentionMaskName?: string | null;
  logitsName?: string;
  contextLength?: number;
  maxTokens?: number;
  minProbability?: number;
  lowercase?: boolean;
  fetch?: typeof globalThis.fetch;
}

export interface OnnxTabCompletionProvider extends TabCompletionProvider {
  readonly modelId: string;
  preload(): Promise<void>;
  cancel(): void;
  dispose(): Promise<void>;
}

interface LoadedOnnxModel {
  session: InferenceSession;
  vocabulary: OnnxVocabulary;
  tokenIds: Map<string, number>;
}

const WORD_OR_PUNCTUATION = /[\p{L}\p{N}']+|[^\s\p{L}\p{N}']/gu;
const NO_SPACE_BEFORE = /^[,.;:!?%)}\]]$/u;
const NO_SPACE_AFTER = /^[({\[]$/u;

export function tokenizeForOnnxModel(value: string, lowercase = true): string[] {
  const normalized = lowercase ? value.toLocaleLowerCase() : value;
  return normalized.match(WORD_OR_PUNCTUATION) ?? [];
}

export function formatOnnxTokensAsInsertion(
  valueBeforeCaret: string,
  tokens: readonly string[],
): string {
  let result = "";
  let previousToken = "";

  for (const token of tokens) {
    if (!token) {
      continue;
    }

    const precedingText = result.length > 0 ? result : valueBeforeCaret;
    const needsSpace =
      precedingText.length > 0 &&
      !/\s$/u.test(precedingText) &&
      !NO_SPACE_BEFORE.test(token) &&
      !NO_SPACE_AFTER.test(previousToken || precedingText.slice(-1));

    result += `${needsSpace ? " " : ""}${token}`;
    previousToken = token;
  }

  return result;
}

function getCaret(request: TabCompletionRequest): number {
  return Math.max(0, Math.min(request.caret ?? request.value.length, request.value.length));
}

function requireTokenId(
  tokenIds: ReadonlyMap<string, number>,
  token: string | undefined,
  label: string,
): number | null {
  if (token === undefined) {
    return null;
  }

  const id = tokenIds.get(token);
  if (id === undefined) {
    throw new Error(`${label} "${token}" is missing from the ONNX vocabulary.`);
  }

  return id;
}

function selectNextToken(
  logits: OnnxTensor,
  vocabularySize: number,
): { id: number; probability: number } {
  if (logits.dims.length < 2 || logits.dims.at(-1) !== vocabularySize) {
    throw new Error(
      `Expected ONNX logits ending in vocabulary size ${vocabularySize}; received [${logits.dims.join(
        ", ",
      )}].`,
    );
  }

  const data = logits.data;
  const offset = data.length - vocabularySize;
  let selectedId = 0;
  let selectedLogit = Number.NEGATIVE_INFINITY;

  for (let id = 0; id < vocabularySize; id += 1) {
    const logit = Number(data[offset + id]);
    if (logit > selectedLogit) {
      selectedId = id;
      selectedLogit = logit;
    }
  }

  let denominator = 0;
  for (let id = 0; id < vocabularySize; id += 1) {
    denominator += Math.exp(Number(data[offset + id]) - selectedLogit);
  }

  return {
    id: selectedId,
    probability: denominator > 0 ? 1 / denominator : 0,
  };
}

async function loadVocabulary(
  vocabulary: OnnxVocabulary | string,
  fetchImplementation: typeof globalThis.fetch,
): Promise<OnnxVocabulary> {
  if (typeof vocabulary !== "string") {
    return vocabulary;
  }

  const response = await fetchImplementation(vocabulary);
  if (!response.ok) {
    throw new Error(`Failed to load ONNX vocabulary (${response.status} ${response.statusText}).`);
  }

  const payload = (await response.json()) as OnnxVocabulary | readonly string[];
  return Array.isArray(payload) ? { tokens: payload } : (payload as OnnxVocabulary);
}

class OnnxTabCompletionProviderImpl implements OnnxTabCompletionProvider {
  readonly modelId: string;

  readonly #options: Required<
    Pick<
      OnnxTabCompletionOptions,
      | "executionProvider"
      | "inputIdsName"
      | "contextLength"
      | "maxTokens"
      | "minProbability"
      | "lowercase"
    >
  > &
    Pick<OnnxTabCompletionOptions, "attentionMaskName" | "fetch" | "logitsName"> &
    Pick<OnnxTabCompletionOptions, "modelUrl" | "vocabulary">;

  #loadPromise: Promise<LoadedOnnxModel> | null = null;
  #requestVersion = 0;

  constructor(options: OnnxTabCompletionOptions) {
    this.modelId = options.modelId ?? "onnx-autocomplete";
    this.#options = {
      modelUrl: options.modelUrl,
      vocabulary: options.vocabulary,
      executionProvider: options.executionProvider ?? "wasm",
      inputIdsName: options.inputIdsName ?? "input_ids",
      attentionMaskName: options.attentionMaskName === undefined ? "attention_mask" : options.attentionMaskName,
      logitsName: options.logitsName,
      contextLength: Math.max(1, options.contextLength ?? 32),
      maxTokens: Math.max(1, options.maxTokens ?? 3),
      minProbability: Math.max(0, Math.min(1, options.minProbability ?? 0.15)),
      lowercase: options.lowercase ?? true,
      fetch: options.fetch,
    };
  }

  async preload(): Promise<void> {
    await this.#load();
  }

  async complete(request: TabCompletionRequest): Promise<TabCompletionResult | null> {
    const caret = getCaret(request);
    const valueBeforeCaret = request.value.slice(0, caret);
    if (valueBeforeCaret.trim().length === 0) {
      return null;
    }

    const elapsed = startTimer();
    let outcome: TabCompletionOutcome = "error";

    try {
      return await withSpan(
        "autocomplete.tab_completion.onnx",
        {
          attributes: {
            [ATTR_PROVIDER]: "onnx",
            [ATTR_MODEL_ID]: this.modelId,
            [ATTR_VALUE_LENGTH]: request.value.length,
            [ATTR_CARET]: caret,
            "gen_ai.request.model": this.modelId,
            "gen_ai.request.max_tokens": this.#options.maxTokens,
            ...textAttributes({ value: request.value }),
          },
        },
        async (span) => {
          const requestVersion = ++this.#requestVersion;
          const model = await this.#load();
          if (requestVersion !== this.#requestVersion) {
            outcome = "cancelled";
            span.setAttribute(ATTR_OUTCOME, outcome);
            return null;
          }

          const generatedTokens = await this.#generate(model, valueBeforeCaret, requestVersion);
          span.setAttribute("gen_ai.usage.output_tokens", generatedTokens.length);
          if (generatedTokens.length === 0) {
            outcome = requestVersion === this.#requestVersion ? "empty" : "cancelled";
            span.setAttribute(ATTR_OUTCOME, outcome);
            return null;
          }

          const insertText = formatOnnxTokensAsInsertion(valueBeforeCaret, generatedTokens);
          outcome = "completed";
          span.setAttribute(ATTR_OUTCOME, outcome);
          span.setAttribute(ATTR_INSERT_LENGTH, insertText.length);

          return {
            insertText,
            modelId: this.modelId,
          };
        },
      );
    } finally {
      recordTabCompletion({
        provider: "onnx",
        outcome,
        durationMs: elapsed(),
        modelId: this.modelId,
      });
    }
  }

  cancel(): void {
    this.#requestVersion += 1;
  }

  async dispose(): Promise<void> {
    this.cancel();
    if (!this.#loadPromise) {
      return;
    }

    const model = await this.#loadPromise;
    await model.session.release();
    this.#loadPromise = null;
  }

  async #generate(
    model: LoadedOnnxModel,
    valueBeforeCaret: string,
    requestVersion: number,
  ): Promise<string[]> {
    const { vocabulary, tokenIds } = model;
    const padId = requireTokenId(tokenIds, vocabulary.padToken, "padToken") ?? 0;
    const unknownId = requireTokenId(tokenIds, vocabulary.unknownToken, "unknownToken");
    const beginId = requireTokenId(tokenIds, vocabulary.beginToken, "beginToken");
    const endId = requireTokenId(tokenIds, vocabulary.endToken, "endToken");
    const sourceTokens = tokenizeForOnnxModel(valueBeforeCaret, this.#options.lowercase);
    const tokenSequence = sourceTokens.map((token) => tokenIds.get(token) ?? unknownId);

    if (tokenSequence.some((id) => id === null)) {
      return [];
    }

    const ids = tokenSequence as number[];
    if (beginId !== null) {
      ids.unshift(beginId);
    }

    const generatedTokens: string[] = [];
    for (let index = 0; index < this.#options.maxTokens; index += 1) {
      if (requestVersion !== this.#requestVersion) {
        return [];
      }

      const contextIds = ids.slice(-this.#options.contextLength);
      const paddingSize = this.#options.contextLength - contextIds.length;
      const paddedIds = [...Array<number>(paddingSize).fill(padId), ...contextIds];
      const attentionMask = [
        ...Array<number>(paddingSize).fill(0),
        ...Array<number>(contextIds.length).fill(1),
      ];
      const ort = await this.#importRuntime();
      const feeds: Record<string, OnnxTensor> = {
        [this.#options.inputIdsName]: new ort.Tensor(
          "int64",
          BigInt64Array.from(paddedIds, BigInt),
          [1, this.#options.contextLength],
        ),
      };

      if (
        this.#options.attentionMaskName &&
        model.session.inputNames.includes(this.#options.attentionMaskName)
      ) {
        feeds[this.#options.attentionMaskName] = new ort.Tensor(
          "int64",
          BigInt64Array.from(attentionMask, BigInt),
          [1, this.#options.contextLength],
        );
      }

      const outputs = await model.session.run(feeds);
      if (requestVersion !== this.#requestVersion) {
        return [];
      }

      const logitsName = this.#options.logitsName ?? model.session.outputNames[0];
      const logits = logitsName ? outputs[logitsName] : undefined;
      if (!logits) {
        throw new Error(`ONNX model did not return logits output "${logitsName ?? "<missing>"}".`);
      }

      const next = selectNextToken(logits, vocabulary.tokens.length);
      if (
        next.probability < this.#options.minProbability ||
        next.id === endId ||
        next.id === padId ||
        next.id === unknownId ||
        next.id === beginId
      ) {
        break;
      }

      const token = vocabulary.tokens[next.id];
      if (!token) {
        break;
      }

      ids.push(next.id);
      generatedTokens.push(token);
      if (/^[.!?]$/u.test(token)) {
        break;
      }
    }

    return generatedTokens;
  }

  async #load(): Promise<LoadedOnnxModel> {
    if (!this.#loadPromise) {
      const elapsed = startTimer();
      this.#loadPromise = withSpan(
        "autocomplete.model.load",
        {
          attributes: {
            [ATTR_PROVIDER]: "onnx",
            [ATTR_MODEL_ID]: this.modelId,
          },
        },
        async () => {
          const fetchImplementation = this.#options.fetch ?? globalThis.fetch;
          if (!fetchImplementation) {
            throw new Error("A fetch implementation is required to load the ONNX vocabulary.");
          }

          const [ort, vocabulary] = await Promise.all([
            this.#importRuntime(),
            loadVocabulary(this.#options.vocabulary, fetchImplementation),
          ]);
          if (vocabulary.tokens.length === 0) {
            throw new Error("The ONNX vocabulary must contain at least one token.");
          }

          const sessionOptions: InferenceSession.SessionOptions = {
            executionProviders: [this.#options.executionProvider],
            graphOptimizationLevel: "all",
          };
          const session =
            typeof this.#options.modelUrl === "string"
              ? await ort.InferenceSession.create(this.#options.modelUrl, sessionOptions)
              : await ort.InferenceSession.create(this.#options.modelUrl, sessionOptions);
          if (!session.inputNames.includes(this.#options.inputIdsName)) {
            await session.release();
            throw new Error(
              `ONNX model is missing input "${this.#options.inputIdsName}" (found: ${session.inputNames.join(
                ", ",
              )}).`,
            );
          }

          recordModelLoad({
            provider: "onnx",
            modelId: this.modelId,
            durationMs: elapsed(),
            success: true,
          });

          return {
            session,
            vocabulary,
            tokenIds: new Map(vocabulary.tokens.map((token, id) => [token, id])),
          };
        },
      ).catch((error) => {
        this.#loadPromise = null;
        recordModelLoad({
          provider: "onnx",
          modelId: this.modelId,
          durationMs: elapsed(),
          success: false,
        });
        throw error;
      });
    }

    return this.#loadPromise;
  }

  async #importRuntime(): Promise<typeof import("onnxruntime-web")> {
    return this.#options.executionProvider === "webgpu"
      ? import("onnxruntime-web/webgpu")
      : import("onnxruntime-web/wasm");
  }
}

export function createOnnxTabCompletionProvider(
  options: OnnxTabCompletionOptions,
): OnnxTabCompletionProvider {
  return new OnnxTabCompletionProviderImpl(options);
}
