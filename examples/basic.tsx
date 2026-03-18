import { useEffect, useState } from "react";

import {
  AutocompleteEngine,
  createAutocompleteEngine,
} from "../src/index.js";
import { useAutocomplete } from "../src/react.js";

export function BasicExample() {
  const [value, setValue] = useState("");
  const [engine, setEngine] = useState<AutocompleteEngine | null>(null);

  useEffect(() => {
    createAutocompleteEngine({
      seedText: [
        "write the release notes",
        "follow up with the customer",
        "ship the editor improvements",
      ],
    }).then(setEngine);
  }, []);

  const autocomplete = useAutocomplete({
    engine,
    value,
    onValueChange: setValue,
  });

  return (
    <div style={{ display: "grid", gap: "0.75rem", maxWidth: 560 }}>
      <textarea
        ref={autocomplete.inputRef}
        {...autocomplete.inputProps}
        rows={7}
        placeholder="Start typing..."
      />

      {autocomplete.isOpen ? (
        <ul style={{ display: "grid", gap: "0.5rem", margin: 0, padding: 0 }}>
          {autocomplete.suggestions.map((suggestion, index) => (
            <li key={suggestion.value} style={{ listStyle: "none" }}>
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
