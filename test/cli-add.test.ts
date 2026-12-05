// inferlo add model, add route and add test: they write code in the project's layout that typechecks and whose
// tests pass, and refuse names that are taken.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, test } from "node:test";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = mkdtempSync(path.join(os.tmpdir(), "inferlo-add-"));
const dir = path.join(root, "app");
const exportsMap = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8")).exports as Record<string, { default: string }>;
const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(repo, "src", "cli", "main.ts"), ...args, "--json"], { cwd: dir, encoding: "utf8" });
const read = (file: string) => readFileSync(path.join(dir, file), "utf8");
const isNode = !process.versions.bun && !(globalThis as { Deno?: unknown }).Deno;

/** Points the project's @browserlessapi/inferlo imports at this repository's source. */
function pointAtRepo() {
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(path.join(d, f)).isDirectory() ? walk(path.join(d, f)) : f.endsWith(".ts") ? [path.join(d, f)] : []));
  for (const file of [...walk(path.join(dir, "src")), ...walk(path.join(dir, "test")), ...walk(path.join(dir, "evals"))]) {
    const text = readFileSync(file, "utf8").replace(/"@browserlessapi\/inferlo(\/[a-z-]+)?"/g, (_m, sub: string | undefined) => {
      const target = exportsMap[`.${sub ?? ""}`]!.default.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ".ts");
      return JSON.stringify(path.join(repo, target));
    });
    writeFileSync(file, text);
  }
}

describe("inferlo add", { skip: !isNode }, () => {
  after(() => (process.env.KEEP ? console.log(root) : rmSync(root, { recursive: true, force: true })));

  test("add model, add route and add test", () => {
    assert.equal(spawnSync(process.execPath, [path.join(repo, "src", "cli", "main.ts"), "new", "app", "--json"], { cwd: root, encoding: "utf8" }).status, 0);

    const model = cli("add", "model", "invoices");
    assert.equal(model.status, 0, model.stdout + model.stderr);
    assert.deepEqual(JSON.parse(model.stdout).changed, ["src/models.ts"]);
    assert.match(read("src/models.ts"), /export const Invoice = model\("invoices", \{/);
    assert.match(read("src/models.ts"), /export const models = \[User, ApiKey, Note, Invoice\]/);
    assert.equal(JSON.parse(cli("add", "model", "invoices").stdout).error.code, "IL8005");

    // A route in a new file is registered in src/app.ts; a second route goes into the same file.
    const first = cli("add", "route", "listInvoices", "GET", "/invoices");
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.deepEqual(JSON.parse(first.stdout).changed, ["src/routes/invoices.ts", "src/app.ts"]);
    assert.match(read("src/app.ts"), /import \* as invoices from "\.\/routes\/invoices\.ts";/);
    assert.match(read("src/app.ts"), /routes: \[notes, reviews, invoices\]/);
    const second = cli("add", "route", "payInvoice", "POST", "/invoices/:id/pay", "--summary", "Pay an invoice");
    assert.deepEqual(JSON.parse(second.stdout).changed, ["src/routes/invoices.ts"]);
    const routes = read("src/routes/invoices.ts");
    assert.match(routes, /export const listInvoices = route\n  \.get\("\/invoices", \{ query: t\.object\(\{ limit: t\.int\(\)\.min\(1\)\.max\(100\)\.default\(20\) \}\), summary: "List invoices" \}\)/);
    assert.match(routes, /\.post\("\/invoices\/:id\/pay", \{ params: t\.object\(\{ id: t\.uuid\(\) \}\), body: t\.object\(\{\}\), summary: "Pay an invoice" \}\)/);
    assert.match(routes, /throw httpError\(501, "payInvoice is not written yet\."\)/);
    assert.equal((routes.match(/^import /gm) ?? []).length, 1);
    // An existing file gets the imports it needs.
    cli("add", "route", "archiveNote", "PATCH", "/notes/:noteId/archive", "--file", "notes");
    assert.match(read("src/routes/notes.ts"), /^import \{ httpError, notFound, route, t \} from "@browserlessapi\/inferlo";$/m);
    assert.match(read("src/routes/notes.ts"), /params: t\.object\(\{ noteId: t\.uuid\(\) \}\), body: t\.object\(\{\}\), summary: "Archive note"/);
    assert.equal(JSON.parse(cli("add", "route", "archiveNote", "PATCH", "/notes/:id/x", "--file", "notes").stdout).error.code, "IL8005");
    assert.equal(JSON.parse(cli("add", "route", "bad", "FETCH", "/x").stdout).error.code, "IL8006");
    assert.equal(JSON.parse(cli("add", "route", "Bad-name", "GET", "/x").stdout).error.code, "IL8006");
    assert.equal(JSON.parse(cli("add", "widget", "x").stdout).error.code, "IL8006");

    // Routes with a role and with required body fields get those checks too.
    writeFileSync(
      path.join(dir, "src", "routes", "invoices.ts"),
      read("src/routes/invoices.ts") +
        `
export const voidInvoice = route.post("/invoices/:id/void", { auth: "admin", params: t.object({ id: t.uuid() }) }).handle(() => ({ ok: true }));
export const sendInvoice = route.post("/invoices/send", { body: t.object({ to: t.email(), note: t.string().optional() }) }).handle(() => ({ ok: true }));
export const invoiceStatus = route.get("/invoices/status", { auth: "public" }).handle(() => ({ ok: true }));
`,
    );
    pointAtRepo();
    assert.equal(JSON.parse(cli("add", "test", "notes").stdout).error.code, "IL8005", "test/notes.test.ts is there already");
    const tests = cli("add", "test", "invoices");
    assert.equal(tests.status, 0, tests.stdout + tests.stderr);
    assert.deepEqual(JSON.parse(tests.stdout).changed, ["test/invoices.test.ts"]);
    const source = read("test/invoices.test.ts");
    for (const name of ["listInvoices needs a signed-in user", "payInvoice needs a signed-in user", "voidInvoice needs the admin role", "sendInvoice refuses a body without its required fields", "invoiceStatus answers without signing in"]) {
      assert.ok(source.includes(`test("${name}"`), name);
    }
    assert.match(source, /app\.request\("\/invoices\/00000000-0000-4000-8000-000000000000\/pay", \{ method: "POST" \}\)/);
    // The generated tests pass against the generated routes.
    pointAtRepo();
    const run = spawnSync(process.execPath, ["--test", "test/invoices.test.ts"], { cwd: dir, encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT")) });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /# pass 7/);
    // And the project typechecks with the generated files.
    writeFileSync(path.join(dir, "tsconfig.check.json"), JSON.stringify({ extends: "./tsconfig.json", compilerOptions: { typeRoots: [path.join(repo, "node_modules", "@types")] } }));
    const tsc = spawnSync(process.execPath, [path.join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(dir, "tsconfig.check.json")], { encoding: "utf8" });
    assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
    assert.equal(JSON.parse(cli("add", "test", "missing").stdout).error.code, "IL8001");
  });
});
