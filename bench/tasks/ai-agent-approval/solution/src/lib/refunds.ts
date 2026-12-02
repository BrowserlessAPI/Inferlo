import { agent, t, tool, type AppAgents } from "@browserlessapi/inferlo";

export const getOrder = tool("getOrder", {
  description: "Look up an order by id",
  input: t.object({ orderId: t.string() }),
}).handle(({ input }) => ({ orderId: input.orderId, total: 120 }));

export const refundOrder = tool("refundOrder", {
  description: "Refund an order in full",
  input: t.object({ orderId: t.string() }),
}).handle(({ input }) => ({ refunded: input.orderId }));

export const refunds = agent("refunds", {
  model: "smart",
  tools: [getOrder, refundOrder],
  approval: [refundOrder],
  input: t.object({ orderId: t.string() }),
});

export async function decide(app: { agents: AppAgents }, runId: string, approve: boolean, note?: string) {
  return app.agents.resume(runId, { approve, ...(note ? { note } : {}) });
}

export async function pendingRefunds(app: { agents: AppAgents }): Promise<string[]> {
  return (await app.agents.waiting()).map((run) => run.id);
}
