import assert from "node:assert/strict";
import test from "node:test";

import { applyCompletion, extractActiveToken } from "../src/tokenizer.js";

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
