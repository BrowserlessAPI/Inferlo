import { anthropic, createAI, env } from "@browserlessapi/inferlo/ai";

export const ai = createAI({
  providers: { anthropic: anthropic({ apiKey: env("ANTHROPIC_API_KEY") }) },
  models: { support: "anthropic:claude-sonnet-4-5" },
  promptCache: ["support"],
  pricing: { "anthropic:claude-sonnet-4-5": { input: 3, output: 15, cachedInput: 0.3, cacheWrite: 3.75 } },
});

export const POLICY = [
  "You are the support assistant of Acme.",
  "Refunds are possible within 30 days of delivery when the item is unused.",
  "Never promise a refund before an order was checked.",
].join("\n");

export async function answer(question: string): Promise<{ text: string; cachedTokens: number; cost: number }> {
  const { text, usage } = await ai.generate({ model: "support", system: POLICY, prompt: question });
  return { text, cachedTokens: usage.cachedInputTokens ?? 0, cost: usage.cost };
}
