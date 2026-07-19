# Off-the-shelf recurrent language models

There is no current, production-ready GRU or LSTM checkpoint that can be dropped
straight into this package and provide Gboard-quality browser autocomplete. The
available projects are still useful as training code, pretrained baselines, or
conversion references.

## Candidate summary

| Candidate | What is available | Browser readiness | Recommended use |
| --- | --- | --- | --- |
| PyTorch word-language-model example | Maintained GRU/LSTM training and ONNX export code | Medium after training and adapting the export | Primary implementation foundation |
| PyTorch quantized LSTM tutorial | Working pretrained next-word LSTM example and quantization walkthrough | Low to medium; its model contract and vocabulary need adaptation | Quick recurrent baseline |
| fastai AWD-LSTM / WikiText-103 | Pretrained English AWD-LSTM transfer-learning path | Low; relatively large and tied to fastai preprocessing | Quality reference or warm-start experiment |
| Salesforce AWD-LSTM | Research implementation for word and character language models | Low; archived and based on old PyTorch | Historical reference only |
| ONNX Model Zoo | General ONNX language-model examples, mainly transformer based | No suitable recurrent autocomplete model | Export/runtime reference, not a model source |

## PyTorch word-language-model example

The [official PyTorch example](https://github.com/pytorch/examples/tree/main/word_language_model)
is the strongest starting point for our own model. It supports Elman RNN, GRU,
LSTM, and Transformer variants on the same word-level language-modelling task.
It also includes an `--onnx-export` option.

What we can reuse:

- corpus and vocabulary pipeline
- causal next-word training objective
- hidden-state handling for GRU and LSTM
- generation and evaluation structure
- ONNX export path

What is still required:

- choose a conversational training corpus instead of WikiText-2
- reduce the default embedding and hidden dimensions
- export the fixed 32-token input contract expected by our browser provider
- add confidence calibration, int8 quantization, and browser benchmarks

This is recommended as implementation scaffolding, not as off-the-shelf weights.

## PyTorch pretrained quantized LSTM tutorial

PyTorch's [dynamic quantization tutorial](https://docs.pytorch.org/tutorials/advanced/dynamic_quantization_tutorial.html)
uses a pretrained LSTM next-word model and demonstrates recurrent-model
quantization. It is the closest official example to an immediately runnable
recurrent baseline.

Why it is useful:

- proves the complete embedding, LSTM, decoder, and next-word path
- provides a known float-versus-quantized comparison
- is useful for checking whether an exported recurrent graph behaves correctly

Why it is not our final model:

- it is tutorial infrastructure rather than a supported browser artefact
- its vocabulary and corpus are not conversational
- PyTorch dynamic quantization is not automatically the same representation or
  performance profile as an int8 ONNX model in ONNX Runtime Web

We should use it as a spike and regression reference, not ship it unchanged.

## fastai AWD-LSTM / WikiText-103

fastai exposes the [AWD-LSTM architecture](https://docs.fast.ai/text.models.awdlstm.html)
and historically provides pretrained WikiText-103 language-model weights for
ULMFiT-style transfer learning. This is a stronger generic English
initialization than training a small model from random weights on a tiny corpus.

Concerns for this project:

- the common configuration is much larger than the proposed browser model
- its tokenizer, vocabulary, tied embeddings, and recurrent state must travel
  with the checkpoint
- the fastai inference wrapper is not our ONNX tensor contract
- Wikipedia prose differs materially from short conversational messages

It is worth benchmarking only if warm-starting from it materially improves
quality after conversational fine-tuning. A smaller purpose-trained GRU may
still produce a better size/latency/quality trade-off.

## Salesforce AWD-LSTM

The [Salesforce AWD-LSTM repository](https://github.com/salesforce/awd-lstm-lm)
contains the original research implementation and recipes for Penn Treebank,
WikiText-2, WikiText-103, and character-level corpora. It supports LSTM and
QRNN language models.

It should not become a direct dependency:

- the repository was archived in 2022
- its documented environment targets PyTorch 0.4
- its recommended models are substantially larger than our browser target
- exporting weight-drop and QRNN-specific implementations adds unnecessary
  conversion risk

The repository remains useful for architecture and hyperparameter references.

## ONNX Model Zoo

The [ONNX Model Zoo](https://onnx.ai/models.html) no longer provides a validated,
drop-in recurrent autocomplete model. Its language-generation entries are
primarily GPT-2 and other transformer models, and the original zoo has moved
historical model distribution to Hugging Face.

The ONNX `LSTM` operator itself is standardized, so exporting our own recurrent
model is supported. Operator availability should not be confused with the
availability of suitable pretrained weights.

## Non-recurrent baselines

Two existing transformer paths remain valuable comparison points:

- `SmolLM2-135M` is a relatively small general causal model, but is still much
  larger than a task-specific keyboard model.
- `Qwen3-0.6B-q4f16_1-MLC` is already supported through the WebLLM provider and
  gives us a higher-quality, higher-download-cost local baseline.

These should be evaluated as quality ceilings or fallbacks, not assumed to be
the correct per-keystroke model.

## Recommended experiment

1. Adapt the maintained PyTorch word-language-model example.
2. Train both a one-layer GRU and one-layer LSTM with the same 8k or 16k
   vocabulary, 128-dimensional embeddings, and 256-wide hidden state.
3. Export both to the package's ONNX tensor contract.
4. Quantize to int8 and test with ONNX Runtime Web's WASM execution provider.
5. Compare against the Rust n-gram predictor, the pretrained PyTorch tutorial
   model, SmolLM2-135M, and the existing Qwen WebLLM provider.
6. Select on accepted characters per suggestion, top-1 recall, model size,
   cold-start time, and p50/p95 inference latency rather than perplexity alone.

Any reused checkpoint, tokenizer, vocabulary, and training dataset must have
its licence and redistribution terms checked independently before packaging.
