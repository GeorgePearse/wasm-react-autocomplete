# wasm-react-autocomplete

A headless autocomplete package that combines a Rust/WASM suggestion engine with a React-friendly hook for wiring controlled `input` and `textarea` components.

## What it does

- Scores suggestions in WASM for predictable, low-overhead client-side ranking.
- Works with controlled React inputs instead of imposing a UI component.
- Learns from seed text so the same engine can be tuned for product copy, support text, or editor workflows.
- Supports both `input` and `textarea` style components through the same hook API.

## Install

The repo is ready to publish as an npm package. Until then, build it locally:

```bash
git clone git@github.com:GeorgePearse/wasm-react-autocomplete.git
cd wasm-react-autocomplete
npm install
npm run build
```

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
- `acceptSuggestion(value, suggestion, caret?)` applies a completion back into the original text.

### `useAutocomplete(options)`

Returns:

- `inputRef` for the controlled `input` or `textarea`.
- `inputProps` with `onChange`, `onKeyDown`, `onKeyUp`, `onClick`, `onBlur`, `aria-*`, and `autoComplete="off"`.
- `suggestions`, `activeIndex`, `setActiveIndex`, `acceptSuggestion`, `clearSuggestions`, and `isOpen`.

Supported keyboard behavior:

- `Tab` / `Enter`: accept the highlighted suggestion.
- `ArrowDown` / `ArrowUp`: move through suggestions.
- `Escape`: close the suggestion list.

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
- `tests/`: TypeScript utility tests.
- `examples/`: usage snippets for consumers.
