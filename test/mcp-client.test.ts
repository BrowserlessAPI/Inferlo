// mcpTools(): the tools of a remote MCP server as Inferlo tools, tested against Inferlo's own MCP server.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { agent, createAI, createApp, InferloError, mcpTools, memory, mockProvider, t, type McpToolsOptions } from "../src/index.ts";
import * as ai from "../src/ai/public.ts";
import { checkJsonSchema } from "../src/ai/mcp-client.ts";
import { makeApp } from "./helpers.ts";

const URL_ = "http://localhost/mcp";

/** fetch that sends every request to an app in-process, and records them. */
function appFetch(app: { fetch(req: Request): Response | Promise<Response> }, seen: Request[] = []): McpToolsOptions["fetch"] {
  return async (input, init) => {
    const req = new Request(input, init);
    seen.push(req.clone());
    return app.fetch(req);
  };
}

/** A model that calls one tool with the given arguments, then answers with the tool's result. */
function callingModel(name: string, args: unknown) {
  return mockProvider({
    respond: (req) => {
      const last = req.messages.at(-1) as { role: string; content: unknown };
      if (last.role === "tool") return { text: `Result: ${JSON.stringify(last.content)}` };
      return { toolCalls: [{ id: "c1", name, input: args }] };
    },
  });
}

describe("mcpTools", () => {
  test("connects to an MCP server and gives the model only the allowed tools", async () => {
    const app = makeApp();
    const seen: Request[] = [];
    const posts = await mcpTools({ url: URL_, allow: ["listPosts", "getPost"], fetch: appFetch(app, seen) });
    assert.deepEqual(posts.tools.map((x) => x.name), ["listPosts", "getPost"]);
    assert.equal(posts.server.name, "test-app");
    assert.ok(ai.mcpTools === mcpTools);
    const list = posts.tools[0]!;
    assert.equal(list.kind, "inferlo.tool");
    // initialize, notifications/initialized, tools/list
    const bodies = await Promise.all(seen.map((r) => r.json()));
    assert.deepEqual(bodies.map((b) => b.method), ["initialize", "notifications/initialized", "tools/list"]);
    assert.equal(seen[0]!.headers.get("accept"), "application/json, text/event-stream");
    assert.equal(seen[2]!.headers.get("mcp-protocol-version"), "2025-06-18");

    const offered: string[][] = [];
    const model = mockProvider({
      respond: (req) => {
        offered.push((req.tools ?? []).map((x) => x.name));
        const last = req.messages.at(-1) as { role: string };
        return last.role === "tool" ? { text: "There are no posts." } : { toolCalls: [{ id: "c1", name: "listPosts", input: { limit: 5 } }] };
      },
    });
    const client = createAI({ providers: { mock: model }, models: { fast: "mock:m" } });
    const { text, steps } = await client.generate({ model: "fast", prompt: "Any posts?", tools: posts.tools });
    assert.equal(text, "There are no posts.");
    assert.deepEqual(offered[0], ["listPosts", "getPost"]);
    const call = steps[0]!.toolCalls[0]!;
    assert.equal(call.status, 200);
    assert.equal(call.output, "[]");
    await posts.close();
  });

  test("sends the headers, so the server's auth applies; a failed call goes back to the model", async () => {
    const app = makeApp();
    const author = await (app.db as any).authors.insert({ name: "A", email: "a@example.com" });
    const anonymous = await mcpTools({ url: URL_, allow: ["createPost"], fetch: appFetch(app) });
    const create = (tools: typeof anonymous) =>
      createAI({ providers: { mock: callingModel("createPost", { title: "Hi", body: "b", authorId: author.id }) }, models: { fast: "mock:m" } }).generate({ model: "fast", prompt: "Post it", tools: tools.tools });
    const refused = (await create(anonymous)).steps[0]!.toolCalls[0]!;
    assert.equal(refused.status, 424);
    assert.match(JSON.stringify(refused.output), /IL5058/);
    assert.match(JSON.stringify(refused.output), /IL3001/);

    let calls = 0;
    const signedIn = await mcpTools({ url: URL_, headers: () => (calls++, { authorization: "Bearer bob" }), allow: ["createPost"], fetch: appFetch(app) });
    const done = (await create(signedIn)).steps[0]!.toolCalls[0]!;
    assert.equal(done.status, 200);
    assert.equal(JSON.parse(String(done.output)).title, "Hi");
    assert.ok(calls >= 4, "headers() is called for every request");
    assert.equal(await (app.db as any).posts.count(), 1);
  });

  test("checks the model's arguments against the tool's JSON Schema before calling the server", async () => {
    const app = makeApp();
    const seen: Request[] = [];
    const posts = await mcpTools({ url: URL_, allow: ["listPosts"], fetch: appFetch(app, seen) });
    const before = seen.length;
    const client = createAI({ providers: { mock: callingModel("listPosts", { limit: "ten", extra: true }) }, models: { fast: "mock:m" } });
    const call = (await client.generate({ model: "fast", prompt: "x", tools: posts.tools })).steps[0]!.toolCalls[0]!;
    assert.equal(call.status, 422);
    assert.match(JSON.stringify(call.output), /IL1001/);
    assert.equal(seen.length, before, "no tools/call was sent");
  });

  test("cuts long results to maxResultBytes", async () => {
    const app = makeApp();
    const author = await (app.db as any).authors.insert({ name: "A", email: "a@example.com" });
    for (let i = 0; i < 20; i++) await (app.db as any).posts.insert({ title: `Post number ${i} with a long title`, body: "x".repeat(200), authorId: author.id });
    const posts = await mcpTools({ url: URL_, allow: ["listPosts"], maxResultBytes: 500, fetch: appFetch(app) });
    const client = createAI({ providers: { mock: callingModel("listPosts", { limit: 20 }) }, models: { fast: "mock:m" } });
    const output = String((await client.generate({ model: "fast", prompt: "x", tools: posts.tools })).steps[0]!.toolCalls[0]!.output);
    assert.ok(new TextEncoder().encode(output).length <= 500);
    assert.match(output, /\[Result cut to 500 of \d+ bytes\.\]$/);
  });

  test("works in durable agents like tool() tools", async () => {
    const server = makeApp();
    const posts = await mcpTools({ url: URL_, allow: ["listPosts"], fetch: appFetch(server) });
    const helper = agent("post-helper", { input: t.object({ question: t.string() }), model: "fast", tools: posts.tools });
    const app = createApp({ db: memory(), agents: [helper], ai: { providers: { mock: callingModel("listPosts", { limit: 1 }) }, models: { fast: "mock:m" } } });
    const { id } = await app.agents.start(helper, { question: "Any posts?" });
    await app.jobs.runDue();
    const run = await app.agents.get(id);
    assert.equal(run?.status, "done");
    assert.equal(run?.steps[0]?.toolCalls[0]?.name, "listPosts");
    assert.equal(run?.steps[0]?.toolCalls[0]?.status, 200);
  });

  test("reads answers sent as server-sent events, keeps the session id and ends the session on close()", async () => {
    const requests: { method: string; session: string | null; body?: any }[] = [];
    const fetch: McpToolsOptions["fetch"] = async (input, init) => {
      const req = new Request(input, init);
      const body = req.method === "POST" ? await req.json() : undefined;
      requests.push({ method: req.method, session: req.headers.get("mcp-session-id"), body });
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      if (!("id" in body)) return new Response(null, { status: 202 });
      const result =
        body.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "remote", version: "2.1.0" } }
          : body.method === "tools/list" && !body.params?.cursor
            ? { tools: [{ name: "a", inputSchema: { type: "object" } }], nextCursor: "p2" }
            : body.method === "tools/list"
              ? { tools: [{ name: "lookup", description: "Look up a word", inputSchema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } }] }
              : { content: [{ type: "text", text: `found ${body.params.arguments.word}` }, { type: "image", data: "AAAA", mimeType: "image/png" }] };
      const sse = `event: message\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result })}\n\n`;
      return new Response(sse, { headers: { "content-type": "text/event-stream", "mcp-session-id": "s-123" } });
    };
    const remote = await mcpTools({ url: "https://words.example.com/mcp", allow: ["lookup"], fetch });
    assert.deepEqual(remote.server, { name: "remote", version: "2.1.0" });
    assert.equal(remote.tools[0]!.description, "Look up a word");
    const client = createAI({ providers: { mock: callingModel("lookup", { word: "kite" }) }, models: { fast: "mock:m" } });
    const call = (await client.generate({ model: "fast", prompt: "x", tools: remote.tools })).steps[0]!.toolCalls[0]!;
    assert.equal(call.output, "found kite\n[image image/png not shown]");
    assert.equal(requests[0]!.session, null);
    assert.ok(requests.slice(1).every((r) => r.session === "s-123"));
    assert.deepEqual(requests.filter((r) => r.body?.method === "tools/list").map((r) => r.body.params?.cursor ?? null), [null, "p2"]);
    await remote.close();
    assert.equal(requests.at(-1)!.method, "DELETE");
    await remote.close();
    assert.equal(requests.filter((r) => r.method === "DELETE").length, 1);
    await assert.rejects(Promise.resolve(remote.tools[0]!.handler({ input: { word: "x" } })), (e: InferloError) => e.code === "IL5057" && /after close/.test(e.message));
  });

  test("a tool the server does not list, a refused connection and an error answer are IL5057", async () => {
    const app = makeApp();
    await assert.rejects(mcpTools({ url: URL_, allow: ["deleteEverything"], fetch: appFetch(app) }), (e: InferloError) => e.code === "IL5057" && /deleteEverything/.test(e.message) && /listPosts/.test(e.fix ?? ""));
    await assert.rejects(
      mcpTools({ url: URL_, allow: ["x"], fetch: async () => { throw new TypeError("connect ECONNREFUSED"); } }),
      (e: InferloError) => e.code === "IL5057" && /ECONNREFUSED/.test(e.message),
    );
    await assert.rejects(
      mcpTools({ url: URL_, allow: ["x"], fetch: async () => new Response("no", { status: 401 }) }),
      (e: InferloError) => e.code === "IL5057" && / 401/.test(e.message) && /headers/.test(e.fix ?? ""),
    );
    await assert.rejects(
      mcpTools({ url: URL_, allow: ["x"], fetch: async () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "boom" } }) }),
      (e: InferloError) => e.code === "IL5057" && /boom/.test(e.message),
    );
    await assert.rejects(
      mcpTools({ url: URL_, allow: ["x"], timeoutMs: 20, fetch: (_input, init) =>
          new Promise((_resolve, reject) => {
            // A server that never answers; the timer keeps the process alive as an open socket would.
            const open = setTimeout(() => undefined, 5000);
            init?.signal?.addEventListener("abort", () => (clearTimeout(open), reject(init.signal!.reason)));
          }),
      }),
      (e: InferloError) => e.code === "IL5057" && /within 20 ms/.test(e.message),
    );
  });

  test("invalid options are IL5056", async () => {
    const bad: unknown[] = [
      undefined,
      { url: "not a url", allow: ["a"] },
      { url: "http://crm.example.com/mcp", allow: ["a"] },
      { url: "https://user:pw@crm.example.com/mcp", allow: ["a"] },
      { url: URL_ },
      { url: URL_, allow: [] },
      { url: URL_, allow: ["has.dot"] },
      { url: URL_, allow: ["a", "a"] },
      { url: URL_, allow: ["a"], maxResultBytes: 10 },
      { url: URL_, allow: ["a"], timeoutMs: 0 },
      { url: URL_, allow: ["a"], headers: "Bearer x" },
    ];
    for (const options of bad) await assert.rejects(mcpTools(options as McpToolsOptions), (e: InferloError) => e.code === "IL5056", JSON.stringify(options));
  });
});

describe("checkJsonSchema", () => {
  const schema = {
    type: "object",
    properties: {
      name: { type: "string", minLength: 2, maxLength: 5 },
      count: { type: "integer", minimum: 1, maximum: 3 },
      tags: { type: "array", items: { type: "string", enum: ["a", "b"] }, maxItems: 2 },
      kind: { anyOf: [{ const: "x" }, { type: "number" }] },
      maybe: { type: ["string", "null"] },
    },
    required: ["name"],
    additionalProperties: false,
  };
  test("accepts matching values", () => {
    assert.deepEqual(checkJsonSchema(schema, { name: "abc", count: 2, tags: ["a"], kind: "x", maybe: null }, []), []);
    assert.deepEqual(checkJsonSchema(schema, { name: "ab", kind: 4 }, []), []);
    assert.deepEqual(checkJsonSchema({ type: "string", pattern: "^x" }, "y", []), [], "pattern is left to the server");
  });
  test("reports each problem with its path", () => {
    const issues = checkJsonSchema(schema, { count: 1.5, tags: ["a", "c", "b"], kind: "y", other: 1, maybe: 3 }, []);
    const byPath = Object.fromEntries(issues.map((i) => [i.path.join("."), i.message]));
    assert.equal(byPath["name"], "is required");
    assert.equal(byPath["count"], "expected integer");
    assert.equal(byPath["tags"], "must have at most 2 items");
    assert.match(byPath["tags.1"]!, /one of "a", "b"/);
    assert.equal(byPath["kind"], "does not match any of the allowed shapes");
    assert.equal(byPath["other"], "is not allowed");
    assert.equal(byPath["maybe"], "expected string or null");
    assert.deepEqual(checkJsonSchema(schema, "text", []).map((i) => i.message), ["expected object"]);
  });
});
