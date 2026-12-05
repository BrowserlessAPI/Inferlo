/**
 * inferlo client: writes a typed fetch client for an app's HTTP routes as one TypeScript file with no imports,
 * for front ends and services that cannot import the app's route files (those use serviceClient instead).
 *
 *   inferlo client --out src/client.ts
 *
 *   import { createClient } from "./client.ts";
 *   const api = createClient({ baseUrl: "https://api.example.com", token: () => session.token });
 *   const note = await api.getNote({ params: { id } });
 *
 * Every call takes the route's own shape ({ params, query, body }, like serviceClient and the handler's ctx) and
 * returns the route's response type. Types come from the route's t.* schemas: request types as the route accepts
 * them (fields with defaults may be left out, dates may be Date objects), response types as JSON sends them (dates
 * are ISO strings). A route without a `response` schema answers `unknown`.
 */
import { InferloError } from "./errors.ts";
import type { App } from "./app.ts";
import { toolName } from "./mcp.ts";
import type { RouteDef } from "./route.ts";
import { containsFile, type AnySchema } from "./schema.ts";

type Mode = "input" | "output";

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function key(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

/** A JSDoc comment, or nothing. Comment terminators in descriptions are broken up. */
function doc(text: string | undefined, indent: string): string {
  if (!text) return "";
  const lines = text.replace(/\*\//g, "*\\/").split(/\r?\n/);
  if (lines.length === 1) return `${indent}/** ${lines[0]} */\n`;
  return `${indent}/**\n${lines.map((l) => `${indent} *${l ? ` ${l}` : ""}`).join("\n")}\n${indent} */\n`;
}

/** The TypeScript type of a value of this schema, as sent to the route (input) or as answered in JSON (output). */
export function schemaType(schema: AnySchema, mode: Mode, indent = ""): string {
  const def = schema.def;
  let type: string;
  switch (def.kind) {
    case "string":
    case "text":
    case "email":
    case "url":
    case "uuid":
    case "ref":
      type = "string";
      break;
    case "number":
    case "int":
      type = "number";
      break;
    case "boolean":
      type = "boolean";
      break;
    case "date":
      type = mode === "input" ? "string | Date" : "string";
      break;
    case "enum":
    case "literal":
      type = (def.values ?? []).map((v) => JSON.stringify(v)).join(" | ") || "never";
      break;
    case "array": {
      const item = schemaType(def.item!, mode, indent);
      type = /^[A-Za-z]+$/.test(item) ? `${item}[]` : `Array<${item}>`;
      break;
    }
    case "vector":
      type = "number[]";
      break;
    case "file":
      type = mode === "input" ? "Blob" : "unknown";
      break;
    case "object":
      type = objectType(schema, mode, indent);
      break;
    case "json":
    case "any":
      type = "unknown";
      break;
  }
  if (def.nullable && type !== "unknown") type = `${type} | null`;
  return type;
}

function objectType(schema: AnySchema, mode: Mode, indent: string): string {
  const inner = `${indent}  `;
  const lines: string[] = [];
  for (const [name, field] of Object.entries(schema.def.shape ?? {})) {
    // Fields the framework fills in (id, createdAt, updatedAt, tenantId) are never accepted as input.
    if (mode === "input" && field.def.system) continue;
    const optional = field.def.optional || (mode === "input" && field.def.hasDefault);
    lines.push(`${doc(field.def.description, inner)}${inner}${key(name)}${optional ? "?" : ""}: ${schemaType(field, mode, inner)};`);
  }
  return lines.length ? `{\n${lines.join("\n")}\n${indent}}` : "{}";
}

/** true when an object schema has a field that must be sent. */
function hasRequired(schema: AnySchema): boolean {
  return Object.values(schema.def.shape ?? {}).some((f) => !f.def.system && !f.def.optional && !f.def.hasDefault);
}

function pathParams(path: string): string[] {
  return path
    .split("/")
    .filter((p) => p.startsWith(":") || p === "*")
    .map((p) => (p === "*" ? p : p.slice(1)));
}

function camel(name: string): string {
  const out = name.replace(/[^A-Za-z0-9_$]+/g, "_").replace(/_+([A-Za-z0-9])/g, (_, c: string) => c.toUpperCase()).replace(/_+$/, "");
  return /^[0-9]/.test(out) ? `_${out}` : out || "root";
}

/** The routes a client can call: HTTP routes, without WebSocket routes and incoming webhooks (called by other services, signed). */
export function clientRoutes(app: App<any>): RouteDef[] {
  return app.routes.filter((r) => !r.websocket && !r.options.webhook);
}

/** Method names: the route's export name (listNotes), or one made from its method and path (getNotesId). */
function methodNames(routes: RouteDef[]): string[] {
  const names = routes.map((r) => camel(r.name ?? toolName(r)));
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const out = names.map((n, i) => {
    const version = routes[i]!.version;
    return counts.get(n)! > 1 && version ? `${n}${camel(`_${version}`)}` : n;
  });
  const seen = new Map<string, RouteDef>();
  out.forEach((n, i) => {
    const other = seen.get(n);
    if (other) {
      const route = routes[i]!;
      throw new InferloError("IL8013", `Two routes get the client method name "${n}": ${other.method} ${other.path} and ${route.method} ${route.path}.`, {
        status: 400,
        fix: "Export each route under its own name (export const listArchivedNotes = route.get(...)) and pass the module to createApp({ routes }).",
      });
    }
    seen.set(n, routes[i]!);
  });
  return out;
}

const RUNTIME = `export interface ClientOptions {
  /** Where the API is reached, with any path prefix it is mounted under: "https://api.example.com". */
  baseUrl: string;
  /** Sent as Authorization: Bearer <token>. A function is called before every request (for tokens that are refreshed). */
  token?: string | (() => string | undefined | null | Promise<string | undefined | null>);
  /** Headers sent on every request. */
  headers?: Record<string, string>;
  /**
   * Browser apps signed in with sessions(): sends the session cookie (credentials: "include") and, on POST, PUT, PATCH
   * and DELETE, the CSRF token from the inferlo_session_csrf cookie in the X-CSRF-Token header.
   */
  cookies?: boolean;
  /** The fetch to use. Default globalThis.fetch; pass app.fetch to call an app in the same process (tests). */
  fetch?: (request: Request) => Promise<Response>;
}

/** Options of one call, next to its params, query and body. */
export interface CallOptions {
  /** Cancels the call. */
  signal?: AbortSignal;
  /** Headers for this call, such as { "Idempotency-Key": crypto.randomUUID() }. */
  headers?: Record<string, string>;
}

/** An error answer from the API (status 400 or more), with the Inferlo error code, message and fix. */
export class ApiError extends Error {
  /** The HTTP status. */
  readonly status: number;
  /** The Inferlo error code, such as "IL1001" (validation failed) or "IL3001" (sign in required). */
  readonly code: string;
  readonly fix: string | undefined;
  readonly details: unknown;
  /** The X-Request-Id of the answer, to find the request in the server's logs. */
  readonly requestId: string | undefined;
  constructor(status: number, code: string, message: string, fix: string | undefined, details: unknown, requestId: string | undefined) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fix = fix;
    this.details = details;
    this.requestId = requestId;
  }
}

type Input = { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown } & CallOptions;

function text(value: unknown): string {
  return value instanceof Date ? value.toISOString() : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
}

function csrfToken(): string | undefined {
  const cookie = (globalThis as { document?: { cookie?: string } }).document?.cookie ?? "";
  const match = /(?:^|;\\s*)inferlo_session_csrf=([^;]*)/.exec(cookie);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

async function call(options: ClientOptions, method: string, path: string, multipart: boolean, input: Input = {}): Promise<unknown> {
  const filled = path.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => {
    const value = input.params?.[name];
    if (value === undefined || value === null || value === "") throw new TypeError(\`\${method} \${path} needs params.\${name}.\`);
    return encodeURIComponent(text(value));
  }).replace(/\\/\\*$/, () => {
    // A wildcard route (/files/*): params["*"] is the rest of the path, each segment encoded.
    const rest = input.params?.["*"];
    if (rest === undefined || rest === null) throw new TypeError(\`\${method} \${path} needs params["*"].\`);
    return "/" + text(rest).split("/").map(encodeURIComponent).join("/");
  });
  const url = new URL(options.baseUrl.replace(/\\/+$/, "") + filled);
  for (const [name, value] of Object.entries(input.query ?? {})) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(name, text(item));
  }
  const headers: Record<string, string> = { accept: "application/json", ...options.headers, ...input.headers };
  const token = typeof options.token === "function" ? await options.token() : options.token;
  if (token) headers.authorization = \`Bearer \${token}\`;
  if (options.cookies && method !== "GET") {
    const csrf = csrfToken();
    if (csrf) headers["x-csrf-token"] = csrf;
  }
  let body: BodyInit | undefined;
  if (input.body !== undefined && method !== "GET") {
    if (multipart) {
      const form = new FormData();
      for (const [name, value] of Object.entries(input.body as Record<string, unknown>)) {
        if (value === undefined) continue;
        for (const item of Array.isArray(value) && value.some((v) => v instanceof Blob) ? value : [value]) {
          form.append(name, item instanceof Blob ? item : text(item));
        }
      }
      body = form;
    } else {
      headers["content-type"] = "application/json";
      body = JSON.stringify(input.body);
    }
  }
  const init: RequestInit = { method, headers, body: body ?? null, signal: input.signal ?? null };
  if (options.cookies) init.credentials = "include";
  const request = new Request(url, init);
  const response = await (options.fetch ?? ((r: Request) => globalThis.fetch(r)))(request);
  const json = (response.headers.get("content-type") ?? "").includes("json");
  if (!response.ok) {
    const answer = json ? ((await response.json().catch(() => undefined)) as { error?: { code?: string; message?: string; fix?: string; details?: unknown } } | undefined) : undefined;
    const error = answer?.error;
    throw new ApiError(response.status, error?.code ?? \`HTTP_\${response.status}\`, error?.message ?? \`\${method} \${path} answered \${response.status}.\`, error?.fix, error?.details, response.headers.get("x-request-id") ?? undefined);
  }
  if (response.status === 204 || response.status === 205) return undefined;
  if (json) return response.json();
  // Streams, files and other answers that are not JSON: the Response itself.
  return response;
}
`;

export interface GenerateClientOptions {
  /** The command that wrote the file, for its header. */
  command?: string;
}

/** The source of client.ts for an app. */
export function generateClient(app: App<any>, options: GenerateClientOptions = {}): string {
  const routes = clientRoutes(app);
  const names = methodNames(routes);
  const types: string[] = [];
  const methods: string[] = [];
  const table: string[] = [];
  routes.forEach((route, i) => {
    const name = names[i]!;
    const o = route.options;
    const parts: string[] = [];
    let required = false;
    const paramNames = pathParams(route.path);
    if (paramNames.length || o.params) {
      const params = o.params
        ? schemaType(o.params, "input", "      ")
        : `{ ${paramNames.map((p) => `${key(p)}: string`).join("; ")} }`;
      parts.push(`      params: ${params};`);
      required = true;
    }
    if (o.query) {
      const req = hasRequired(o.query);
      parts.push(`      query${req ? "" : "?"}: ${schemaType(o.query, "input", "      ")};`);
      required ||= req;
    }
    if (o.body) {
      const req = !o.body.def.optional;
      parts.push(`      body${req ? "" : "?"}: ${schemaType(o.body, "input", "      ")};`);
      required ||= req;
    }
    const input = parts.length ? `{\n${parts.join("\n")}\n    }` : "{}";
    const output = o.response ? schemaType(o.response, "output", "    ") : "unknown";
    const summary = [o.summary, o.description].filter(Boolean).join("\n\n");
    types.push(`${doc(`${route.method} ${route.path}`, "  ")}  ${key(name)}: {\n    input: ${input};\n    output: ${output};\n  };`);
    const deprecated = o.deprecated ? "\n\n@deprecated" + (typeof o.deprecated === "object" && o.deprecated.sunset ? ` Stops working on ${String(o.deprecated.sunset)}.` : "") : "";
    methods.push(
      `${doc(`${summary ? `${summary} ` : ""}(${route.method} ${route.path})${deprecated}`, "  ")}  ${key(name)}(input${required ? "" : "?"}: Routes[${JSON.stringify(name)}]["input"] & CallOptions): Promise<Routes[${JSON.stringify(name)}]["output"]>;`,
    );
    table.push(`  ${key(name)}: [${JSON.stringify(route.method)}, ${JSON.stringify(route.path)}, ${containsFile(o.body ?? NO_BODY) ? "true" : "false"}],`);
  });
  const header = `// Typed client for ${app.name} ${app.version}, written by \`${options.command ?? "inferlo client"}\`. Do not edit: run the command again after changing routes.\n`;
  return `${header}
${RUNTIME}
/** Each route's input ({ params, query, body }) and output (the JSON answer). */
export interface Routes {
${types.join("\n")}
}

export interface Client {
${methods.join("\n")}
}

const routes: Record<string, readonly [method: string, path: string, multipart: boolean]> = {
${table.join("\n")}
};

/** A typed client for the API: one method per route. */
export function createClient(options: ClientOptions): Client {
  const client: Record<string, (input?: Input) => Promise<unknown>> = {};
  for (const [name, [method, path, multipart]] of Object.entries(routes)) client[name] = (input?: Input) => call(options, method, path, multipart, input);
  return client as unknown as Client;
}
`;
}

const NO_BODY = { def: { kind: "json", optional: true, nullable: false, hasDefault: false } } as AnySchema;
