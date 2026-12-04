import { agent, t, tool } from "@browserlessapi/inferlo";

export const lookupOrder = tool("lookupOrder", { description: "Find an order by id", input: t.object({ orderId: t.string() }) }).handle(({ input }) => ({
  orderId: input.orderId,
  status: "shipped",
}));

export const refundOrder = tool("refundOrder", { description: "Refund an order", input: t.object({ orderId: t.string() }) }).handle(({ input }) => ({
  refunded: input.orderId,
}));

export const orderHelp = agent("order-help", {
  model: "smart",
  system: "Answer questions about orders. Look the order up first.",
  input: t.object({ question: t.string(), orderId: t.string() }),
  tools: [lookupOrder, refundOrder],
  approval: [refundOrder],
});
