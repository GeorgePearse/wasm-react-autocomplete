# wasm-react-autocomplete

A headless autocomplete package that combines a Rust/WASM suggestion engine with a React-friendly hook for wiring controlled `input` and `textarea` components.

The default path stays lightweight and deterministic: Rust/WASM ranks local token completions on every keystroke. Optional ONNX Runtime Web, Qwen3 WebLLM, and HTTP providers can be layered on top so `Tab` can request a phrase completion from the runtime that fits the product.

## What it does

- Scores suggestions in WASM for predictable, low-overhead client-side ranking.
- Works with controlled React inputs instead of imposing a UI component.
- Learns from seed text so the same engine can be tuned for product copy, support text, or editor workflows.
- Supports both `input` and `textarea` style components through the same hook API.
- Can run a small task-specific next-token ONNX model with WASM or WebGPU.
- Can offload explicit `Tab` completions to `Qwen3-0.6B-q4f16_1-MLC` in a dedicated Web Worker.
- Can use the same request/response contract with a backend model.

## Install

The repo is ready to publish as an npm package. Until then, build it locally:

```bash
git clone git@github.com:GeorgePearse/wasm-react-autocomplete.git
cd wasm-react-autocomplete
npm install
npm run build
npm run dev
```

`npm run dev` opens the local browser demo. The published core stays small; install
`onnxruntime-web` or `@mlc-ai/web-llm` only when using its corresponding optional entrypoint.

## Usage

```tsx
import { useEffect, useState } from "react";
import {
  AutocompleteEngine,
  createAutocompleteEngine,
} from "wasm-react-autocomplete";
import { useAutocomplete } from "wasm-react-autocomplete/react";

export function Composer() {
  const [value, setValue] = useState("");
  const [engine, setEngine] = useState<AutocompleteEngine | null>(null);

  useEffect(() => {
    createAutocompleteEngine({
      seedText: [
        "project status update",
        "customer follow up",
        "thanks for the quick turnaround",
      ],
    }).then(setEngine);
  }, []);

  const autocomplete = useAutocomplete({
    engine,
    value,
    onValueChange: setValue,
  });

  return (
    <div>
      <textarea ref={autocomplete.inputRef} {...autocomplete.inputProps} rows={6} />
      {autocomplete.isOpen && autocomplete.suggestions.length > 0 ? (
        <ul>
          {autocomplete.suggestions.map((suggestion, index) => (
            <li key={suggestion.value}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => autocomplete.acceptSuggestion(index)}
              >
                {suggestion.value}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
```

`acceptSuggestion` prevents the usual `blur` race by pairing well with `onMouseDown={(event) => event.preventDefault()}` on your suggestion buttons.

## Choosing a completion provider

All optional runtimes implement `TabCompletionProvider`, so the React integration does not change when inference moves between browser and backend.

| Provider | Best use | Trade-off |
| --- | --- | --- |
| Rust/WASM core | Every keystroke and partial words | Instant and tiny, but corpus-based |
| ONNX Runtime Web | Keyboard-style next words and short phrases | Best small-model path; requires a task-specific model |
| WebLLM | Higher-quality, fully local phrase generation | Much larger model download and WebGPU requirement |
| HTTP | Larger or centrally updated backend models | Network latency and text leaves the browser |

For the intended fast path, start with a quantized word-level GRU/LSTM exported to ONNX. See [the model architecture and ONNX tensor contract](docs/model-architecture.md) and the [fully local autocomplete status and roadmap](docs/fully-local-autocomplete.md).

## Optional ONNX tab completion

Install the runtime, then point the provider at a word-level causal model and vocabulary:

```bash
npm install onnxruntime-web
```

```tsx
import { createOnnxTabCompletionProvider } from "wasm-react-autocomplete/onnx";

const tabCompletion = createOnnxTabCompletionProvider({
  modelUrl: "/models/autocomplete.onnx",
  vocabulary: "/models/vocabulary.json",
  executionProvider: "wasm",
  contextLength: 32,
  maxTokens: 3,
});

const autocomplete = useAutocomplete({
  engine,
  value,
  onValueChange: setValue,
  tabCompletion,
});
```

Use `executionProvider: "webgpu"` for a model that benchmarks better on GPU. ONNX Runtime recommends its default WASM execution provider for very lightweight models.

## Backend tab completion

```tsx
import { createHttpTabCompletionProvider } from "wasm-react-autocomplete/http";

const tabCompletion = createHttpTabCompletionProvider({
  endpoint: "/api/autocomplete",
  timeoutMs: 1_000,
});
```

The endpoint receives `{ "value": "...", "caret": 3 }` and returns `{ "insertText": "...", "modelId": "..." }`, or `204` when it has no confident suggestion.

## Demo Video

![Autocomplete demo: typing in the composer surfaces ranked WASM suggestions that are accepted with Tab and Enter](docs/media/autocomplete-demo.gif)

A Playwright-recorded demo of the core Rust/WASM autocomplete flow. The GIF above is generated from [`docs/media/autocomplete-demo.webm`](docs/media/autocomplete-demo.webm), which has the full-resolution recording.

The recording uses the local suggestion path only, so it stays fast and deterministic. The optional Qwen3/WebLLM flow is not part of the video because it depends on WebGPU and a model download.

To regenerate the video:

```bash
npm install
npx playwright install chromium
npm run build:wasm
npm run record:demo
```

To refresh the README GIF from the recording (requires `ffmpeg`):

```bash
ffmpeg -y -i docs/media/autocomplete-demo.webm \
  -vf "fps=12,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4" \
  docs/media/autocomplete-demo.gif
```

## Optional Qwen3 Tab Completion

If you want a second-pass phrase completion on explicit `Tab`, use the `/llm` entrypoint. This path requires a browser with WebGPU support and downloads the `Qwen3-0.6B-q4f16_1-MLC` model through WebLLM the first time it runs.

```bash
npm install @mlc-ai/web-llm
```

```tsx
import { useEffect, useState } from "react";
import {
  AutocompleteEngine,
  createAutocompleteEngine,
} from "wasm-react-autocomplete";
import { useAutocomplete } from "wasm-react-autocomplete/react";
import { createQwenTabCompletionProvider } from "wasm-react-autocomplete/llm";

const tabCompletion = createQwenTabCompletionProvider({
  initProgressCallback(progress) {
    console.log(progress);
  },
});

export function ComposerWithTabCompletion() {
  const [value, setValue] = useState("");
  const [engine, setEngine] = useState<AutocompleteEngine | null>(null);

  useEffect(() => {
    createAutocompleteEngine({
      seedText: [
        "thanks for the quick turnaround",
        "can you share the latest build",
        "let me know if you want changes",
      ],
    }).then(setEngine);

    return () => {
      void tabCompletion.dispose?.();
    };
  }, []);

  const autocomplete = useAutocomplete({
    engine,
    value,
    onValueChange: setValue,
    tabCompletion,
  });

  return (
    <div>
      <textarea ref={autocomplete.inputRef} {...autocomplete.inputProps} rows={6} />
      {autocomplete.isTabCompleting ? <p>Loading tab completion…</p> : null}
    </div>
  );
}
```

Behavior:

- Normal typing still uses the Rust/WASM predictor.
- `Enter` accepts the highlighted local suggestion.
- `Tab` accepts the highlighted local suggestion when one exists.
- If no local suggestion is available, `Tab` triggers the Qwen3 worker for a second-pass insertion.

## API

### `createAutocompleteEngine(options?)`

Initializes the WASM module and returns an `AutocompleteEngine`.

Options:

- `seedText?: string | string[]` adds domain text to the built-in default corpus.

### `AutocompleteEngine`

- `train(text)` extends the prediction corpus.
- `clear()` resets the learned state back to the built-in corpus.
- `suggest(prefix, context?, limit?)` returns ranked word suggestions.
- `suggestFromText(value, options?)` extracts the active token from a full text field and returns suggestions for it.
- `acceptSuggestion(value, suggestion, caret?)` applies a completion back into the original text.

### `useAutocomplete(options)`

Returns:

- `inputRef` for the controlled `input` or `textarea`.
- `inputProps` with `onChange`, `onKeyDown`, `onKeyUp`, `onClick`, `onBlur`, `aria-*`, and `autoComplete="off"`.
- `suggestions`, `activeIndex`, `setActiveIndex`, `acceptSuggestion`, `clearSuggestions`, and `isOpen`.
- `requestTabCompletion`, `isTabCompleting`, and `tabCompletionError` for optional async completions.

Supported keyboard behavior:

- `Enter`: accept the highlighted local suggestion.
- `Tab`: accept the highlighted local suggestion, or trigger `tabCompletion` when configured and no local suggestion is available.
- `ArrowDown` / `ArrowUp`: move through suggestions.
- `Escape`: close the suggestion list.

### `createQwenTabCompletionProvider(options?)`

Available from `wasm-react-autocomplete/llm`.

- Loads `Qwen3-0.6B-q4f16_1-MLC` in a dedicated worker via `@mlc-ai/web-llm`.
- Returns a `TabCompletionProvider` with `preload()`, `cancel()`, `dispose()`, and `complete()`.
- Uses `enable_thinking: false` and JSON output so completions stay short and deterministic enough for UI insertion.

### `createOnnxTabCompletionProvider(options)`

Available from `wasm-react-autocomplete/onnx`. Loads a word-level causal ONNX model with the WASM or WebGPU execution provider and greedily inserts up to `maxTokens` above a confidence threshold.

### `createHttpTabCompletionProvider(options)`

Available from `wasm-react-autocomplete/http`. Calls a backend using the same completion contract, with request cancellation and a configurable timeout.

## Development

```bash
npm install
npm run build
npm test
```

`npm run build` compiles the Rust core to `pkg/` via `wasm-pack` and then emits the TypeScript wrapper to `dist/`.

## Repo layout

- `rust/`: Rust autocomplete engine compiled to WebAssembly.
- `src/`: TypeScript runtime wrapper and React hook.
- `src/llm.ts`: optional WebLLM-backed `Tab` completion provider.
- `src/onnx.ts`: optional ONNX Runtime Web provider for compact next-token models.
- `src/http.ts`: backend completion provider.
- `tests/`: TypeScript utility tests.
- `examples/`: usage snippets for consumers.
