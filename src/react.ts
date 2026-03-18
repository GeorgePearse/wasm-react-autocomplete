import { useEffect, useRef, useState } from "react";
import type {
  ChangeEvent,
  KeyboardEvent,
  MouseEvent,
  MutableRefObject,
} from "react";

import type {
  AutocompleteInputElement,
  AutocompleteSuggestion,
} from "./index.js";
import { AutocompleteEngine } from "./index.js";

export interface UseAutocompleteOptions {
  engine: AutocompleteEngine | null;
  value: string;
  onValueChange: (nextValue: string) => void;
  maxSuggestions?: number;
  minPrefixLength?: number;
  learnOnAccept?: boolean;
}

export interface UseAutocompleteResult {
  inputRef: MutableRefObject<AutocompleteInputElement | null>;
  inputProps: {
    value: string;
    autoComplete: "off";
    "aria-autocomplete": "list";
    "aria-expanded": boolean;
    onChange: (event: ChangeEvent<AutocompleteInputElement>) => void;
    onClick: (event: MouseEvent<AutocompleteInputElement>) => void;
    onKeyUp: (event: KeyboardEvent<AutocompleteInputElement>) => void;
    onKeyDown: (event: KeyboardEvent<AutocompleteInputElement>) => void;
    onBlur: () => void;
  };
  suggestions: AutocompleteSuggestion[];
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  acceptSuggestion: (suggestionOrIndex: AutocompleteSuggestion | string | number) => void;
  clearSuggestions: () => void;
  isOpen: boolean;
}

export function useAutocomplete({
  engine,
  value,
  onValueChange,
  maxSuggestions = 5,
  minPrefixLength = 1,
  learnOnAccept = false,
}: UseAutocompleteOptions): UseAutocompleteResult {
  const inputRef = useRef<AutocompleteInputElement | null>(null);
  const [caret, setCaret] = useState(value.length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pendingCaret, setPendingCaret] = useState<number | null>(null);
  const [isOpen, setIsOpen] = useState(true);

  const result = engine
    ? engine.suggestFromText(value, {
        caret,
        limit: maxSuggestions,
        minPrefixLength,
      })
    : {
        suggestions: [],
      };

  const suggestions = isOpen ? result.suggestions : [];

  useEffect(() => {
    if (activeIndex >= suggestions.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, suggestions.length]);

  useEffect(() => {
    if (pendingCaret === null || !inputRef.current) {
      return;
    }

    inputRef.current.focus();
    inputRef.current.setSelectionRange(pendingCaret, pendingCaret);
    setPendingCaret(null);
  }, [pendingCaret, value]);

  function syncCaret(target: AutocompleteInputElement): void {
    setCaret(target.selectionStart ?? target.value.length);
    setIsOpen(true);
  }

  function clearSuggestions(): void {
    setIsOpen(false);
  }

  function acceptSuggestion(
    suggestionOrIndex: AutocompleteSuggestion | string | number,
  ): void {
    if (!engine || suggestions.length === 0) {
      return;
    }

    const resolvedSuggestion =
      typeof suggestionOrIndex === "number"
        ? suggestions[suggestionOrIndex]
        : typeof suggestionOrIndex === "string"
          ? { value: suggestionOrIndex }
          : suggestionOrIndex;

    if (!resolvedSuggestion) {
      return;
    }

    const completion = engine.acceptSuggestion(value, resolvedSuggestion.value, caret);
    onValueChange(completion.value);
    setCaret(completion.caret);
    setPendingCaret(completion.caret);
    setIsOpen(false);

    if (learnOnAccept) {
      engine.train(completion.value);
    }
  }

  function onChange(event: ChangeEvent<AutocompleteInputElement>): void {
    syncCaret(event.currentTarget);
    onValueChange(event.currentTarget.value);
  }

  function onClick(event: MouseEvent<AutocompleteInputElement>): void {
    syncCaret(event.currentTarget);
  }

  function onKeyUp(event: KeyboardEvent<AutocompleteInputElement>): void {
    syncCaret(event.currentTarget);
  }

  function onKeyDown(event: KeyboardEvent<AutocompleteInputElement>): void {
    if (!engine || suggestions.length === 0) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((current) => (current + 1) % suggestions.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((current) => (current - 1 + suggestions.length) % suggestions.length);
      return;
    }

    if (event.key === "Tab" || event.key === "Enter") {
      event.preventDefault();
      acceptSuggestion(activeIndex);
      return;
    }

    if (event.key === "Escape") {
      clearSuggestions();
    }
  }

  return {
    inputRef,
    inputProps: {
      value,
      autoComplete: "off",
      "aria-autocomplete": "list",
      "aria-expanded": suggestions.length > 0,
      onChange,
      onClick,
      onKeyUp,
      onKeyDown,
      onBlur: clearSuggestions,
    },
    suggestions,
    activeIndex,
    setActiveIndex,
    acceptSuggestion,
    clearSuggestions,
    isOpen: suggestions.length > 0,
  };
}
