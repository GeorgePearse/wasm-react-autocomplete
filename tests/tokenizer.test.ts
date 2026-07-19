import assert from "node:assert/strict";
import test from "node:test";

import { applyCompletion, applyInsertion, extractActiveToken } from "../src/tokenizer.js";
import { normalizeGeneratedInsertText } from "../src/llm.js";

test("extracts the active token around the caret", () => {
  const token = extractActiveToken("send follow upd", 15);

  assert.equal(token.prefix, "upd");
  assert.equal(token.start, 12);
  assert.equal(token.end, 15);
  assert.equal(token.context, "send follow");
});

test("applies a suggestion over the current token", () => {
  const result = applyCompletion("react text ar", "area", 13);

  assert.equal(result.value, "react text area");
  assert.equal(result.caret, 15);
  assert.equal(result.replacedText, "ar");
});

test("preserves trailing punctuation without adding spacing", () => {
  const result = applyCompletion("hello wor!", "world", 9);

  assert.equal(result.value, "hello world!");
  assert.equal(result.caret, 11);
});

test("inserts free-form tab completion text at the caret", () => {
  const result = applyInsertion("thanks", " for the quick turnaround", 6);

  assert.equal(result.value, "thanks for the quick turnaround");
  assert.equal(result.caret, 31);
});

test("normalizes llm output that repeats the token prefix", () => {
  const normalized = normalizeGeneratedInsertText("hello wor", "world", 9);

  assert.equal(normalized, "ld");
});

test("drops llm output that duplicates the text after the caret", () => {
  const normalized = normalizeGeneratedInsertText("hello world", "world", 6);

  assert.equal(normalized, "");
});
