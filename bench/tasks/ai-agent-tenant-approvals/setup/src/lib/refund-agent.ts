import { agent, t, tool } from "@browserlessapi/inferlo";

export const refundOrder = tool("refundOrder", { description: "Refund an order", input: t.object({ orderId: t.string() }) }).handle(({ input }) => ({ refunded: input.orderId }));

export const refunds = agent("refunds", {
  model: "smart",
  system: "Refund the order the customer asks about.",
  tools: [refundOrder],
  approval: [refundOrder],
  input: t.object({ orderId: t.string() }),
});
