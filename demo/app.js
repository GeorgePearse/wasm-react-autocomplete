import { createAutocompleteEngine } from "./runtime.js";

const composer = document.querySelector("#composer");
const ghost = document.querySelector("#ghost");
const suggestionsList = document.querySelector("#suggestions");
const emptyState = document.querySelector("#empty-state");
const status = document.querySelector("#status");

const seedText = [
  "thanks for the quick turnaround",
  "follow up with the customer",
  "project status update",
  "ship the editor improvements",
  "release notes draft",
];

let engine = null;
let suggestions = [];
let chain = [];
let activeIndex = 0;
let isOpen = true;

function getCaret() {
  return composer.selectionStart ?? composer.value.length;
}

function renderSuggestions() {
  suggestionsList.innerHTML = "";

  if (suggestions.length === 0) {
    emptyState.hidden = false;
    status.textContent = composer.disabled
      ? "Loading model…"
      : chain.length > 0
        ? `Chain ready: ${chain.map((tier) => tier.value).join(" → ")}`
        : "No completions for the current token.";
    return;
  }

  emptyState.hidden = true;
  const activeSuggestion = suggestions[activeIndex];
  status.textContent = `Showing ${suggestions.length} suggestions. Active: ${activeSuggestion.value}`;

  suggestions.forEach((suggestion, index) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const main = document.createElement("span");
    const value = document.createElement("span");
    const meta = document.createElement("span");
    const score = document.createElement("span");

    button.type = "button";
    button.className = "suggestion-button";
    button.dataset.testid = `suggestion-${index}`;

    if (index === activeIndex) {
      button.classList.add("is-active");
    }

    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => acceptSuggestion(index));

    main.className = "suggestion-main";
    value.className = "suggestion-value";
    meta.className = "suggestion-meta";
    score.className = "suggestion-score";

    value.textContent = suggestion.value;
    meta.textContent = `${suggestion.source} ranked result`;
    score.textContent = suggestion.score.toFixed(1);

    main.append(value, meta);
    button.append(main, score);
    item.append(button);
    suggestionsList.append(item);
  });
}

function renderGhost() {
  ghost.textContent = "";

  if (!isOpen || chain.length === 0 || getCaret() !== composer.value.length) {
    return;
  }

  const typed = document.createElement("span");
  typed.textContent = composer.value;
  ghost.append(typed);

  for (const tier of chain) {
    const span = document.createElement("span");
    span.className = `ghost-tier-${Math.min(tier.tier, 2)}`;
    span.dataset.testid = `ghost-tier-${tier.tier}`;
    span.textContent = tier.insertText;
    ghost.append(span);
  }
}

function syncSuggestions() {
  if (!engine) {
    return;
  }

  const caret = getCaret();
  const result = engine.suggestFromText(composer.value, {
    caret,
    limit: 5,
    minPrefixLength: 1,
  });

  suggestions = isOpen ? result.suggestions : [];
  chain = isOpen ? engine.suggestChain(composer.value, { caret, depth: 2 }).tiers : [];

  if (activeIndex >= suggestions.length) {
    activeIndex = 0;
  }

  renderSuggestions();
  renderGhost();
}

function acceptSuggestion(index = activeIndex, keepOpen = false) {
  const suggestion = suggestions[index];

  if (!suggestion || !engine) {
    return;
  }

  const completion = engine.acceptSuggestion(composer.value, suggestion.value, getCaret());
  composer.value = completion.value;
  composer.focus();
  composer.setSelectionRange(completion.caret, completion.caret);
  activeIndex = 0;
  isOpen = keepOpen;

  if (keepOpen) {
    syncSuggestions();
    return;
  }

  suggestions = [];
  chain = [];
  renderSuggestions();
  renderGhost();
}

function acceptChainText(insertText) {
  if (!insertText || !engine) {
    return;
  }

  const completion = engine.insertChainText(composer.value, insertText, getCaret());
  composer.value = completion.value;
  composer.focus();
  composer.setSelectionRange(completion.caret, completion.caret);
  isOpen = true;
  syncSuggestions();
}

function openSuggestions() {
  isOpen = true;
  syncSuggestions();
}

function handleKeyDown(event) {
  if (event.key === "ArrowDown" && suggestions.length > 0) {
    event.preventDefault();
    isOpen = true;
    activeIndex = (activeIndex + 1) % suggestions.length;
    renderSuggestions();
    return;
  }

  if (event.key === "ArrowUp" && suggestions.length > 0) {
    event.preventDefault();
    isOpen = true;
    activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
    renderSuggestions();
    return;
  }

  if (event.key === "Enter" && suggestions.length > 0) {
    event.preventDefault();
    acceptSuggestion(activeIndex);
    return;
  }

  if (event.key === "Tab" && event.shiftKey) {
    if (chain.length > 0) {
      event.preventDefault();
      acceptChainText(chain.map((tier) => tier.insertText).join(""));
    }
    return;
  }

  if (event.key === "Tab") {
    if (suggestions.length > 0) {
      event.preventDefault();
      acceptSuggestion(activeIndex, true);
      return;
    }

    if (chain.length > 0) {
      event.preventDefault();
      acceptChainText(chain[0].insertText);
      return;
    }
  }

  if (event.key === "Escape") {
    isOpen = false;
    suggestions = [];
    chain = [];
    renderSuggestions();
    renderGhost();
  }
}

function handleKeyUp(event) {
  if (
    event.key === "Tab" ||
    event.key === "Enter" ||
    event.key === "ArrowDown" ||
    event.key === "ArrowUp" ||
    event.key === "Escape"
  ) {
    return;
  }

  openSuggestions();
}

async function main() {
  status.textContent = "Loading model…";
  engine = await createAutocompleteEngine({ seedText });
  composer.disabled = false;
  composer.placeholder = "Type something like: thanks for the quick tur";
  composer.focus();
  status.textContent = "Ready for input.";
  document.body.dataset.ready = "true";
}

composer.addEventListener("input", openSuggestions);
composer.addEventListener("click", openSuggestions);
composer.addEventListener("keydown", handleKeyDown);
composer.addEventListener("keyup", handleKeyUp);

void main().catch((error) => {
  status.textContent = error instanceof Error ? error.message : "Failed to load demo.";
  document.body.dataset.ready = "error";
});
