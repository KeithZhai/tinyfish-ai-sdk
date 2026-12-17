import { generateText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { tinyfishTools } from "../src/index";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

describe("generateText integration", () => {
  it("runs search then fetch through the AI SDK tool loop", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      const body = u.startsWith("https://api.search.tinyfish.ai")
        ? { query: "q", page: 0, results: [{ position: 1, title: "A", url: "https://a.com", snippet: "s" }] }
        : { results: [{ url: "https://a.com", title: "A", text: "# A page" }], errors: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    });

    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: "tool-call", toolCallId: "c1", toolName: "webSearch", input: JSON.stringify({ query: "q" }) }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [
            { type: "tool-call", toolCallId: "c2", toolName: "webFetch", input: JSON.stringify({ urls: ["https://a.com"] }) },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "done" }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ] as any,
    });

    const result = await generateText({
      model,
      prompt: "find and read",
      tools: tinyfishTools({ apiKey: "k", fetch: fetchMock as unknown as typeof fetch }),
      stopWhen: isStepCount(5),
    });

    expect(result.text).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const outputs = result.steps.flatMap((s) => s.toolResults.map((r: any) => r.output));
    expect(outputs[0].results[0].url).toBe("https://a.com");
    expect(outputs[1].results[0].text).toBe("# A page");
  });
});
