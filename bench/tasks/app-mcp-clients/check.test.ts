import assert from "node:assert/strict";
import { test } from "node:test";
import { bearer, createApp, memory, route, t } from "@browserlessapi/inferlo";
import { buildCrmApp } from "../src/crm-app.ts";

const customers = {
  findCustomer: route
    .get("/customers", { query: t.object({ email: t.string() }), tool: { description: "Find a customer by email" } })
    .handle(({ query }) => (query.email === "ada@example.com" ? { name: "Ada", plan: "enterprise" } : null)),
  deleteCustomer: route.delete("/customers/:id", { tool: true }).handle(() => ({ deleted: true })),
};

function crmServer() {
  const app = createApp({ db: memory(), routes: [customers], auth: bearer((token) => (token === "secret" ? { id: "bot", email: "bot@example.com", name: "Bot", roles: [] } : null)) });
  const state = { down: false, requests: [] as { method: string; authorization: string | null; session: string | null }[] };
  // Inferlo's own MCP server, with a session id added so ending the session can be seen.
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    if (state.down) throw new TypeError("connect ECONNREFUSED");
    const req = new Request(input, init);
    state.requests.push({ method: req.method, authorization: req.headers.get("authorization"), session: req.headers.get("mcp-session-id") });
    if (req.method === "DELETE") return new Response(null, { status: 200 });
    const res = await app.fetch(req);
    const headers = new Headers(res.headers);
    headers.set("mcp-session-id", "session-1");
    return new Response(res.body, { status: res.status, headers });
  };
  return { fetch, state };
}

test("the app lists the CRM server, checks it in /ready and ends the session on close", async () => {
  const server = crmServer();
  const app = await buildCrmApp({ url: "http://localhost/mcp", token: "secret", fetch: server.fetch });
  const [crm] = app.describe().mcpClients;
  assert.equal(crm!.url, "http://localhost/mcp");
  assert.deepEqual(crm!.tools, ["findCustomer"]);
  assert.equal((await app.request("/ready")).status, 200);
  server.state.down = true;
  const down = await app.request("/ready");
  assert.equal(down.status, 503);
  assert.equal((await down.json()).checks.mcp.status, "error");
  server.state.down = false;
  assert.ok(server.state.requests.filter((r) => r.method === "POST").every((r) => r.authorization === "Bearer secret"));
  await app.close();
  assert.equal(server.state.requests.at(-1)!.method, "DELETE");
  assert.equal(server.state.requests.at(-1)!.session, "session-1");
});
