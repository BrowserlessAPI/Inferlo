/**
 * inferlo dev --mcp: the development server plus an MCP server on stdin and stdout for coding agents
 * (Claude Code, Cursor, VS Code and other MCP clients start it as a command).
 *
 * The app's own output goes into a log buffer instead of stdout, which carries the MCP messages. Tools:
 *   describe   the app map (inferlo describe --json)
 *   check      typecheck, load the app and run the tests (inferlo check --json)
 *   db_schema  the models with their fields and columns, and the SQL a migration would run now
 *   logs       the latest lines the dev server printed, optionally only lines containing a text
 *   run_tests  the project's tests, or some test files, or the tests whose names match a pattern
 *
 * Each tool runs in a new process, so it sees the files as they are now (an edited route, a new model).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
/** Lines of server output kept for the logs tool. */
export const LOG_LIMIT = 2000;
/** Longest tool output returned, in characters (the end is kept: test summaries and errors are there). */
const OUTPUT_LIMIT = 20_000;

export interface DevMcpOptions {
  cwd: string;
  /** The inferlo CLI script, run with execPath for each tool. */
  cli: string;
  execPath: string;
  /** The command and arguments of the dev server (node --watch src/server.ts), or undefined to run no server. */
  server?: { cmd: string; argv: string[] };
  /** Flags passed on to the CLI commands (--entry). */
  entry?: string;
  version: string;
  input?: Readable;
  output?: Writable;
}

interface LogLine {
  time: string;
  stream: "stdout" | "stderr" | "inferlo";
  text: string;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const DEV_TOOLS: Tool[] = [
  {
    name: "describe",
    description: "The app map: routes (method, path, auth, schemas), models and fields, jobs, agents, AI models and endpoints. Read it before changing the app instead of searching the code.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check",
    description: "Typecheck the project, load the app and run its tests, with each error's file, line, code and fix. Run it after every change.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "db_schema",
    description: "The database: each model's fields with their types and column names, and the SQL statements a migration would run for the current models (empty when migrations are up to date).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "logs",
    description: "The latest lines the running dev server printed (request logs with ids, status and duration, errors with their IL codes, restarts), newest last.",
    inputSchema: {
      type: "object",
      properties: {
        lines: { type: "integer", minimum: 1, maximum: LOG_LIMIT, description: "How many lines, default 100." },
        contains: { type: "string", description: "Only lines containing this text, such as a request id or an error code." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "run_tests",
    description: "Run the project's tests (npm test), or only some test files, or only the tests whose names match a pattern. Returns the exit code, the numbers passed and failed, and the end of the output.",
    inputSchema: {
      type: "object",
      properties: {
        files: { type: "array", items: { type: "string" }, maxItems: 50, description: 'Test files relative to the project, such as ["test/notes.test.ts"].' },
        name: { type: "string", description: "Only tests whose names match this regular expression." },
      },
      additionalProperties: false,
    },
  },
];

class ToolInputError extends Error {}

function capture(cmd: string, argv: string[], cwd: string): Promise<{ code: number; output: string; stdout: string }> {
  return new Promise((resolve) => {
    // NODE_TEST_CONTEXT (set when this runs under node --test) would make the tests' own output machine-only.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(cmd, argv, { cwd, env, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
    let output = "";
    let stdout = "";
    child.stdout.on("data", (d) => ((stdout += d), (output += d)));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", (e) => resolve({ code: 127, output: String(e), stdout }));
    child.on("close", (code) => resolve({ code: code ?? 1, output, stdout }));
  });
}

const tail = (text: string) => (text.length > OUTPUT_LIMIT ? `[... ${text.length - OUTPUT_LIMIT} characters left out]\n${text.slice(-OUTPUT_LIMIT)}` : text);

function counts(output: string): { passed?: number; failed?: number } {
  const passed = /^(?:ℹ|#) pass (\d+)/m.exec(output) ?? /^\s*(\d+) pass$/m.exec(output);
  const failed = /^(?:ℹ|#) fail (\d+)/m.exec(output) ?? /^\s*(\d+) fail$/m.exec(output);
  return { passed: passed ? Number(passed[1]) : undefined, failed: failed ? Number(failed[1]) : undefined };
}

/** Arguments to run some test files, or the tests whose names match a pattern, with node --test or bun test. */
function testArgs(files: string[], name: string | undefined): string[] {
  if ((globalThis as { Bun?: unknown }).Bun) return ["test", ...(files.length ? files.map((f) => `./${f}`) : ["./test/"]), ...(name !== undefined ? ["-t", name] : [])];
  return ["--test", ...(name !== undefined ? [`--test-name-pattern=${name}`] : []), ...(files.length ? files : ["test/**/*.test.ts"])];
}

/** Starts the dev server (if any) and answers MCP messages until the input ends. Resolves when it has stopped. */
export function runDevMcp(options: DevMcpOptions): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const logs: LogLine[] = [];
  const log = (stream: LogLine["stream"], text: string) => {
    logs.push({ time: new Date().toISOString(), stream, text });
    if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
  };
  const cliArgs = (...argv: string[]) => [options.cli, ...argv, ...(options.entry ? ["--entry", options.entry] : []), "--json"];
  const cliJson = async (...argv: string[]) => {
    const r = await capture(options.execPath, cliArgs(...argv), options.cwd);
    try {
      return JSON.parse(r.stdout) as Record<string, unknown>;
    } catch {
      return { ok: false, exitCode: r.code, output: tail(r.output) };
    }
  };

  let server: ChildProcess | undefined;
  let serverRunning = false;
  if (options.server) {
    server = spawn(options.server.cmd, options.server.argv, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
    serverRunning = true;
    for (const stream of ["stdout", "stderr"] as const) {
      createInterface({ input: server[stream]! }).on("line", (line) => log(stream, line));
    }
    server.on("error", (e) => log("inferlo", `The dev server could not start: ${e.message}`));
    server.on("exit", (code, signal) => {
      serverRunning = false;
      log("inferlo", `The dev server stopped (${signal ?? `exit code ${code}`}).`);
    });
    log("inferlo", `Started the dev server: ${path.relative(options.cwd, options.server.argv[options.server.argv.length - 1]!)}`);
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const known = DEV_TOOLS.find((t) => t.name === name);
    if (!known) throw new ToolInputError(`IL8014: Unknown tool "${name}". The tools are ${DEV_TOOLS.map((t) => t.name).join(", ")}.`);
    const allowed = Object.keys((known.inputSchema.properties as Record<string, unknown>) ?? {});
    for (const key of Object.keys(args)) {
      if (!allowed.includes(key)) throw new ToolInputError(`IL8014: The ${name} tool has no argument "${key}".${allowed.length ? ` Its arguments are ${allowed.join(", ")}.` : " It takes no arguments."}`);
    }
    switch (name) {
      case "describe":
        return cliJson("describe");
      case "check":
        return cliJson("check");
      case "db_schema": {
        const app = await cliJson("describe");
        if (app.ok === false) return app;
        const pending = await cliJson("db", "migrate", "--dry-run");
        return {
          database: app.database,
          models: app.models,
          migration: pending.ok === false ? pending : { statements: pending.statements ?? [], note: "SQL that inferlo db migrate <name> would write for the current models. Nothing was written." },
        };
      }
      case "logs": {
        const lines = args.lines ?? 100;
        if (!Number.isInteger(lines) || (lines as number) < 1 || (lines as number) > LOG_LIMIT) throw new ToolInputError(`IL8014: lines must be a whole number from 1 to ${LOG_LIMIT}.`);
        if (args.contains !== undefined && typeof args.contains !== "string") throw new ToolInputError("IL8014: contains must be a string.");
        const matching = typeof args.contains === "string" ? logs.filter((l) => l.text.includes(args.contains as string)) : logs;
        return { serverRunning, lines: matching.slice(-(lines as number)) };
      }
      case "run_tests": {
        const files = args.files ?? [];
        if (!Array.isArray(files) || files.some((f) => typeof f !== "string" || !f)) throw new ToolInputError('IL8014: files must be a list of test files, such as ["test/notes.test.ts"].');
        if (args.name !== undefined && (typeof args.name !== "string" || !args.name)) throw new ToolInputError("IL8014: name must be a non-empty string.");
        if (args.name !== undefined) {
          try {
            new RegExp(args.name as string);
          } catch {
            throw new ToolInputError(`IL8014: name ${JSON.stringify(args.name)} is not a valid regular expression.`);
          }
        }
        for (const file of files as string[]) {
          const full = path.resolve(options.cwd, file);
          // Only files of this project: an agent cannot make the tool run code from elsewhere.
          if (!full.startsWith(options.cwd + path.sep) || full.includes(`${path.sep}node_modules${path.sep}`)) throw new ToolInputError(`IL8014: ${file} is not a file in this project.`);
          if (!existsSync(full)) throw new ToolInputError(`IL8014: ${file} does not exist.`);
        }
        const r =
          !(files as string[]).length && args.name === undefined
            ? await capture("npm", ["test"], options.cwd)
            : await capture(options.execPath, testArgs(files as string[], args.name as string | undefined), options.cwd);
        return { ok: r.code === 0, exitCode: r.code, ...counts(r.output), output: tail(r.output) };
      }
    }
    return undefined;
  }

  const send = (message: unknown): void => void output.write(`${JSON.stringify(message)}\n`);

  async function handle(msg: { id?: string | number | null; method?: string; params?: Record<string, unknown> }) {
    const id = msg.id;
    const isRequest = id !== undefined && id !== null;
    try {
      switch (msg.method) {
        case "initialize": {
          const requested = String(msg.params?.protocolVersion ?? "");
          return isRequest
            ? send({
                jsonrpc: "2.0",
                id,
                result: {
                  protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
                  capabilities: { tools: {} },
                  serverInfo: { name: "inferlo-dev", version: options.version },
                  instructions: "Inferlo development tools for this project. Call describe before changing the app, check after every change, and logs to see what the running dev server printed.",
                },
              })
            : undefined;
        }
        case "ping":
          return isRequest ? send({ jsonrpc: "2.0", id, result: {} }) : undefined;
        case "tools/list":
          return send({ jsonrpc: "2.0", id, result: { tools: DEV_TOOLS } });
        case "tools/call": {
          const name = String(msg.params?.name ?? "");
          const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
          try {
            const result = await callTool(name, typeof args === "object" && args !== null && !Array.isArray(args) ? args : {});
            const failed = typeof result === "object" && result !== null && (result as { ok?: unknown }).ok === false;
            return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: failed } });
          } catch (error) {
            if (!(error instanceof ToolInputError)) throw error;
            return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: error.message }], isError: true } });
          }
        }
        default:
          if (!isRequest) return; // notifications/initialized and other notifications need no answer
          return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
      }
    } catch (error) {
      if (isRequest) send({ jsonrpc: "2.0", id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } });
    }
  }

  return new Promise((resolve) => {
    const pending = new Set<Promise<void>>();
    const lines = createInterface({ input });
    lines.on("line", (line) => {
      if (!line.trim()) return;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      }
      const batch = Array.isArray(msg) ? msg : [msg];
      for (const m of batch) {
        const p = handle(m as Parameters<typeof handle>[0]).finally(() => pending.delete(p));
        pending.add(p);
      }
    });
    lines.on("close", async () => {
      await Promise.all(pending);
      if (server && serverRunning) server.kill("SIGTERM");
      resolve();
    });
  });
}
