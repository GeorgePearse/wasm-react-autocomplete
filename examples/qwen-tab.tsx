import { useEffect, useState } from "react";

import {
  AutocompleteEngine,
  createAutocompleteEngine,
} from "../src/index.js";
import { createQwenTabCompletionProvider } from "../src/llm.js";
import { useAutocomplete } from "../src/react.js";

const tabCompletion = createQwenTabCompletionProvider();

export function QwenTabExample() {
  const [value, setValue] = useState("");
  const [engine, setEngine] = useState<AutocompleteEngine | null>(null);

  useEffect(() => {
    createAutocompleteEngine({
      seedText: [
        "thanks for the quick turnaround",
        "can you share the latest build",
        "let me know if you want changes",
      ],
    }).then(setEngine);

    return () => {
      void tabCompletion.dispose();
    };
  }, []);

  const autocomplete = useAutocomplete({
    engine,
    value,
    onValueChange: setValue,
    tabCompletion,
  });

  return (
    <div style={{ display: "grid", gap: "0.75rem", maxWidth: 640 }}>
      <textarea
        ref={autocomplete.inputRef}
        {...autocomplete.inputProps}
        rows={7}
        placeholder="Type normally. Press Tab for a second-pass Qwen completion."
      />

      {autocomplete.isTabCompleting ? <p>Generating completion…</p> : null}
      {autocomplete.tabCompletionError ? (
        <p>{autocomplete.tabCompletionError.message}</p>
      ) : null}
    </div>
  );
}
