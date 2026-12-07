// Provider prompt caching: Anthropic cache_control breakpoints on the system prompt and tools, and cached input tokens
// in usage and cost for Anthropic, OpenAI and Gemini. Every request is checked as the provider receives it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { anthropic, createAI, gemini, InferloError, openai, t, tool, type Usage } from "../src/index.ts";
import { createMetrics } from "../src/metrics.ts";

function recorder(reply: (body: Record<string, any>) => Response) {
  const bodies: Record<string, any>[] = [];
  const fetch = async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body));
    bodies.push(body);
    return reply(body);
  };
  return { fetch, bodies };
}

const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

const lookup = tool("lookupOrder", { description: "Find an order", input: t.object({ id: t.string() }) }).handle(({ input }) => ({ id: input.id, status: "shipped" }));
const refund = tool("refundOrder", { description: "Refund an order", input: t.object({ id: t.string() }) }).handle(() => ({ ok: true }));

const anthropicReply = (usage: Record<string, number>) => () => Response.json({ content: [{ type: "text", text: "Hi" }], usage });

describe("prompt caching on Anthropic", () => {
  test("promptCache: true marks the system prompt and the last tool with cache_control", async () => {
    const { fetch, bodies } = recorder(anthropicReply({ input_tokens: 10, output_tokens: 2 }));
    const ai = createAI({ providers: { anthropic: anthropic({ apiKey: "k", fetch }) }, models: { smart: "anthropic:claude-sonnet-4-5" } });
    await ai.generate({ model: "smart", system: "You are the support desk of Acme.", prompt: "Hi", tools: [lookup, refund], promptCache: true });
    assert.deepEqual(bodies[0]!.system, [{ type: "text", text: "You are the support desk of Acme.", cache_control: { type: "ephemeral" } }]);
    assert.equal(bodies[0]!.tools[0].cache_control, undefined);
    assert.deepEqual(bodies[0]!.tools[1].cache_control, { type: "ephemeral" });

    // Without promptCache the request is unchanged: a plain system string and no cache_control.
    await ai.generate({ model: "smart", system: "You are the support desk of Acme.", prompt: "Hi", tools: [lookup] });
    assert.equal(bodies[1]!.system, "You are the support desk of Acme.");
    assert.equal(JSON.stringify(bodies[1]).includes("cache_control"), false);
  });

  test("cached and written tokens are in usage, and priced with cachedInput and cacheWrite", async () => {
    const { fetch } = recorder(anthropicReply({ input_tokens: 100, cache_read_input_tokens: 4000, cache_creation_input_tokens: 1000, output_tokens: 50 }));
    const usages: Usage[] = [];
    const ai = createAI({
      providers: { anthropic: anthropic({ apiKey: "k", fetch }) },
      models: { smart: "anthropic:claude-sonnet-4-5" },
      pricing: { "anthropic:claude-sonnet-4-5": { input: 3, output: 15, cachedInput: 0.3, cacheWrite: 3.75 } },
      onUsage: (u) => void usages.push(u),
    });
    const { usage, steps } = await ai.generate({ model: "smart", system: "Long instructions", prompt: "Hi", promptCache: true });
    // input_tokens leaves out the cached part, so inputTokens adds it back: every input token is counted once.
    assert.equal(usage.inputTokens, 5100);
    assert.equal(usage.cachedInputTokens, 4000);
    assert.equal(usage.cacheWriteTokens, 1000);
    assert.equal(steps[0]!.usage.cachedInputTokens, 4000);
    const expected = (100 * 3 + 4000 * 0.3 + 1000 * 3.75 + 50 * 15) / 1_000_000;
    assert.ok(Math.abs(usage.cost - expected) < 1e-12, `${usage.cost} != ${expected}`);
    assert.equal(usages[0]!.cachedInputTokens, 4000);
  });

  test("without cachedInput and cacheWrite prices, cached tokens cost the input price", async () => {
    const { fetch } = recorder(anthropicReply({ input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 10 }));
    const ai = createAI({ providers: { anthropic: anthropic({ apiKey: "k", fetch }) }, models: { smart: "anthropic:m" }, pricing: { "anthropic:m": { input: 1, output: 2 } } });
    const { usage } = await ai.generate({ model: "smart", prompt: "Hi" });
    assert.equal(usage.cost, (1000 * 1 + 10 * 2) / 1_000_000);
    assert.equal(usage.cacheWriteTokens, undefined);
  });

  test("streaming sends cache_control and reports cached tokens from message_start", async () => {
    const { fetch, bodies } = recorder(() =>
      sse([
        { type: "message_start", message: { usage: { input_tokens: 20, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0, output_tokens: 1 } } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
        { type: "message_delta", usage: { output_tokens: 7 } },
      ]),
    );
    const ai = createAI({ providers: { anthropic: anthropic({ apiKey: "k", fetch }) }, models: { smart: "anthropic:m" }, promptCache: ["smart"] });
    const result = ai.stream({ model: "smart", system: "Rules", prompt: "Hi" });
    let text = "";
    for await (const chunk of result) text += chunk;
    assert.equal(text, "Hello");
    assert.equal(bodies[0]!.system[0].cache_control.type, "ephemeral");
    const usage = await result.usage();
    assert.equal(usage.inputTokens, 3020);
    assert.equal(usage.outputTokens, 7);
    assert.equal(usage.cachedInputTokens, 3000);
    assert.equal(usage.cacheWriteTokens, undefined);
  });

  test("createAI({ promptCache }) applies to every call or to the aliases listed; a call's own option wins", async () => {
    const { fetch, bodies } = recorder(anthropicReply({ input_tokens: 1, output_tokens: 1 }));
    const providers = { anthropic: anthropic({ apiKey: "k", fetch }) };
    const models = { support: "anthropic:a", fast: "anthropic:b" };
    const perAlias = createAI({ providers, models, promptCache: ["support"] });
    await perAlias.generate({ model: "support", system: "S", prompt: "x" });
    await perAlias.generate({ model: "fast", system: "S", prompt: "x" });
    await perAlias.generate({ model: "support", system: "S", prompt: "x", promptCache: false });
    const all = createAI({ providers, models, promptCache: true });
    await all.generate({ model: "fast", system: "S", prompt: "x" });
    assert.deepEqual(bodies.map((b) => typeof b.system !== "string"), [true, false, false, true]);
  });

  test("invalid promptCache options are IL5059", async () => {
    const providers = { anthropic: anthropic({ apiKey: "k", fetch: recorder(anthropicReply({})).fetch }) };
    assert.throws(() => createAI({ providers, models: { fast: "anthropic:m" }, promptCache: ["nope"] }), (e: InferloError) => e.code === "IL5059" && /nope/.test(e.message));
    assert.throws(() => createAI({ providers, promptCache: "yes" as never }), (e: InferloError) => e.code === "IL5059");
    const ai = createAI({ providers, models: { fast: "anthropic:m" } });
    await assert.rejects(ai.generate({ model: "fast", prompt: "x", promptCache: "yes" as never }), (e: InferloError) => e.code === "IL5059");
  });
});

describe("cached input tokens on OpenAI and Gemini", () => {
  const chatReply = () => Response.json({ choices: [{ message: { content: "Hi" } }], usage: { prompt_tokens: 2000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 1536 } } });

  test("OpenAI reports prompt_tokens_details.cached_tokens, priced with cachedInput; no request change", async () => {
    const { fetch, bodies } = recorder(chatReply);
    const ai = createAI({ providers: { openai: openai({ apiKey: "k", fetch }) }, models: { fast: "openai:gpt-5-mini" }, pricing: { "openai:gpt-5-mini": { input: 0.25, output: 2, cachedInput: 0.025 } } });
    const { usage } = await ai.generate({ model: "fast", system: "S", prompt: "Hi", promptCache: true });
    assert.equal(usage.inputTokens, 2000);
    assert.equal(usage.cachedInputTokens, 1536);
    assert.equal(usage.cacheWriteTokens, undefined);
    assert.ok(Math.abs(usage.cost - (464 * 0.25 + 1536 * 0.025 + 10 * 2) / 1_000_000) < 1e-12);
    assert.equal(JSON.stringify(bodies[0]).includes("cache_control"), false);
  });

  test("Gemini (OpenAI-compatible endpoint) reports cached tokens, also when streaming", async () => {
    const { fetch } = recorder((body) =>
      body.stream
        ? sse([{ choices: [{ delta: { content: "Hi" } }] }, { choices: [], usage: { prompt_tokens: 3000, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 2048 } } }])
        : chatReply(),
    );
    const ai = createAI({ providers: { gemini: gemini({ apiKey: "k", fetch }) }, models: { fast: "gemini:gemini-2.5-flash" } });
    assert.equal((await ai.generate({ model: "fast", prompt: "Hi" })).usage.cachedInputTokens, 1536);
    const result = ai.stream({ model: "fast", prompt: "Hi" });
    for await (const _ of result) void _;
    const usage = await result.usage();
    assert.equal(usage.cachedInputTokens, 2048);
    assert.equal(usage.inputTokens, 3000);
  });

  test("no cached tokens: usage has no cachedInputTokens", async () => {
    const { fetch } = recorder(() => Response.json({ choices: [{ message: { content: "Hi" } }], usage: { prompt_tokens: 5, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } } }));
    const ai = createAI({ providers: { openai: openai({ apiKey: "k", fetch }) }, models: { fast: "openai:m" } });
    const { usage } = await ai.generate({ model: "fast", prompt: "Hi" });
    assert.equal("cachedInputTokens" in usage, false);
  });

  test("tool steps add up cached tokens over every model call", async () => {
    let n = 0;
    const { fetch } = recorder(() =>
      Response.json(
        n++ === 0
          ? { choices: [{ message: { content: "", tool_calls: [{ id: "c1", function: { name: "lookupOrder", arguments: '{"id":"o1"}' } }] } }], usage: { prompt_tokens: 1000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 0 } } }
          : { choices: [{ message: { content: "Shipped" } }], usage: { prompt_tokens: 1100, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 1024 } } },
      ),
    );
    const ai = createAI({ providers: { openai: openai({ apiKey: "k", fetch }) }, models: { fast: "openai:m" } });
    const { usage, steps } = await ai.generate({ model: "fast", prompt: "Where is o1?", tools: [lookup] });
    assert.equal(steps.length, 2);
    assert.equal(usage.inputTokens, 2100);
    assert.equal(usage.cachedInputTokens, 1024);
  });

  test("metrics count cached input tokens as their own type", () => {
    const metrics = createMetrics({ app: "a", version: "1", inferlo: "x" }, [0.1, 1]);
    metrics.ai({ requested: "fast", model: "openai:m", kind: "generate", inputTokens: 2000, outputTokens: 10, cachedInputTokens: 1536, cost: 0, durationMs: 5 });
    const text = metrics.render();
    assert.match(text, /inferlo_ai_tokens_total\{[^}]*type="cached_input"[^}]*\} 1536/);
    assert.match(text, /inferlo_ai_tokens_total\{[^}]*type="input"[^}]*\} 2000/);
  });
});
