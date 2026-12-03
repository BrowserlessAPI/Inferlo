import assert from "node:assert/strict";
import { test } from "node:test";
import { agent, createApp, mockProvider, t } from "@browserlessapi/inferlo";
import * as agentLog from "../src/lib/agent-log.ts";

test("finished agent runs are recorded through the agent.finished event", async () => {
  const echo = agent("echo", { model: "fast", input: t.string() });
  const app = createApp({
    ai: { providers: { mock: mockProvider({ respond: (r) => `echo: ${r.messages.at(-1)!.content}` }) }, models: { fast: "mock:m" } },
    agents: [echo],
    jobs: [agentLog],
    logger: { info: () => {}, error: () => {} },
  });
  assert.deepEqual(
    app.events.subscriptions.map((s) => [s.event.name, s.job.name]),
    [["agent.finished", "record-finished-run"]],
    "the job is subscribed to agent.finished",
  );
  assert.deepEqual(agentLog.finishedRuns, []);
  const { id } = await app.agents.start(echo, "hi");
  await app.jobs.runDue();
  assert.deepEqual(agentLog.finishedRuns, [{ id, agent: "echo", status: "done", output: "echo: hi" }]);
});
