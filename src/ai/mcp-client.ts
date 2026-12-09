/**
 * MCP client: the tools of a remote MCP server (Model Context Protocol, Streamable HTTP transport) as Inferlo tools,
 * for ai.generate, ai.stream and durable agents, next to tool() tools:
 *
 *   const crm = await mcpTools({ url: "https://crm.example.com/mcp", headers: { authorization: `Bearer ${key}` }, allow: ["searchCustomers"] })
 *   const { text } = await ai.generate({ model: "fast", prompt, tools: [...crm.tools, getWeather] })
 *   await crm.close()
 *
 * Only the tools named in allow are offered to the model. Their arguments are checked against the JSON Schema the
 * server publishes before a call is sent, and long results are cut to maxResultBytes.
 */
import { InferloError } from "../errors.ts";
import type { Issue, JSONSchema } from "../schema.ts";
import type { StandardSchema } from "./standard-schema.ts";
import type { ToolDef } from "./tool.ts";

const PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const TOOL_NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const DEFAULT_MAX_RESULT_BYTES = 100_000;
const DEFAULT_TIMEOUT_MS = 30_000;

export interface McpToolsOptions {
  /** The server's MCP endpoint (Streamable HTTP), such as "https://crm.example.com/mcp". https, or http on localhost. */
  url: string;
  /**
   * Headers sent with every request, such as { authorization: `Bearer ${key}` }. A function is called before each
   * request, for tokens that are refreshed.
   */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** The names of the server's tools the model may call. Required: other tools of the server are never offered. */
  allow: readonly string[];
  /** Longest tool result sent to the model, in bytes of UTF-8 text (default 100000); longer results are cut with a note. */
  maxResultBytes?: number;
  /** Longest wait for one request to the server, in milliseconds (default 30000). */
  timeoutMs?: number;
  /** The fetch function to use (default: the global fetch). */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

/** The tools of a remote MCP server, from mcpTools(). */
export interface McpTools {
  /** The allowed tools, in the order of allow, to pass in tools next to tool() tools. */
  readonly tools: ToolDef<Record<string, unknown>>[];
  /** The server's name and version, as it reported them. */
  readonly server: { name: string; version: string };
  /** The server's MCP endpoint without credentials or query string, such as "https://crm.example.com/mcp" (for logs and describe()). */
  readonly url: string;
  /** Asks the server whether it answers (an MCP ping). Fails with IL5057 when it does not, or after close(). createApp({ mcpClients }) runs it for /ready. */
  ping(): Promise<void>;
  /** Ends the MCP session (an HTTP DELETE when the server gave a session id). Calls after close() fail with IL5057. */
  close(): Promise<void>;
}

/**
 * Connects to a remote MCP server over Streamable HTTP and returns the tools named in allow as Inferlo tools.
 * Fails with IL5056 for invalid options and IL5057 when the server cannot be reached, answers with an error or does
 * not have an allowed tool.
 */
export async function mcpTools(options: McpToolsOptions): Promise<McpTools> {
  const url = checkOptions(options);
  const allow = [...options.allow];
  const maxResultBytes = options.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch = options.fetch ?? fetch;
  let sessionId: string | undefined;
  let protocolVersion: string | undefined;
  let closed = false;
  let nextId = 1;

  const failed = (message: string, fix: string) => new InferloError("IL5057", `MCP server ${url.origin}${url.pathname}: ${message}`, { status: 502, fix });

  async function send(method: string, params: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<unknown> {
    if (closed) throw failed(`${method} after close().`, "Call the tools before crm.close(), or connect again with mcpTools().");
    const isNotification = method.startsWith("notifications/");
    const id = isNotification ? undefined : nextId++;
    const headers = new Headers(typeof options.headers === "function" ? await options.headers() : options.headers);
    headers.set("content-type", "application/json");
    headers.set("accept", "application/json, text/event-stream");
    if (sessionId) headers.set("mcp-session-id", sessionId);
    if (protocolVersion) headers.set("mcp-protocol-version", protocolVersion);
    const timeout = AbortSignal.timeout(timeoutMs);
    const body = JSON.stringify({ jsonrpc: "2.0", ...(id !== undefined ? { id } : {}), method, ...(params ? { params } : {}) });
    let response: Response;
    try {
      response = await doFetch(url.href, { method: "POST", headers, body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      const reason = timeout.aborted ? `no answer within ${timeoutMs} ms` : error instanceof Error ? error.message : String(error);
      throw failed(`${method} failed: ${reason}.`, "Check that the url is the server's MCP endpoint and that it is running, or raise timeoutMs.");
    }
    const session = response.headers.get("mcp-session-id");
    if (session && !sessionId) sessionId = session;
    if (isNotification) {
      await response.body?.cancel();
      return undefined;
    }
    if (!response.ok) {
      const text = (await response.text().catch(() => "")).slice(0, 300);
      const auth = response.status === 401 || response.status === 403;
      throw failed(`${method} answered ${response.status}${text ? `: ${text}` : ""}.`, auth ? "Pass the server's credentials in headers, such as { authorization: `Bearer ${token}` }." : "Check the url and the server's logs.");
    }
    const type = response.headers.get("content-type") ?? "";
    const messages = type.includes("text/event-stream") ? await readEventStream(response, id) : [await response.json().catch(() => undefined)].flat();
    const reply = messages.find((m): m is { id?: unknown; result?: unknown; error?: { code?: number; message?: string } } => typeof m === "object" && m !== null && (m as { id?: unknown }).id === id);
    if (!reply) throw failed(`${method} got no JSON-RPC answer.`, "Check that the url is an MCP endpoint (Streamable HTTP transport).");
    if (reply.error) throw failed(`${method} failed: ${String(reply.error.message ?? "error")} (${String(reply.error.code ?? "")}).`, "Check the arguments and the server's logs.");
    return reply.result;
  }

  const init = (await send("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "inferlo", version: "1.0.0" } })) as {
    protocolVersion?: string;
    serverInfo?: { name?: string; version?: string };
  };
  protocolVersion = SUPPORTED_VERSIONS.includes(String(init?.protocolVersion)) ? String(init.protocolVersion) : PROTOCOL_VERSION;
  await send("notifications/initialized", undefined);

  const listed = new Map<string, { description?: string; inputSchema?: JSONSchema }>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const result = (await send("tools/list", cursor ? { cursor } : undefined)) as { tools?: { name?: string; description?: string; inputSchema?: JSONSchema }[]; nextCursor?: string };
    for (const t of result?.tools ?? []) if (typeof t?.name === "string") listed.set(t.name, t);
    cursor = typeof result?.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
    if (!cursor) break;
  }
  const missing = allow.filter((name) => !listed.has(name));
  if (missing.length) {
    await closeSession();
    throw failed(`it has no tool ${missing.map((n) => `"${n}"`).join(", ")} for these credentials.`, `Allow only tools the server lists: ${[...listed.keys()].slice(0, 20).join(", ") || "(none)"}. Tools that need a role are only listed for a caller with it.`);
  }

  async function closeSession(): Promise<void> {
    if (closed) return;
    closed = true;
    if (!sessionId) return;
    const headers = new Headers(typeof options.headers === "function" ? await options.headers() : options.headers);
    headers.set("mcp-session-id", sessionId);
    if (protocolVersion) headers.set("mcp-protocol-version", protocolVersion);
    // A server may not support ending sessions (405); the session is over for this client either way.
    await doFetch(url.href, { method: "DELETE", headers, signal: AbortSignal.timeout(timeoutMs) }).then((r) => r.body?.cancel(), () => undefined);
  }

  const tools = allow.map((name): ToolDef<Record<string, unknown>> => {
    const remote = listed.get(name)!;
    const schema: JSONSchema = typeof remote.inputSchema === "object" && remote.inputSchema !== null ? remote.inputSchema : { type: "object", properties: {} };
    const input: StandardSchema<Record<string, unknown>> = {
      "~standard": {
        version: 1,
        vendor: "inferlo-mcp",
        validate: (value) => {
          const issues = checkJsonSchema(schema, value, []);
          return issues.length ? { issues: issues.map((i) => ({ message: i.message, path: i.path })) } : { value: value as Record<string, unknown> };
        },
        jsonSchema: { input: () => schema },
      },
    };
    return {
      kind: "inferlo.tool",
      name,
      description: (typeof remote.description === "string" && remote.description.trim()) || `Tool ${name} of the MCP server ${url.host}`,
      input,
      handler: async ({ input: args, signal }) => {
        const result = (await send("tools/call", { name, arguments: args }, signal)) as { content?: unknown[]; structuredContent?: unknown; isError?: boolean };
        const text = limit(resultText(result), maxResultBytes);
        // A failed call goes back to the model as a failed tool result, so it can correct itself.
        if (result?.isError) throw new InferloError("IL5058", text || `${name} failed.`, { status: 424, fix: "The MCP server reported this tool call as failed; see its message." });
        return text;
      },
    };
  });

  return {
    tools,
    server: { name: String(init?.serverInfo?.name ?? ""), version: String(init?.serverInfo?.version ?? "") },
    url: `${url.origin}${url.pathname}`,
    ping: async () => void (await send("ping", undefined)),
    close: closeSession,
  };
}

function checkOptions(options: McpToolsOptions): URL {
  const problems: string[] = [];
  let url: URL | undefined;
  if (!options || typeof options !== "object") problems.push("options must be an object with url and allow");
  else {
    try {
      url = new URL(options.url);
      const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
      if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) problems.push("url must use https (http only for localhost)");
      if (url.username || url.password) problems.push("url must not contain credentials: pass them in headers");
    } catch {
      problems.push("url must be an absolute URL such as https://crm.example.com/mcp");
    }
    if (!Array.isArray(options.allow) || options.allow.length === 0) problems.push('allow must list the tools the model may call, such as ["searchCustomers"]');
    else {
      for (const name of options.allow) if (typeof name !== "string" || !TOOL_NAME.test(name)) problems.push(`allow: "${String(name)}" is not a tool name the model providers accept (letters, digits, _ and -, starting with a letter, at most 64 characters)`);
      if (new Set(options.allow).size !== options.allow.length) problems.push("allow lists a tool twice");
    }
    if (options.headers !== undefined && typeof options.headers !== "function" && (typeof options.headers !== "object" || options.headers === null)) problems.push("headers must be an object or a function that returns one");
    if (options.maxResultBytes !== undefined && !(Number.isInteger(options.maxResultBytes) && options.maxResultBytes >= 100 && options.maxResultBytes <= 10_000_000)) problems.push("maxResultBytes must be a whole number from 100 to 10000000");
    if (options.timeoutMs !== undefined && !(Number.isInteger(options.timeoutMs) && options.timeoutMs >= 1 && options.timeoutMs <= 600_000)) problems.push("timeoutMs must be a whole number of milliseconds from 1 to 600000");
    if (options.fetch !== undefined && typeof options.fetch !== "function") problems.push("fetch must be a function");
  }
  if (problems.length || !url) {
    throw new InferloError("IL5056", `Invalid mcpTools options: ${problems.join(", ")}.`, {
      fix: 'Use mcpTools({ url: "https://crm.example.com/mcp", headers: { authorization: `Bearer ${token}` }, allow: ["searchCustomers"] }).',
    });
  }
  return url;
}

/** JSON-RPC messages of a text/event-stream answer, read until the one with the request's id. */
async function readEventStream(response: Response, id: number | undefined): Promise<unknown[]> {
  const messages: unknown[] = [];
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buffer += value.replace(/\r\n?/g, "\n");
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(line.startsWith("data: ") ? 6 : 5))
          .join("\n");
        if (!data) continue;
        try {
          const parsed = JSON.parse(data) as unknown;
          for (const m of [parsed].flat()) {
            messages.push(m);
            if ((m as { id?: unknown })?.id === id) return messages;
          }
        } catch {
          // Not JSON: not a JSON-RPC message.
        }
      }
      if (done) return messages;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** The text the model gets for a tools/call result: text blocks as they are, other content as JSON. */
function resultText(result: { content?: unknown[]; structuredContent?: unknown } | undefined): string {
  const content = Array.isArray(result?.content) ? result.content : [];
  if (!content.length && result?.structuredContent !== undefined) return JSON.stringify(result.structuredContent);
  return content
    .map((block) => {
      const b = block as { type?: string; text?: unknown; mimeType?: unknown };
      if (b?.type === "text" && typeof b.text === "string") return b.text;
      if (b?.type === "image" || b?.type === "audio") return `[${b.type} ${String(b.mimeType ?? "")} not shown]`;
      return JSON.stringify(block);
    })
    .join("\n");
}

/** Cuts text to at most max bytes of UTF-8, with a note saying how much was left out. */
function limit(text: string, max: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  const note = `\n[Result cut to ${max} of ${bytes.length} bytes.]`;
  const keep = Math.max(0, max - new TextEncoder().encode(note).length);
  return new TextDecoder().decode(bytes.slice(0, keep)).replace(/�$/, "") + note;
}

const TYPE_CHECKS: Record<string, (v: unknown) => boolean> = {
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === "boolean",
  object: (v) => typeof v === "object" && v !== null && !Array.isArray(v),
  array: (v) => Array.isArray(v),
  null: (v) => v === null,
};

/**
 * Checks a value against the parts of a JSON Schema that decide its shape: type, enum, const, required, properties,
 * additionalProperties: false, items, anyOf and oneOf, and the length, size and range limits. Other keywords
 * (pattern, format, $ref) are left to the server, which validates every call itself.
 */
export function checkJsonSchema(schema: unknown, value: unknown, path: (string | number)[]): Issue[] {
  if (typeof schema !== "object" || schema === null) return [];
  const s = schema as Record<string, unknown>;
  const at = (message: string): Issue[] => [{ path, code: "invalid", message }];
  for (const key of ["anyOf", "oneOf"]) {
    const options = s[key];
    if (Array.isArray(options) && options.length && !options.some((o) => checkJsonSchema(o, value, path).length === 0)) return at("does not match any of the allowed shapes");
  }
  if (s.type !== undefined) {
    const types = [s.type].flat().map(String);
    if (!types.some((t) => TYPE_CHECKS[t]?.(value) ?? true)) return at(`expected ${types.join(" or ")}`);
  }
  if ("const" in s && JSON.stringify(s.const) !== JSON.stringify(value)) return at(`expected ${JSON.stringify(s.const)}`);
  if (Array.isArray(s.enum) && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) return at(`expected one of ${s.enum.map((e) => JSON.stringify(e)).join(", ")}`);
  const issues: Issue[] = [];
  if (typeof value === "string") {
    const length = [...value].length;
    if (typeof s.minLength === "number" && length < s.minLength) issues.push(...at(`must be at least ${s.minLength} characters`));
    if (typeof s.maxLength === "number" && length > s.maxLength) issues.push(...at(`must be at most ${s.maxLength} characters`));
  }
  if (typeof value === "number") {
    if (typeof s.minimum === "number" && value < s.minimum) issues.push(...at(`must be at least ${s.minimum}`));
    if (typeof s.maximum === "number" && value > s.maximum) issues.push(...at(`must be at most ${s.maximum}`));
    if (typeof s.exclusiveMinimum === "number" && value <= s.exclusiveMinimum) issues.push(...at(`must be more than ${s.exclusiveMinimum}`));
    if (typeof s.exclusiveMaximum === "number" && value >= s.exclusiveMaximum) issues.push(...at(`must be less than ${s.exclusiveMaximum}`));
  }
  if (Array.isArray(value)) {
    if (typeof s.minItems === "number" && value.length < s.minItems) issues.push(...at(`must have at least ${s.minItems} items`));
    if (typeof s.maxItems === "number" && value.length > s.maxItems) issues.push(...at(`must have at most ${s.maxItems} items`));
    if (typeof s.items === "object" && s.items !== null && !Array.isArray(s.items)) value.forEach((item, i) => issues.push(...checkJsonSchema(s.items, item, [...path, i])));
  }
  if (TYPE_CHECKS.object!(value)) {
    const obj = value as Record<string, unknown>;
    const properties = (typeof s.properties === "object" && s.properties !== null ? s.properties : {}) as Record<string, unknown>;
    if (Array.isArray(s.required)) for (const key of s.required) if (typeof key === "string" && obj[key] === undefined) issues.push({ path: [...path, key], code: "invalid", message: "is required" });
    for (const [key, v] of Object.entries(obj)) {
      if (Object.hasOwn(properties, key)) issues.push(...checkJsonSchema(properties[key], v, [...path, key]));
      else if (s.additionalProperties === false) issues.push({ path: [...path, key], code: "invalid", message: "is not allowed" });
      else if (typeof s.additionalProperties === "object") issues.push(...checkJsonSchema(s.additionalProperties, v, [...path, key]));
    }
  }
  return issues;
}
