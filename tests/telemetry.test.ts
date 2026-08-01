import assert from "node:assert/strict";
import test, { after } from "node:test";

import { metrics, propagation, SpanStatusCode, trace } from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";

import { createHttpTabCompletionProvider } from "../src/http.js";
import {
  configureAutocompleteTelemetry,
  recordSuggestLookup,
} from "../src/telemetry.js";

const spanExporter = new InMemorySpanExporter();
const tracerProvider = new BasicTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(spanExporter)],
});
trace.setGlobalTracerProvider(tracerProvider);
propagation.setGlobalPropagator(new W3CTraceContextPropagator());

const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const metricReader = new PeriodicExportingMetricReader({
  exporter: metricExporter,
  exportIntervalMillis: 3_600_000,
});
const meterProvider = new MeterProvider({ readers: [metricReader] });
metrics.setGlobalMeterProvider(meterProvider);

after(async () => {
  await meterProvider.shutdown();
  await tracerProvider.shutdown();
});

async function collectMetrics() {
  const { resourceMetrics } = await metricReader.collect();
  return resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics);
}

test("http provider emits a client span and propagates trace context", async () => {
  spanExporter.reset();
  let receivedHeaders: Headers | null = null;

  const provider = createHttpTabCompletionProvider({
    endpoint: "https://autocomplete.test/complete",
    fetch: async (_input, init) => {
      receivedHeaders = new Headers(init?.headers);
      return Response.json({ insertText: " for the update", modelId: "test-backend" });
    },
  });

  const result = await provider.complete({ value: "thanks", caret: 6 });
  assert.equal(result?.insertText, " for the update");

  const spans = spanExporter.getFinishedSpans();
  const span = spans.find((s) => s.name === "autocomplete.tab_completion.http");
  assert.ok(span, "expected an autocomplete.tab_completion.http span");
  assert.equal(span.attributes["autocomplete.provider"], "http");
  assert.equal(span.attributes["url.full"], "https://autocomplete.test/complete");
  assert.equal(span.attributes["http.response.status_code"], 200);
  assert.equal(span.attributes["autocomplete.outcome"], "completed");
  assert.equal(span.attributes["autocomplete.model_id"], "test-backend");

  const traceparent = receivedHeaders!.get("traceparent");
  assert.ok(traceparent, "expected an injected traceparent header");
  assert.ok(
    traceparent.includes(span.spanContext().traceId),
    "traceparent should carry the client span's trace id",
  );
  assert.ok(
    traceparent.includes(span.spanContext().spanId),
    "traceparent should carry the client span's span id",
  );
});

test("http provider marks empty completions", async () => {
  spanExporter.reset();

  const provider = createHttpTabCompletionProvider({
    endpoint: "https://autocomplete.test/complete",
    fetch: async () => new Response(null, { status: 204 }),
  });

  const result = await provider.complete({ value: "thanks", caret: 6 });
  assert.equal(result, null);

  const span = spanExporter
    .getFinishedSpans()
    .find((s) => s.name === "autocomplete.tab_completion.http");
  assert.ok(span);
  assert.equal(span.attributes["autocomplete.outcome"], "empty");
});

test("http provider records failures on the span", async () => {
  spanExporter.reset();

  const provider = createHttpTabCompletionProvider({
    endpoint: "https://autocomplete.test/complete",
    fetch: async () => new Response(null, { status: 500, statusText: "Server Error" }),
  });

  await assert.rejects(() => provider.complete({ value: "thanks", caret: 6 }));

  const span = spanExporter
    .getFinishedSpans()
    .find((s) => s.name === "autocomplete.tab_completion.http");
  assert.ok(span);
  assert.equal(span.status.code, SpanStatusCode.ERROR);
  assert.equal(span.attributes["http.response.status_code"], 500);
  assert.ok(span.events.some((event) => event.name === "exception"));
});

test("tab completion and suggest metrics are recorded", async () => {
  recordSuggestLookup({
    durationMs: 1.5,
    suggestionCount: 3,
    prefixLength: 4,
    contextLength: 10,
    limit: 5,
  });

  const collected = await collectMetrics();
  const names = collected.map((metric) => metric.descriptor.name);
  assert.ok(names.includes("autocomplete.tab_completion.requests"));
  assert.ok(names.includes("autocomplete.tab_completion.duration"));
  assert.ok(names.includes("autocomplete.suggest.requests"));
  assert.ok(names.includes("autocomplete.suggest.duration"));
  assert.ok(names.includes("autocomplete.suggest.results"));
  assert.ok(names.includes("autocomplete.errors"));

  const requests = collected.find(
    (metric) => metric.descriptor.name === "autocomplete.tab_completion.requests",
  );
  assert.ok(
    requests?.dataPoints.some(
      (point) => point.attributes["autocomplete.provider"] === "http",
    ),
  );

  const suggests = collected.find(
    (metric) => metric.descriptor.name === "autocomplete.suggest.requests",
  );
  assert.ok(
    suggests?.dataPoints.some(
      (point) => point.attributes["autocomplete.has_results"] === true,
    ),
  );
});

test("disabling telemetry stops spans and header injection", async () => {
  configureAutocompleteTelemetry({ enabled: false });

  try {
    spanExporter.reset();
    let receivedHeaders: Headers | null = null;

    const provider = createHttpTabCompletionProvider({
      endpoint: "https://autocomplete.test/complete",
      fetch: async (_input, init) => {
        receivedHeaders = new Headers(init?.headers);
        return Response.json({ insertText: " for the update" });
      },
    });

    const result = await provider.complete({ value: "thanks", caret: 6 });
    assert.equal(result?.insertText, " for the update");
    assert.equal(spanExporter.getFinishedSpans().length, 0);
    assert.equal(receivedHeaders!.get("traceparent"), null);
  } finally {
    configureAutocompleteTelemetry({ enabled: true });
  }
});

test("captured text stays off by default", async () => {
  spanExporter.reset();

  const provider = createHttpTabCompletionProvider({
    endpoint: "https://autocomplete.test/complete",
    fetch: async () => Response.json({ insertText: " for the update" }),
  });
  await provider.complete({ value: "sensitive draft", caret: 15 });

  const span = spanExporter
    .getFinishedSpans()
    .find((s) => s.name === "autocomplete.tab_completion.http");
  assert.ok(span);
  assert.equal(span.attributes["autocomplete.value_text"], undefined);
  assert.equal(span.attributes["autocomplete.value_length"], 15);

  configureAutocompleteTelemetry({ captureInputText: true });
  try {
    spanExporter.reset();
    await provider.complete({ value: "sensitive draft", caret: 15 });
    const capturingSpan = spanExporter
      .getFinishedSpans()
      .find((s) => s.name === "autocomplete.tab_completion.http");
    assert.equal(capturingSpan?.attributes["autocomplete.value_text"], "sensitive draft");
  } finally {
    configureAutocompleteTelemetry({ captureInputText: false });
  }
});
