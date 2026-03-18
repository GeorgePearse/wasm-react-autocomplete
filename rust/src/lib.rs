use std::cmp::Ordering;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Default)]
struct ModelState {
    unigrams: HashMap<String, u32>,
    bigrams: HashMap<String, HashMap<String, u32>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Suggestion {
    value: String,
    score: f64,
    source: String,
}

#[wasm_bindgen]
pub struct Predictor {
    state: ModelState,
}

#[wasm_bindgen]
impl Predictor {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Predictor {
        Predictor {
            state: ModelState::default(),
        }
    }

    pub fn clear(&mut self) {
        self.state = ModelState::default();
    }

    pub fn train(&mut self, corpus: &str) {
        let tokens = tokenize(corpus);
        if tokens.is_empty() {
            return;
        }

        for token in &tokens {
            *self.state.unigrams.entry(token.clone()).or_insert(0) += 1;
        }

        for window in tokens.windows(2) {
            let current = window[0].clone();
            let next = window[1].clone();
            let next_tokens = self.state.bigrams.entry(current).or_default();
            *next_tokens.entry(next).or_insert(0) += 1;
        }
    }

    pub fn suggest(&self, prefix: &str, context: &str, limit: usize) -> JsValue {
        let ranked = self.collect_suggestions(prefix, context, limit);
        serde_wasm_bindgen::to_value(&ranked).unwrap_or(JsValue::NULL)
    }
}

impl Predictor {
    fn collect_suggestions(&self, prefix: &str, context: &str, limit: usize) -> Vec<Suggestion> {
        let normalized_prefix = prefix.trim().to_ascii_lowercase();
        let context_token = tokenize(context).pop();
        let context_counts = context_token
            .as_ref()
            .and_then(|token| self.state.bigrams.get(token));
        let max_results = limit.max(1);
        let mut ranked = Vec::new();

        for (word, unigram_count) in &self.state.unigrams {
            if !normalized_prefix.is_empty() && !word.starts_with(&normalized_prefix) {
                continue;
            }

            if word == &normalized_prefix {
                continue;
            }

            let contextual_count = context_counts
                .and_then(|candidates| candidates.get(word))
                .copied()
                .unwrap_or(0);

            let score = (*unigram_count as f64) + (contextual_count as f64 * 4.0);
            let source = if contextual_count > 0 {
                "context"
            } else {
                "corpus"
            };

            ranked.push(Suggestion {
                value: word.clone(),
                score,
                source: source.to_string(),
            });
        }

        ranked.sort_by(compare_suggestions);
        ranked.truncate(max_results);
        ranked
    }
}

fn compare_suggestions(left: &Suggestion, right: &Suggestion) -> Ordering {
    right
        .score
        .partial_cmp(&left.score)
        .unwrap_or(Ordering::Equal)
        .then_with(|| left.value.cmp(&right.value))
}

fn tokenize(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();

    for character in text.chars() {
        if character.is_ascii_alphanumeric() || character == '\'' {
            current.push(character.to_ascii_lowercase());
        } else if !current.is_empty() {
            tokens.push(std::mem::take(&mut current));
        }
    }

    if !current.is_empty() {
        tokens.push(current);
    }

    tokens
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn training_populates_tokens() {
        let mut predictor = Predictor::new();
        predictor.train("Hello hello world");

        let suggestions = predictor.collect_suggestions("he", "", 5);

        assert_eq!(suggestions[0].value, "hello");
        assert!(suggestions[0].score >= 2.0);
    }

    #[test]
    fn context_biases_results() {
        let mut predictor = Predictor::new();
        predictor.train("text completion text completion text command");

        let suggestions = predictor.collect_suggestions("co", "text", 5);

        assert_eq!(suggestions[0].value, "completion");
        assert_eq!(suggestions[0].source, "context");
    }

    #[test]
    fn exact_prefix_is_not_returned() {
        let mut predictor = Predictor::new();
        predictor.train("draft drafting draw");

        let suggestions = predictor.collect_suggestions("draft", "", 5);

        assert_eq!(suggestions[0].value, "drafting");
        assert!(suggestions.iter().all(|item| item.value != "draft"));
    }
}
