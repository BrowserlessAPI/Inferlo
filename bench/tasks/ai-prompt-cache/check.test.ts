import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the support alias caches the system prompt and prices cached tokens", async () => {
  const source = readFileSync(new URL("../src/lib/support-ai.ts", import.meta.url), "utf8");
  assert.match(source, /@browserlessapi\/inferlo\/ai/, "imports the standalone AI entry point");
  assert.doesNotMatch(source, /createApp|cache_control/, "uses Inferlo's prompt caching, not hand-made requests");

  process.env.ANTHROPIC_API_KEY = "test-key";
  const requests: { url: string; body: any }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return Response.json({
      content: [{ type: "text", text: "Refunds within 30 days." }],
      usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0, output_tokens: 40 },
    });
  }) as typeof fetch;

  const mod = await import("../src/lib/support-ai.ts");
  const result = await mod.answer("Can I return my kettle?");
  assert.equal(result.text, "Refunds within 30 days.");
  assert.equal(result.cachedTokens, 2000);
  assert.ok(Math.abs(result.cost - (100 * 3 + 2000 * 0.3 + 40 * 15) / 1_000_000) < 1e-12, `cost ${result.cost}`);

  const body = requests[0]!.body;
  assert.equal(requests[0]!.url, "https://api.anthropic.com/v1/messages");
  assert.equal(body.model, "claude-sonnet-4-5");
  assert.ok(Array.isArray(body.system), "the system prompt is sent as a cacheable block");
  assert.equal(body.system[0].text, mod.POLICY);
  assert.deepEqual(body.system[0].cache_control, { type: "ephemeral" });
  assert.equal(body.messages.at(-1).content, "Can I return my kettle?");
});
