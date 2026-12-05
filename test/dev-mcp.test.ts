// inferlo dev --mcp: an MCP server on stdin and stdout with describe, check, db_schema, logs and run_tests, next to
// the dev server, whose output goes to the logs tool.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { runDevMcp } from "../src/cli/dev-mcp.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repo, "src", "cli", "main.ts");
const dir = mkdtempSync(path.join(os.tmpdir(), "inferlo-dev-mcp-"));
const index = JSON.stringify(pathToFileURL(path.join(repo, "src", "index.ts")).href);
const isDeno = Boolean((globalThis as { Deno?: unknown }).Deno);

function project() {
  mkdirSync(path.join(dir, "src"), { recursive: true });
  mkdirSync(path.join(dir, "test"), { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "mcp-app", type: "module", scripts: { test: 'node --test "test/**/*.test.ts"' } }));
  writeFileSync(
    path.join(dir, "src", "app.ts"),
    `import { createApp, memory, model, route, t } from ${index};
export const Note = model("notes", { title: t.string().max(80) });
export const app = createApp({ name: "mcp-app", db: memory(), models: [Note], routes: [{ hello: route.get("/hello", { auth: "public" }).handle(() => ({ hi: true })) }] });
`,
  );
  writeFileSync(path.join(dir, "src", "server.ts"), `console.log("server listening on 3999");\nconsole.error("IL9000 something broke");\nsetInterval(() => {}, 1000);\n`);
  writeFileSync(path.join(dir, "test", "a.test.ts"), `import { test } from "node:test";\ntest("adds", () => {});\ntest("other", () => {});\n`);
  writeFileSync(path.join(dir, "test", "b.test.ts"), `import { test } from "node:test";\ntest("fails", () => { throw new Error("no"); });\n`);
}

describe("inferlo dev --mcp", { skip: isDeno }, () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const waiting = new Map<number, (msg: any) => void>();
  let nextId = 1;
  let done: Promise<void>;
  let buffer = "";

  const request = (method: string, params?: unknown): Promise<any> =>
    new Promise((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  const tool = async (name: string, args: Record<string, unknown> = {}) => (await request("tools/call", { name, arguments: args })).result;

  before(() => {
    project();
    output.on("data", (chunk) => {
      buffer += chunk;
      let i: number;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
        waiting.get(msg.id)?.(msg);
      }
    });
    done = runDevMcp({ cwd: dir, cli, execPath: process.execPath, server: { cmd: process.execPath, argv: [path.join(dir, "src", "server.ts")] }, version: "test", input, output });
  });
  after(async () => {
    input.end();
    await done;
    rmSync(dir, { recursive: true, force: true });
  });

  test("initialize and tools/list", async () => {
    const init = await request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    assert.equal(init.result.protocolVersion, "2025-03-26");
    assert.equal(init.result.serverInfo.name, "inferlo-dev");
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const list = await request("tools/list");
    assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ["describe", "check", "db_schema", "logs", "run_tests"]);
    assert.equal((await request("nope")).error.code, -32601);
  });

  test("describe and db_schema read the app as it is now", async () => {
    const d = await tool("describe");
    assert.equal(d.isError, false);
    assert.equal(d.structuredContent.name, "mcp-app");
    assert.ok(d.structuredContent.routes.some((r: { path: string }) => r.path === "/hello"));
    const s = await tool("db_schema");
    assert.equal(s.structuredContent.models[0].name, "notes");
    assert.match(s.structuredContent.migration.statements.join("\n"), /CREATE TABLE IF NOT EXISTS "notes"/);
    // A new route is seen by the next call, without restarting anything.
    writeFileSync(
      path.join(dir, "src", "app.ts"),
      `import { createApp, memory, route } from ${index};
export const app = createApp({ name: "mcp-app", db: memory(), routes: [{ bye: route.get("/bye", { auth: "public" }).handle(() => ({})) }] });
`,
    );
    const again = await tool("describe");
    assert.deepEqual(again.structuredContent.routes.map((r: { path: string }) => r.path), ["/bye"]);
  });

  test("logs returns the dev server's output", async () => {
    let result: any;
    for (let i = 0; i < 50; i++) {
      result = (await tool("logs")).structuredContent;
      if (result.lines.some((l: { text: string }) => l.text.includes("IL9000"))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(result.serverRunning, true);
    assert.ok(result.lines.some((l: { text: string; stream: string }) => l.text === "server listening on 3999" && l.stream === "stdout"));
    const errors = (await tool("logs", { contains: "IL9000", lines: 5 })).structuredContent.lines;
    assert.deepEqual(errors.map((l: { stream: string }) => l.stream), ["stderr"]);
    const bad = await tool("logs", { lines: 0 });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /IL8014/);
  });

  test("run_tests runs files, name patterns and the whole suite", async () => {
    const one = (await tool("run_tests", { files: ["test/a.test.ts"] })).structuredContent;
    assert.deepEqual([one.ok, one.passed, one.failed], [true, 2, 0]);
    const named = (await tool("run_tests", { files: ["test/a.test.ts"], name: "^adds$" })).structuredContent;
    assert.equal(named.ok, true);
    assert.equal(named.passed, 1);
    const all = await tool("run_tests");
    assert.equal(all.isError, true);
    assert.equal(all.structuredContent.failed, 1);
    for (const files of [["../outside.test.ts"], ["test/missing.test.ts"]]) {
      const refused = await tool("run_tests", { files });
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /IL8014/);
    }
    assert.match((await tool("run_tests", { verbose: true })).content[0].text, /IL8014: The run_tests tool has no argument "verbose"/);
  });

  test("check reports the steps", async () => {
    const c = await tool("check");
    assert.ok(Array.isArray(c.structuredContent.steps));
    assert.ok(c.structuredContent.steps.some((s: { name: string }) => s.name === "load"));
  });
});

test("inferlo dev --mcp from the CLI answers on stdout and keeps the server's output off it", { skip: isDeno }, async () => {
  project();
  const child = spawn(process.execPath, [cli, "dev", "--mcp"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n`);
  for (let i = 0; i < 100 && !out.includes("\n"); i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 500));
  child.stdin.end();
  await new Promise((r) => child.on("close", r));
  const lines = out.trim().split("\n");
  assert.equal(lines.length, 1, out);
  assert.equal(JSON.parse(lines[0]!).result.serverInfo.name, "inferlo-dev");
});
