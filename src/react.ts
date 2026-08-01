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
  TabCompletionProvider,
} from "./index.js";
import { applyInsertion, AutocompleteEngine } from "./index.js";
import type { AcceptanceTrigger } from "./telemetry.js";
import {
  ATTR_CARET,
  ATTR_INSERT_LENGTH,
  ATTR_MODEL_ID,
  ATTR_OUTCOME,
  ATTR_TRIGGER,
  ATTR_VALUE_LENGTH,
  recordAcceptance,
  recordSpanError,
  withSpan,
} from "./telemetry.js";

export interface UseAutocompleteOptions {
  engine: AutocompleteEngine | null;
  value: string;
  onValueChange: (nextValue: string) => void;
  maxSuggestions?: number;
  minPrefixLength?: number;
  learnOnAccept?: boolean;
  tabCompletion?: TabCompletionProvider | null;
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
  requestTabCompletion: () => Promise<boolean>;
  isTabCompleting: boolean;
  tabCompletionError: Error | null;
  isOpen: boolean;
}

export function useAutocomplete({
  engine,
  value,
  onValueChange,
  maxSuggestions = 5,
  minPrefixLength = 1,
  learnOnAccept = false,
  tabCompletion = null,
}: UseAutocompleteOptions): UseAutocompleteResult {
  const inputRef = useRef<AutocompleteInputElement | null>(null);
  const inputVersionRef = useRef(0);
  const latestValueRef = useRef(value);
  const isMountedRef = useRef(true);
  const isTabCompletingRef = useRef(false);
  const [caret, setCaret] = useState(value.length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pendingCaret, setPendingCaret] = useState<number | null>(null);
  const [isOpen, setIsOpen] = useState(true);
  const [isTabCompleting, setIsTabCompleting] = useState(false);
  const [tabCompletionError, setTabCompletionError] = useState<Error | null>(null);

  latestValueRef.current = value;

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

  useEffect(() => {
    inputVersionRef.current += 1;

    if (isTabCompletingRef.current && tabCompletion?.cancel) {
      void tabCompletion.cancel();
    }
  }, [value, tabCompletion]);

  useEffect(() => {
    return () => {
      inputVersionRef.current += 1;

      if (isTabCompletingRef.current && tabCompletion?.cancel) {
        void tabCompletion.cancel();
      }
    };
  }, [tabCompletion]);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  function syncCaret(target: AutocompleteInputElement): void {
    inputVersionRef.current += 1;
    if (tabCompletion?.cancel) {
      void tabCompletion.cancel();
    }
    setCaret(target.selectionStart ?? target.value.length);
    setIsOpen(true);
  }

  function clearSuggestions(): void {
    setIsOpen(false);
  }

  function acceptSuggestionWithTrigger(
    suggestionOrIndex: AutocompleteSuggestion | string | number,
    trigger: AcceptanceTrigger,
  ): void {
    if (!engine) {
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
    recordAcceptance({
      trigger,
      source: "source" in resolvedSuggestion ? resolvedSuggestion.source : undefined,
      insertLength: resolvedSuggestion.value.length,
    });

    if (learnOnAccept) {
      engine.train(completion.value);
    }
  }

  function acceptSuggestion(
    suggestionOrIndex: AutocompleteSuggestion | string | number,
  ): void {
    acceptSuggestionWithTrigger(suggestionOrIndex, "api");
  }

  async function requestTabCompletion(): Promise<boolean> {
    if (suggestions.length > 0 && engine) {
      acceptSuggestionWithTrigger(activeIndex, "tab");
      return true;
    }

    if (isTabCompletingRef.current || !tabCompletion) {
      return false;
    }

    const requestVersion = inputVersionRef.current;
    const requestValue = value;
    isTabCompletingRef.current = true;
    setIsOpen(false);
    setIsTabCompleting(true);
    setTabCompletionError(null);

    return withSpan(
      "autocomplete.tab_completion.request",
      {
        attributes: {
          [ATTR_TRIGGER]: "tab",
          [ATTR_VALUE_LENGTH]: value.length,
          [ATTR_CARET]: caret,
        },
      },
      async (span) => {
        try {
          const result = await tabCompletion.complete({
            value,
            caret,
          });

          if (
            !result?.insertText ||
            requestVersion !== inputVersionRef.current ||
            requestValue !== latestValueRef.current ||
            !isMountedRef.current
          ) {
            span.setAttribute(ATTR_OUTCOME, result?.insertText ? "cancelled" : "empty");
            return false;
          }

          const completion = applyInsertion(value, result.insertText, caret);
          onValueChange(completion.value);
          setCaret(completion.caret);
          setPendingCaret(completion.caret);
          inputVersionRef.current += 1;
          span.setAttribute(ATTR_OUTCOME, "completed");
          span.setAttribute(ATTR_INSERT_LENGTH, result.insertText.length);
          if (result.modelId !== undefined) {
            span.setAttribute(ATTR_MODEL_ID, result.modelId);
          }
          recordAcceptance({
            trigger: "tab",
            source: result.modelId,
            insertLength: result.insertText.length,
          });

          if (learnOnAccept && engine) {
            engine.train(completion.value);
          }

          return true;
        } catch (error) {
          span.setAttribute(ATTR_OUTCOME, "error");
          recordSpanError(span, error);
          if (requestVersion === inputVersionRef.current && isMountedRef.current) {
            setTabCompletionError(
              error instanceof Error ? error : new Error("Tab completion request failed."),
            );
          }
          return false;
        } finally {
          isTabCompletingRef.current = false;
          if (isMountedRef.current) {
            setIsTabCompleting(false);
          }
        }
      },
    );
  }

  function onChange(event: ChangeEvent<AutocompleteInputElement>): void {
    syncCaret(event.currentTarget);
    onValueChange(event.currentTarget.value);
  }

  function onClick(event: MouseEvent<AutocompleteInputElement>): void {
    syncCaret(event.currentTarget);
  }

  function onKeyUp(event: KeyboardEvent<AutocompleteInputElement>): void {
    if (
      event.key === "Tab" ||
      event.key === "Enter" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Escape"
    ) {
      return;
    }

    syncCaret(event.currentTarget);
  }

  function onKeyDown(event: KeyboardEvent<AutocompleteInputElement>): void {
    if (event.key === "ArrowDown" && suggestions.length > 0) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((current) => (current + 1) % suggestions.length);
      return;
    }

    if (event.key === "ArrowUp" && suggestions.length > 0) {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((current) => (current - 1 + suggestions.length) % suggestions.length);
      return;
    }

    if (event.key === "Tab") {
      if (suggestions.length === 0 && !tabCompletion) {
        return;
      }

      event.preventDefault();
      void requestTabCompletion();
      return;
    }

    if (event.key === "Enter" && suggestions.length > 0) {
      event.preventDefault();
      acceptSuggestionWithTrigger(activeIndex, "enter");
      return;
    }

    if (event.key === "Escape") {
      inputVersionRef.current += 1;
      if (tabCompletion?.cancel) {
        void tabCompletion.cancel();
      }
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
    requestTabCompletion,
    isTabCompleting,
    tabCompletionError,
    isOpen: suggestions.length > 0,
  };
}
