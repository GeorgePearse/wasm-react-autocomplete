import type {
  Attributes,
  Counter,
  Histogram,
  Meter,
  Span,
  Tracer,
} from "@opentelemetry/api";
import {
  context,
  INVALID_SPAN_CONTEXT,
  metrics,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";

export const TELEMETRY_SCOPE_NAME = "wasm-react-autocomplete";
export const TELEMETRY_SCOPE_VERSION = "0.1.0";

export const ATTR_PROVIDER = "autocomplete.provider";
export const ATTR_MODEL_ID = "autocomplete.model_id";
export const ATTR_OUTCOME = "autocomplete.outcome";
export const ATTR_TRIGGER = "autocomplete.trigger";
export const ATTR_HAS_RESULTS = "autocomplete.has_results";
export const ATTR_SUGGESTION_COUNT = "autocomplete.suggestion_count";
export const ATTR_SUGGESTION_LIMIT = "autocomplete.suggestion_limit";
export const ATTR_PREFIX_LENGTH = "autocomplete.prefix_length";
export const ATTR_CONTEXT_LENGTH = "autocomplete.context_length";
export const ATTR_VALUE_LENGTH = "autocomplete.value_length";
export const ATTR_CARET = "autocomplete.caret";
export const ATTR_INSERT_LENGTH = "autocomplete.insert_length";
export const ATTR_TRAIN_CHARACTERS = "autocomplete.train.characters";
export const ATTR_PREFIX_TEXT = "autocomplete.prefix_text";
export const ATTR_VALUE_TEXT = "autocomplete.value_text";
export const ATTR_INSERT_TEXT = "autocomplete.insert_text";

export type TabCompletionOutcome = "completed" | "empty" | "cancelled" | "error";
export type AcceptanceTrigger = "tab" | "shift-tab" | "enter" | "pointer" | "api";
export type TelemetryProvider = "http" | "onnx" | "webllm" | "wasm";

export interface AutocompleteTelemetryConfiguration {
  /**
   * Master switch for the instrumentation in this package. Even when enabled
   * (the default), everything stays a no-op until the host application
   * registers OpenTelemetry tracer and meter providers.
   */
  enabled: boolean;
  /**
   * When true, spans capture the raw text the user typed (prefixes, values,
   * and inserted completions). Off by default because typed text is usually
   * sensitive; lengths and counts are always recorded instead.
   */
  captureInputText: boolean;
}

let configuration: AutocompleteTelemetryConfiguration = {
  enabled: true,
  captureInputText: false,
};

export function configureAutocompleteTelemetry(
  options: Partial<AutocompleteTelemetryConfiguration>,
): AutocompleteTelemetryConfiguration {
  configuration = { ...configuration, ...options };
  return { ...configuration };
}

export function isTelemetryEnabled(): boolean {
  return configuration.enabled;
}

export function getTracer(): Tracer {
  return trace.getTracer(TELEMETRY_SCOPE_NAME, TELEMETRY_SCOPE_VERSION);
}

export function getMeter(): Meter {
  return metrics.getMeter(TELEMETRY_SCOPE_NAME, TELEMETRY_SCOPE_VERSION);
}

export function textAttributes(
  values: Partial<Record<"prefix" | "value" | "insert", string>>,
): Attributes {
  if (!configuration.enabled || !configuration.captureInputText) {
    return {};
  }

  const attributes: Attributes = {};
  if (values.prefix !== undefined) {
    attributes[ATTR_PREFIX_TEXT] = values.prefix;
  }
  if (values.value !== undefined) {
    attributes[ATTR_VALUE_TEXT] = values.value;
  }
  if (values.insert !== undefined) {
    attributes[ATTR_INSERT_TEXT] = values.insert;
  }

  return attributes;
}

interface Instruments {
  suggestRequests: Counter;
  suggestDuration: Histogram;
  suggestionsReturned: Histogram;
  acceptances: Counter;
  trainedCharacters: Counter;
  tabCompletionRequests: Counter;
  tabCompletionDuration: Histogram;
  modelLoadDuration: Histogram;
  errors: Counter;
}

let instruments: Instruments | null = null;
let instrumentsMeter: Meter | null = null;

function getInstruments(): Instruments {
  const meter = getMeter();
  if (!instruments || instrumentsMeter !== meter) {
    instrumentsMeter = meter;
    instruments = {
      suggestRequests: meter.createCounter("autocomplete.suggest.requests", {
        description: "Local WASM suggestion lookups.",
        unit: "{request}",
      }),
      suggestDuration: meter.createHistogram("autocomplete.suggest.duration", {
        description: "Latency of local WASM suggestion lookups.",
        unit: "ms",
      }),
      suggestionsReturned: meter.createHistogram("autocomplete.suggest.results", {
        description: "Number of suggestions returned per lookup.",
        unit: "{suggestion}",
      }),
      acceptances: meter.createCounter("autocomplete.acceptances", {
        description: "Suggestions or completions accepted into the input.",
        unit: "{acceptance}",
      }),
      trainedCharacters: meter.createCounter("autocomplete.train.characters", {
        description: "Characters fed into the WASM predictor for training.",
        unit: "{character}",
      }),
      tabCompletionRequests: meter.createCounter("autocomplete.tab_completion.requests", {
        description: "Explicit tab completion requests, by provider and outcome.",
        unit: "{request}",
      }),
      tabCompletionDuration: meter.createHistogram("autocomplete.tab_completion.duration", {
        description: "Latency of tab completion requests, by provider and outcome.",
        unit: "ms",
      }),
      modelLoadDuration: meter.createHistogram("autocomplete.model.load.duration", {
        description: "Time spent loading completion models, by provider.",
        unit: "ms",
      }),
      errors: meter.createCounter("autocomplete.errors", {
        description: "Errors raised by the autocomplete engine or providers.",
        unit: "{error}",
      }),
    };
  }

  return instruments;
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/** Returns a function that reports elapsed milliseconds since the call. */
export function startTimer(): () => number {
  const startedAt = now();
  return () => now() - startedAt;
}

const nonRecordingSpan = trace.wrapSpanContext(INVALID_SPAN_CONTEXT);

export interface TelemetrySpanOptions {
  kind?: SpanKind;
  attributes?: Attributes;
}

export function recordSpanError(span: Span, error: unknown): void {
  const resolved = error instanceof Error ? error : new Error(String(error));
  span.recordException(resolved);
  span.setStatus({ code: SpanStatusCode.ERROR, message: resolved.message });
  if (configuration.enabled) {
    getInstruments().errors.add(1, { "error.type": resolved.name });
  }
}

export function withSpanSync<T>(
  name: string,
  options: TelemetrySpanOptions,
  fn: (span: Span) => T,
): T {
  if (!configuration.enabled) {
    return fn(nonRecordingSpan);
  }

  return getTracer().startActiveSpan(name, options, (span) => {
    try {
      return fn(span);
    } catch (error) {
      recordSpanError(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

export async function withSpan<T>(
  name: string,
  options: TelemetrySpanOptions,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  if (!configuration.enabled) {
    return fn(nonRecordingSpan);
  }

  return getTracer().startActiveSpan(name, options, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      recordSpanError(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

/**
 * Injects the W3C trace context (`traceparent`/`tracestate`) into outgoing
 * request headers so backend completion services can join the trace. Pass the
 * current span explicitly — ambient context does not survive `await` under
 * the default browser context manager.
 */
export function injectTraceContextHeaders(headers: Headers, span?: Span): void {
  if (!configuration.enabled) {
    return;
  }

  const activeContext = span ? trace.setSpan(context.active(), span) : context.active();
  propagation.inject(activeContext, headers, {
    set: (carrier, key, value) => carrier.set(key, value),
  });
}

export function recordSuggestLookup(measurement: {
  durationMs: number;
  suggestionCount: number;
  prefixLength: number;
  contextLength: number;
  limit: number;
}): void {
  if (!configuration.enabled) {
    return;
  }

  const active = getInstruments();
  const attributes: Attributes = {
    [ATTR_PROVIDER]: "wasm",
    [ATTR_HAS_RESULTS]: measurement.suggestionCount > 0,
  };
  active.suggestRequests.add(1, attributes);
  active.suggestDuration.record(measurement.durationMs, attributes);
  active.suggestionsReturned.record(measurement.suggestionCount, attributes);
}

export function recordAcceptance(measurement: {
  trigger: AcceptanceTrigger;
  source?: string;
  insertLength?: number;
}): void {
  if (!configuration.enabled) {
    return;
  }

  const attributes: Attributes = { [ATTR_TRIGGER]: measurement.trigger };
  if (measurement.source !== undefined) {
    attributes[ATTR_MODEL_ID] = measurement.source;
  }
  if (measurement.insertLength !== undefined) {
    attributes[ATTR_INSERT_LENGTH] = measurement.insertLength;
  }
  getInstruments().acceptances.add(1, attributes);
}

export function recordTraining(characters: number): void {
  if (!configuration.enabled) {
    return;
  }

  getInstruments().trainedCharacters.add(characters);
}

export function recordTabCompletion(measurement: {
  provider: TelemetryProvider;
  outcome: TabCompletionOutcome;
  durationMs: number;
  modelId?: string;
}): void {
  if (!configuration.enabled) {
    return;
  }

  const attributes: Attributes = {
    [ATTR_PROVIDER]: measurement.provider,
    [ATTR_OUTCOME]: measurement.outcome,
  };
  if (measurement.modelId !== undefined) {
    attributes[ATTR_MODEL_ID] = measurement.modelId;
  }

  const active = getInstruments();
  active.tabCompletionRequests.add(1, attributes);
  active.tabCompletionDuration.record(measurement.durationMs, attributes);
}

export function recordModelLoad(measurement: {
  provider: TelemetryProvider;
  modelId: string;
  durationMs: number;
  success: boolean;
}): void {
  if (!configuration.enabled) {
    return;
  }

  getInstruments().modelLoadDuration.record(measurement.durationMs, {
    [ATTR_PROVIDER]: measurement.provider,
    [ATTR_MODEL_ID]: measurement.modelId,
    [ATTR_OUTCOME]: measurement.success ? "completed" : "error",
  });
}

export { SpanKind, SpanStatusCode };
export type { Attributes, Span };
