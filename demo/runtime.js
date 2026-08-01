import initWasm from "../pkg/wasm_react_autocomplete_bg.wasm?init";
import * as wasmBindings from "../pkg/wasm_react_autocomplete_bg.js";
import { buildSuggestionChain } from "../src/chain.ts";
import { applyCompletion, applyInsertion, extractActiveToken } from "../src/tokenizer.ts";

const { Predictor, __wbg_set_wasm } = wasmBindings;

const DEFAULT_CORPUS = [
  "project status update thanks for the quick review follow up with the customer",
  "react component controlled input text area form validation search results command palette",
  "draft message schedule meeting share progress note release plan feature request issue report",
  "support ticket customer response reproduction steps expected behavior actual behavior next action",
  "product roadmap sprint planning engineering review design feedback launch checklist release notes",
].join(" ");

let wasmReady = null;

async function ensureWasm() {
  if (!wasmReady) {
    wasmReady = initWasm({
      "./wasm_react_autocomplete_bg.js": wasmBindings,
    }).then((instance) => {
      const wasm = instance.exports;
      __wbg_set_wasm(wasm);
      wasm.__wbindgen_start();
    });
  }

  await wasmReady;
}

class AutocompleteEngine {
  #predictor;

  constructor(predictor) {
    this.#predictor = predictor;
  }

  static async create(options = {}) {
    await ensureWasm();
    const engine = new AutocompleteEngine(new Predictor());
    engine.train(DEFAULT_CORPUS);

    if (options.seedText) {
      engine.train(options.seedText);
    }

    return engine;
  }

  train(text) {
    const corpus = Array.isArray(text) ? text.join("\n") : text;

    if (corpus.trim().length === 0) {
      return;
    }

    this.#predictor.train(corpus);
  }

  suggest(prefix, context = "", limit = 5) {
    return this.#predictor.suggest(
      prefix.trim().toLowerCase(),
      context.trim().toLowerCase(),
      Math.max(limit, 1),
    );
  }

  suggestFromText(value, options = {}) {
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

  suggestChain(value, options = {}) {
    return buildSuggestionChain(
      (prefix, context, limit) => this.suggest(prefix, context, limit),
      value,
      options,
    );
  }

  acceptSuggestion(value, suggestion, caret = value.length) {
    return applyCompletion(value, suggestion, caret);
  }

  insertChainText(value, insertText, caret = value.length) {
    return applyInsertion(value, insertText, caret);
  }
}

export async function createAutocompleteEngine(options) {
  return AutocompleteEngine.create(options);
}
