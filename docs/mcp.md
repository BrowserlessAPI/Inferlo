# MCP, OpenAPI and describe

Inferlo apps describe themselves to humans, tools and AI agents from the same route and model definitions.

## MCP server

Add `tool: true` to a route and it becomes a tool on the app's built-in MCP server at `/mcp` (Streamable HTTP transport):

```ts
export const createTicket = route
  .post("/tickets", { body: Ticket.pick("title", "body"), summary: "Open a support ticket", tool: true })
  .handle(...);
```

- The tool name is the export name (`createTicket`), or `tool: { name, description }`.
- The input schema merges path params, query and body.
- Tool calls go through the normal router with the caller's `Authorization` header, so auth, roles and validation are exactly the same as over HTTP.
- `tools/list` leaves out tools whose role (`auth: "admin"`) or route `permission` the caller does not have (see [Permissions](auth.md#permissions)), so agents only see tools they may call. Tools that need only a signed-in user stay listed for anonymous callers.

Connect from an MCP client, e.g. Claude Code:

```bash
claude mcp add --transport http my-app https://api.example.com/mcp --header "Authorization: Bearer <key>"
```

Set `createApp({ mcp: false })` to disable it, or `mcp: "/custom-path"` to move it.

## MCP client

To let a model call the tools of another MCP server (a CRM, a ticket system, another Inferlo service), connect with `mcpTools({ url, headers, allow })` and pass its `tools` to `ai.generate`, `ai.stream` or a durable agent. Only the tools in `allow` are offered, their arguments are checked against the server's JSON Schemas, and results are size-limited. See [Tools from an MCP server](ai.md#tools-from-an-mcp-server).

## OpenAPI

`GET /openapi.json` returns an OpenAPI 3.1 document with every route, schema, auth requirement and error format. Write it to a file with `inferlo openapi --out openapi.json`, or disable with `createApp({ openapi: false })`.

## Development tools for coding agents

`inferlo dev --mcp` runs the dev server like `inferlo dev` and answers MCP requests on stdin and stdout, so coding agents (Claude Code, Cursor, VS Code, Windsurf and other MCP clients) can inspect and test the app while they change it. This is a development tool for the project's source, separate from the app's own MCP server at `/mcp`. Add it to the project's MCP configuration (`.mcp.json` for Claude Code, `.cursor/mcp.json` for Cursor):

```json
{ "mcpServers": { "inferlo": { "command": "npx", "args": ["inferlo", "dev", "--mcp"] } } }
```

| Tool | What it returns |
|---|---|
| `describe` | The app map, as `inferlo describe --json`. |
| `check` | Typecheck, load and tests, as `inferlo check --json`, with each error's file, line, code and fix. |
| `db_schema` | `{ database, models, migration }`: each model's fields with their types and columns, and `migration.statements`, the SQL `inferlo db migrate <name>` would write for the current models (nothing is written). |
| `logs` | `{ serverRunning, lines }`: the latest lines the dev server printed (`{ time, stream, text }`, newest last; `lines` up to 2000, default 100), only those containing `contains` when given, such as a request id or an error code. |
| `run_tests` | `{ ok, exitCode, passed, failed, output }`: `npm test`, or only `files` (such as `["test/notes.test.ts"]`), or only the tests whose names match `name`. `output` is the end of the output, up to 20,000 characters. |

Each tool runs in a new process, so it sees the files as they are now: there is nothing to restart after an edit. The dev server's own output goes to the `logs` tool, because stdout carries the MCP messages; `.env` is read first, as `inferlo dev` does. `run_tests` only runs test files inside the project. A wrong argument (an unknown argument, `lines` out of range, a file outside the project) is a tool error with IL8014. When the MCP client closes stdin, the dev server is stopped.

## describe

`app.describe()` (or `inferlo describe --json`) returns a map of the whole app: models with every field, type, default, reference and database column; routes with method, path, auth, tool name and JSON schemas; AI aliases; and endpoints. AI coding agents read this instead of searching through files.
