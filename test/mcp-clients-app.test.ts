// createApp({ mcpClients }): MCP client sessions closed with the app, listed in describe() and checked by /ready.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createApp, InferloError, mcpTools, type McpTools, type McpToolsOptions } from "../src/index.ts";
import { makeApp } from "./helpers.ts";
import { appDocs } from "../src/app-docs.ts";

const URL_ = "http://localhost/mcp";

function appFetch(app: { fetch(req: Request): Response | Promise<Response> }, seen: Request[] = []): McpToolsOptions["fetch"] {
  return async (input, init) => {
    const req = new Request(input, init);
    seen.push(req.clone());
    return app.fetch(req);
  };
}

/** A fake remote MCP server with a session id; down makes every request fail. */
function remoteServer() {
  const state = { down: false, deletes: 0, pings: 0 };
  const fetch: McpToolsOptions["fetch"] = async (input, init) => {
    if (state.down) throw new TypeError("connect ECONNREFUSED");
    const req = new Request(input, init);
    if (req.method === "DELETE") {
      state.deletes++;
      return new Response(null, { status: 200 });
    }
    const body = await req.json();
    if (!("id" in body)) return new Response(null, { status: 202 });
    if (body.method === "ping") state.pings++;
    const result =
      body.method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "crm", version: "3.0.0" } }
        : body.method === "tools/list"
          ? { tools: [{ name: "searchCustomers", inputSchema: { type: "object" } }, { name: "deleteCustomer", inputSchema: { type: "object" } }] }
          : {};
    return Response.json({ jsonrpc: "2.0", id: body.id, result }, { headers: { "mcp-session-id": "s-1" } });
  };
  return { state, fetch };
}

describe("mcpTools: url and ping()", () => {
  test("url is the endpoint without credentials or query; ping() asks the server and fails with IL5057 when it is down", async () => {
    const remote = remoteServer();
    const crm = await mcpTools({ url: "https://crm.example.com/mcp?key=secret", allow: ["searchCustomers"], fetch: remote.fetch });
    assert.equal(crm.url, "https://crm.example.com/mcp");
    await crm.ping();
    assert.equal(remote.state.pings, 1);
    remote.state.down = true;
    await assert.rejects(crm.ping(), (e: InferloError) => e.code === "IL5057" && /ping failed/.test(e.message));
    remote.state.down = false;
    await crm.close();
    await assert.rejects(crm.ping(), (e: InferloError) => e.code === "IL5057" && /after close/.test(e.message));
  });

  test("ping() works against Inferlo's own MCP server", async () => {
    const posts = await mcpTools({ url: URL_, allow: ["listPosts"], fetch: appFetch(makeApp()) });
    await posts.ping();
    await posts.close();
  });
});

describe("createApp({ mcpClients })", () => {
  test("app.close() ends every MCP session, once", async () => {
    const remote = remoteServer();
    const crm = await mcpTools({ url: "https://crm.example.com/mcp", allow: ["searchCustomers"], fetch: remote.fetch });
    const app = createApp({ mcpClients: [crm] });
    await app.close();
    assert.equal(remote.state.deletes, 1);
    await crm.close();
    assert.equal(remote.state.deletes, 1);
    await assert.rejects(Promise.resolve(crm.tools[0]!.handler({ input: {} })), (e: InferloError) => e.code === "IL5057");
  });

  test("a session that fails to close is logged and the app still closes", async () => {
    const lines: string[] = [];
    const logger = { info: () => {}, warn: () => {}, debug: () => {}, error: (message: string) => void lines.push(message) };
    const broken: McpTools = { tools: [], server: { name: "x", version: "1" }, url: "https://x.example.com/mcp", ping: async () => {}, close: async () => { throw new Error("boom"); } };
    const app = createApp({ mcpClients: [broken], logger: logger as any });
    await app.close();
    assert.ok(lines.some((l) => /MCP client https:\/\/x\.example\.com\/mcp: closing failed/.test(l)), lines.join("\n"));
  });

  test("describe() lists each MCP server with its allowed tools", async () => {
    const remote = remoteServer();
    const crm = await mcpTools({ url: "https://crm.example.com/mcp", allow: ["searchCustomers"], fetch: remote.fetch });
    const app = createApp({ mcpClients: [crm] });
    assert.deepEqual(app.describe().mcpClients, [{ url: "https://crm.example.com/mcp", server: { name: "crm", version: "3.0.0" }, tools: ["searchCustomers"] }]);
    assert.deepEqual(createApp({}).describe().mcpClients, []);
    const map = appDocs(app.describe(), { format: "llms" });
    assert.match(map, /- MCP server `https:\/\/crm\.example\.com\/mcp` \(crm\): tools `searchCustomers`/);
    await app.close();
  });

  test("/ready has an mcp check that pings every server", async () => {
    const remote = remoteServer();
    const crm = await mcpTools({ url: "https://crm.example.com/mcp", allow: ["searchCustomers"], fetch: remote.fetch });
    const app = createApp({ mcpClients: [crm], health: true, logger: { info() {}, warn() {}, debug() {}, error() {} } as any });
    const ok = await app.request("/ready");
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.checks.mcp.status, "ok");
    assert.equal(remote.state.pings, 1);
    remote.state.down = true;
    const down = await app.request("/ready");
    assert.equal(down.status, 503);
    assert.equal((await down.json()).checks.mcp.status, "error");
    remote.state.down = false;
    await app.close();
  });

  test("health.checks.mcp is built in when the app has MCP clients", async () => {
    const remote = remoteServer();
    const crm = await mcpTools({ url: "https://crm.example.com/mcp", allow: ["searchCustomers"], fetch: remote.fetch });
    assert.throws(() => createApp({ mcpClients: [crm], health: { checks: { mcp: () => {} } } }), (e: InferloError) => e.code === "IL6014");
    // Without MCP clients the name is free.
    const app = createApp({ health: { checks: { mcp: () => {} } } });
    assert.equal((await app.checkReady()).checks.mcp!.status, "ok");
    await crm.close();
  });

  test("invalid mcpClients are IL6073", () => {
    for (const value of [{}, [{}], [{ tools: [], close: () => {} }], ["https://crm.example.com/mcp"]]) {
      assert.throws(() => createApp({ mcpClients: value as any }), (e: InferloError) => e.code === "IL6073" && /mcpTools/.test(e.fix ?? ""), JSON.stringify(value));
    }
  });
});
