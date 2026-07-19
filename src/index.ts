import { Predictor } from "../pkg/wasm_react_autocomplete.js";
import { applyCompletion, applyInsertion, extractActiveToken } from "./tokenizer.js";

export type { ActiveToken, AppliedCompletion, AppliedInsertion } from "./tokenizer.js";

export interface AutocompleteSuggestion {
  value: string;
  score: number;
  source: string;
}

export interface SuggestionRequest {
  caret?: number;
  limit?: number;
  minPrefixLength?: number;
}

export interface SuggestionResult {
  prefix: string;
  context: string;
  range: {
    start: number;
    end: number;
  };
  suggestions: AutocompleteSuggestion[];
}

export interface TabCompletionRequest {
  value: string;
  caret?: number;
}

export interface TabCompletionResult {
  insertText: string;
  modelId?: string;
}

export interface TabCompletionProvider {
  complete(request: TabCompletionRequest): Promise<TabCompletionResult | null>;
  preload?(): Promise<void>;
  cancel?(): Promise<void> | void;
  dispose?(): Promise<void> | void;
}

export interface AutocompleteEngineOptions {
  seedText?: string | string[];
}

export type AutocompleteInputElement = HTMLInputElement | HTMLTextAreaElement;

export const DEFAULT_CORPUS = [
  "project status update thanks for the quick review follow up with the customer",
  "react component controlled input text area form validation search results command palette",
  "draft message schedule meeting share progress note release plan feature request issue report",
  "support ticket customer response reproduction steps expected behavior actual behavior next action",
  "product roadmap sprint planning engineering review design feedback launch checklist release notes",
].join(" ");

let wasmReady: Promise<void> | null = null;

export async function ensureWasm(): Promise<void> {
  if (!wasmReady) {
    wasmReady = Promise.resolve();
  }

  await wasmReady;
}

export class AutocompleteEngine {
  readonly #predictor: Predictor;

  private constructor(predictor: Predictor) {
    this.#predictor = predictor;
  }

  static async create(options: AutocompleteEngineOptions = {}): Promise<AutocompleteEngine> {
    await ensureWasm();
    const engine = new AutocompleteEngine(new Predictor());
    engine.train(DEFAULT_CORPUS);

    if (options.seedText) {
      engine.train(options.seedText);
    }

    return engine;
  }

  train(text: string | string[]): void {
    const corpus = Array.isArray(text) ? text.join("\n") : text;

    if (corpus.trim().length === 0) {
      return;
    }

    this.#predictor.train(corpus);
  }

  clear(): void {
    this.#predictor.clear();
    this.train(DEFAULT_CORPUS);
  }

  suggest(prefix: string, context = "", limit = 5): AutocompleteSuggestion[] {
    return this.#predictor.suggest(
      prefix.trim().toLowerCase(),
      context.trim().toLowerCase(),
      Math.max(limit, 1),
    ) as AutocompleteSuggestion[];
  }

  suggestFromText(value: string, options: SuggestionRequest = {}): SuggestionResult {
    const caret = options.caret ?? value.length;
    const token = extractActiveToken(value, caret);
    const minPrefixLength = options.minPrefixLength ?? 1;

    if (token.prefix.length < minPrefixLength) {
      return {
        prefix: token.prefix,
        context: token.context,
        range: {
          start: token.start,
          end: token.end,
        },
        suggestions: [],
      };
    }

    return {
      prefix: token.prefix,
      context: token.context,
      range: {
        start: token.start,
        end: token.end,
      },
      suggestions: this.suggest(token.prefix, token.context, options.limit ?? 5),
    };
  }

  acceptSuggestion(value: string, suggestion: string, caret = value.length) {
    return applyCompletion(value, suggestion, caret);
  }
}

export async function createAutocompleteEngine(
  options?: AutocompleteEngineOptions,
): Promise<AutocompleteEngine> {
  return AutocompleteEngine.create(options);
}

export { applyCompletion, extractActiveToken };
export { applyInsertion };
