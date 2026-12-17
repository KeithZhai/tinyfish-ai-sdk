import { tool, type Tool } from "ai";
import { z } from "zod";

export const VERSION = "0.1.0";

const SEARCH_URL = "https://api.search.tinyfish.ai";
const FETCH_URL = "https://api.fetch.tinyfish.ai";
const DEFAULT_CLIENT_NAME = "vercel-ai-sdk";

const STATUS_HINTS: Record<number, string> = {
  401: "invalid or missing TINYFISH_API_KEY",
  402: "check the TinyFish account",
  429: "rate limited, retry later",
};

export interface TinyFishBaseConfig {
  /** Defaults to process.env.TINYFISH_API_KEY. */
  apiKey?: string;
  /** Sent as X-TF-Client-Name so TinyFish can see which integration called. */
  clientName?: string;
  /** Override for tests or proxies. */
  fetch?: typeof globalThis.fetch;
  /** Override the API base URL. */
  baseUrl?: string;
}

export interface TinyFishSearchConfig extends TinyFishBaseConfig {
  /** Country code applied when the model does not pass one, such as "US". */
  location?: string;
  /** Language code applied when the model does not pass one, such as "en". */
  language?: string;
  /** Always restrict results to these domains. */
  includeDomains?: string[];
  /** Always drop results from these domains. */
  excludeDomains?: string[];
}

export interface TinyFishFetchConfig extends TinyFishBaseConfig {
  /** Characters of page text kept per URL before truncation. Default 10000. */
  maxCharacters?: number;
  /** Per-URL timeout in milliseconds, 1 to 110000. Default 50000. */
  perUrlTimeoutMs?: number;
  /** Output format. Default "markdown". */
  format?: "markdown" | "html";
}

export interface TinyFishSearchResult {
  position: number;
  title: string;
  url: string;
  snippet: string;
  site_name?: string;
  date?: string;
  publisher?: string;
  authors?: string[];
  venue?: string;
  year?: number;
  cited_by_count?: number;
  pdf_url?: string;
}

export interface TinyFishSearchOutput {
  query: string;
  page: number;
  results: TinyFishSearchResult[];
}

export interface TinyFishFetchPage {
  url: string;
  final_url?: string;
  title?: string | null;
  text: string;
  truncated: boolean;
  published_date?: string | null;
}

export interface TinyFishFetchError {
  url: string;
  error: string;
  status?: number;
}

export interface TinyFishFetchOutput {
  results: TinyFishFetchPage[];
  errors: TinyFishFetchError[];
}

function resolveKey(apiKey?: string): string {
  const key = apiKey ?? process.env.TINYFISH_API_KEY;
  if (!key) {
    throw new Error(
      "TINYFISH_API_KEY is required. Set it in the environment or pass apiKey.",
    );
  }
  return key;
}

function headers(config: TinyFishBaseConfig, key: string): Record<string, string> {
  return {
    "X-API-Key": key,
    "X-TF-Client-Name": config.clientName ?? DEFAULT_CLIENT_NAME,
    "User-Agent": `tinyfish-ai-sdk/${VERSION}`,
  };
}

async function failure(product: string, response: Response): Promise<Error> {
  const hint = STATUS_HINTS[response.status];
  let detail = "";
  try {
    detail = (await response.text()).slice(0, 300);
  } catch {
    // Body may already be consumed or unreadable.
  }
  const parts = [`TinyFish ${product} failed with HTTP ${response.status}`];
  if (hint) parts.push(hint);
  if (detail) parts.push(detail);
  return new Error(parts.join(": "));
}

const searchInput = z.object({
  query: z
    .string()
    .min(1)
    .max(2000)
    .describe("What to search for. Plain language works; be specific."),
  purpose: z
    .string()
    .max(2000)
    .optional()
    .describe("One sentence on why you are searching. Improves ranking."),
  domainType: z
    .enum(["web", "news", "research_paper"])
    .optional()
    .describe("web (default), news for dated articles, research_paper for papers"),
  location: z.string().optional().describe("Country code such as US, GB or DE"),
  language: z.string().optional().describe("Language code such as en, fr or de"),
  includeDomains: z
    .array(z.string())
    .optional()
    .describe("Only return results from these domains, such as github.com"),
  excludeDomains: z
    .array(z.string())
    .optional()
    .describe("Drop results from these domains"),
  recencyMinutes: z
    .number()
    .int()
    .min(1)
    .max(5256000)
    .optional()
    .describe("Only results from the last N minutes: 60 hour, 1440 day, 10080 week. Not for research_paper."),
  page: z
    .number()
    .int()
    .min(0)
    .max(10)
    .optional()
    .describe("Result page, starting at 0"),
});

export type TinyFishSearchInput = z.infer<typeof searchInput>;

function joinDomains(...lists: (string[] | undefined)[]): string | undefined {
  const all = lists.flatMap((l) => l ?? []).map((d) => d.trim()).filter(Boolean);
  return all.length ? [...new Set(all)].join(",") : undefined;
}

/** Web search tool for the AI SDK: ranked web, news or research-paper results. */
export function tinyfishSearch(
  config: TinyFishSearchConfig = {},
): Tool<TinyFishSearchInput, TinyFishSearchOutput> {
  return tool({
    description:
      "Search the web with TinyFish. Returns ranked results with title, URL and snippet; " +
      "news results add publisher and date, research papers add authors, venue and year. " +
      "Use it for current information, then read promising pages with the fetch tool before quoting them.",
    inputSchema: searchInput,
    execute: async (input, options): Promise<TinyFishSearchOutput> => {
      const key = resolveKey(config.apiKey);
      const params = new URLSearchParams({ query: input.query });
      const set = (name: string, value: string | number | undefined) => {
        if (value !== undefined && value !== "") params.set(name, String(value));
      };
      set("purpose", input.purpose);
      set("domain_type", input.domainType);
      set("location", input.location ?? config.location);
      set("language", input.language ?? config.language);
      set("include_domains", joinDomains(config.includeDomains, input.includeDomains));
      set("exclude_domains", joinDomains(config.excludeDomains, input.excludeDomains));
      if (input.domainType !== "research_paper") set("recency_minutes", input.recencyMinutes);
      set("page", input.page);

      const doFetch = config.fetch ?? globalThis.fetch;
      const response = await doFetch(`${config.baseUrl ?? SEARCH_URL}?${params}`, {
        method: "GET",
        headers: headers(config, key),
        signal: options?.abortSignal,
      });
      if (!response.ok) throw await failure("search", response);
      const data = (await response.json()) as {
        query?: string;
        page?: number;
        results?: TinyFishSearchResult[];
      };
      return {
        query: data.query ?? input.query,
        page: data.page ?? input.page ?? 0,
        results: data.results ?? [],
      };
    },
  });
}

const fetchInput = z.object({
  urls: z
    .array(z.string().url())
    .min(1)
    .max(10)
    .describe("1 to 10 http or https URLs to read"),
});

export type TinyFishFetchInput = z.infer<typeof fetchInput>;

/** Page fetch tool for the AI SDK: clean text for up to 10 URLs, with per-URL errors. */
export function tinyfishFetch(
  config: TinyFishFetchConfig = {},
): Tool<TinyFishFetchInput, TinyFishFetchOutput> {
  const maxCharacters = config.maxCharacters ?? 10000;
  return tool({
    description:
      "Read web pages with TinyFish. Returns each page's main content as markdown. " +
      "URLs that fail come back in errors with a code such as page_not_found, bot_blocked or login_required; " +
      "do not retry bot_blocked or login_required unchanged.",
    inputSchema: fetchInput,
    execute: async (input, options): Promise<TinyFishFetchOutput> => {
      const key = resolveKey(config.apiKey);
      const doFetch = config.fetch ?? globalThis.fetch;
      const response = await doFetch(config.baseUrl ?? FETCH_URL, {
        method: "POST",
        headers: { ...headers(config, key), "Content-Type": "application/json" },
        body: JSON.stringify({
          urls: input.urls,
          format: config.format ?? "markdown",
          per_url_timeout_ms: config.perUrlTimeoutMs ?? 50000,
        }),
        signal: options?.abortSignal,
      });
      if (!response.ok) throw await failure("fetch", response);
      const data = (await response.json()) as {
        results?: Array<{
          url: string;
          final_url?: string;
          title?: string | null;
          text?: string | null;
          published_date?: string | null;
        }>;
        errors?: TinyFishFetchError[];
      };
      const results: TinyFishFetchPage[] = [];
      const errors: TinyFishFetchError[] = [...(data.errors ?? [])];
      for (const r of data.results ?? []) {
        if (!r.text) {
          errors.push({ url: r.url, error: "empty_content" });
          continue;
        }
        const truncated = r.text.length > maxCharacters;
        results.push({
          url: r.url,
          final_url: r.final_url,
          title: r.title ?? null,
          text: truncated ? r.text.slice(0, maxCharacters) : r.text,
          truncated,
          published_date: r.published_date ?? null,
        });
      }
      return { results, errors };
    },
  });
}

/** Both tools, ready to spread into generateText({ tools }). */
export function tinyfishTools(config: TinyFishSearchConfig & TinyFishFetchConfig = {}): {
  webSearch: Tool<TinyFishSearchInput, TinyFishSearchOutput>;
  webFetch: Tool<TinyFishFetchInput, TinyFishFetchOutput>;
} {
  return {
    webSearch: tinyfishSearch(config),
    webFetch: tinyfishFetch(config),
  };
}
