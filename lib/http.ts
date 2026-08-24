export class HttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;

  constructor(message: string, status: number, body: string, url: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

export type FetchJsonOptions = {
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
};

export async function fetchJson<T>(
  url: string,
  { timeoutMs = 12_000, retries = 1, fetchImpl = fetch }: FetchJsonOptions = {}
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: {
          accept: "application/json"
        }
      });
      const body = await response.text();

      if (!response.ok) {
        const error = new HttpError(
          `HTTP ${response.status} from ${url}`,
          response.status,
          body,
          url
        );

        if (attempt < retries && shouldRetryStatus(response.status)) {
          lastError = error;
          continue;
        }

        throw error;
      }

      return body ? (JSON.parse(body) as T) : ({} as T);
    } catch (error) {
      lastError = error;

      if (error instanceof HttpError) {
        throw error;
      }

      if (attempt >= retries) {
        throw error;
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Request failed");
}

function shouldRetryStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}
