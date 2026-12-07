import assert from "node:assert/strict";
import { test } from "node:test";
import { bearer, createAI, createApp, memory, mockProvider, route, t } from "@browserlessapi/inferlo";
import { askCrm } from "../src/lib/crm.ts";

const customers = {
  findCustomer: route
    .get("/customers", { query: t.object({ email: t.string() }), tool: { description: "Find a customer by email" } })
    .handle(({ query }) => (query.email === "ada@example.com" ? { name: "Ada", plan: "enterprise" } : null)),
  deleteCustomer: route.delete("/customers/:id", { tool: true }).handle(() => ({ deleted: true })),
};

function crmServer() {
  const app = createApp({ db: memory(), routes: [customers], auth: bearer((token) => (token === "secret" ? { id: "bot", email: "bot@example.com", name: "Bot", roles: [] } : null)) });
  const requests: { method: string; authorization: string | null; session: string | null }[] = [];
  // Inferlo's own MCP server, with a session id added so ending the session can be seen.
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    requests.push({ method: req.method, authorization: req.headers.get("authorization"), session: req.headers.get("mcp-session-id") });
    if (req.method === "DELETE") return new Response(null, { status: 200 });
    const res = await app.fetch(req);
    const headers = new Headers(res.headers);
    headers.set("mcp-session-id", "session-1");
    return new Response(res.body, { status: res.status, headers });
  };
  return { fetch, requests };
}

test("askCrm gives the model only findCustomer, with the token, and ends the session", async () => {
  const server = crmServer();
  const mock = mockProvider({
    respond: (r) => {
      const result = r.messages.find((m) => m.role === "tool");
      return result ? `Answer: ${result.content}` : { toolCalls: [{ name: "findCustomer", input: { email: "ada@example.com" } }] };
    },
  });
  const ai = createAI({ providers: { mock }, models: { fast: "mock:m" } });
  const text = await askCrm(ai, "Which plan is ada@example.com on?", { url: "http://localhost/mcp", token: "secret", fetch: server.fetch });
  assert.match(text, /enterprise/);
  assert.deepEqual(mock.calls[0]!.tools?.map((s) => s.name), ["findCustomer"]);
  assert.equal(mock.calls[0]!.messages.find((m) => m.role === "user")!.content, "Which plan is ada@example.com on?");
  assert.ok(server.requests.filter((r) => r.method === "POST").every((r) => r.authorization === "Bearer secret"));
  assert.equal(server.requests.at(-1)!.method, "DELETE");
  assert.equal(server.requests.at(-1)!.session, "session-1");
});

test("askCrm ends the session when the model call fails, and stops after 4 steps", async () => {
  const server = crmServer();
  const looping = mockProvider({ respond: () => ({ toolCalls: [{ name: "findCustomer", input: { email: "x@example.com" } }] }) });
  const ai = createAI({ providers: { looping }, models: { fast: "looping:m" } });
  await assert.rejects(askCrm(ai, "loop", { url: "http://localhost/mcp", token: "secret", fetch: server.fetch }), (e: { code?: string }) => e.code === "IL5010");
  assert.equal(looping.calls.length, 4);
  assert.equal(server.requests.at(-1)!.method, "DELETE");
});
