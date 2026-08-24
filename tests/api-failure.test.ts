import { describe, expect, it } from "vitest";
import { fetchJson, HttpError } from "@/lib/http";

describe("HTTP failure handling", () => {
  it.each([404, 429, 500])("throws HttpError for HTTP %s", async (status) => {
    try {
      await fetchJson("https://example.invalid/api", {
        retries: 0,
        fetchImpl: responseFetch(status, `error ${status}`)
      });
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ status });
      return;
    }

    throw new Error("Expected fetchJson to throw");
  });

  it("throws on malformed JSON", async () => {
    await expect(
      fetchJson("https://example.invalid/api", {
        retries: 0,
        fetchImpl: responseFetch(200, "{not json")
      })
    ).rejects.toThrow(SyntaxError);
  });

  it("aborts timed-out requests", async () => {
    const fetchImpl = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;

    await expect(
      fetchJson("https://example.invalid/api", {
        timeoutMs: 1,
        retries: 0,
        fetchImpl
      })
    ).rejects.toThrow(/aborted/);
  });
});

function responseFetch(status: number, body: string) {
  return (async () => new Response(body, { status })) as typeof fetch;
}
