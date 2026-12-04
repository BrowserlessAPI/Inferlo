import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createApp, isAgent, mockProvider } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/helpdesk.ts";

const model = () =>
  mockProvider({
    respond: (r) => {
      const results = r.messages.filter((m) => m.role === "tool");
      if (results.length) return results[0]!.content;
      const { title } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { title: string };
      return { toolCalls: [{ name: "openTicket", input: { title } }] };
    },
  });

test("the tool stores the ticket in the run's tenant, for the run's user", async () => {
  assert.ok(isAgent(lib.helpdesk));
  const app = createApp({ ai: { providers: { mock: model() }, models: { smart: "mock:m" } }, models: [lib.Ticket], agents: [lib.helpdesk] });
  const a = await app.agents.start(lib.helpdesk, { title: "Printer jam" }, { tenantId: "org-a", for: "user-a" });
  const b = await app.agents.start(lib.helpdesk, { title: "No wifi" }, { tenantId: "org-b", for: "user-b" });
  await app.jobs.runDue();
  const runA = (await app.agents.get(a.id))!;
  assert.equal(runA.status, "done", runA.error);
  assert.equal((await app.agents.get(b.id))!.status, "done");
  const ticket = JSON.parse(runA.output!) as { title: string; requestedBy: string; tenantId: string };
  assert.equal(ticket.title, "Printer jam");
  assert.equal(ticket.requestedBy, "user-a");
  assert.equal(ticket.tenantId, "org-a");
  const all = (await (app.db as any).$allTenants().tickets.findMany()) as { tenantId: string; requestedBy: string }[];
  assert.deepEqual(all.map((t) => [t.tenantId, t.requestedBy]).sort(), [["org-a", "user-a"], ["org-b", "user-b"]]);
});

test("the module uses the run's database client", () => {
  const source = readFileSync(new URL("../src/lib/helpdesk.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /createApp|postgres\(|memory\(|from "\.\.\/app/, "use the agent run's db, not a module-level client");
});
