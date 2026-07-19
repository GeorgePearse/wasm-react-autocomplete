# Fully local autocomplete: status and roadmap

## What "fully local" means

There are two useful guarantees:

1. **Local inference:** text never leaves the browser. Model assets may be
   downloaded once, but inference does not call a backend.
2. **Offline-ready:** after the initial install or model download, the runtime,
   vocabulary, and model are cached and autocomplete continues without a
   network connection.

The target component should provide both. Bundling a neural model directly in
the npm package is possible, but keeping it as a versioned, cacheable asset
avoids making every installation pay the model download cost.

## What works today

| Capability | Status | Fully local? | Remaining gap |
| --- | --- | --- | --- |
| Rust/WASM token predictor | Working and browser-tested | Yes | Completes corpus words, not novel phrases |
| React `useAutocomplete` hook | Working | Yes | Headless hook rather than a drop-in visual component |
| Vanilla browser demo | Working and Playwright-tested | Yes | Demonstrates only the Rust/WASM path |
| ONNX Runtime Web provider | Implemented and tested with a synthetic ONNX model in Chromium | Yes | Needs a real trained model and worker execution |
| WebLLM Qwen provider | Implemented with a dedicated worker | Yes, after model download | Real model download and generation need end-to-end validation |
| HTTP provider | Implemented with cancellation and timeout handling | No | Intended backend fallback |

The repository therefore has a working fully local autocomplete experience
today, but only for deterministic token completion. It does not yet have a
production-quality fully local neural phrase-completion component.

## Target browser architecture

```text
controlled input or textarea
          |
          +-- every keystroke --> Rust/WASM token ranking --> immediate suggestions
          |
          +-- short idle debounce --> ONNX worker --> short inline phrase suggestion
          |
          +-- explicit request --> WebLLM worker --> higher-quality local completion
          |
          +-- optional policy --> HTTP provider --> backend completion
```

All paths implement the same `TabCompletionProvider` result contract. The React
layer remains responsible for stale-response rejection, caret-safe insertion,
keyboard behavior, and presentation.

The default product path should be Rust/WASM plus a compact ONNX model. WebLLM
is a larger local quality fallback, while HTTP is an explicitly non-local
deployment option.

## Work required

### 1. Train and export the recurrent model

Use the maintained PyTorch word-language-model example as training scaffolding.
Train comparable one-layer GRU and LSTM candidates with:

- 8k and 16k word vocabularies
- 128-dimensional embeddings
- a 256-wide recurrent hidden state
- a fixed 32-token inference context
- explicit pad, unknown, beginning, and end tokens
- conversational rather than encyclopedic training text

Export the candidates to the tensor contract in
[`model-architecture.md`](model-architecture.md), verify PyTorch/ONNX output
parity, and quantize the selected model to int8. A useful initial download-size
target is 5 to 15 MB, but measured user value matters more than hitting a size
number in isolation.

The training pipeline must produce the model, vocabulary JSON, model manifest,
checksum, training configuration, and evaluation report as one versioned set.

### 2. Run ONNX outside the UI thread

Move model initialization and inference into a dedicated Web Worker. The worker
should:

- preload on an explicit signal or during browser idle time
- report download and initialization progress
- accept monotonically increasing request IDs
- discard superseded results
- keep model state warm between requests
- release resources cleanly

The initial execution provider should be ONNX Runtime Web's WASM backend for
broad compatibility. WebGPU should be enabled only for models and devices where
benchmarks show a real improvement after startup and transfer costs.

### 3. Add proactive phrase completion

The current hook requests a neural completion when the user presses Tab and no
local token suggestion exists. WhatsApp/Gboard-style behavior also needs a
proactive mode:

- update Rust/WASM suggestions synchronously
- debounce neural inference briefly after typing stops
- cancel immediately when text, selection, or caret changes
- require a calibrated confidence threshold
- suppress suggestions in password, sensitive, or opted-out fields
- limit generated text to a short word or phrase

The deterministic predictor remains available while the neural model is still
loading.

### 4. Build a drop-in React component

Add a component, tentatively `<LocalAutocomplete>`, on top of the headless hook.
It should support:

- controlled and uncontrolled values
- `input` and `textarea` rendering
- inline grey ghost text
- Tab or another configurable key to accept
- Escape to reject
- suggestion-list fallback with correct ARIA relationships
- loading, progress, unavailable, and error states
- consumer-provided styles and render overrides
- an explicit local-only mode that can never select the HTTP provider

The hook should remain public for applications that need custom presentation.

### 5. Make model delivery offline-ready

Serve the model, vocabulary, and matching ONNX Runtime assets from the same
origin. Cache them by immutable model version using Cache Storage or a service
worker. Initialization should verify the manifest checksum before activating a
new model and retain the previous valid version until the replacement is ready.

The UI must distinguish these states:

- local token completion ready
- neural model downloading
- neural model initializing
- neural completion ready
- neural completion unavailable, with deterministic fallback still active

### 6. Measure quality and latency

Evaluate on held-out conversational messages rather than relying only on model
perplexity. Record:

- top-1 and top-3 next-word recall
- accepted characters per suggestion
- suggestion acceptance and immediate-undo rates
- model and runtime download size
- cold initialization time
- warm p50 and p95 inference latency
- peak memory usage
- cancellation and stale-result rate

Compare the GRU and LSTM against the Rust n-gram predictor, a small transformer
such as SmolLM2-135M, and the existing Qwen WebLLM provider. Test representative
desktop and mobile browsers.

## Definition of done

The first fully local neural release is complete when:

- a versioned, licensed, reproducible ONNX model and vocabulary exist
- the model runs in a worker without blocking typing
- no message text is transmitted in local-only mode
- the component displays and accepts inline phrase suggestions
- stale generations cannot modify newer input
- model assets work offline after their first successful download
- unsupported browsers retain the Rust/WASM fallback
- browser tests cover loading, completion, cancellation, acceptance, errors,
  offline reload, and fallback behavior
- benchmark results and supported-browser expectations are published

## Recommended next slice

The next implementation should be the smallest vertical slice that replaces the
synthetic ONNX fixture with a real model:

1. add a reproducible GRU/LSTM training and export script
2. train a small baseline on licensed conversational text
3. load it through the existing ONNX provider
4. wire it into a React demo
5. record model size, recall, cold start, and warm latency

This validates the model choice before investing in worker orchestration,
offline delivery, and polished ghost-text presentation.

See also:

- [Model architecture and ONNX contract](model-architecture.md)
- [Off-the-shelf recurrent model candidates](off-the-shelf-recurrent-models.md)
