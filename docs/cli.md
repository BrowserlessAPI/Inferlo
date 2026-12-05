# CLI

```
inferlo new <dir> [--db name]  Create a project for postgres (default), mysql or sqlite
inferlo dev                    Run src/server.ts and restart on changes
inferlo dev --mcp              Also answer MCP requests on stdin for coding agents (describe, check, db_schema, logs, run_tests)
inferlo worker                 Run background jobs from the database queue until SIGTERM or Ctrl+C
inferlo describe [--json]      App map: models, routes, auth, AI
inferlo check [--json]         Typecheck, load the app, run tests
inferlo test [--evals]         Run the tests (npm test); --evals runs evals/*.eval.ts against the app's models (--model alias to compare)
inferlo db push [--dry-run]    Create missing tables, columns and indexes
inferlo db migrate [name]      Write migrations/NNNN_name.sql for model changes (--dry-run to preview, --allow-drop to include drops, --allow-change to include type, default, required, enum value and reference changes, --rename old=new for each renamed table or column)
inferlo db migrate --apply     Run pending migration files
inferlo openapi [--out file]   Print or write the OpenAPI document
inferlo client [--out file]    Print or write a typed fetch client for the routes (--check: fail when it is out of date)
inferlo add resource <name>    Generate a model and CRUD routes
inferlo add model <name>       Add a model to src/models.ts
inferlo add route <name> <METHOD> <path> [--file f] [--summary s]   Add a route to src/routes/<file>.ts and register the file
inferlo add test <file>        Write test/<file>.test.ts with the auth and validation checks of src/routes/<file>.ts
inferlo prompts [--check]      Write src/prompts/index.ts from src/prompts/*.md (--check: fail when it is out of date)
inferlo version
```

Every command accepts `--json` and exits non-zero on failure. With `--json`, errors are printed to stdout as:

```json
{ "ok": false, "error": { "code": "IL8007", "message": "...", "fix": "...", "docs": "https://..." }, "message": "..." }
```

The CLI always includes the real `message` and the `fix` (and `details` when there are any), also for errors with a 500 status that an HTTP response would hide.

## inferlo new --db

`inferlo new my-app` creates a project for PostgreSQL (`postgres()` when `DATABASE_URL` is set, the in-memory database otherwise, with `pg` as a dependency). `--db mysql` uses `mysql()` from `@browserlessapi/inferlo/mysql` with `mysql2` instead; `--db sqlite` keeps the data in the SQLite file `data/app.db` (`SQLITE_PATH`) with `sqlite()` from `@browserlessapi/inferlo/sqlite`, needs no database package, and ignores `data/*.db` in git. Run `npx inferlo db push` once to create the tables. Any other value is IL8010. With `--json`, the output has `database`.

The app entry is `src/app.ts` by default. Change it with `"inferlo": { "entry": "...", "server": "..." }` in package.json or `--entry <file>`.

## inferlo check --json

```json
{
  "ok": false,
  "steps": [
    { "name": "typecheck", "ok": false, "errors": [{ "file": "src/routes/notes.ts", "line": 14, "code": "TS2339", "message": "Property 'titel' does not exist..." }] },
    { "name": "load", "ok": true, "errors": [] },
    { "name": "test", "ok": true, "errors": [] }
  ]
}
```

Agents should run this after every change and not stop until `ok` is `true`.

## inferlo db migrate --json

```json
{ "ok": true, "dryRun": false, "file": "migrations/0002_add_due_dates.sql", "statements": ["ALTER TABLE \"tasks\" ADD COLUMN IF NOT EXISTS \"due_at\" timestamptz"], "drops": [] }
```

`file` is `null` when nothing changed or with `--dry-run`. `drops` lists the drops in the file (only with `--allow-drop`), e.g. `["drop column tasks.notes"]`, and `changes` lists the column changes (only with `--allow-change`), e.g. `["change column tasks.done (default false -> none)"]`, and `renames` the renames (only with `--rename`), e.g. `["rename column tasks.color -> tasks.colour"]`. `inferlo db migrate --apply --json` prints `{ "ok": true, "applied": ["0002_add_due_dates"], "edited": [] }`. `edited` lists migrations that were applied earlier but whose file has changed since (warning IL4018); they are not run again. See [Migrations](database.md#migrations).

## inferlo test --evals

`inferlo test` runs the project's tests (`npm test`). `inferlo test --evals` loads the app (reading `.env` first), runs every eval suite exported by `evals/*.eval.ts` against the app's AI models, prints each case and a summary per suite with its pass rate, tokens and cost, and exits with code 1 when a suite is below its `threshold`. `--model <alias>` runs every suite on another model. With `--json` it prints the report: `{ ok, passed, total, rate, usage, suites: [...] }`. No eval files, or a file without a suite, is IL8011. See [Evals](evals.md).

## inferlo worker

Runs the app's background jobs in their own process, for deployments where web servers and job workers scale separately. It loads the app (reading `.env` first, like `inferlo dev`; variables already set win), calls `app.jobs.start()`, and on SIGTERM or Ctrl+C stops taking new jobs, waits for the running one to finish, closes the database and exits 0. A second signal exits at once.

It needs jobs (IL8007) and a shared queue, `createApp({ jobQueue: { store: "database" } })` or `{ store: "redis" }` (IL8008), because a separate process cannot see an in-memory queue. Run as many workers as you like: each job attempt runs on one of them. With `--json` it prints `{ "ok": true, "event": "started", "jobs": ["send-email"], "queue": "database" }` and a `"stopped"` event. See [Background jobs](jobs.md).

## inferlo add resource invoices

Adds an `Invoice` model to `src/models.ts`, creates `src/routes/invoices.ts` with list, get, create, update and delete routes that check ownership, and registers the routes in `src/app.ts`. It edits files only at the `// inferlo:models` and `// inferlo:routes` markers; without them it prints what to add.

## inferlo dev --mcp

Runs the dev server and an MCP server on stdin and stdout for coding agents, with the tools `describe`, `check`, `db_schema`, `logs` and `run_tests`. Configure it as `{ "command": "npx", "args": ["inferlo", "dev", "--mcp"] }` in the agent's MCP settings. See [Development tools for coding agents](mcp.md#development-tools-for-coding-agents).

## inferlo client

Writes a typed fetch client for the app's HTTP routes to `--out` (one TypeScript file with no imports), or prints it. `inferlo client --out src/api.ts --check` changes nothing and fails with IL8012 when the file is out of date, for CI. Two routes with the same method name are IL8013. With `--json`, the output is `{ ok, file, written, routes }`. See [Typed client](client.md).

## inferlo docs

Writes a map of the app for AI coding tools and assistants, from the same data as `inferlo describe`: its models and fields, routes with their auth, permissions, rate limits and the shapes of their params, query and body, jobs and crons, events, durable agents, AI aliases and endpoints. The output depends only on the app (no dates and no Inferlo version), so it changes only when the app does.

- `inferlo docs --out llms.txt` writes a whole [llms.txt](https://llmstxt.org) file: the app's name, its `description` from `createApp`, then one section per part of the app. Serve it from the app, or commit it so tools that read the repository find it.
- `inferlo docs --out AGENTS.md` (any `.md` file) writes an "App map" section between the lines `<!-- inferlo:app-map start ... -->` and `<!-- inferlo:app-map end -->`, adding the section at the end the first time and replacing only that part afterwards, so hand-written rules in the file stay as they are.

`--check` changes nothing and fails with IL8016 when the file is out of date, for CI: `inferlo docs --out llms.txt --check && inferlo docs --out AGENTS.md --check`. A missing `--out`, another file type or broken markers are IL8015. With `--json`, the output is `{ ok, file, routes, models, written }`. New projects have `npm run docs`, which writes both.

## inferlo add model, route and test

- `inferlo add model invoices` adds an `Invoice` model (`model("invoices", { name, ownerId })`) to `src/models.ts` at the `// inferlo:models` marker and to the `models` array. Then run `inferlo db push` (or `inferlo db migrate <name>`).
- `inferlo add route payInvoice POST /invoices/:id/pay` adds an exported route to `src/routes/invoices.ts` (the path's first part; `--file billing` picks another file), with a `params` schema for the path parameters (`t.uuid()` for `id` and names ending in `Id`), `body: t.object({})` for POST, PUT and PATCH, a `limit` query for GET lists, and a `summary` (`--summary "Pay an invoice"`, or one made from the name). Its handler throws 501 until you write it. A new file is imported in `src/app.ts` and added to `createApp({ routes })` at the `// inferlo:routes` marker; an existing file gets the imports it needs. The route is private (signed-in users) like every route without `auth`.
- `inferlo add test invoices` writes `test/invoices.test.ts` for the routes of `src/routes/invoices.ts`: each private route answers 401 without a user, each role route 403 for a user without the role, each route with required body fields 422 IL1001 for an empty body, and each public route answers without signing in. Add tests of what the routes do next to them.

A name that is taken (a model, an exported route, an existing test file) is IL8005, and an unknown generator or a wrong method, path or name is IL8006. With `--json`, the output is `{ ok, changed, manual }`; `manual` lists what to add by hand when a marker is missing.

## inferlo prompts

Reads every prompt file in `src/prompts/*.md` and writes `src/prompts/index.ts`, one typed `prompt()` export per file (`summarize-ticket.md` becomes `summarizeTicket`). Run it after changing a prompt file and commit both. `inferlo prompts --check` changes nothing and fails with IL8009 when `src/prompts/index.ts` is out of date, for CI. An invalid file fails with IL5039 and its line. See [Prompt files](ai.md#prompt-files).
