# Model architecture

The package deliberately separates interaction behavior from inference. Every
neural or remote implementation satisfies the same `TabCompletionProvider`
contract:

```ts
complete({ value, caret }) => Promise<{ insertText, modelId? } | null>
```

This supports four tiers without coupling the React hook to one runtime:

1. The Rust/WASM corpus predictor ranks token completions on every keystroke.
2. A compact word-level ONNX language model predicts a few tokens locally.
3. WebLLM runs Qwen in a worker when a larger local model is appropriate.
4. The HTTP provider sends the same request to a backend model.

## Recommended ONNX model

For keyboard-style completion, start with a task-specific word-level GRU or
LSTM language model rather than a general chat model. A useful first export is:

- 8k to 16k word vocabulary
- 96 to 192-dimensional embeddings
- one or two 192 to 256-wide recurrent layers
- dynamic batch dimension and a fixed 32-token context
- int8 quantization after training
- output logits shaped `[1, context_length, vocabulary_size]`

This should be benchmarked against the existing n-gram predictor on held-out
messages using top-1 recall, accepted characters per suggestion, model download
size, cold start, and p50/p95 inference latency. A 135M parameter LLM is a useful
quality baseline, but it is not the smallest sensible model for this task.

See [Off-the-shelf recurrent language models](off-the-shelf-recurrent-models.md)
for the available GRU/LSTM starting points, their limitations, and the proposed
comparison experiment.

See [Fully local autocomplete: status and roadmap](fully-local-autocomplete.md)
for the current implementation status, target component, offline-delivery plan,
and definition of done.

## Browser ONNX contract

`createOnnxTabCompletionProvider` expects a causal, word-level ONNX model with:

- `input_ids`: int64 tensor shaped `[1, context_length]`
- optional `attention_mask`: int64 tensor with the same shape
- `logits`: float tensor whose final dimension is the vocabulary size

Names are configurable. The vocabulary can be passed directly or loaded from a
URL as either a JSON string array or this object:

```json
{
  "tokens": ["<pad>", "<unk>", "<bos>", "<eos>", "thanks", "for"],
  "padToken": "<pad>",
  "unknownToken": "<unk>",
  "beginToken": "<bos>",
  "endToken": "<eos>"
}
```

The default execution provider is WebAssembly for broad browser support. Use
WebGPU only after measuring it on the target model and devices; very small
models often benefit from avoiding GPU startup and transfer overhead.

## Backend contract

The HTTP provider sends:

```json
{ "value": "thanks for", "caret": 10 }
```

The endpoint returns either `204 No Content` or:

```json
{ "insertText": " the update", "modelId": "autocomplete-v1" }
```

The backend can run the same ONNX export with ONNX Runtime Node/Python, or a
larger model. Keep insertion normalization and stale-response protection in the
client regardless of backend implementation.
