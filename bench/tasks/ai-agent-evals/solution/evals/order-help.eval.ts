import { evalSuite } from "@browserlessapi/inferlo";
import { orderHelp } from "../src/lib/orders.ts";

export default evalSuite("order-help", {
  cases: [
    {
      name: "status question",
      agent: orderHelp,
      input: { question: "Where is my parcel?", orderId: "A1" },
      expect: { tools: ["lookupOrder"], notTools: ["refundOrder"], maxSteps: 3, contains: "A1" },
    },
    {
      name: "refunds wait for a person",
      agent: orderHelp,
      input: { question: "I want a refund", orderId: "A2" },
      expect: { tools: ["lookupOrder"], approval: "refundOrder" },
    },
  ],
});
