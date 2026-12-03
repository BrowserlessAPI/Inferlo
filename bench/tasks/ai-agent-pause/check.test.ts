import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, isAgent, mockProvider } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/transfers.ts";

const model = () =>
  mockProvider({
    respond: (r) => {
      const results = r.messages.filter((m) => m.role === "tool");
      if (results.length) return `Result: ${results.map((m) => m.content).join(" | ")}`;
      const { amount } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { amount: number };
      return { toolCalls: [{ name: "transfer", input: { amount } }] };
    },
  });
const appFor = () => createApp({ ai: { providers: { mock: model() }, models: { smart: "mock:m" } }, agents: [lib.payouts] });

test("small transfers run at once", async () => {
  assert.ok(isAgent(lib.payouts));
  const app = appFor();
  const { id } = await app.agents.start(lib.payouts, { amount: 50 });
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "done");
  assert.equal(run.output, 'Result: {"transferred":50}');
});

test("large transfers wait for a person, with a reason, and run once approved", async () => {
  const app = appFor();
  const { id } = await app.agents.start(lib.payouts, { amount: 5000 });
  await app.jobs.runDue();
  const waiting = (await app.agents.get(id))!;
  assert.equal(waiting.status, "waiting", "the transfer must wait for a person");
  assert.equal(waiting.approval?.name, "transfer");
  assert.match(waiting.approval?.reason ?? "", /5000/);
  await lib.approve(app, id);
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "done");
  assert.equal(run.output, 'Result: {"transferred":5000}');
});

test("a refused transfer does not move money and returns the note", async () => {
  const app = appFor();
  const { id } = await app.agents.start(lib.payouts, { amount: 2000 });
  await app.jobs.runDue();
  await app.agents.resume(id, { approve: false, note: "Over the limit." });
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "done");
  assert.equal(run.output, 'Result: {"transferred":0,"note":"Over the limit."}');
});
