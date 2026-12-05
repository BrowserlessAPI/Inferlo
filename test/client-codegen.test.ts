// inferlo client: the generated client.ts typechecks, and its calls reach the routes with the right method, path,
// query, body and auth, and return the answers (JSON, 204, Response) or throw ApiError.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import { apiVersion, bearer, createApp, memory, model, route, t } from "../src/index.ts";
import { generateClient } from "../src/client-codegen.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(path.join(os.tmpdir(), "inferlo-client-"));
const USER = { id: "11111111-1111-4111-8111-111111111111", roles: [] as string[] };

const Note = model("notes", {
  title: t.string().min(1).max(120).describe("Shown in lists"),
  body: t.text().optional(),
  pinned: t.boolean().default(false),
  kind: t.enum(["note", "todo"]).default("note"),
  dueAt: t.date().nullable().optional(),
});
const NoteOut = t.object({
  id: t.uuid(),
  title: t.string(),
  pinned: t.boolean(),
  kind: t.enum(["note", "todo"]),
  dueAt: t.date().nullable(),
  createdAt: t.date(),
});

const routes = {
  listNotes: route
    .get("/notes", { auth: "public", summary: "List notes", query: t.object({ limit: t.int().max(50).default(10), kind: t.enum(["note", "todo"]).optional(), tag: t.array(t.string()).optional() }), response: t.array(NoteOut) })
    .handle(({ query }) => [{ id: USER.id, title: `limit ${query.limit} kind ${query.kind ?? "-"} tags ${(query.tag ?? []).join(",")}`, pinned: false, kind: "note" as const, dueAt: null, createdAt: new Date(0) }]),
  createNote: route
    .post("/notes", { body: Note.pick("title", "body", "pinned", "kind", "dueAt"), response: NoteOut, summary: "Create a note" })
    .handle(({ body, user, status }) => {
      status(201);
      return { id: user.id, title: body.title, pinned: body.pinned, kind: body.kind, dueAt: body.dueAt ?? null, createdAt: new Date(0) };
    }),
  getNote: route.get("/notes/:id", { params: t.object({ id: t.uuid() }), response: NoteOut }).handle(({ params }) => ({ id: params.id, title: "one", pinned: true, kind: "todo" as const, dueAt: null, createdAt: new Date(0) })),
  deleteNote: route.delete("/notes/:id", { deprecated: true }).handle(() => undefined),
  search: route.get("/search", { auth: "public", query: t.object({ q: t.string().min(1) }) }).handle(({ query }) => ({ q: query.q })),
  upload: route
    .post("/files", { body: t.object({ name: t.string(), file: t.file({ types: ["text/plain"] }) }) })
    .handle(async ({ body }) => ({ name: body.name, size: body.file.size, text: await body.file.text() })),
  download: route.get("/files/*", { auth: "public" }).handle(({ params }) => new Response(`file ${(params as Record<string, string>)["*"]}`, { headers: { "content-type": "text/plain" } })),
  echoHeaders: route.post("/echo-headers", { auth: "public" }).handle(({ req }) => ({ idem: req.headers.get("idempotency-key"), csrf: req.headers.get("x-csrf-token") })),
  hook: route.post("/hooks/stripe", { auth: "public", webhook: { scheme: "stripe", secret: "whsec_test" } }).handle(() => ({ ok: true })),
  chat: route.ws("/chat", { message: t.object({ text: t.string() }) }).handle(() => undefined),
};
const v1 = { listThings: route.get("/things", { auth: "public" }).handle(() => ({ version: 1 })) };
const v2 = { listThings: route.get("/things", { auth: "public" }).handle(() => ({ version: 2 })) };

const app = createApp({
  name: "notes-api",
  version: "1.2.3",
  db: memory(),
  models: [Note],
  routes: [routes, apiVersion("v1", [v1]), apiVersion("v2", [v2])],
  auth: bearer((token) => (token === "good" ? USER : null)),
});

const source = generateClient(app, { command: "inferlo client --out client.ts" });
const file = path.join(dir, "client.ts");
writeFileSync(file, source);

describe("inferlo client", () => {
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("writes one method per HTTP route, without WebSocket routes and webhooks", () => {
    assert.match(source, /^\/\/ Typed client for notes-api 1\.2\.3, written by `inferlo client --out client\.ts`/);
    for (const name of ["listNotes", "createNote", "getNote", "deleteNote", "search", "upload", "download", "echoHeaders", "v1ListThings", "v2ListThings"]) {
      assert.match(source, new RegExp(`^  ${name}\\(input`, "m"), name);
    }
    assert.doesNotMatch(source, /hooks\/stripe|"\/chat"/);
    assert.doesNotMatch(source, /^import /m);
    // Request types as the route accepts them, response types as JSON sends them.
    assert.match(source, /body: \{\n {8}\/\*\* Shown in lists \*\/\n {8}title: string;\n {8}body\?: string;\n {8}pinned\?: boolean;\n {8}kind\?: "note" \| "todo";\n {8}dueAt\?: string \| Date \| null;/);
    assert.match(source, /createdAt: string;/);
    assert.match(source, /listNotes\(input\?: /);
    assert.match(source, /search\(input: /);
    assert.match(source, /@deprecated/);
    assert.match(source, /upload: \["POST", "\/files", true\]/);
  });

  test("the generated file typechecks under strict settings", { skip: Boolean(process.versions.bun || (globalThis as { Deno?: unknown }).Deno) }, () => {
    writeFileSync(
      path.join(dir, "use.ts"),
      `import { ApiError, createClient, type Routes } from "./client.ts";
const api = createClient({ baseUrl: "http://x", token: () => "good" });
export async function use() {
  const notes: Routes["listNotes"]["output"] = await api.listNotes({ query: { kind: "todo" } });
  const created = await api.createNote({ body: { title: "a", dueAt: new Date() } });
  const one = await api.getNote({ params: { id: created.id }, signal: AbortSignal.timeout(1000) });
  const title: string = one.title;
  // @ts-expect-error params are required
  await api.getNote();
  // @ts-expect-error kind is "note" or "todo"
  await api.createNote({ body: { title: "a", kind: "other" } });
  // @ts-expect-error q is required
  await api.search({ query: {} });
  try { await api.deleteNote({ params: { id: "x" } }); } catch (error) { if (error instanceof ApiError) return error.code; }
  return [notes.length, title];
}
`,
    );
    writeFileSync(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          verbatimModuleSyntax: true,
          erasableSyntaxOnly: true,
          lib: ["ES2022", "DOM"],
          types: [],
        },
        files: ["client.ts", "use.ts"],
      }),
    );
    const tsc = spawnSync(process.execPath, [path.join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", dir], { encoding: "utf8" });
    assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
  });

  test("calls reach the routes and return their answers", async () => {
    const { createClient, ApiError } = await import(pathToFileURL(file).href);
    const api = createClient({ baseUrl: "http://api.test/", token: () => "good", fetch: app.fetch });

    const list = await api.listNotes({ query: { kind: "todo", tag: ["a", "b"] } });
    assert.equal(list[0].title, "limit 10 kind todo tags a,b");
    assert.equal(list[0].createdAt, "1970-01-01T00:00:00.000Z");

    const due = new Date("2027-01-31T00:00:00.000Z");
    const created = await api.createNote({ body: { title: "Ship 1.0", dueAt: due } });
    assert.deepEqual([created.title, created.kind, created.pinned, created.dueAt], ["Ship 1.0", "note", false, due.toISOString()]);

    assert.equal((await api.getNote({ params: { id: USER.id } })).id, USER.id);
    assert.equal(await api.deleteNote({ params: { id: USER.id } }), undefined);
    assert.deepEqual(await api.search({ query: { q: "a b&c" } }), { q: "a b&c" });

    const uploaded = await api.upload({ body: { name: "hello", file: new File(["hi there"], "hello.txt", { type: "text/plain" }) } });
    assert.deepEqual(uploaded, { name: "hello", size: 8, text: "hi there" });

    const download = await api.download({ params: { "*": "a dir/b.txt" } });
    assert.ok(download instanceof Response);
    assert.equal(await download.text(), "file a dir/b.txt");

    assert.deepEqual(await api.v1ListThings(), { version: 1 });
    assert.deepEqual(await api.v2ListThings(), { version: 2 });
    assert.equal((await api.echoHeaders({ headers: { "Idempotency-Key": "k1" } })).idem, "k1");

    // Errors carry the Inferlo code, message and fix.
    const anonymous = createClient({ baseUrl: "http://api.test", fetch: app.fetch });
    await assert.rejects(anonymous.getNote({ params: { id: USER.id } }), (e: InstanceType<typeof ApiError>) => {
      assert.ok(e instanceof ApiError);
      assert.equal(e.status, 401);
      assert.equal(e.code, "IL3001");
      assert.ok(e.fix);
      return true;
    });
    await assert.rejects(api.createNote({ body: { title: "" } }), (e: InstanceType<typeof ApiError>) => e.status === 422 && e.code === "IL1001");
    await assert.rejects(api.getNote({ params: {} }), /GET \/notes\/:id needs params\.id/);
  });

  test("cookies: true sends the session's CSRF token on changes", async () => {
    const { createClient } = await import(pathToFileURL(file).href);
    const g = globalThis as { document?: { cookie: string } };
    const had = "document" in g;
    g.document = { cookie: "other=1; inferlo_session_csrf=tok%2Den" };
    try {
      const seen: Request[] = [];
      const api = createClient({ baseUrl: "http://api.test", cookies: true, fetch: (r: Request) => (seen.push(r), app.fetch(r)) });
      assert.equal((await api.echoHeaders()).csrf, "tok-en");
      await api.listNotes();
      assert.equal(seen[1]!.headers.get("x-csrf-token"), null);
      assert.equal(seen[0]!.credentials, "include");
    } finally {
      if (!had) delete g.document;
    }
  });

  test("two routes with one method name are refused with IL8013", () => {
    const clash = createApp({
      db: memory(),
      routes: [route.get("/a/:id", { auth: "public" }).handle(() => 1), { get_a_id: route.get("/b", { auth: "public" }).handle(() => 2) }],
    });
    assert.throws(() => generateClient(clash), /IL8013|client method name "getAId"/);
  });

  test("CLI: --out writes the file and --check finds it up to date or out of date", () => {
    const appFile = path.join(dir, "app.ts");
    writeFileSync(
      appFile,
      `import { createApp, memory, route, t } from ${JSON.stringify(pathToFileURL(path.join(repo, "src", "index.ts")).href)};
export const app = createApp({ name: "cli-app", db: memory(), routes: [{ hello: route.get("/hello", { auth: "public", query: t.object({ name: t.string().default("you") }) }).handle(({ query }) => ({ hi: query.name })) }] });
`,
    );
    const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(repo, "src", "cli", "main.ts"), ...args, "--entry", appFile, "--json"], { cwd: dir, encoding: "utf8" });
    const written = cli("client", "--out", "api.ts");
    assert.equal(written.status, 0, written.stderr + written.stdout);
    assert.deepEqual(JSON.parse(written.stdout), { ok: true, file: "api.ts", written: true, routes: 1 });
    assert.match(readFileSync(path.join(dir, "api.ts"), "utf8"), /hello\(input\?: Routes\["hello"\]\["input"\] & CallOptions\)/);
    const check = cli("client", "--out", "api.ts", "--check");
    assert.equal(check.status, 0, check.stderr + check.stdout);
    writeFileSync(path.join(dir, "api.ts"), "// stale\n");
    const stale = cli("client", "--out", "api.ts", "--check");
    assert.equal(stale.status, 1);
    assert.equal(JSON.parse(stale.stdout).error.code, "IL8012");
  });
});
