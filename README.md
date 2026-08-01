# wasm-react-autocomplete

A headless autocomplete package that combines a Rust/WASM suggestion engine with a React-friendly hook for wiring controlled `input` and `textarea` components.

The default path stays lightweight and deterministic: Rust/WASM ranks local token completions on every keystroke. Optional ONNX Runtime Web, Qwen3 WebLLM, and HTTP providers can be layered on top so `Tab` can request a phrase completion from the runtime that fits the product.

## What it does

- Scores suggestions in WASM for predictable, low-overhead client-side ranking.
- Predicts a two-tier ghost chain ahead of the caret: `Tab` accepts the next word, `Shift+Tab` accepts the whole chain.
- Works with controlled React inputs instead of imposing a UI component.
- Learns from seed text so the same engine can be tuned for product copy, support text, or editor workflows.
- Supports both `input` and `textarea` style components through the same hook API.
- Can run a small task-specific next-token ONNX model with WASM or WebGPU.
- Can offload explicit `Tab` completions to `Qwen3-0.6B-q4f16_1-MLC` in a dedicated Web Worker.
- Can use the same request/response contract with a backend model.
- Emits OpenTelemetry traces and metrics for suggestions, acceptances, and completions when the host app registers an OTel SDK.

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

![Autocomplete demo: the ghost chain shows two grey words ahead of the caret; Tab accepts the next word and Shift+Tab accepts the whole chain](docs/media/autocomplete-demo.gif)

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
- `suggestChain(value, options?)` builds the multi-tier ghost chain: tier 1 completes the active token (or predicts the next word after a finished one) and later tiers follow the bigram model. Each tier carries the exact `insertText` accepting it appends.
- `acceptSuggestion(value, suggestion, caret?)` applies a completion back into the original text.

### `useAutocomplete(options)`

Returns:

- `inputRef` for the controlled `input` or `textarea`.
- `inputProps` with `onChange`, `onKeyDown`, `onKeyUp`, `onClick`, `onBlur`, `aria-*`, and `autoComplete="off"`.
- `suggestions`, `activeIndex`, `setActiveIndex`, `acceptSuggestion`, `clearSuggestions`, and `isOpen`.
- `chain`, `ghostText`, and `acceptChain` for the tiered ghost prediction (`chainDepth` option, default 2).
- `requestTabCompletion`, `isTabCompleting`, and `tabCompletionError` for optional async completions.

Supported keyboard behavior:

- `Enter`: accept the highlighted local suggestion.
- `Tab`: accept the highlighted local suggestion or the next chain word; falls back to `tabCompletion` when configured and the chain is empty.
- `Shift+Tab`: accept the entire ghost chain at once.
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

## Observability (OpenTelemetry)

The package ships with built-in OpenTelemetry instrumentation for the engine, the React hook, and all three tab completion providers. It depends only on `@opentelemetry/api`, so everything is a zero-overhead no-op until the host application registers tracer and meter providers. No SDK, exporter, or collector is bundled.

```ts
import { WebTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-web";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { metrics, trace } from "@opentelemetry/api";

const tracerProvider = new WebTracerProvider({
  spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url: "/v1/traces" }))],
});
trace.setGlobalTracerProvider(tracerProvider);

const meterProvider = new MeterProvider({
  readers: [
    new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({ url: "/v1/metrics" }),
    }),
  ],
});
metrics.setGlobalMeterProvider(meterProvider);
```

Once providers are registered, the library emits telemetry under the `wasm-react-autocomplete` instrumentation scope with no further wiring.

### Spans

| Span | Emitted by | Notes |
| --- | --- | --- |
| `autocomplete.engine.create` | `AutocompleteEngine.create` | Engine construction and initial training. |
| `autocomplete.engine.train` | `train()` | Includes `autocomplete.train.characters`. |
| `autocomplete.engine.suggest_from_text` | `suggestFromText()` | Parent of the `suggest` span; fires per keystroke. |
| `autocomplete.engine.suggest` | `suggest()` | WASM ranking with prefix/context lengths and result count. |
| `autocomplete.tab_completion.request` | `useAutocomplete` | Hook-level `Tab` flow with trigger and outcome. |
| `autocomplete.tab_completion.http` | HTTP provider | `CLIENT` span with `url.full` and `http.response.status_code`. |
| `autocomplete.tab_completion.webllm` | WebLLM provider | `CLIENT` span with `gen_ai.*` request and token-usage attributes. |
| `autocomplete.tab_completion.onnx` | ONNX provider | Includes `gen_ai.usage.output_tokens` for generated words. |
| `autocomplete.model.load` | WebLLM and ONNX providers | Model/session initialization, including failures. |

Provider spans carry `autocomplete.provider` (`wasm`, `http`, `webllm`, or `onnx`), `autocomplete.outcome` (`completed`, `empty`, `cancelled`, or `error`), and `autocomplete.model_id` where a model is involved. Errors are recorded as span exceptions with `ERROR` status.

### Metrics

| Instrument | Type | Unit | Description |
| --- | --- | --- | --- |
| `autocomplete.suggest.requests` | counter | `{request}` | Local WASM suggestion lookups. |
| `autocomplete.suggest.duration` | histogram | `ms` | Latency of local lookups. |
| `autocomplete.suggest.results` | histogram | `{suggestion}` | Suggestions returned per lookup. |
| `autocomplete.acceptances` | counter | `{acceptance}` | Accepted suggestions, tagged with `autocomplete.trigger` (`tab`, `shift-tab`, `enter`, `pointer`, `api`). |
| `autocomplete.train.characters` | counter | `{character}` | Characters fed into the predictor. |
| `autocomplete.tab_completion.requests` | counter | `{request}` | Tab completions by provider and outcome. |
| `autocomplete.tab_completion.duration` | histogram | `ms` | Tab completion latency by provider and outcome. |
| `autocomplete.model.load.duration` | histogram | `ms` | Model load time by provider. |
| `autocomplete.errors` | counter | `{error}` | Errors raised by the engine or providers. |

### Trace propagation to completion backends

The HTTP provider injects `traceparent`/`tracestate` headers into every backend request, so a server instrumented with OpenTelemetry joins the same trace as the browser interaction. Register a propagator (for example `W3CTraceContextPropagator`) alongside the tracer provider to enable this.

### Configuration and privacy

```ts
import { configureAutocompleteTelemetry } from "wasm-react-autocomplete/telemetry";

// Turn all instrumentation in this package off (default: on, but no-op without an SDK).
configureAutocompleteTelemetry({ enabled: false });

// Opt in to recording typed text on spans. Off by default: only lengths and
// counts are recorded, never the text itself.
configureAutocompleteTelemetry({ captureInputText: true });
```

The suggest-path spans fire on every keystroke. If that is too chatty for production, keep them cheap with a sampler (for example `TraceIdRatioBasedSampler`) on your tracer provider — the metrics remain complete regardless of trace sampling.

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
