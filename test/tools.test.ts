import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tinyfishFetch, tinyfishSearch, tinyfishTools } from "../src/index";

type Call = { url: string; init: RequestInit };

function mockFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const opts = { toolCallId: "t1", messages: [] } as any;

// execute may be typed as returning an AsyncIterable; ours never does.
async function run<I, O>(t: { execute?: (i: I, o: any) => unknown }, input: I, o = opts): Promise<O> {
  return (await t.execute!(input, o)) as O;
}

beforeEach(() => {
  vi.stubEnv("TINYFISH_API_KEY", "test-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tinyfishSearch", () => {
  it("sends the query, filters and headers", async () => {
    const m = mockFetch(200, {
      query: "eu ai act",
      page: 0,
      results: [{ position: 1, title: "T", url: "https://a.com", snippet: "s", site_name: "a.com" }],
    });
    const t = tinyfishSearch({ fetch: m.fn, location: "US", excludeDomains: ["pinterest.com"] });
    const out = await t.execute!(
      {
        query: "eu ai act",
        purpose: "brief a lawyer",
        domainType: "news",
        includeDomains: ["europa.eu", "reuters.com"],
        excludeDomains: ["quora.com"],
        recencyMinutes: 1440,
      },
      opts,
    );
    const url = new URL(m.calls[0].url);
    expect(url.origin).toBe("https://api.search.tinyfish.ai");
    expect(url.searchParams.get("query")).toBe("eu ai act");
    expect(url.searchParams.get("purpose")).toBe("brief a lawyer");
    expect(url.searchParams.get("domain_type")).toBe("news");
    expect(url.searchParams.get("location")).toBe("US");
    expect(url.searchParams.get("include_domains")).toBe("europa.eu,reuters.com");
    expect(url.searchParams.get("exclude_domains")).toBe("pinterest.com,quora.com");
    expect(url.searchParams.get("recency_minutes")).toBe("1440");
    const h = m.calls[0].init.headers as Record<string, string>;
    expect(h["X-API-Key"]).toBe("test-key");
    expect(h["X-TF-Client-Name"]).toBe("vercel-ai-sdk");
    expect(m.calls[0].init.method).toBe("GET");
    expect(out).toEqual({
      query: "eu ai act",
      page: 0,
      results: [{ position: 1, title: "T", url: "https://a.com", snippet: "s", site_name: "a.com" }],
    });
  });

  it("omits unset parameters", async () => {
    const m = mockFetch(200, { results: [] });
    await tinyfishSearch({ fetch: m.fn }).execute!({ query: "x" }, opts);
    const url = new URL(m.calls[0].url);
    expect([...url.searchParams.keys()]).toEqual(["query"]);
  });

  it("drops recency for research papers, which reject it", async () => {
    const m = mockFetch(200, { results: [] });
    await tinyfishSearch({ fetch: m.fn }).execute!(
      { query: "x", domainType: "research_paper", recencyMinutes: 60 },
      opts,
    );
    expect(new URL(m.calls[0].url).searchParams.has("recency_minutes")).toBe(false);
  });

  it("dedupes domains and sends a custom client name", async () => {
    const m = mockFetch(200, { results: [] });
    await tinyfishSearch({ fetch: m.fn, includeDomains: ["a.com"], clientName: "my-app" }).execute!(
      { query: "x", includeDomains: ["a.com", " b.com "] },
      opts,
    );
    expect(new URL(m.calls[0].url).searchParams.get("include_domains")).toBe("a.com,b.com");
    expect((m.calls[0].init.headers as Record<string, string>)["X-TF-Client-Name"]).toBe("my-app");
  });

  it("prefers an explicit apiKey over the environment", async () => {
    const m = mockFetch(200, { results: [] });
    await tinyfishSearch({ fetch: m.fn, apiKey: "explicit" }).execute!({ query: "x" }, opts);
    expect((m.calls[0].init.headers as Record<string, string>)["X-API-Key"]).toBe("explicit");
  });

  it("throws a clear error without a key", async () => {
    vi.stubEnv("TINYFISH_API_KEY", "");
    const m = mockFetch(200, {});
    await expect(tinyfishSearch({ fetch: m.fn }).execute!({ query: "x" }, opts)).rejects.toThrow(
      /TINYFISH_API_KEY is required/,
    );
    expect(m.calls).toHaveLength(0);
  });

  it.each([
    [401, /invalid or missing TINYFISH_API_KEY/],
    [402, /check the TinyFish account/],
    [429, /rate limited/],
    [500, /HTTP 500/],
  ])("explains HTTP %i", async (status, pattern) => {
    const m = mockFetch(status, { detail: "nope" });
    await expect(tinyfishSearch({ fetch: m.fn }).execute!({ query: "x" }, opts)).rejects.toThrow(pattern);
  });

  it("never puts the key in an error", async () => {
    vi.stubEnv("TINYFISH_API_KEY", "secret-value-123");
    const m = mockFetch(401, "bad key");
    await expect(tinyfishSearch({ fetch: m.fn }).execute!({ query: "x" }, opts)).rejects.not.toThrow(
      /secret-value-123/,
    );
  });

  it("passes the abort signal through", async () => {
    const m = mockFetch(200, { results: [] });
    const ac = new AbortController();
    await tinyfishSearch({ fetch: m.fn }).execute!({ query: "x" }, { ...opts, abortSignal: ac.signal });
    expect(m.calls[0].init.signal).toBe(ac.signal);
  });

  it("validates input with the schema", () => {
    const schema = (tinyfishSearch().inputSchema as any);
    expect(schema.safeParse({ query: "" }).success).toBe(false);
    expect(schema.safeParse({ query: "x", page: 11 }).success).toBe(false);
    expect(schema.safeParse({ query: "x", domainType: "images" }).success).toBe(false);
    expect(schema.safeParse({ query: "x", page: 0 }).success).toBe(true);
  });
});

describe("tinyfishFetch", () => {
  it("posts urls with markdown and a per-URL timeout", async () => {
    const m = mockFetch(200, { results: [{ url: "https://a.com", title: "A", text: "# A" }], errors: [] });
    const out: any = await run(tinyfishFetch({ fetch: m.fn }), { urls: ["https://a.com"] });
    expect(m.calls[0].url).toBe("https://api.fetch.tinyfish.ai");
    expect(m.calls[0].init.method).toBe("POST");
    expect(JSON.parse(m.calls[0].init.body as string)).toEqual({
      urls: ["https://a.com"],
      format: "markdown",
      per_url_timeout_ms: 50000,
    });
    const h = m.calls[0].init.headers as Record<string, string>;
    expect(h["Content-Type"]).toBe("application/json");
    expect(h["X-TF-Client-Name"]).toBe("vercel-ai-sdk");
    expect(out.results[0]).toMatchObject({ url: "https://a.com", title: "A", text: "# A", truncated: false });
  });

  it("keeps per-URL errors from a 200 response", async () => {
    const m = mockFetch(200, {
      results: [{ url: "https://a.com", text: "ok" }],
      errors: [{ url: "https://b.com", error: "page_not_found", status: 404 }],
    });
    const out: any = await run(tinyfishFetch({ fetch: m.fn }), { urls: ["https://a.com", "https://b.com"] });
    expect(out.errors).toEqual([{ url: "https://b.com", error: "page_not_found", status: 404 }]);
  });

  it("treats a null text as a failure", async () => {
    const m = mockFetch(200, { results: [{ url: "https://a.com", text: null }] });
    const out: any = await run(tinyfishFetch({ fetch: m.fn }), { urls: ["https://a.com"] });
    expect(out.results).toHaveLength(0);
    expect(out.errors).toEqual([{ url: "https://a.com", error: "empty_content" }]);
  });

  it("truncates long pages", async () => {
    const m = mockFetch(200, { results: [{ url: "https://a.com", text: "x".repeat(50) }] });
    const out: any = await run(tinyfishFetch({ fetch: m.fn, maxCharacters: 10 }), { urls: ["https://a.com"] });
    expect(out.results[0].text).toHaveLength(10);
    expect(out.results[0].truncated).toBe(true);
  });

  it("explains HTTP errors", async () => {
    const m = mockFetch(429, "slow down");
    await expect(tinyfishFetch({ fetch: m.fn }).execute!({ urls: ["https://a.com"] }, opts)).rejects.toThrow(
      /TinyFish fetch failed with HTTP 429: rate limited/,
    );
  });

  it("rejects bad input with the schema", () => {
    const schema = (tinyfishFetch().inputSchema as any);
    expect(schema.safeParse({ urls: [] }).success).toBe(false);
    expect(schema.safeParse({ urls: ["not a url"] }).success).toBe(false);
    expect(schema.safeParse({ urls: Array(11).fill("https://a.com") }).success).toBe(false);
  });
});

describe("tinyfishTools", () => {
  it("returns both tools", () => {
    const tools = tinyfishTools();
    expect(Object.keys(tools)).toEqual(["webSearch", "webFetch"]);
    expect(typeof tools.webSearch.execute).toBe("function");
  });
});

describe.skipIf(!process.env.TINYFISH_LIVE_KEY)("live API", () => {
  it("searches and fetches", async () => {
    const apiKey = process.env.TINYFISH_LIVE_KEY;
    const s: any = await run(tinyfishSearch({ apiKey, clientName: "tinyfish-ai-sdk-test" }), { query: "Vercel AI SDK tools" },
      opts,
    );
    expect(s.results.length).toBeGreaterThan(0);
    const f: any = await run(tinyfishFetch({ apiKey, clientName: "tinyfish-ai-sdk-test" }), { urls: [s.results[0].url] },
      opts,
    );
    expect(f.results.length + f.errors.length).toBe(1);
  }, 150000);
});
