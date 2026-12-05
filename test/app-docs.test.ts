// inferlo docs: llms.txt and the AGENTS.md app map section, written from describe(), stable for --check in CI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import { bearer, createApp, cron, event, job, memory, mockProvider, model, on, route, t } from "../src/index.ts";
import { APP_DOCS_END, APP_DOCS_START, appDocs, schemaText, withAppSection } from "../src/app-docs.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(path.join(os.tmpdir(), "inferlo-docs-"));

const User = model("users", { email: t.email().unique() });
const Note = model(
  "notes",
  {
    title: t.string().min(1).max(120).describe("Shown in lists"),
    kind: t.enum(["note", "todo"]).default("note"),
    ownerId: t.ref("users").index(),
    embedding: t.vector(3).optional(),
  },
  { tenant: true },
);

const routes = {
  listNotes: route.get("/notes", { auth: "public", summary: "List notes", query: t.object({ limit: t.int().max(50).default(10), kind: t.enum(["note", "todo"]).optional() }) }).handle(() => []),
  createNote: route.post("/notes", { body: Note.pick("title", "kind"), rateLimit: { max: 10, per: "minute" }, summary: "Create a note" }).handle(() => ({})),
  deleteNote: route.delete("/notes/:id", { auth: "admin", params: t.object({ id: t.uuid() }), deprecated: { sunset: "2027-06-01" } }).handle(() => undefined),
  upload: route.post("/files", { body: t.object({ file: t.file({ types: ["image/*"] }) }) }).handle(() => ({})),
};
const noteCreated = event("note.created", { payload: t.object({ noteId: t.uuid() }) });
const indexNote = job("index-note", { input: noteCreated.payload, summary: "Embed a note" }).handle(() => undefined);
const cleanup = job("cleanup", { input: t.object({}) }).handle(() => undefined);

const app = createApp({
  name: "notes-api",
  version: "1.2.3",
  description: "Notes with AI summaries.",
  db: memory(),
  models: [User, Note],
  routes: [routes],
  jobs: [{ indexNote, cleanup, nightly: cron("0 3 * * *", cleanup), onCreated: on(noteCreated, indexNote) }],
  auth: bearer(() => null),
  ai: { providers: { mock: mockProvider({ respond: () => "ok" }) }, models: { fast: ["mock:small", "mock:large"] } },
});

describe("inferlo docs", () => {
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("schemaText reads JSON Schemas as compact types", () => {
    assert.equal(schemaText(t.object({ a: t.string(), b: t.int().optional(), c: t.array(t.uuid()), d: t.date().nullable(), e: t.enum(["x", "y"]) }).toJSONSchema()), '{ a: string, b?: integer, c: uuid[], d: date | null, e: "x" | "y" }');
    assert.equal(schemaText(t.object({}).toJSONSchema()), "{}");
    assert.equal(schemaText(t.vector(4).toJSONSchema()), "vector(4)");
    assert.equal(schemaText(undefined), "unknown");
  });

  test("llms.txt lists models, routes, jobs, events and AI aliases", () => {
    const text = appDocs(app.describe(), { format: "llms" });
    assert.match(text, /^# notes-api\n\n> Notes with AI summaries\.\n/);
    assert.match(text, /## Models\n\n- `users` \(`db\.users`\)\n[\s\S]*\n- `notes` \(`db\.notes`; tenant-scoped/);
    assert.match(text, /  - title: string, required\. Shown in lists/);
    assert.match(text, /  - kind: "note" \| "todo", default "note"/);
    assert.match(text, /  - ownerId: uuid, required, indexed, references users/);
    assert.match(text, /  - embedding: vector\(3\)/);
    assert.match(text, /- `GET \/notes` listNotes \(auth: public\): List notes\n  - query: `\{ limit\?: integer, kind\?: "note" \| "todo" \}`/);
    assert.match(text, /- `POST \/notes` createNote \(auth: user, rate limit: 10 per minute by user\): Create a note\n  - body: `\{ title: string, kind\?: "note" \| "todo" \}`/);
    assert.match(text, /- `DELETE \/notes\/:id` deleteNote \(auth: admin, deprecated, sunset 2027-06-01\)\n  - params: `\{ id: uuid \}`/);
    assert.match(text, /- `POST \/files` upload \(auth: user\)\n  - body \(multipart\/form-data\): `\{ file: file \(image\/\*\) \}`/);
    assert.match(text, /- `index-note`: Embed a note \(retries 3\)\. Input: `\{ noteId: uuid \}`/);
    assert.match(text, /- cron `0 3 \* \* \*` \(UTC\) runs `cleanup`/);
    assert.match(text, /- `note\.created`\. Payload: `\{ noteId: uuid \}`\. Jobs: index-note/);
    assert.match(text, /- `fast`: `mock:small`, then `mock:large`/);
    assert.match(text, /- OpenAPI: `\/openapi\.json`/);
    assert.doesNotMatch(text, /0\.\d+\.\d+|inferlo:app-map/, "no Inferlo version and no markers in llms.txt");
    assert.equal(text, appDocs(app.describe(), { format: "llms" }), "the same app gives the same text");
  });

  test("the AGENTS.md section sits between markers and replaces only its own part", () => {
    const section = appDocs(app.describe(), { format: "section" });
    assert.ok(section.startsWith(`${APP_DOCS_START}\n\n## App map\n`));
    assert.ok(section.endsWith(`${APP_DOCS_END}\n`));
    assert.match(section, /### Routes/);
    assert.equal(withAppSection(undefined, section), section);
    const added = withAppSection("# AGENTS.md\n\nRules.\n", section)!;
    assert.equal(added, `# AGENTS.md\n\nRules.\n\n${section}`);
    const edited = added.replace("Rules.", "Rules, edited.") + "\n## After\n";
    const replaced = withAppSection(edited.replace("### Routes", "### Old"), section)!;
    assert.equal(replaced, edited);
    assert.equal(withAppSection(`${APP_DOCS_END}\n${APP_DOCS_START}\n`, section), undefined);
    assert.equal(withAppSection(`${APP_DOCS_START}\n`, section), undefined);
  });

  test("the CLI writes the files and --check fails when they are out of date", () => {
    const appFile = path.join(dir, "app.ts");
    writeFileSync(
      appFile,
      `import { createApp, memory, route, t } from ${JSON.stringify(pathToFileURL(path.join(repo, "src", "index.ts")).href)};\n` +
        `export const app = createApp({ name: "docs-app", db: memory(), routes: [{ ping: route.get("/ping", { auth: "public", query: t.object({ q: t.string() }) }).handle(() => ({})) }] });\n`,
    );
    const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(repo, "src", "cli", "main.ts"), "docs", ...args, "--entry", appFile, "--json"], { cwd: dir, encoding: "utf8" });

    const missing = cli();
    assert.equal(missing.status, 1);
    assert.match(missing.stdout, /IL8015/);
    assert.match(cli("--out", "docs.json").stdout, /IL8015/);

    const first = cli("--out", "llms.txt");
    assert.equal(first.status, 0, first.stderr + first.stdout);
    assert.deepEqual(JSON.parse(first.stdout), { ok: true, file: "llms.txt", routes: 1, models: 0, written: true });
    assert.match(readFileSync(path.join(dir, "llms.txt"), "utf8"), /^# docs-app\n[\s\S]*`GET \/ping` ping \(auth: public\)\n  - query: `\{ q: string \}`/);
    assert.equal(JSON.parse(cli("--out", "llms.txt").stdout).written, false);
    assert.equal(cli("--out", "llms.txt", "--check").status, 0);

    writeFileSync(path.join(dir, "AGENTS.md"), "# AGENTS.md\n\nHand-written rules.\n");
    assert.equal(cli("--out", "AGENTS.md", "--check").status, 1);
    assert.equal(cli("--out", "AGENTS.md").status, 0);
    const agents = readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    assert.ok(agents.startsWith("# AGENTS.md\n\nHand-written rules.\n\n<!-- inferlo:app-map start"));
    assert.equal(cli("--out", "AGENTS.md", "--check").status, 0);

    writeFileSync(path.join(dir, "llms.txt"), "stale\n");
    const stale = cli("--out", "llms.txt", "--check");
    assert.equal(stale.status, 1);
    assert.match(stale.stdout, /IL8016/);
    assert.equal(readFileSync(path.join(dir, "llms.txt"), "utf8"), "stale\n", "--check changes nothing");

    writeFileSync(path.join(dir, "AGENTS.md"), `${APP_DOCS_START}\n`);
    assert.match(cli("--out", "AGENTS.md").stdout, /IL8015/);
  });
});
