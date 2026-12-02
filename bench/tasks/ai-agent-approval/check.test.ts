import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, isAgent, mockProvider } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/refunds.ts";

const model = () =>
  mockProvider({
    respond: (r) => {
      const results = r.messages.filter((m) => m.role === "tool");
      if (results.length) return `Result: ${results.map((m) => m.content).join(" | ")}`;
      const { orderId } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { orderId: string };
      return { toolCalls: [{ name: "getOrder", input: { orderId } }, { name: "refundOrder", input: { orderId } }] };
    },
  });
const appFor = () => createApp({ ai: { providers: { mock: model() }, models: { smart: "mock:m" } }, agents: [lib.refunds] });

test("refunds wait for a person, and an approved refund runs", async () => {
  assert.ok(isAgent(lib.refunds));
  const app = appFor();
  const { id } = await app.agents.start(lib.refunds, { orderId: "O-1" });
  await app.jobs.runDue();
  const waiting = (await app.agents.get(id))!;
  assert.equal(waiting.status, "waiting", "the refund must wait for approval");
  assert.equal(waiting.approval?.name, "refundOrder");
  assert.deepEqual(await lib.pendingRefunds(app), [id]);
  await lib.decide(app, id, true);
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "done");
  assert.equal(run.output, 'Result: {"orderId":"O-1","total":120} | {"refunded":"O-1"}');
  assert.deepEqual(await lib.pendingRefunds(app), []);
});

test("a refused refund does not run and the model gets the note", async () => {
  const app = appFor();
  const { id } = await app.agents.start(lib.refunds, { orderId: "O-2" });
  await app.jobs.runDue();
  await lib.decide(app, id, false, "Over the limit.");
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "done");
  assert.match(run.output!, /not_approved/);
  assert.match(run.output!, /Over the limit\./);
  assert.ok(!/refunded/.test(run.output!));
});
