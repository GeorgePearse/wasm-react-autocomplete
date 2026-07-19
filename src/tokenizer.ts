export interface ActiveToken {
  start: number;
  end: number;
  prefix: string;
  context: string;
}

const TOKEN_CHARACTER = /[A-Za-z0-9']/;

function isTokenCharacter(character: string | undefined): boolean {
  return typeof character === "string" && TOKEN_CHARACTER.test(character);
}

export function extractActiveToken(value: string, caret = value.length): ActiveToken {
  const boundedCaret = Math.max(0, Math.min(caret, value.length));
  let start = boundedCaret;
  let end = boundedCaret;

  while (start > 0 && isTokenCharacter(value[start - 1])) {
    start -= 1;
  }

  while (end < value.length && isTokenCharacter(value[end])) {
    end += 1;
  }

  return {
    start,
    end,
    prefix: value.slice(start, boundedCaret),
    context: value.slice(0, start).trim().toLowerCase(),
  };
}

export interface AppliedCompletion {
  value: string;
  caret: number;
  replacedText: string;
}

export interface AppliedInsertion {
  value: string;
  caret: number;
  insertedText: string;
}

export function applyCompletion(
  value: string,
  suggestion: string,
  caret = value.length,
): AppliedCompletion {
  const token = extractActiveToken(value, caret);
  const before = value.slice(0, token.start);
  const after = value.slice(token.end);
  const needsSpacing = after.length > 0 && !/^\s|^[,.;!?)}\]]/.test(after);
  const spacing = needsSpacing ? " " : "";

  return {
    value: `${before}${suggestion}${spacing}${after}`,
    caret: before.length + suggestion.length + spacing.length,
    replacedText: value.slice(token.start, token.end),
  };
}

export function applyInsertion(
  value: string,
  insertText: string,
  caret = value.length,
): AppliedInsertion {
  const boundedCaret = Math.max(0, Math.min(caret, value.length));

  return {
    value: `${value.slice(0, boundedCaret)}${insertText}${value.slice(boundedCaret)}`,
    caret: boundedCaret + insertText.length,
    insertedText: insertText,
  };
}
