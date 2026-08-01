import assert from "node:assert/strict";
import test from "node:test";

import type { ChainSuggestion } from "../src/chain.js";
import { buildSuggestionChain } from "../src/chain.js";

const COMPLETIONS: Record<string, ChainSuggestion[]> = {
  "tur|the": [{ value: "turnaround", score: 9, source: "context" }],
  "up|follow": [{ value: "update", score: 2, source: "corpus" }],
};

const NEXT_WORDS: Record<string, ChainSuggestion[]> = {
  turnaround: [{ value: "on", score: 6, source: "context" }],
  on: [{ value: "the", score: 5, source: "context" }],
  the: [{ value: "release", score: 4, source: "context" }],
  release: [{ value: "notes", score: 4, source: "context" }],
  thanks: [{ value: "for", score: 8, source: "context" }],
  for: [{ value: "the", score: 7, source: "context" }],
  up: [{ value: "with", score: 10, source: "context" }],
  with: [{ value: "the", score: 6, source: "context" }],
  customer: [{ value: "project", score: 1, source: "corpus" }],
};

function stubSuggest(prefix: string, context: string, limit: number): ChainSuggestion[] {
  const lastContextWord = context.match(/[a-z0-9']+/g)?.at(-1) ?? "";
  const results =
    prefix.length > 0
      ? (COMPLETIONS[`${prefix}|${lastContextWord}`] ?? [])
      : (NEXT_WORDS[lastContextWord] ?? []);
  return results.slice(0, limit);
}

test("chains a prefix completion with bigram continuations", () => {
  const result = buildSuggestionChain(stubSuggest, "finish the tur", { depth: 3 });

  assert.equal(result.tiers.length, 3);
  assert.deepEqual(
    result.tiers.map((tier) => tier.value),
    ["turnaround", "on", "the"],
  );
  assert.deepEqual(
    result.tiers.map((tier) => tier.insertText),
    ["naround", " on", " the"],
  );
  assert.deepEqual(
    result.tiers.map((tier) => tier.tier),
    [1, 2, 3],
  );
  assert.equal(result.ghostText, "naround on the");
});

test("defaults to a two-tier chain", () => {
  const result = buildSuggestionChain(stubSuggest, "finish the tur");

  assert.deepEqual(
    result.tiers.map((tier) => tier.insertText),
    ["naround", " on"],
  );
  assert.equal(result.ghostText, "naround on");
});

test("chains next words after a trailing space without a leading space", () => {
  const result = buildSuggestionChain(stubSuggest, "thanks ");

  assert.deepEqual(
    result.tiers.map((tier) => tier.insertText),
    ["for", " the"],
  );
  assert.equal(result.ghostText, "for the");
});

test("prefers the learned continuation over completing a finished word", () => {
  // "up" could complete to "update", but the bigram model knows "up with" —
  // critical right after "up" was accepted from the chain.
  const result = buildSuggestionChain(stubSuggest, "follow up");

  assert.deepEqual(
    result.tiers.map((tier) => tier.insertText),
    [" with", " the"],
  );
});

test("falls back to next-word prediction when the typed word has no completion", () => {
  const result = buildSuggestionChain(stubSuggest, "thanks");

  assert.deepEqual(
    result.tiers.map((tier) => tier.insertText),
    [" for", " the"],
  );
});

test("stops the chain when the model has no context-backed continuation", () => {
  const result = buildSuggestionChain(stubSuggest, "customer ");

  assert.equal(result.tiers.length, 0);
  assert.equal(result.ghostText, "");
});

test("respects depth and minPrefixLength", () => {
  const shallow = buildSuggestionChain(stubSuggest, "finish the tur", { depth: 1 });
  assert.equal(shallow.tiers.length, 1);

  const gated = buildSuggestionChain(stubSuggest, "finish the tur", { minPrefixLength: 4 });
  assert.equal(gated.tiers.length, 0);
});

test("returns nothing for an empty composer", () => {
  const result = buildSuggestionChain(stubSuggest, "");
  assert.equal(result.tiers.length, 0);
});
