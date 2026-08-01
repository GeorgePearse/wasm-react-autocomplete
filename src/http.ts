import type {
  TabCompletionProvider,
  TabCompletionRequest,
  TabCompletionResult,
} from "./index.js";
import type { TabCompletionOutcome } from "./telemetry.js";
import {
  ATTR_CARET,
  ATTR_INSERT_LENGTH,
  ATTR_MODEL_ID,
  ATTR_OUTCOME,
  ATTR_PROVIDER,
  ATTR_VALUE_LENGTH,
  injectTraceContextHeaders,
  recordTabCompletion,
  SpanKind,
  startTimer,
  textAttributes,
  withSpan,
} from "./telemetry.js";

export interface HttpTabCompletionOptions {
  endpoint: string;
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

export interface HttpTabCompletionProvider extends TabCompletionProvider {
  cancel(): void;
  dispose(): void;
}

function isCompletionResult(value: unknown): value is TabCompletionResult {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const result = value as Record<string, unknown>;
  return (
    typeof result.insertText === "string" &&
    (result.modelId === undefined || typeof result.modelId === "string")
  );
}

class HttpTabCompletionProviderImpl implements HttpTabCompletionProvider {
  readonly #options: Required<Pick<HttpTabCompletionOptions, "endpoint" | "timeoutMs">> &
    Pick<HttpTabCompletionOptions, "fetch" | "headers">;

  #controller: AbortController | null = null;

  constructor(options: HttpTabCompletionOptions) {
    this.#options = {
      endpoint: options.endpoint,
      timeoutMs: Math.max(1, options.timeoutMs ?? 2_000),
      fetch: options.fetch,
      headers: options.headers,
    };
  }

  async complete(request: TabCompletionRequest): Promise<TabCompletionResult | null> {
    this.cancel();

    const fetchImplementation = this.#options.fetch ?? globalThis.fetch;
    if (!fetchImplementation) {
      throw new Error("A fetch implementation is required for backend tab completion.");
    }

    const controller = new AbortController();
    this.#controller = controller;
    const timeout = setTimeout(() => controller.abort("Tab completion timed out."), this.#options.timeoutMs);
    const elapsed = startTimer();
    let outcome: TabCompletionOutcome = "error";

    try {
      return await withSpan(
        "autocomplete.tab_completion.http",
        {
          kind: SpanKind.CLIENT,
          attributes: {
            [ATTR_PROVIDER]: "http",
            [ATTR_VALUE_LENGTH]: request.value.length,
            [ATTR_CARET]: request.caret ?? request.value.length,
            "http.request.method": "POST",
            "url.full": this.#options.endpoint,
            ...textAttributes({ value: request.value }),
          },
        },
        async (span) => {
          const configuredHeaders =
            typeof this.#options.headers === "function"
              ? await this.#options.headers()
              : this.#options.headers;
          const headers = new Headers(configuredHeaders);
          if (!headers.has("content-type")) {
            headers.set("content-type", "application/json");
          }
          injectTraceContextHeaders(headers, span);

          const response = await fetchImplementation(this.#options.endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify(request),
            signal: controller.signal,
          });
          span.setAttribute("http.response.status_code", response.status);
          if (!response.ok) {
            throw new Error(
              `Tab completion backend failed (${response.status} ${response.statusText}).`,
            );
          }

          if (response.status === 204) {
            outcome = "empty";
            span.setAttribute(ATTR_OUTCOME, outcome);
            return null;
          }

          const payload: unknown = await response.json();
          if (!isCompletionResult(payload)) {
            throw new Error("Tab completion backend returned an invalid response.");
          }

          const result = payload.insertText.length > 0 ? payload : null;
          outcome = result ? "completed" : "empty";
          span.setAttribute(ATTR_OUTCOME, outcome);
          if (result) {
            span.setAttribute(ATTR_INSERT_LENGTH, result.insertText.length);
            if (result.modelId !== undefined) {
              span.setAttribute(ATTR_MODEL_ID, result.modelId);
            }
          }

          return result;
        },
      );
    } catch (error) {
      if (controller.signal.aborted) {
        outcome = "cancelled";
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      if (this.#controller === controller) {
        this.#controller = null;
      }
      recordTabCompletion({
        provider: "http",
        outcome,
        durationMs: elapsed(),
      });
    }
  }

  cancel(): void {
    this.#controller?.abort("Tab completion was cancelled.");
    this.#controller = null;
  }

  dispose(): void {
    this.cancel();
  }
}

export function createHttpTabCompletionProvider(
  options: HttpTabCompletionOptions,
): HttpTabCompletionProvider {
  return new HttpTabCompletionProviderImpl(options);
}
