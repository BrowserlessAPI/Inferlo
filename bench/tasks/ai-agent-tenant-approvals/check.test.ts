import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, memory, mockProvider } from "@browserlessapi/inferlo";
import { readJson } from "@browserlessapi/inferlo/testing";
import { refunds } from "../src/lib/refund-agent.ts";
import * as approvals from "../src/routes/approvals.ts";

const adminA = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.com", name: "A", roles: ["admin"], tenantId: "org-a" };
const adminB = { id: "22222222-2222-4222-8222-222222222222", email: "b@example.com", name: "B", roles: ["admin"], tenantId: "org-b" };
const memberA = { id: "33333333-3333-4333-8333-333333333333", email: "c@example.com", name: "C", roles: [], tenantId: "org-a" };

test("src/app.ts registers the agent and the approval routes", async () => {
  const { app } = await import("../src/app.ts");
  const map = app.describe();
  assert.ok(map.agents.some((a) => a.name === "refunds"), "the refunds agent is registered");
  const paths = map.routes.map((r) => `${r.method} ${r.path}`);
  assert.ok(paths.includes("GET /approvals") && paths.includes("POST /approvals/:id"), "the approval routes are registered");
});

test("admins see and decide only their organisation's waiting runs", async () => {
  const model = mockProvider({
    respond: (r) => {
      if (r.messages.some((m) => m.role === "tool")) return "Refunded.";
      const { orderId } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { orderId: string };
      return { toolCalls: [{ name: "refundOrder", input: { orderId } }] };
    },
  });
  const app = createApp({
    routes: [approvals],
    agents: [refunds],
    db: memory(),
    auth: { resolve: () => null },
    logger: { info: () => {}, error: () => {} },
    ai: { providers: { mock: model }, models: { smart: "mock:m" } },
  });
  const a = await app.agents.start(refunds, { orderId: "A1" }, { tenantId: "org-a" });
  const b = await app.agents.start(refunds, { orderId: "B1" }, { tenantId: "org-b" });
  await app.jobs.runDue();

  assert.deepEqual(await readJson(await app.request("/approvals", { as: adminA }), 200), [a.id]);
  assert.deepEqual(await readJson(await app.request("/approvals", { as: adminB }), 200), [b.id]);
  assert.equal((await app.request("/approvals", { as: memberA })).status, 403, "only admins");

  assert.equal((await app.request(`/approvals/${b.id}`, { method: "POST", as: adminA, json: { approve: true } })).status, 404, "another organisation's run");
  assert.equal((await app.agents.get(b.id))!.status, "waiting");
  assert.equal((await app.request(`/approvals/${a.id}`, { method: "POST", as: adminA, json: { approve: true, note: "x".repeat(2001) } })).status, 422);

  const decided = await readJson(await app.request(`/approvals/${a.id}`, { method: "POST", as: adminA, json: { approve: true, note: "Checked." } }), 200);
  assert.deepEqual(decided, { id: a.id, status: "pending" });
  await app.jobs.runDue();
  assert.equal((await app.agents.get(a.id))!.output, "Refunded.");
});
