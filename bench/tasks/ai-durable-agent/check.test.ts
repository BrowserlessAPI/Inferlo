import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, isAgent, isTool, mockProvider } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/support-agent.ts";

const model = () =>
  mockProvider({
    respond: (r) => {
      const results = r.messages.filter((m) => m.role === "tool");
      if (!results.length) {
        const input = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { orderId: string };
        return { toolCalls: [{ name: "getOrder", input: { orderId: input.orderId } }] };
      }
      return `Order: ${results[0]!.content}`;
    },
  });

test("support is a durable agent that runs as a job and stores its steps", async () => {
  assert.ok(isTool(lib.getOrder), "getOrder is made with tool(...).handle(...)");
  assert.ok(isAgent(lib.support), "support is made with agent(...)");
  assert.equal(lib.support.name, "support");
  const mock = model();
  const app = createApp({ ai: { providers: { mock }, models: { smart: "mock:m" } }, agents: [lib.support] });
  const id = await lib.ask(app, "Where is my order?", "A-1");
  assert.equal(typeof id, "string");
  assert.equal((await app.agents.get(id))!.status, "pending", "ask only starts the run");
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "done");
  assert.equal(run.output, 'Order: {"orderId":"A-1","status":"shipped"}');
  assert.deepEqual(run.input, { question: "Where is my order?", orderId: "A-1" });
  assert.equal(mock.calls[0]!.messages[0]!.content, "You answer order questions.");
  assert.deepEqual(mock.calls[0]!.tools?.map((s) => s.name), ["getOrder"]);
});

test("the agent stops after 4 model calls", async () => {
  const looping = mockProvider({ respond: () => ({ toolCalls: [{ name: "getOrder", input: { orderId: "B" } }] }) });
  const app = createApp({ ai: { providers: { looping }, models: { smart: "looping:m" } }, agents: [lib.support] });
  const id = await lib.ask(app, "loop", "B");
  await app.jobs.runDue();
  const run = (await app.agents.get(id))!;
  assert.equal(run.status, "failed");
  assert.match(run.error!, /after 4 steps/);
  assert.equal(looping.calls.length, 4);
});
