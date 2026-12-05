#!/usr/bin/env node
/**
 * inferlo CLI. Every command supports --json for machine-readable output, so AI coding agents
 * can drive it directly.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { InferloError } from "../errors.ts";
import { INFERLO_VERSION } from "../describe.ts";
import { applyMigrations, planMigration } from "../db/migrate.ts";
import { parsePromptFile, promptsModule } from "../prompt.ts";
import { clientRoutes, generateClient } from "../client-codegen.ts";
import { appDocs, withAppSection } from "../app-docs.ts";
import { DEV_TOOLS, runDevMcp } from "./dev-mcp.ts";
import { isEvalSuite, runEvals, type EvalSuite } from "../evals.ts";

const HELP = `inferlo ${INFERLO_VERSION}

Usage: inferlo <command> [options]

Commands:
  new <dir> [--db postgres|mysql|sqlite]   Create a new Inferlo project (default PostgreSQL)
  dev                      Run the server and restart on changes (src/server.ts)
  dev --mcp                Also answer MCP requests on stdin for coding agents: describe, check, db_schema,
                           logs (the server's output) and run_tests
  worker                   Run background jobs from the database queue until SIGTERM or Ctrl+C
  describe                 Print the app map: routes, models, auth, AI
  check                    Typecheck, load the app and run tests
  test [--evals]           Run the project's tests (npm test); with --evals, run evals/*.eval.ts against the app's
                           AI models and report pass rate, tokens and cost (exit code 1 below a suite's threshold;
                           --model <alias> runs every suite on another model, --suite <name> runs one suite)
  db push [--dry-run]      Create missing tables, columns and indexes
  db migrate [name]        Write migrations/NNNN_name.sql for model changes (--dry-run to preview,
                           --allow-drop to include drops of tables, columns and indexes,
                           --allow-change to include type, default, required, enum value and reference changes,
                           --rename old=new for each renamed table or column, e.g. --rename notes.color=notes.colour)
  db migrate --apply       Run pending migration files
  openapi [--out file]     Print or write the OpenAPI document
  client [--out file]      Print or write a typed fetch client for the app's routes (one TypeScript file, no imports;
                           --check fails when the file is out of date, for CI)
  docs --out <file>        Write the app map for AI tools from describe(): llms.txt (a .txt file) or the app map
                           section of AGENTS.md (a .md file, between its markers); --check fails when out of date
  add resource <name>      Generate a model plus list/get/create/update/delete routes
  add model <name>         Add a model to src/models.ts (plural table name, e.g. invoices)
  add route <name> <METHOD> <path> [--file <file>] [--summary <text>]
                           Add a route to src/routes/<file>.ts (default: the path's first part), registered in src/app.ts
  add test <file>          Write test/<file>.test.ts with auth and validation checks for src/routes/<file>.ts
  prompts [--check]        Write src/prompts/index.ts from the prompt files src/prompts/*.md
                           (--check fails when it is out of date, for CI)
  version                  Print the Inferlo version

Options:
  --json                   Machine-readable output (for AI agents and scripts)
  --entry <file>           App module (default: package.json "inferlo.entry" or src/app.ts)
`;

interface Args {
  _: string[];
  flags: Record<string, string | boolean>;
  /** Every --rename old=new, in order (the flag can be given more than once). */
  renames: string[];
}

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {}, renames: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--rename" || a.startsWith("--rename=")) {
      const value = a === "--rename" ? argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "" : a.slice("--rename=".length);
      out.renames.push(value);
    } else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) out.flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1]!.startsWith("--") && ["entry", "out", "db", "model", "suite", "file", "summary"].includes(k)) out.flags[k] = argv[++i]!;
      else out.flags[k] = true;
    } else out._.push(a);
  }
  return out;
}

const cwd = process.cwd();

async function readPackage(dir = cwd): Promise<Record<string, any> | undefined> {
  try {
    return JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
}

async function entryFile(args: Args): Promise<string> {
  const pkg = await readPackage();
  const file = (args.flags.entry as string) || pkg?.inferlo?.entry || pkg?.kairo?.entry || "src/app.ts";
  return path.resolve(cwd, file);
}

async function loadApp(args: Args): Promise<any> {
  const file = await entryFile(args);
  if (!existsSync(file)) {
    throw new InferloError("IL8001", `App entry ${path.relative(cwd, file)} not found.`, {
      fix: 'Create src/app.ts exporting `app`, pass --entry <file>, or set "inferlo": { "entry": "..." } in package.json.',
    });
  }
  const mod = await import(pathToFileURL(file).href);
  const app = mod.app ?? mod.default;
  if (!app || typeof app.describe !== "function") {
    throw new InferloError("IL8002", `${path.relative(cwd, file)} does not export an Inferlo app.`, { fix: "Add: export const app = createApp({ ... })" });
  }
  return app;
}

function print(data: unknown, json: boolean, text?: () => string) {
  if (json || !text) console.log(JSON.stringify(data, null, 2));
  else console.log(text());
}

function run(cmd: string, argv: string[], options: { capture?: boolean } = {}): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd, stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit", shell: process.platform === "win32" });
    let output = "";
    child.stdout?.on("data", (d) => (output += d));
    child.stderr?.on("data", (d) => (output += d));
    child.on("error", (e) => resolve({ code: 127, output: String(e) }));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

// ---------------------------------------------------------------------------------------------

async function cmdDescribe(args: Args) {
  const app = await loadApp(args);
  const d = app.describe();
  print(d, Boolean(args.flags.json), () => {
    const lines = [`${d.name} ${d.version}  (inferlo ${d.inferlo}, db: ${d.database}, auth: ${d.auth ? "on" : "off"})`];
    if (d.modules?.length) {
      lines.push("", "Modules");
      for (const m of d.modules) {
        lines.push(`  ${m.name}${m.imports.length ? `  imports: ${m.imports.join(", ")}` : ""}${m.description ? `  ${m.description}` : ""}`);
        const parts = [
          m.models.length ? `models: ${m.models.join(", ")}` : "",
          m.routes.length ? `routes: ${m.routes.length}` : "",
          m.jobs.length ? `jobs: ${m.jobs.join(", ")}` : "",
          m.provides.length ? `provides: ${m.provides.join(", ")}` : "",
        ].filter(Boolean);
        if (parts.length) lines.push(`    ${parts.join("; ")}`);
      }
    }
    lines.push("", "Models");
    for (const m of d.models) {
      lines.push(`  ${m.name}${m.module ? `  [${m.module}]` : ""}${m.tenant ? "  (tenant-scoped)" : ""}`);
      for (const [k, f] of Object.entries<any>(m.fields)) {
        const extra = [f.required ? "required" : "", f.unique ? "unique" : "", f.references ? `-> ${f.references}` : "", f.values ? f.values.join("|") : ""].filter(Boolean).join(", ");
        lines.push(`    ${k.padEnd(16)} ${f.type}${extra ? `  (${extra})` : ""}`);
      }
    }
    lines.push("", "Routes");
    for (const r of d.routes) lines.push(`  ${(r.websocket ? "WS" : r.method).padEnd(6)} ${r.path.padEnd(28)} auth=${r.auth}${r.permission ? `  permission=${r.permission}` : ""}${r.cache ? `  cache=${r.cache.ttlMs}ms/${r.cache.by}` : ""}${r.tool ? `  tool=${r.tool}` : ""}${r.graphql ? `  graphql=${Object.keys(r.graphql.query).length + Object.keys(r.graphql.mutation).length} fields` : ""}${r.graphqlFields ? `  graphql=${r.graphqlFields.join(",")}` : ""}${r.deprecated ? `  deprecated${r.deprecated !== true && r.deprecated.sunset ? ` (sunset ${r.deprecated.sunset})` : ""}` : ""}${r.name ? `  (${r.name})` : ""}${r.module ? `  [${r.module}]` : ""}`);
    if (d.jobs?.length) {
      lines.push("", `Jobs (queue: ${d.jobQueue})`);
      for (const j of d.jobs) lines.push(`  ${j.name.padEnd(28)} retries=${j.retries}${j.summary ? `  ${j.summary}` : ""}`);
      for (const c of d.crons ?? []) lines.push(`  cron ${c.schedule.padEnd(23)} ${c.job}`);
    }
    lines.push("", `AI: ${d.ai.configured ? Object.entries<string[]>(d.ai.aliases).map(([a, ids]) => `${a} = ${ids.join(" > ")}`).join("; ") || "configured" : "not configured"}`);
    if (d.endpoints.openapi) lines.push(`OpenAPI: ${d.endpoints.openapi}${d.versions?.some((v: { name: string; openapi: string | false }) => v.openapi) ? ` (per version: ${d.versions.map((v: { name: string; openapi: string | false }) => v.openapi).filter(Boolean).join(", ")})` : ""}`);
    if (d.permissions?.length) lines.push(`Permissions: ${d.permissions.map((p: { name: string; roles?: string[] }) => (p.roles ? `${p.name} (${p.roles.join(", ")})` : p.name)).join(", ")}`);
    if (d.versions?.length) lines.push(`API versions: ${d.versions.map((v: { name: string; openapi: string | false }) => v.name).join(", ")}`);
    if (d.cache) lines.push(`Cache: ${d.cache}`);
    if (d.endpoints.mcp) lines.push(`MCP: ${d.endpoints.mcp}`);
    if (d.endpoints.health) lines.push(`Health: ${d.endpoints.health} (liveness), ${d.endpoints.ready} (readiness)`);
    if (d.endpoints.metrics) lines.push(`Metrics: ${d.endpoints.metrics} (Prometheus)`);
    if (d.logging) lines.push(`Logging: ${d.logging.format}${d.logging.requests ? ", every request logged" : ""}`);
    return lines.join("\n");
  });
}

async function cmdOpenapi(args: Args) {
  const app = await loadApp(args);
  const doc = JSON.stringify(app.openapi(), null, 2);
  if (typeof args.flags.out === "string") {
    await writeFile(path.resolve(cwd, args.flags.out), doc + "\n");
    print({ ok: true, file: args.flags.out }, Boolean(args.flags.json), () => `Wrote ${args.flags.out}`);
  } else console.log(doc);
}

async function cmdClient(args: Args) {
  const app = await loadApp(args);
  const out = typeof args.flags.out === "string" ? args.flags.out : undefined;
  const source = generateClient(app, { command: out ? `inferlo client --out ${out}` : "inferlo client" });
  const routes = clientRoutes(app).length;
  if (!out) {
    if (args.flags.check) throw new InferloError("IL8012", "inferlo client --check needs the file to compare.", { fix: "Pass the client file: inferlo client --out src/client.ts --check" });
    return void process.stdout.write(source);
  }
  const target = path.resolve(cwd, out);
  const current = existsSync(target) ? await readFile(target, "utf8") : undefined;
  if (args.flags.check) {
    if (current !== source) throw new InferloError("IL8012", `${out} is out of date with the app's routes.`, { fix: `Run inferlo client --out ${out} and commit ${out}.` });
    return print({ ok: true, file: out, written: false, routes }, Boolean(args.flags.json), () => `${out} is up to date (${routes} routes).`);
  }
  if (current !== source) await writeFile(target, source);
  print({ ok: true, file: out, written: current !== source, routes }, Boolean(args.flags.json), () => `Wrote ${out} (${routes} routes).`);
}

async function cmdDocs(args: Args) {
  const out = typeof args.flags.out === "string" ? args.flags.out : undefined;
  if (!out) {
    throw new InferloError("IL8015", "inferlo docs needs the file to write.", { fix: "Pass the file: inferlo docs --out llms.txt (the whole file) or inferlo docs --out AGENTS.md (its app map section)." });
  }
  const ext = path.extname(out).toLowerCase();
  if (ext !== ".txt" && ext !== ".md") {
    throw new InferloError("IL8015", `inferlo docs cannot write ${out}: the file must end in .txt or .md.`, { fix: "Use inferlo docs --out llms.txt for an llms.txt file, or inferlo docs --out AGENTS.md for the app map section of a Markdown file." });
  }
  const app = await loadApp(args);
  const d = app.describe();
  const target = path.resolve(cwd, out);
  const current = existsSync(target) ? await readFile(target, "utf8") : undefined;
  const content = ext === ".txt" ? appDocs(d, { format: "llms" }) : withAppSection(current, appDocs(d, { format: "section" }));
  if (content === undefined) {
    throw new InferloError("IL8015", `${out} has a broken app map section: the start and end markers must each appear once, start first.`, { fix: `Delete the lines from "<!-- inferlo:app-map start" to "<!-- inferlo:app-map end -->" in ${out} and run inferlo docs --out ${out} again.` });
  }
  const summary = { file: out, routes: d.routes.length, models: d.models.length };
  if (args.flags.check) {
    if (current !== content) throw new InferloError("IL8016", `${out} is out of date with the app.`, { fix: `Run inferlo docs --out ${out} and commit ${out}.` });
    return print({ ok: true, ...summary, written: false }, Boolean(args.flags.json), () => `${out} is up to date (${summary.models} models, ${summary.routes} routes).`);
  }
  if (current !== content) await writeFile(target, content);
  print({ ok: true, ...summary, written: current !== content }, Boolean(args.flags.json), () => (current !== content ? `Wrote ${out} (${summary.models} models, ${summary.routes} routes).` : `${out} is up to date.`));
}

async function cmdDb(args: Args) {
  if (args._[1] === "migrate") return cmdMigrate(args);
  if (args._[1] !== "push") throw new InferloError("IL8003", `Unknown db command "${args._[1] ?? ""}".`, { fix: "Use: inferlo db push [--dry-run] or inferlo db migrate [name] [--dry-run | --apply]" });
  const app = await loadApp(args);
  const dryRun = Boolean(args.flags["dry-run"]);
  const statements: string[] = await app.db.$sync({ dryRun });
  await app.db.$close();
  print({ ok: true, dryRun, statements }, Boolean(args.flags.json), () =>
    statements.length ? `${dryRun ? "Would run" : "Ran"}:\n\n${statements.join(";\n\n")};` : "Database is up to date.",
  );
}

const MIGRATIONS_DIR = "migrations";

async function migrationFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => /^\d{4}_[A-Za-z0-9_-]+\.sql$/.test(f)).sort();
}

async function cmdMigrate(args: Args) {
  const json = Boolean(args.flags.json);
  const dir = path.join(cwd, MIGRATIONS_DIR);
  const app = await loadApp(args);
  try {
    const dialect = app.db.$adapter.dialect;
    if (args.flags.apply) {
      const files = await migrationFiles(dir);
      const migrations = await Promise.all(files.map(async (f) => ({ name: f.slice(0, -4), sql: await readFile(path.join(dir, f), "utf8") })));
      let edited: string[] = [];
      const applied = await applyMigrations(app.db, migrations, { onEdited: (names) => (edited = names) });
      if (edited.length && !json) {
        const files = edited.map((name) => `${MIGRATIONS_DIR}/${name}.sql`).join(", ");
        console.error(
          `Warning IL4018: ${files} ${edited.length > 1 ? "were" : "was"} edited after being applied, so the change was not run. Restore the applied SQL (git checkout) and put the change in a new migration: inferlo db migrate <name>`,
        );
      }
      print({ ok: true, applied, edited }, json, () => (applied.length ? `Applied:\n${applied.map((a) => `  ${a}`).join("\n")}` : "No pending migrations."));
      return;
    }
    const snapshotFile = path.join(dir, "snapshot.json");
    let previous: unknown;
    if (existsSync(snapshotFile)) {
      try {
        previous = JSON.parse(await readFile(snapshotFile, "utf8"));
      } catch {
        previous = null;
      }
    }
    const renames: Record<string, string> = {};
    for (const rename of args.renames) {
      const at = rename.indexOf("=");
      if (at < 1 || at === rename.length - 1) {
        throw new InferloError("IL4032", `Invalid rename: --rename needs old=new, got ${JSON.stringify(rename)}.`, {
          fix: "Write --rename notes.color=notes.colour for a column, or --rename notes=memos for a table.",
          expose: true,
        });
      }
      renames[rename.slice(0, at)] = rename.slice(at + 1);
    }
    const plan = planMigration(app.models, previous as never, { allowDrop: Boolean(args.flags["allow-drop"]), allowChange: Boolean(args.flags["allow-change"]), renames, dialect: dialect === "mysql" || dialect === "sqlite" ? dialect : "postgres" });
    const dryRun = Boolean(args.flags["dry-run"]);
    const dropNote =
      (plan.renames.length ? `\n\nThis migration renames: ${plan.renames.join(", ")}.` : "") +
      (plan.drops.length ? `\n\nThis migration deletes data: ${plan.drops.join(", ")}.` : "") +
      (plan.changes.length ? `\n\nThis migration changes columns: ${plan.changes.join(", ")}.` : "");
    if (!plan.statements.length || dryRun) {
      print({ ok: true, dryRun, file: null, statements: plan.statements, drops: plan.drops, changes: plan.changes, renames: plan.renames }, json, () =>
        plan.statements.length ? `Would write:\n\n${plan.statements.join(";\n\n")};${dropNote}` : "No model changes since the last migration.",
      );
      return;
    }
    const files = await migrationFiles(dir);
    const last = files.length ? Number(files[files.length - 1]!.slice(0, 4)) : 0;
    const slug = String(args._[2] ?? "migration").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "migration";
    const file = `${MIGRATIONS_DIR}/${String(last + 1).padStart(4, "0")}_${slug}.sql`;
    await mkdir(dir, { recursive: true });
    const warning =
      (plan.renames.length ? `-- This migration renames: ${plan.renames.join(", ")}. Deploy the code that uses the new names together with it.\n` : "") +
      (plan.drops.length ? `-- WARNING: this migration deletes data (${plan.drops.join(", ")}). Back up first.\n` : "") +
      (plan.changes.length ? `-- This migration changes columns: ${plan.changes.join(", ")}. Changing a type fails (IL4022) if a value does not convert; making a column required fails (IL4020) if rows still have NULL in it; removing an enum value fails (IL4021) if rows still use it; pointing a reference at another table fails (IL4031) if rows hold ids it does not have.\n` : "");
    await writeFile(path.join(cwd, file), `-- Generated by inferlo db migrate. Review before applying with: inferlo db migrate --apply\n${warning}\n${plan.statements.join(";\n\n")};\n`);
    await writeFile(snapshotFile, JSON.stringify(plan.snapshot, null, 2) + "\n");
    print({ ok: true, dryRun: false, file, statements: plan.statements, drops: plan.drops, changes: plan.changes, renames: plan.renames }, json, () => `Wrote ${file}${dropNote}\nReview it, then run: inferlo db migrate --apply`);
  } finally {
    await app.db.$close();
  }
}

interface Step {
  name: string;
  ok: boolean;
  skipped?: boolean;
  durationMs: number;
  errors: { file?: string; line?: number; code?: string; message: string; fix?: string }[];
  output?: string;
}

async function cmdCheck(args: Args) {
  const json = Boolean(args.flags.json);
  const steps: Step[] = [];
  const timed = async (name: string, fn: (step: Step) => Promise<void>) => {
    const step: Step = { name, ok: true, durationMs: 0, errors: [] };
    const start = Date.now();
    try {
      await fn(step);
    } catch (error) {
      step.ok = false;
      const e = error as InferloError;
      step.errors.push({ code: e.code, message: e.message ?? String(error), fix: e.fix });
    }
    step.durationMs = Date.now() - start;
    steps.push(step);
    if (!json) console.log(`${step.skipped ? "skip" : step.ok ? "ok  " : "FAIL"}  ${name} (${step.durationMs} ms)`);
  };

  await timed("typecheck", async (step) => {
    const tsc = path.join(cwd, "node_modules", ".bin", "tsc");
    if (!existsSync(path.join(cwd, "tsconfig.json")) || !existsSync(tsc)) {
      step.skipped = true;
      return;
    }
    const { code, output } = await run(tsc, ["--noEmit", "--pretty", "false"], { capture: true });
    if (code !== 0) {
      step.ok = false;
      for (const line of output.split("\n")) {
        const m = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line.trim());
        if (m) step.errors.push({ file: m[1], line: Number(m[2]), code: m[3], message: m[4]! });
      }
      if (!step.errors.length) step.errors.push({ message: output.trim().slice(0, 4000) });
    }
  });

  await timed("load", async () => {
    await loadApp(args);
  });

  await timed("test", async (step) => {
    const pkg = await readPackage();
    if (!pkg?.scripts?.test) {
      step.skipped = true;
      return;
    }
    const { code, output } = await run("npm", ["test", "--silent"], { capture: true });
    if (code !== 0) {
      step.ok = false;
      step.output = output.slice(-6000);
      step.errors.push({ message: "Tests failed. See output." });
    }
  });

  const ok = steps.every((s) => s.ok);
  if (json) console.log(JSON.stringify({ ok, steps }, null, 2));
  else {
    for (const s of steps.filter((s) => !s.ok)) {
      console.log(`\n${s.name}:`);
      for (const e of s.errors) console.log(`  ${e.file ? `${e.file}:${e.line}  ` : ""}${e.code ? e.code + "  " : ""}${e.message}${e.fix ? `\n  Fix: ${e.fix}` : ""}`);
      if (s.output) console.log(s.output);
    }
    console.log(ok ? "\nAll checks passed." : "\nChecks failed.");
  }
  process.exitCode = ok ? 0 : 1;
}

async function cmdTest(args: Args) {
  if (!args.flags.evals) {
    const { code } = await run("npm", ["test"]);
    process.exitCode = code;
    return;
  }
  const json = Boolean(args.flags.json);
  // Like inferlo worker: provider keys usually come from .env. Variables already set win.
  const envFile = path.join(cwd, ".env");
  const loadEnvFile = (process as { loadEnvFile?: (file: string) => void }).loadEnvFile;
  if (existsSync(envFile) && typeof loadEnvFile === "function") loadEnvFile(envFile);
  const dir = path.join(cwd, "evals");
  const files = existsSync(dir) ? (await readdir(dir)).filter((f) => /\.eval\.(ts|mts|js|mjs)$/.test(f)).sort() : [];
  if (!files.length) {
    throw new InferloError("IL8011", "No eval files: inferlo test --evals runs evals/*.eval.ts, and there are none.", {
      fix: 'Create evals/summarize.eval.ts with export default evalSuite("summarize", { model: "fast", cases: [{ prompt: "...", expect: { contains: "..." } }] }).',
    });
  }
  const suites: EvalSuite[] = [];
  for (const file of files) {
    const mod = (await import(pathToFileURL(path.join(dir, file)).href)) as Record<string, unknown>;
    const found = Object.values(mod).filter(isEvalSuite);
    if (!found.length) {
      throw new InferloError("IL8011", `evals/${file} exports no eval suite.`, { fix: 'Export one: export default evalSuite("name", { cases: [...] }).' });
    }
    for (const suite of found) if (!suites.includes(suite)) suites.push(suite);
  }
  if (typeof args.flags.model === "string" && !args.flags.model) throw new InferloError("IL8011", "--model needs an alias or provider:model.", { fix: "Run inferlo test --evals --model smart." });
  let selected = suites;
  if (args.flags.suite !== undefined) {
    const wanted = typeof args.flags.suite === "string" ? args.flags.suite : "";
    selected = suites.filter((s) => s.name === wanted);
    if (!wanted || !selected.length) {
      throw new InferloError("IL8011", wanted ? `No eval suite is named "${wanted}".` : "--suite needs a suite name.", {
        fix: `Run inferlo test --evals --suite <name> with one of: ${suites.map((s) => s.name).join(", ")}.`,
      });
    }
  }
  const app = await loadApp(args);
  try {
    const report = await runEvals(app, selected, {
      ...(typeof args.flags.model === "string" ? { model: args.flags.model } : {}),
      onCase: json ? undefined : (suite, c) => console.log(`${c.passed ? "pass" : "FAIL"}  ${suite} ${c.name}${c.failures.length ? `: ${c.failures.join("; ")}` : ""}`),
    });
    const percent = (n: number) => `${Math.round(n * 1000) / 10}%`;
    const usage = (u: { inputTokens: number; outputTokens: number; cost: number }) => `${u.inputTokens} input + ${u.outputTokens} output tokens, $${u.cost.toFixed(4)}`;
    print(report, json, () =>
      [
        "",
        ...report.suites.map((s) => `${s.ok ? "ok  " : "FAIL"}  ${s.name} (${s.model}): ${s.passed}/${s.total} passed (${percent(s.rate)}, threshold ${percent(s.threshold)}), ${usage(s.usage)}`),
        "",
        `${report.passed}/${report.total} cases passed (${percent(report.rate)}), ${usage(report.usage)}.`,
        report.ok ? "All eval suites reached their threshold." : "Eval suites below their threshold: " + report.suites.filter((s) => !s.ok).map((s) => s.name).join(", ") + ".",
      ].join("\n"),
    );
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    await app.db?.$close?.();
  }
}

async function cmdDev(args: Args) {
  const pkg = await readPackage();
  const server = path.resolve(cwd, (args.flags.entry as string) || pkg?.inferlo?.server || pkg?.kairo?.server || "src/server.ts");
  if (!existsSync(server)) throw new InferloError("IL8001", `Server file ${path.relative(cwd, server)} not found.`, { fix: "Create src/server.ts that calls app.listen()." });
  const isBun = Boolean((globalThis as { Bun?: unknown }).Bun);
  const cmd = isBun ? "bun" : process.execPath;
  const argv = isBun ? ["--watch", server] : ["--watch", "--env-file-if-exists=.env", server];
  if (args.flags.mcp) {
    // stdout carries MCP messages: the server's output goes to the logs tool. .env is read like the dev server reads it.
    const envFile = path.join(cwd, ".env");
    const loadEnvFile = (process as { loadEnvFile?: (file: string) => void }).loadEnvFile;
    if (existsSync(envFile) && typeof loadEnvFile === "function") loadEnvFile(envFile);
    console.error(`inferlo dev --mcp: running ${path.relative(cwd, server)} and answering MCP requests on stdin (tools: ${DEV_TOOLS.map((t) => t.name).join(", ")}).`);
    return runDevMcp({
      cwd,
      cli: fileURLToPath(import.meta.url),
      execPath: process.execPath,
      server: { cmd, argv },
      version: INFERLO_VERSION,
    });
  }
  const { code } = await run(cmd, argv);
  process.exitCode = code;
}

async function cmdWorker(args: Args) {
  const json = Boolean(args.flags.json);
  // Like inferlo dev: read .env before the app reads its environment. Variables already set win.
  const envFile = path.join(cwd, ".env");
  const loadEnvFile = (process as { loadEnvFile?: (file: string) => void }).loadEnvFile;
  if (existsSync(envFile) && typeof loadEnvFile === "function") loadEnvFile(envFile);
  const app = await loadApp(args);
  const names: string[] = app.jobs.list.map((j: { name: string }) => j.name);
  if (!names.length) {
    throw new InferloError("IL8007", "The app has no background jobs, so there is nothing for inferlo worker to run.", {
      fix: 'Define jobs with job("name", { input }).handle(fn) in src/jobs.ts and register them: createApp({ jobs: [jobs] }).',
    });
  }
  if (app.jobs.queue !== "database" && app.jobs.queue !== "redis") {
    throw new InferloError("IL8008", `inferlo worker needs a shared job queue (database or Redis), but the app keeps jobs in ${app.jobs.queue}, where a separate process cannot see them.`, {
      fix: 'Use createApp({ jobQueue: { store: "database" }, db: postgres({ url }) }) or createApp({ redis, jobQueue: { store: "redis" } }), or run jobs in the server process with app.jobs.start().',
    });
  }
  const say = (event: string, text: string) => console.log(json ? JSON.stringify({ ok: true, event, jobs: names, queue: app.jobs.queue }) : text);
  // Listen for signals before announcing the start, so a signal right after "started" is never missed.
  const stopSignal = new Promise<string>((resolve) => {
    let received = false;
    const onSignal = (name: string) => {
      // A second signal while waiting for the running job stops at once.
      if (received) process.exit(1);
      received = true;
      resolve(name);
    };
    process.on("SIGTERM", onSignal);
    process.on("SIGINT", onSignal);
  });
  const worker = app.jobs.start();
  say("started", `inferlo worker: running ${names.length} job(s) (${names.join(", ")}) from the database queue. Stop with Ctrl+C or SIGTERM.`);
  const signal = await stopSignal;
  if (!json) console.log(`inferlo worker: ${signal} received, waiting for the running job to finish.`);
  await worker.stop();
  await app.db.$close?.();
  say("stopped", "inferlo worker: stopped.");
  process.exitCode = 0;
}

// --- generators --------------------------------------------------------------------------

const templatesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "templates");

async function copyTemplate(from: string, to: string, vars: Record<string, string>, created: string[]) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const name = entry.name.replace(/^_/, ".").replace(/\.tpl$/, "");
    const dest = path.join(to, name);
    if (entry.isDirectory()) await copyTemplate(src, dest, vars, created);
    else {
      let text = await readFile(src, "utf8");
      for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{{${k}}}`, v);
      await writeFile(dest, text);
      created.push(dest);
    }
  }
}

const DATABASES = ["postgres", "mysql", "sqlite"] as const;
type NewDatabase = (typeof DATABASES)[number];

/** Edit a created project for --db mysql or --db sqlite (the template is written for PostgreSQL). */
async function useDatabase(target: string, db: NewDatabase) {
  if (db === "postgres") return;
  const edit = async (file: string, pairs: [string, string][]) => {
    const full = path.join(target, file);
    let text = await readFile(full, "utf8");
    for (const [from, to] of pairs) {
      if (!text.includes(from)) throw new Error(`Template file ${file} has no ${JSON.stringify(from)}.`);
      text = text.replace(from, to);
    }
    await writeFile(full, text);
  };
  if (db === "mysql") {
    await edit("src/app.ts", [
      ['import { postgres } from "@browserlessapi/inferlo/postgres";', 'import { mysql } from "@browserlessapi/inferlo/mysql";'],
      ["db: settings.DATABASE_URL ? postgres({ url: settings.DATABASE_URL }) : memory(),", "db: settings.DATABASE_URL ? mysql({ url: settings.DATABASE_URL }) : memory(),"],
    ]);
    await edit("package.json", [['"pg": "^8.16.0"', '"mysql2": "^3.0.0"']]);
    await edit(".env.example", [["# Leave DATABASE_URL empty to use the in-memory database (data resets on restart).", "# MySQL 8.4 or newer: mysql://user:pass@localhost:3306/app. Leave empty to use the in-memory database (data resets on restart)."]]);
    await edit("README.md", [["Set `DATABASE_URL` in `.env` to use PostgreSQL, then run `npx inferlo db push`.", "Set `DATABASE_URL` in `.env` to use MySQL (`mysql://user:pass@localhost:3306/app`), then run `npx inferlo db push`."], ["(needs PostgreSQL)", "(needs MySQL)"]]);
    return;
  }
  await edit("src/app.ts", [
    ['import { postgres } from "@browserlessapi/inferlo/postgres";', 'import { sqlite } from "@browserlessapi/inferlo/sqlite";'],
    ["import { anthropic, bearer, createApp, hashToken, memory, openai }", "import { anthropic, bearer, createApp, hashToken, openai }"],
    ["db: settings.DATABASE_URL ? postgres({ url: settings.DATABASE_URL }) : memory(),", "// One SQLite file on this server, using the runtime's built-in SQLite. Create the tables with: npx inferlo db push\n  db: sqlite({ path: settings.SQLITE_PATH }),"],
  ]);
  await edit("src/config.ts", [
    ["    // Leave empty to use the in-memory database (data resets on restart).\n    DATABASE_URL: t.string().optional(),", '    // The SQLite database file. Its folder must exist.\n    SQLITE_PATH: t.string().default("data/app.db"),'],
    ['secrets: ["DATABASE_URL", ', "secrets: ["],
  ]);
  await edit("package.json", [[',\n    "pg": "^8.16.0"', ""]]);
  await edit(".env.example", [["# Leave DATABASE_URL empty to use the in-memory database (data resets on restart).\nDATABASE_URL=", "# The SQLite database file (its folder must exist).\nSQLITE_PATH=data/app.db"]]);
  await edit(".gitignore", [["dist", "dist\ndata/*.db\ndata/*.db-*"]]);
  await edit("README.md", [
    ["Set `DATABASE_URL` in `.env` to use PostgreSQL, then run `npx inferlo db push`.", "Data is kept in the SQLite file `data/app.db` (`SQLITE_PATH` in `.env`). Create and update its tables with `npx inferlo db push`."],
    ['To run them in separate processes too, set `jobQueue: { store: "database" }` in `src/app.ts` (needs PostgreSQL) and start workers with `npm run worker`.', "SQLite suits one server; for several instances and separate job workers, move to PostgreSQL or MySQL."],
  ]);
  await mkdir(path.join(target, "data"), { recursive: true });
  await writeFile(path.join(target, "data", ".gitkeep"), "");
}

async function cmdNew(args: Args) {
  const dir = args._[1];
  if (!dir) throw new InferloError("IL8004", "Missing project directory.", { fix: "Use: inferlo new my-app" });
  const db = args.flags.db === undefined ? "postgres" : args.flags.db;
  if (!DATABASES.includes(db as NewDatabase)) {
    throw new InferloError("IL8010", `Unknown database ${JSON.stringify(db === true ? "" : db)} for inferlo new.`, {
      fix: "Use --db postgres (the default), --db mysql or --db sqlite, e.g. inferlo new my-app --db sqlite",
    });
  }
  const target = path.resolve(cwd, dir);
  if (existsSync(target) && (await readdir(target)).length) throw new InferloError("IL8005", `${dir} already exists and is not empty.`);
  const name = path.basename(target).toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const created: string[] = [];
  await copyTemplate(path.join(templatesDir, "app"), target, { name, inferloVersion: INFERLO_VERSION, inferloDependency: `^${INFERLO_VERSION}` }, created);
  await useDatabase(target, db as NewDatabase);
  if (db === "sqlite") created.push(path.join(target, "data", ".gitkeep"));
  print({ ok: true, dir, database: db, files: created.map((f) => path.relative(cwd, f)) }, Boolean(args.flags.json), () =>
    [`Created ${dir}`, "", "Next:", `  cd ${dir}`, "  npm install", ...(db === "sqlite" ? ["  npx inferlo db push"] : []), "  npm run dev", "", "AGENTS.md explains the conventions to AI coding agents."].join("\n"),
  );
}

function pascal(name: string): string {
  return name.replace(/(^|[_-])([a-z])/g, (_, __, c: string) => c.toUpperCase());
}

function singularOf(name: string): string {
  return name.endsWith("ies") ? name.slice(0, -3) + "y" : name.endsWith("s") ? name.slice(0, -1) : name;
}

const ADD_USAGE = "Use: inferlo add resource <plural_name>, inferlo add model <plural_name>, inferlo add route <name> <METHOD> <path> [--file <routes file>] or inferlo add test <routes file>";

function tableName(raw: string): string {
  const table = raw.toLowerCase().replace(/-/g, "_");
  if (!/^[a-z][a-z0-9_]*$/.test(table)) throw new InferloError("IL4005", `"${raw}" is not a valid table name.`, { fix: "Use lowercase letters, digits and underscores." });
  return table;
}

interface AddChanges {
  changed: string[];
  manual: string[];
}

/** Adds the model to src/models.ts at the // inferlo:models marker. */
async function addModelTo(table: string, out: AddChanges) {
  const Model = pascal(singularOf(table));
  const modelsFile = path.join(cwd, "src", "models.ts");
  const modelCode = `export const ${Model} = model("${table}", {\n  name: t.string().max(200),\n  ownerId: t.ref("users"),\n});\n`;
  if (existsSync(modelsFile)) {
    let text = await readFile(modelsFile, "utf8");
    if (new RegExp(`export const ${Model}\\b`).test(text) || text.includes(`model("${table}"`)) {
      throw new InferloError("IL8005", `src/models.ts already has the ${Model} model.`, { fix: "Pick another name, or edit the model that is there." });
    }
    if (text.includes("// inferlo:models")) {
      text = text.replace("// inferlo:models", `${modelCode}\n// inferlo:models`);
      text = text.replace(/export const models = \[([^\]]*)\]/, (m, list: string) => `export const models = [${list.trim() ? list.trim().replace(/,\s*$/, "") + ", " : ""}${Model}]`);
      await writeFile(modelsFile, text);
      out.changed.push("src/models.ts");
    } else out.manual.push(`Add to src/models.ts:\n${modelCode}\nand add ${Model} to the models array.`);
  } else out.manual.push(`Create the ${Model} model:\n${modelCode}`);
}

/** Imports src/routes/<file>.ts in src/app.ts and adds it to createApp({ routes }) at the // inferlo:routes marker. */
async function registerRoutesFile(file: string, out: AddChanges) {
  const name = file.replace(/[^A-Za-z0-9_$]/g, "_");
  const appFile = path.join(cwd, "src", "app.ts");
  if (!existsSync(appFile)) return;
  let text = await readFile(appFile, "utf8");
  if (text.includes("// inferlo:routes")) {
    text = text.replace(/^(import .*\n)(?![\s\S]*^import )/m, `$1import * as ${name} from "./routes/${file}.ts";\n`);
    text = text.replace(/routes: \[([^\]]*)\]/, (_m, list: string) => `routes: [${list.trim() ? list.trim().replace(/,\s*$/, "") + ", " : ""}${name}]`);
    await writeFile(appFile, text);
    out.changed.push("src/app.ts");
  } else out.manual.push(`Add to src/app.ts:\nimport * as ${name} from "./routes/${file}.ts";\nand add ${name} to createApp({ routes: [...] }).`);
}

async function cmdAdd(args: Args) {
  const kind = args._[1];
  const out: AddChanges = { changed: [], manual: [] };
  let next = "Then run: inferlo check";
  if (kind === "resource" && args._[2]) {
    await addResource(tableName(args._[2]), out);
    next = "Then run: inferlo db push && inferlo check";
  } else if (kind === "model" && args._[2]) {
    await addModelTo(tableName(args._[2]), out);
    next = "Then run: inferlo db push (or inferlo db migrate <name>) && inferlo check";
  } else if (kind === "route" && args._[2]) {
    await addRoute(args, out);
  } else if (kind === "test" && args._[2]) {
    await addTest(args._[2], out);
    next = "Then run: npm test";
  } else throw new InferloError("IL8006", `Unknown or incomplete generator "${args._.slice(1).join(" ")}".`, { fix: ADD_USAGE });
  print({ ok: true, ...out }, Boolean(args.flags.json), () =>
    [`Updated: ${out.changed.join(", ")}`, ...out.manual.map((m) => `\nTo do:\n${m}`), "", next].join("\n"),
  );
}

async function addResource(table: string, out: AddChanges) {
  const Model = pascal(singularOf(table));
  const routesDir = path.join(cwd, "src", "routes");
  const routeFile = path.join(routesDir, `${table}.ts`);
  if (existsSync(routeFile)) throw new InferloError("IL8005", `src/routes/${table}.ts already exists.`);
  await addModelTo(table, out);
  const routeCode = `import { route, t, notFound } from "@browserlessapi/inferlo";
import { ${Model} } from "../models.ts";

const IdParams = t.object({ id: t.uuid() });

export const list${pascal(table)} = route
  .get("/${table}", {
    summary: "List ${table}",
    query: t.object({ limit: t.int().min(1).max(100).default(20), offset: t.int().min(0).default(0) }),
    tool: true,
  })
  .handle(({ query, user, db }) =>
    db.${table}.findMany({ where: { ownerId: user.id }, orderBy: { createdAt: "desc" }, limit: query.limit, offset: query.offset }),
  );

export const get${Model} = route
  .get("/${table}/:id", { params: IdParams, summary: "Get one ${singularOf(table)}", tool: true })
  .handle(async ({ params, user, db }) => {
    const row = await db.${table}.get(params.id);
    if (row.ownerId !== user.id) throw notFound();
    return row;
  });

export const create${Model} = route
  .post("/${table}", { body: ${Model}.omit("ownerId"), summary: "Create a ${singularOf(table)}", tool: true })
  .handle(({ body, user, db, status }) => {
    status(201);
    return db.${table}.insert({ ...body, ownerId: user.id });
  });

export const update${Model} = route
  .patch("/${table}/:id", { params: IdParams, body: ${Model}.omit("ownerId").partial(), summary: "Update a ${singularOf(table)}" })
  .handle(async ({ params, body, user, db }) => {
    const row = await db.${table}.get(params.id);
    if (row.ownerId !== user.id) throw notFound();
    return db.${table}.update(row.id, body);
  });

export const delete${Model} = route
  .delete("/${table}/:id", { params: IdParams, summary: "Delete a ${singularOf(table)}" })
  .handle(async ({ params, user, db }) => {
    const row = await db.${table}.get(params.id);
    if (row.ownerId !== user.id) throw notFound();
    await db.${table}.delete(row.id);
  });
`;
  await mkdir(routesDir, { recursive: true });
  await writeFile(routeFile, routeCode);
  out.changed.push(`src/routes/${table}.ts`);
  await registerRoutesFile(table, out);
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/** The t.* schema of a path parameter: a uuid for id and names ending in Id, a string otherwise. */
function paramSchema(name: string): string {
  return name === "id" || /Id$/.test(name) ? "t.uuid()" : "t.string().min(1).max(200)";
}

async function addRoute(args: Args, out: AddChanges) {
  const [, , name, rawMethod, routePath] = args._;
  const method = (rawMethod ?? "").toUpperCase();
  if (!name || !/^[a-z][A-Za-z0-9]*$/.test(name)) {
    throw new InferloError("IL8006", `"${name ?? ""}" is not a route name.`, { fix: "Name the route in camelCase, as it is exported: inferlo add route archiveNote POST /notes/:id/archive" });
  }
  if (!METHODS.includes(method) || !routePath || !/^\/[A-Za-z0-9_\-/:.]*$/.test(routePath)) {
    throw new InferloError("IL8006", `inferlo add route needs a method (${METHODS.join(", ")}) and a path starting with /.`, { fix: "Use: inferlo add route archiveNote POST /notes/:id/archive" });
  }
  const file = typeof args.flags.file === "string" ? args.flags.file.replace(/\.ts$/, "") : (routePath.split("/").find((p) => p && !p.startsWith(":")) ?? "routes");
  if (!/^[a-z][a-z0-9_-]*$/.test(file)) throw new InferloError("IL8006", `"${file}" is not a routes file name.`, { fix: "Use --file with lowercase letters, digits, - and _, such as --file notes." });
  const routesDir = path.join(cwd, "src", "routes");
  const routeFile = path.join(routesDir, `${file}.ts`);
  const params = routePath.split("/").filter((p) => p.startsWith(":")).map((p) => p.slice(1));
  const options: string[] = [];
  if (params.length) options.push(`params: t.object({ ${params.map((p) => `${p}: ${paramSchema(p)}`).join(", ")} })`);
  if (method === "POST" || method === "PUT" || method === "PATCH") options.push("body: t.object({})");
  if (method === "GET" && !params.length) options.push("query: t.object({ limit: t.int().min(1).max(100).default(20) })");
  options.push(`summary: ${JSON.stringify(typeof args.flags.summary === "string" ? args.flags.summary : name.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^./, (c) => c.toUpperCase()))}`);
  const code = `export const ${name} = route
  .${method.toLowerCase()}("${routePath}", { ${options.join(", ")} })
  .handle(() => {
    // Signed-in users only (add auth: "public" for everyone). Read params, query and body from the context.
    throw httpError(501, "${name} is not written yet.");
  });
`;
  if (existsSync(routeFile)) {
    let text = await readFile(routeFile, "utf8");
    if (new RegExp(`export const ${name}\\b`).test(text)) throw new InferloError("IL8005", `src/routes/${file}.ts already exports ${name}.`, { fix: "Pick another name." });
    const imp = /^import \{([^}]*)\} from "@browserlessapi\/inferlo";$/m.exec(text);
    if (imp) {
      const names = new Set(imp[1]!.split(",").map((n) => n.trim()).filter(Boolean));
      for (const n of ["httpError", "route", "t"]) names.add(n);
      text = text.replace(imp[0], `import { ${[...names].sort((a, b) => a.localeCompare(b)).join(", ")} } from "@browserlessapi/inferlo";`);
    } else text = `import { httpError, route, t } from "@browserlessapi/inferlo";\n${text}`;
    await writeFile(routeFile, `${text.replace(/\n*$/, "\n")}\n${code}`);
    out.changed.push(`src/routes/${file}.ts`);
  } else {
    await mkdir(routesDir, { recursive: true });
    await writeFile(routeFile, `import { httpError, route, t } from "@browserlessapi/inferlo";\n\n${code}`);
    out.changed.push(`src/routes/${file}.ts`);
    await registerRoutesFile(file, out);
  }
}

/** A sample value for a path parameter that passes its schema. */
function sampleParam(schema: AnySchemaLike | undefined): string {
  const kind = schema?.def.kind;
  return kind === "uuid" || kind === "ref" ? "00000000-0000-4000-8000-000000000000" : kind === "int" || kind === "number" ? "1" : "x";
}

type AnySchemaLike = { def: { kind: string; optional?: boolean; hasDefault?: boolean; system?: string; shape?: Record<string, AnySchemaLike> } };

async function addTest(raw: string, out: AddChanges) {
  const file = raw.replace(/^src\/routes\//, "").replace(/\.ts$/, "");
  const routeFile = path.join(cwd, "src", "routes", `${file}.ts`);
  if (!existsSync(routeFile)) throw new InferloError("IL8001", `src/routes/${file}.ts not found.`, { fix: "Pass the name of a routes file in src/routes, such as inferlo add test notes." });
  const testFile = path.join(cwd, "test", `${file}.test.ts`);
  if (existsSync(testFile)) throw new InferloError("IL8005", `test/${file}.test.ts already exists.`, { fix: "Add tests to it by hand, or pass another routes file." });
  const { collectRoutes } = await import("../route.ts");
  const routes = collectRoutes(await import(pathToFileURL(routeFile).href)).filter((r) => !r.websocket && !r.options.webhook);
  if (!routes.length) throw new InferloError("IL8006", `src/routes/${file}.ts exports no HTTP routes.`, { fix: "Export routes made with route.<method>(path, options).handle(fn)." });
  const mod = file.replace(/[^A-Za-z0-9_$]/g, "_");
  const tests: string[] = [];
  for (const r of routes) {
    const shape = (r.options.params as AnySchemaLike | undefined)?.def.shape ?? {};
    const url = r.path.replace(/:([A-Za-z0-9_]+)/g, (_m: string, p: string) => sampleParam(shape[p])).replace(/\/\*$/, "/x");
    const auth = r.options.auth ?? "user";
    const req = (extra: string) => `app.request(${JSON.stringify(url)}, { method: "${r.method}"${extra} })`;
    if (auth === "public") {
      tests.push(`test("${r.name} answers without signing in", async () => {
  const app = makeApp();
  assert.notEqual((await ${req("")}).status, 401);
});`);
    } else {
      tests.push(`test("${r.name} needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await ${req("")}).status, 401);
});`);
    }
    if (auth !== "public" && auth !== "user") {
      tests.push(`test("${r.name} needs the ${auth} role", async () => {
  const app = makeApp();
  assert.equal((await ${req(", as: member")}).status, 403);
});`);
    }
    const body = r.options.body as AnySchemaLike | undefined;
    const required = Object.values(body?.def.shape ?? {}).some((f) => !f.def.optional && !f.def.hasDefault && !f.def.system);
    if (body && required && (auth === "public" || auth === "user") && !r.options.permission) {
      tests.push(`test("${r.name} refuses a body without its required fields", async () => {
  const app = makeApp();
  const res = await ${req(", json: {}, as: member")};
  assert.equal(res.status, 422);
  assert.equal((await readJson(res, 422)).error.code, "IL1001");
});`);
    }
  }
  const source = `import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, memory } from "@browserlessapi/inferlo";
import { readJson } from "@browserlessapi/inferlo/testing";
import { models } from "../src/models.ts";
import * as ${mod} from "../src/routes/${file}.ts";

// Written by inferlo add test ${file}: the checks every route needs. Add tests of what each route does, signed in
// with { as: member } (create the rows it reads with app.db first), and for AI calls pass ai: { providers: { mock:
// mockProvider({ respond: () => "..." }) }, models: { fast: "mock:test" } } to createApp.
function makeApp() {
  return createApp({ models, routes: [${mod}], db: memory(), auth: { resolve: () => null }, validateResponses: "error" });
}

const member = { id: "00000000-0000-4000-8000-0000000000aa", email: "member@example.com", name: "Member", roles: [] as string[] };

${tests.join("\n\n")}
`;
  await mkdir(path.dirname(testFile), { recursive: true });
  await writeFile(testFile, source);
  out.changed.push(`test/${file}.test.ts`);
}

// ---------------------------------------------------------------------------------------------

async function cmdPrompts(args: Args) {
  const dir = path.join(cwd, "src", "prompts");
  const names = existsSync(dir) ? (await readdir(dir)).filter((f) => f.toLowerCase().endsWith(".md")).sort() : [];
  const files = [];
  for (const name of names) files.push(parsePromptFile(await readFile(path.join(dir, name), "utf8"), name));
  const target = path.join(dir, "index.ts");
  const ids = files.map((f) => `${f.name}@${f.version}`).sort();
  if (!files.length) {
    return print({ ok: true, written: null, prompts: [] }, Boolean(args.flags.json), () => "No prompt files in src/prompts/*.md. Add one, such as src/prompts/summarize.md, then run inferlo prompts.");
  }
  const source = promptsModule(files);
  const current = existsSync(target) ? await readFile(target, "utf8") : undefined;
  if (args.flags.check) {
    if (current !== source) {
      throw new InferloError("IL8009", "src/prompts/index.ts is out of date with src/prompts/*.md.", { fix: "Run inferlo prompts and commit src/prompts/index.ts." });
    }
    return print({ ok: true, written: null, prompts: ids }, Boolean(args.flags.json), () => `src/prompts/index.ts is up to date (${ids.join(", ")}).`);
  }
  if (current !== source) await writeFile(target, source);
  print({ ok: true, written: "src/prompts/index.ts", prompts: ids }, Boolean(args.flags.json), () => `Wrote src/prompts/index.ts: ${ids.join(", ")}`);
}

// ---------------------------------------------------------------------------------------------

/**
 * --json error output. Unlike InferloError.toJSON() (which hides server error details from
 * API clients), the CLI always shows the real message, the fix and the details to the developer.
 */
function cliErrorJSON(error: InferloError) {
  const out: Record<string, unknown> = { code: error.code, message: error.message };
  if (error.fix) out.fix = error.fix;
  if (error.details !== undefined) out.details = error.details;
  out.docs = error.docs;
  return { ok: false, error: out, message: error.message };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  try {
    switch (command) {
      case "new":
        return await cmdNew(args);
      case "dev":
        return await cmdDev(args);
      case "worker":
        return await cmdWorker(args);
      case "describe":
        return await cmdDescribe(args);
      case "check":
        return await cmdCheck(args);
      case "test":
        return await cmdTest(args);
      case "db":
        return await cmdDb(args);
      case "openapi":
        return await cmdOpenapi(args);
      case "docs":
        return await cmdDocs(args);
      case "client":
        return await cmdClient(args);
      case "add":
        return await cmdAdd(args);
      case "prompts":
        return await cmdPrompts(args);
      case "version":
      case "--version":
      case "-v":
        return console.log(INFERLO_VERSION);
      case undefined:
      case "help":
      case "--help":
      case "-h":
        return console.log(HELP);
      default:
        throw new InferloError("IL8000", `Unknown command "${command}".`, { fix: "Run inferlo help to see all commands." });
    }
  } catch (error) {
    const json = Boolean(args.flags.json);
    if (error instanceof InferloError) {
      if (json) console.log(JSON.stringify(cliErrorJSON(error), null, 2));
      else console.error(error.format());
    } else {
      if (json) console.log(JSON.stringify({ ok: false, error: { code: "IL9000", message: String((error as Error)?.message ?? error) } }, null, 2));
      else console.error(error);
    }
    process.exitCode = 1;
  }
}

await main();
