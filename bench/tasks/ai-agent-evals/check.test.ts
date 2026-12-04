import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, isAgent, isEvalSuite, mockProvider, runEvals } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/orders.ts";
import * as file from "../evals/order-help.eval.ts";

const suite = Object.values(file).find(isEvalSuite)!;

/** good: looks up, then refunds or answers. Otherwise it refunds every order straight away. */
const appWith = (good: boolean) =>
  createApp({
    ai: {
      providers: {
        mock: mockProvider({
          respond: (r) => {
            const { question, orderId } = JSON.parse(String(r.messages.find((m) => m.role === "user")!.content)) as { question: string; orderId: string };
            const toolsSoFar = r.messages.filter((m) => m.role === "tool").length;
            if (!good) return toolsSoFar ? `Done for ${orderId}.` : { toolCalls: [{ name: "refundOrder", input: { orderId } }] };
            if (!toolsSoFar) return { toolCalls: [{ name: "lookupOrder", input: { orderId } }] };
            if (question.includes("refund")) return { toolCalls: [{ name: "refundOrder", input: { orderId } }] };
            return `Order ${orderId} is shipped.`;
          },
        }),
      },
      models: { smart: "mock:smart" },
    },
    agents: [lib.orderHelp],
  });

test("the agent and its tools are defined", () => {
  assert.ok(isAgent(lib.orderHelp));
  assert.equal(lib.orderHelp.name, "order-help");
  assert.equal(lib.orderHelp.options.model, "smart");
  assert.deepEqual((lib.orderHelp.options.approval ?? []).map((t) => t.name), ["refundOrder"]);
});

test("the suite runs the agent: a good agent passes, one that refunds at once fails", async () => {
  assert.ok(suite, "evals/order-help.eval.ts must export an eval suite");
  assert.equal(suite.name, "order-help");
  const good = await runEvals(appWith(true), [suite]);
  assert.ok(good.ok, JSON.stringify(good.suites[0]!.cases.map((c) => c.failures)));
  assert.ok(good.suites[0]!.cases.every((c) => c.run), "the cases must be agent cases");
  const bad = await runEvals(appWith(false), [suite]);
  assert.equal(bad.ok, false);
  assert.equal(bad.suites[0]!.passed, 0, "both cases must catch an agent that refunds without looking the order up");
});
