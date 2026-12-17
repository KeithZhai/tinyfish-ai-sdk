# Superseded

This was a prototype. The official TinyFish package for the Vercel AI SDK is `@tiny-fish/ai-sdk` in [tinyfish-io/tinyfish-web-agent-integrations/ai-sdk](https://github.com/tinyfish-io/tinyfish-web-agent-integrations/tree/main/ai-sdk). Use that one.

---

# Prototype notes

[TinyFish](https://docs.tinyfish.ai) web search and page fetch tools for the [Vercel AI SDK](https://ai-sdk.dev).

- `webSearch` ranks web, news or research-paper results for a query, with filters for country, language, domains and recency.
- `webFetch` reads up to 10 URLs and returns each page's main content as markdown. A URL that fails comes back in `errors` with a reason, so one bad page doesn't sink the call.

Works with `ai` 6 and 7.

## Install

```bash
npm install @tiny-fish/ai-sdk ai zod
```

Create an API key at [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys) and set it:

```bash
export TINYFISH_API_KEY=...
```

## Quick start

```ts
import { generateText, isStepCount } from "ai";
import { tinyfishTools } from "@tiny-fish/ai-sdk";

const { text } = await generateText({
  model: "openai/gpt-5-mini",
  prompt: "What changed in the EU AI Act this month? Cite sources.",
  tools: tinyfishTools(),
  stopWhen: isStepCount(5),
});

console.log(text);
```

The model searches, picks the promising results, reads them with `webFetch`, and answers from the page text.

## Use one tool

```ts
import { tinyfishSearch, tinyfishFetch } from "@tiny-fish/ai-sdk";

const tools = {
  webSearch: tinyfishSearch({ location: "US", excludeDomains: ["pinterest.com"] }),
  webFetch: tinyfishFetch({ maxCharacters: 20000 }),
};
```

## Search

The model chooses these per call:

| Input | Notes |
| --- | --- |
| `query` | Required. Plain language works |
| `purpose` | One sentence on why; gives ranking more signal |
| `domainType` | `web` (default), `news` (adds publisher and date), `research_paper` (adds authors, venue, year, citations) |
| `location`, `language` | Country code such as `US`, language code such as `en` |
| `includeDomains`, `excludeDomains` | Lists of domains |
| `recencyMinutes` | Only results from the last N minutes. Ignored for `research_paper` |
| `page` | Starts at 0, up to 10 |

You can fix defaults in code with `tinyfishSearch({ location, language, includeDomains, excludeDomains })`. Domains you set in code are merged with the model's.

Each result has `position`, `title`, `url` and `snippet`, plus `site_name`, `date`, `publisher`, `authors`, `venue`, `year`, `cited_by_count` or `pdf_url` when the result has them. A snippet is not the page: read the page with `webFetch` before quoting it.

## Fetch

The model passes `urls` (1 to 10). Configure the rest in code:

| Option | Default | Notes |
| --- | --- | --- |
| `maxCharacters` | `10000` | Page text kept per URL; longer pages come back with `truncated: true` |
| `perUrlTimeoutMs` | `50000` | A slow URL fails alone with `timeout` |
| `format` | `markdown` | Or `html` |

The output is `{ results, errors }`. Common error codes are `page_not_found`, `timeout`, `bot_blocked`, `login_required` and `empty_content`; the full list is in the [fetch reference](https://docs.tinyfish.ai/tinyfetch/api/fetch). Retrying `bot_blocked` or `login_required` unchanged won't help.

## Options for both tools

| Option | Default | Notes |
| --- | --- | --- |
| `apiKey` | `process.env.TINYFISH_API_KEY` | |
| `clientName` | `vercel-ai-sdk` | Sent as `X-TF-Client-Name`; set it to your app's name |
| `fetch` | `globalThis.fetch` | For proxies and tests |
| `baseUrl` | TinyFish API | |

HTTP errors throw with the status and a hint: 401 for a missing or invalid key, 429 when rate limited. The API key is never included in an error.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

`TINYFISH_LIVE_KEY=... npm test` also runs one live search and fetch.

## Links

- [TinySearch docs](https://docs.tinyfish.ai/tinysearch)
- [TinyFetch docs](https://docs.tinyfish.ai/tinyfetch)
- [Docs index for agents](https://docs.tinyfish.ai/llms.txt)

## License

MIT
