import type {
  TabCompletionProvider,
  TabCompletionRequest,
  TabCompletionResult,
} from "./index.js";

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

    try {
      const configuredHeaders =
        typeof this.#options.headers === "function"
          ? await this.#options.headers()
          : this.#options.headers;
      const headers = new Headers(configuredHeaders);
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }

      const response = await fetchImplementation(this.#options.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(request),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          `Tab completion backend failed (${response.status} ${response.statusText}).`,
        );
      }

      if (response.status === 204) {
        return null;
      }

      const payload: unknown = await response.json();
      if (!isCompletionResult(payload)) {
        throw new Error("Tab completion backend returned an invalid response.");
      }

      return payload.insertText.length > 0 ? payload : null;
    } finally {
      clearTimeout(timeout);
      if (this.#controller === controller) {
        this.#controller = null;
      }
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
