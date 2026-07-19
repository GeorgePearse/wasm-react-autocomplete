import assert from "node:assert/strict";
import test from "node:test";

import { createHttpTabCompletionProvider } from "../src/http.js";
import {
  formatOnnxTokensAsInsertion,
  tokenizeForOnnxModel,
} from "../src/onnx.js";

test("tokenizes word-level ONNX context", () => {
  assert.deepEqual(tokenizeForOnnxModel("Hello, WORLD!"), ["hello", ",", "world", "!"]);
});

test("formats ONNX word predictions as an insertion", () => {
  assert.equal(
    formatOnnxTokensAsInsertion("Thanks", ["for", "the", "update", "!"]),
    " for the update!",
  );
  assert.equal(formatOnnxTokensAsInsertion("Thanks ", ["again"]), "again");
});

test("calls a backend through the shared tab completion contract", async () => {
  let receivedBody = "";
  const provider = createHttpTabCompletionProvider({
    endpoint: "https://autocomplete.test/complete",
    fetch: async (_input, init) => {
      receivedBody = String(init?.body);
      return Response.json({
        insertText: " for the update",
        modelId: "test-backend",
      });
    },
  });

  const result = await provider.complete({ value: "thanks", caret: 6 });

  assert.deepEqual(JSON.parse(receivedBody), { value: "thanks", caret: 6 });
  assert.deepEqual(result, {
    insertText: " for the update",
    modelId: "test-backend",
  });
});

test("rejects malformed backend responses", async () => {
  const provider = createHttpTabCompletionProvider({
    endpoint: "https://autocomplete.test/complete",
    fetch: async () => Response.json({ completion: "wrong field" }),
  });

  await assert.rejects(
    provider.complete({ value: "thanks" }),
    /returned an invalid response/,
  );
});
