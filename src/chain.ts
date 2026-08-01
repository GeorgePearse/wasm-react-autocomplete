import { extractActiveToken } from "./tokenizer.js";

export interface ChainSuggestion {
  value: string;
  score: number;
  source: string;
}

export type ChainSuggestFn = (
  prefix: string,
  context: string,
  limit: number,
) => ChainSuggestion[];

export interface SuggestionChainTier extends ChainSuggestion {
  /** 1-based position in the chain; tier 1 is what the next Tab press accepts. */
  tier: number;
  /** Exact text inserting this tier appends, assuming earlier tiers were accepted. */
  insertText: string;
}

export interface SuggestionChainOptions {
  caret?: number;
  depth?: number;
  minPrefixLength?: number;
}

export interface SuggestionChainResult {
  prefix: string;
  range: {
    start: number;
    end: number;
  };
  tiers: SuggestionChainTier[];
  /** Concatenated insert text of every tier — the full ghost preview. */
  ghostText: string;
}

function lastWord(text: string): string | null {
  const words = text.match(/[A-Za-z0-9']+/g);
  return words?.at(-1) ?? null;
}

/**
 * Builds a multi-tier suggestion chain: tier 1 completes the token under the
 * caret (or predicts the next word when the caret follows a finished word),
 * and each later tier predicts the word that follows the previous tier via
 * the bigram model. Next-word tiers require a context-backed prediction
 * (`source === "context"`), so the chain stops where the model has no
 * learned continuation.
 */
export function buildSuggestionChain(
  suggest: ChainSuggestFn,
  value: string,
  options: SuggestionChainOptions = {},
): SuggestionChainResult {
  const caret = Math.max(0, Math.min(options.caret ?? value.length, value.length));
  const depth = Math.max(1, options.depth ?? 2);
  const minPrefixLength = options.minPrefixLength ?? 1;
  const token = extractActiveToken(value, caret);
  const tiers: SuggestionChainTier[] = [];

  const result = (): SuggestionChainResult => ({
    prefix: token.prefix,
    range: {
      start: token.start,
      end: token.end,
    },
    tiers,
    ghostText: tiers.map((tier) => tier.insertText).join(""),
  });

  let previousWord: string | null = null;

  if (token.prefix.length >= minPrefixLength) {
    // A finished word with a learned continuation chains into next-word
    // predictions instead of being completed further — right after "up" is
    // accepted the chain should offer " with", not complete it to "update".
    const continuation = caret === token.end ? suggest("", token.prefix, 1)[0] : undefined;
    if (continuation && continuation.source === "context") {
      previousWord = token.prefix;
    } else {
      const best = suggest(token.prefix, token.context, 1)[0];
      if (best && best.value !== token.prefix.toLowerCase()) {
        tiers.push({
          ...best,
          tier: 1,
          insertText: best.value.slice(token.prefix.length),
        });
        previousWord = best.value;
      } else if (caret === token.end) {
        // No completion left for the typed word; continue as next words.
        previousWord = token.prefix;
      } else {
        return result();
      }
    }
  } else if (token.prefix.length === 0) {
    previousWord = lastWord(token.context);
  } else {
    return result();
  }

  while (tiers.length < depth && previousWord) {
    const best = suggest("", previousWord, 1)[0];
    if (!best || best.source !== "context") {
      break;
    }

    const needsSpace = tiers.length > 0 || (caret > 0 && !/\s/.test(value[caret - 1] ?? ""));
    tiers.push({
      ...best,
      tier: tiers.length + 1,
      insertText: `${needsSpace ? " " : ""}${best.value}`,
    });
    previousWord = best.value;
  }

  return result();
}
