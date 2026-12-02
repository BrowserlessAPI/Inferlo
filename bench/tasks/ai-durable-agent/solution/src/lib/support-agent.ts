import { agent, t, tool, type AppAgents } from "@browserlessapi/inferlo";

export const getOrder = tool("getOrder", {
  description: "Look up an order by id",
  input: t.object({ orderId: t.string() }),
}).handle(({ input }) => ({ orderId: input.orderId, status: "shipped" }));

export const support = agent("support", {
  model: "smart",
  system: "You answer order questions.",
  tools: [getOrder],
  maxSteps: 4,
  input: t.object({ question: t.string(), orderId: t.string() }),
});

export async function ask(app: { agents: AppAgents }, question: string, orderId: string): Promise<string> {
  const run = await app.agents.start(support, { question, orderId });
  return run.id;
}
