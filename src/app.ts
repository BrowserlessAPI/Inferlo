/**
 * createApp wires models, routes, database, auth and AI together and gives you a standard
 * fetch(Request) => Response handler that runs on Node, Bun, Deno and edge runtimes.
 */
import { bindTools, createAI, type AI, type AIConfig, type StreamResult, type ToolRunner, type Usage } from "./ai/index.ts";
import { memory } from "./db/memory.ts";
import { createAudit } from "./audit.ts";
import { readEnv } from "./env.ts";
import { checkStorageStore, createStorage, type Storage, type StorageStore } from "./storage.ts";
import { checkMailer, createMail, type Mailer } from "./mail.ts";
import type { AppMail } from "./route.ts";
import { beginIdempotency, checkRouteIdempotency, IDEMPOTENCY_HEADER } from "./idempotency.ts";
import { checkRouteWebhook, verifyWebhook } from "./webhook.ts";
import { checkRouteCache, createCache, databaseCacheStore, etagFor, etagMatches, memoryCacheStore, resolveCacheConfig, routeCacheKey, type Cache, type CacheConfig, type CachedResponse } from "./cache.ts";
import { bindDb, checkTenantId, createDb, guardAdapter, type Db, type TenantScope } from "./db/table.ts";
import type { Adapter } from "./db/types.ts";
import { describeApp, type AppDescription } from "./describe.ts";
import { InferloError, didYouMean, suggest } from "./errors.ts";
import { callTool, handleMcp, toolDefinition } from "./mcp.ts";
import type { McpTools } from "./ai/mcp-client.ts";
import type { AnyModel } from "./model.ts";
import { buildOpenAPI } from "./openapi.ts";
import { collectRoutes, type AnyContext, type AppDb, type AppUser, type Method, type RouteDef, type Socket } from "./route.ts";
import { createSocketHub, type AppSockets } from "./sockets.ts";
import { checkSocketsConfig, redisSocketRelay, type SocketsConfig } from "./redis-sockets.ts";
import { bunUpgrader, denoUpgrader, upgraders, upgrades, validKey, type SocketListener, type SocketTransport } from "./websocket.ts";
import { checkRedisClient, pingRedis, redisCacheStore, redisMissing, redisPrefix, redisRateLimitStore, type RedisClient } from "./redis.ts";
import { checkRateLimit, databaseRateLimitStore, memoryRateLimitStore, rateLimitResult, windowMs, type RateLimitConfig, type RateLimitStore } from "./rate-limit.ts";
import { clientIp, clientIps, clientSignals, keepEventStreamOpen, platformWaitUntil } from "./client-ip.ts";
import { redisJobStore } from "./redis-jobs.ts";
import { knownBodies } from "./response-body.ts";
import { checkFileContents, checkFileFields, fileBudget, isMultipart, readMultipart } from "./files.ts";
import { collectCrons, collectJobs, collectSubscriptions, createJobs, jobQueueName, jobStoreFor, stopWorkers, withTenant, type AppJobs, type Jobs, type JobQueueConfig, type JobSource } from "./jobs.ts";
import { checkEventsConfig, invalidTransport, type AppEvents, type Events, type EventsConfig, type EventTransport } from "./events.ts";
import { redisEventTransport } from "./redis-events.ts";
import type { Server } from "./serve.ts";
import { responseIssues, Schema, ValidationError, type AnySchema, type Issue } from "./schema.ts";
import { createRedactor, redactingLogger, redactValues, secretsOf } from "./redact.ts";
import { checkLogger, defaultLogger, loggingOptions, REQUEST_ID, type ErrorInfo, type LogFields, type LoggingConfig, type OnError } from "./logging.ts";
import { clientTracing, jobTracing, requestTracing, traceAdapter, traceFields, type OtelSpan, type TracingConfig } from "./tracing.ts";
import { resolveDeprecation, type ResolvedDeprecation } from "./deprecation.ts";
import { createMetrics, hasMetricsToken, resolveMetrics, type AppMetrics, type MetricsConfig } from "./metrics.ts";
import { INFERLO_VERSION } from "./describe.ts";
import { registerRequestMatcher } from "./request-matcher.ts";
import { registerRequestRunner } from "./request-runner.ts";
import { versionDocPath, versionsOf } from "./api-version.ts";
import { resolveModules, type AnyModule, type ModuleInfo, type ModuleModels } from "./module.ts";
import { isPermissions, type Permissions } from "./permissions.ts";
import { compressResponse, resolveCompression, type CompressionConfig } from "./compression.ts";
import { applySecureHeaders, resolveSecureHeaders, type SecureHeadersConfig } from "./secure-headers.ts";
import { agentJob, checkAgentStore, collectAgents, createAgents, type AgentSource, type AppAgents } from "./agents.ts";

export interface AuthConfig {
  /** Return the signed-in user for this request, or null. */
  resolve(req: Request, ctx: { db: AppDb; url: URL }): AppUser | null | undefined | Promise<AppUser | null | undefined>;
  /** Roles of a user, checked when a route uses auth: "<role>". Default: user.roles ?? []. */
  roles?(user: AppUser): string[];
  /**
   * The tenant (organisation, workspace, customer) a user belongs to, for tenant-scoped models
   * (model(name, fields, { tenant: true })): ctx.db filters and stamps their rows with it.
   * Default: user.tenantId. Return null for a user without a tenant.
   */
  tenant?(user: AppUser): string | null | undefined;
}

export interface CorsConfig {
  /** Allowed origins, or "*". */
  origin: string | string[];
  credentials?: boolean;
  headers?: string[];
  maxAge?: number;
}

export interface MiddlewareContext {
  req: Request;
  url: URL;
  state: Record<string, unknown>;
  /** This request's id, sent back in the X-Request-Id header and added to its log entries. */
  requestId: string;
}
export type Middleware = (ctx: MiddlewareContext, next: () => Promise<Response>) => Promise<Response>;

/**
 * Where the app writes logs. fields holds structured values such as requestId (a request's log entries)
 * or method, path, status and durationMs (request logs); loggers that only take two arguments ignore them.
 */
export interface Logger {
  info(message: string, data?: unknown, fields?: LogFields): void;
  error(message: string, data?: unknown, fields?: LogFields): void;
}

/** A readiness check: resolve (or return) when the dependency is usable, throw when it is not. */
export type HealthCheck = () => unknown | Promise<unknown>;

export interface HealthConfig {
  /** Liveness endpoint: 200 while the process can answer requests. Default "/health". */
  path?: string;
  /** Readiness endpoint: 200 when every check passes, 503 otherwise. Default "/ready". */
  readyPath?: string;
  /** Your own checks, by name ("database", "ai" and, with createApp({ redis }), "redis" are built in): { search: () => search.ping() }. */
  checks?: Record<string, HealthCheck>;
  /** Time each check may take before it fails. Default 5000 ms. */
  timeoutMs?: number;
}

export interface CheckResult {
  status: "ok" | "error";
  durationMs: number;
  /** "Check failed." unless the check threw an exposed InferloError (httpError) or exposeErrors is on. */
  error?: string;
}

export interface CloseOptions {
  /**
   * Keep serving requests for this long after /ready starts answering 503, so load balancers stop sending
   * traffic first (for example a few seconds more than the readiness probe period). Default 0.
   */
  delayMs?: number;
  /** Longest wait for in-flight requests, waitUntil tasks and the running job before closing anyway. Default 10000. */
  timeoutMs?: number;
}

export interface ReadinessReport {
  status: "ready" | "not_ready";
  checks: Record<string, CheckResult>;
}

/** Anything that contains routes: a route, an array, or a module (import * as tickets from "./routes/tickets.ts"). */
export type RouteSource = RouteDef | readonly RouteSource[] | { readonly [name: string]: unknown };

export interface AppConfig<Models extends readonly AnyModel[], Modules extends readonly AnyModule[] = readonly AnyModule[]> {
  /** Shown in OpenAPI, MCP and describe. */
  name?: string;
  version?: string;
  description?: string;
  models?: Models;
  /**
   * Feature modules from module("billing", { imports, models, routes, jobs, provides }). Their models, routes
   * and jobs join the app's own; every module a module imports must be listed here too.
   */
  modules?: Modules;
  routes?: RouteSource[];
  /** Background jobs, crons and event subscriptions: jobs, cron(schedule, job) and on(event, job) values, arrays or modules (import * as jobs from "./jobs.ts"). */
  jobs?: JobSource[];
  /** Where queued jobs are kept: { store: "memory" } (default) or { store: "database" } (Postgres or MySQL table inferlo_jobs, shared by every instance). */
  jobQueue?: JobQueueConfig;
  /**
   * Durable agents: agent(name, { model, system, tools, input }) values, arrays or modules (import * as agents from
   * "./agents.ts"). Start runs with ctx.agents.start(agent, input); they run where jobs run, with their steps stored.
   */
  agents?: AgentSource[];
  /**
   * Events between services: { transport: "redis" } sends published events through Redis Streams (needs redis and
   * name), so every service with an on(event, job) subscription gets them. Default: events stay in this app.
   */
  events?: EventsConfig;
  /**
   * Where ctx.cache and app.cache keep entries: { store: "memory" } (default), { store: "database" } (Postgres or MySQL
   * table inferlo_cache) or { store: "redis" } (createApp({ redis })), both shared by every instance.
   */
  cache?: CacheConfig;
  /**
   * Where ctx.storage and app.storage keep files: diskStorage({ dir: "./uploads" }), memoryStorage() in tests, or
   * your own StorageStore. Without it, ctx.storage throws IL6037.
   */
  storage?: StorageStore;
  /**
   * Email for ctx.mail and app.mail: mail({ smtp: settings.SMTP_URL, from: "Acme <no-reply@acme.com>", templates }),
   * mail({ transport: memoryMail(), from }) in tests. Without it, ctx.mail.send() throws IL6069.
   */
  mail?: Mailer<any>;
  /** Database adapter. Default: memory(). Use postgres() from "@browserlessapi/inferlo/postgres" in production. */
  db?: Adapter;
  auth?: AuthConfig;
  /** Named permissions from permissions({ ... }), required when a route sets permission. */
  permissions?: Permissions<any>;
  ai?: AIConfig;
  cors?: boolean | CorsConfig;
  middleware?: Middleware[];
  /** Path for the OpenAPI document, or false to disable. Default "/openapi.json". */
  openapi?: string | false;
  /** Path for the MCP endpoint, or false to disable. Default "/mcp" when any route sets tool. */
  mcp?: string | false;
  /**
   * Remote MCP servers the app's AI calls use, from await mcpTools({ url, allow }): app.close() ends their sessions,
   * describe() lists them with their allowed tools, and /ready pings them (the "mcp" check).
   */
  mcpClients?: readonly McpTools[];
  /** Maximum request body in bytes. Default 1 MiB. */
  maxBodySize?: number;
  /**
   * A connected Redis client (createClient() from the redis package, after await client.connect()), for
   * rateLimit: { store: "redis" } and cache: { store: "redis" }. /ready checks that it answers. Inferlo never closes it: call client.close()
   * after app.close().
   */
  redis?: RedisClient;
  /**
   * WebSocket broadcasts across instances: { transport: "redis", subscriber: await redis.duplicate().connect() }
   * publishes every sockets.broadcast through Redis Pub/Sub (needs redis and name), so it reaches the sockets of
   * every instance. Default: broadcasts reach the sockets of this process only.
   */
  sockets?: SocketsConfig;
  /**
   * Where route rateLimit counts are kept: { store: "memory" } (default), { store: "database" } (Postgres or MySQL) or
   * { store: "redis" } (createApp({ redis })), both shared by every instance.
   */
  rateLimit?: RateLimitConfig;
  /**
   * Behind a load balancer or proxy that sets X-Forwarded-For: true uses its first address as the client IP
   * (for rateLimit by "ip"). Default false, because clients can send that header themselves.
   */
  trustProxy?: boolean;
  /**
   * Health endpoints for load balancers and orchestrators: GET /health (liveness) and GET /ready (readiness:
   * the database, the AI configuration and your checks). Public, never cached. Off by default.
   */
  health?: boolean | HealthConfig;
  /**
   * Security headers sent on every response that does not set them itself: Content-Security-Policy,
   * Cross-Origin-Opener-Policy, Cross-Origin-Resource-Policy, Referrer-Policy, X-Content-Type-Options,
   * X-Frame-Options, and Strict-Transport-Security over HTTPS. Change one by name, false leaves it out:
   * { "X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": false }. false sends none. Default true.
   */
  secureHeaders?: boolean | SecureHeadersConfig;
  /**
   * Compress answers with gzip or deflate when the client accepts it (Accept-Encoding): text, JSON, JavaScript,
   * XML and SVG answers of at least threshold bytes (default 1024). Server-Sent Events, HEAD requests and answers
   * with a Content-Encoding or Cache-Control: no-transform are never compressed. true or { threshold, encodings }.
   * Default false (most deployments compress at the proxy or CDN).
   */
  compression?: boolean | CompressionConfig;
  /**
   * Longest time in milliseconds a route may take (reading the body and running the handler) before it answers
   * 503 IL2007 and ctx.signal is aborted. Routes can set their own timeoutMs. false turns it off. Default 60000.
   */
  requestTimeoutMs?: number | false;
  /**
   * Check each JSON answer of a route with a response schema against it: "warn" logs IL2016 once per route,
   * "error" answers 500 IL2016 (for tests), false skips the check. Default: "warn", or false when the environment
   * (INFERLO_ENV, then NODE_ENV) is "production".
   */
  validateResponses?: "warn" | "error" | false;
  /**
   * More values to hide from logs, besides credentials Inferlo finds itself (authorization and cookie headers,
   * tokens, API keys, passwords in URLs) and the AI provider keys: your config() result (its secrets) or
   * strings: redact: [settings, process.env.WEBHOOK_SECRET]. They are replaced with "[redacted]".
   */
  redact?: readonly (string | object | undefined | null)[];
  /** Include error messages of unexpected (500) errors in responses. Default false. */
  exposeErrors?: boolean;
  /** Your own logger: { info(message, data, fields), error(message, data, fields) }. For pino, use pinoLogger(pino()) from "@browserlessapi/inferlo/pino"; for winston, winstonLogger(log) from "@browserlessapi/inferlo/winston". */
  logger?: Logger;
  /**
   * The built-in logger's format ("text" or "json", one object per line) and request logs (requests: true logs
   * each request's id, method, path, status and duration). Every response has an X-Request-Id header.
   */
  logging?: LoggingConfig;
  /**
   * Called with every unexpected error (500 answers, failed WebSocket messages and failed job attempts) after it is
   * logged, with where it happened: { source, requestId, method, path, route, userId, tenantId, traceId, job, jobId,
   * attempt, final }. Errors are redacted first. Use it to report errors to Sentry (sentryOnError(Sentry) from
   * "@browserlessapi/inferlo/sentry") or another error tracker. A hook that throws is logged and never changes the answer.
   */
  onError?: OnError;
  /**
   * Prometheus metrics at GET /metrics: requests by route and status with durations, job runs, and AI calls,
   * tokens and cost per alias. { token } requires Authorization: Bearer <token>; without it the endpoint is
   * public, so keep it off the internet. Off by default.
   */
  metrics?: boolean | MetricsConfig;
  /**
   * OpenTelemetry tracing: import * as otel from "@opentelemetry/api", then tracing: { api: otel }. Every request
   * gets a server span that continues the caller's trace, and log entries get traceId and spanId. AI calls and
   * database queries inside it get client spans (model, tokens and cost; table and operation). Off by default.
   */
  tracing?: TracingConfig;
}

interface CompiledRoute {
  def: RouteDef;
  regex: RegExp;
  keys: string[];
  score: number;
}

export interface RequestOptions {
  method?: Method | Lowercase<Method> | "OPTIONS" | "HEAD";
  headers?: Record<string, string>;
  /** JSON body. */
  json?: unknown;
  body?: BodyInit;
  query?: Record<string, string | number | boolean | undefined>;
  /** Run as this user, skipping auth.resolve (tests only, never reachable over HTTP). */
  as?: AppUser | null;
}

export interface App<Models extends readonly AnyModel[]> {
  readonly name: string;
  readonly version: string;
  readonly routes: readonly RouteDef[];
  /** Every model: createApp({ models }) and then the models of each module. */
  readonly models: Models;
  /** The feature modules from createApp({ modules }). */
  readonly modules: readonly AnyModule[];
  readonly db: Db<Models>;
  readonly ai: AI;
  /** Background jobs: app.jobs.enqueue(job, input), app.jobs.start() to run them, app.jobs.runDue() in tests. */
  readonly jobs: AppJobs;
  /** Events: app.events.publish(orderPaid, payload) queues the jobs subscribed with on(event, job) in createApp({ jobs }). */
  readonly events: AppEvents;
  /** Durable agents: app.agents.start(agent, input) queues a run, app.agents.get(id) returns its status, steps, usage and output. */
  readonly agents: AppAgents;
  /** The app cache, the same as ctx.cache: await app.cache.getOrSet(key, { ttlMs, tags }, compute), app.cache.invalidate(tag). */
  readonly cache: Cache;
  /** Files, the same as ctx.storage: await app.storage.put(key, file), app.storage.get(key), app.storage.delete(key). */
  readonly storage: Storage;
  /** Email, the same as ctx.mail: await app.mail.send({ to, template: "welcome", data: { name } }). */
  readonly mail: Omit<AppMail, "transport"> & { readonly transport: string | null };
  /** WebSocket rooms: await app.sockets.broadcast(room, data, { tenantId }) sends to the sockets that joined it in this process. */
  readonly sockets: AppSockets;
  /** Standard fetch handler: export default app works on Bun, Deno and Cloudflare Workers. */
  fetch(req: Request, ...rest: unknown[]): Promise<Response>;
  /** In-process request for tests: await app.request("/tickets", { method: "POST", json: {...}, as: user }). */
  request(path: string, options?: RequestOptions): Promise<Response>;
  /** Start an HTTP server (Node, Bun or Deno). */
  listen(port?: number, hostname?: string): Promise<{ port: number; close(): Promise<void> }>;
  /** Run the readiness checks (the same report as GET /ready, also when health is off). */
  checkReady(): Promise<ReadinessReport>;
  /** True once app.close() was called: /ready answers 503. */
  readonly closing: boolean;
  /**
   * Graceful shutdown, for SIGTERM: /ready answers 503, then (after delayMs) new requests get 503 IL2006,
   * in-flight requests, waitUntil tasks and the job workers from app.jobs.start() finish (up to timeoutMs),
   * servers from app.listen() close, then the database. Calling it again returns the same promise.
   */
  close(options?: CloseOptions): Promise<void>;
  /** Machine-readable map of the whole app: routes, models, auth and AI. */
  describe(): AppDescription;
  /** The OpenAPI 3.1 document: every route, or with { version: "v1" } the routes of apiVersion("v1", ...) and the routes outside every version. */
  openapi(options?: { version?: string }): Record<string, unknown>;
}

const testUsers = new WeakMap<Request, AppUser | null>();

function compile(def: RouteDef): CompiledRoute {
  if (!def.path.startsWith("/")) {
    throw new InferloError("IL6003", `Route path "${def.path}" must start with "/".`, { fix: `Use "/${def.path}".` });
  }
  const keys: string[] = [];
  let score = 0;
  const parts = def.path.split("/").filter(Boolean);
  const pattern = parts
    .map((part, i) => {
      if (part === "*" && i === parts.length - 1) {
        keys.push("*");
        return "(?:/(.*))?";
      }
      if (part.startsWith(":")) {
        keys.push(part.slice(1));
        score += 1;
        return "/([^/]+)";
      }
      score += 3;
      return "/" + part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return { def, regex: new RegExp(`^${pattern || ""}/?$`), keys, score: score * 10 + parts.length };
}


function corsHeaders(config: CorsConfig, origin: string | null): Record<string, string> {
  const allowed = config.origin === "*" ? "*" : origin && (Array.isArray(config.origin) ? config.origin : [config.origin]).includes(origin) ? origin : null;
  if (!allowed) return {};
  const h: Record<string, string> = { "access-control-allow-origin": allowed, vary: "origin" };
  if (config.credentials) h["access-control-allow-credentials"] = "true";
  return h;
}

async function readBody(req: Request, limit: number, signal?: AbortSignal): Promise<string> {
  return new TextDecoder().decode(await readBytes(req, limit, signal));
}

async function readBytes(req: Request, limit: number, signal?: AbortSignal): Promise<Uint8Array> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > limit) throw new InferloError("IL2004", `Request body is larger than ${limit} bytes.`, { status: 413 });
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  // Stop reading a slow body once the request timed out.
  signal?.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new InferloError("IL2004", `Request body is larger than ${limit} bytes.`, { status: 413 });
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return all;
}

function queryObject(url: URL): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(key);
    out[key] = all.length > 1 ? all : all[0]!;
  }
  return out;
}

/** Sets a header unless the response already has it; copies responses with immutable headers. */
function withHeader(response: Response, name: string, value: string): Response {
  if (response.headers.has(name)) return response;
  try {
    response.headers.set(name, value);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    copy.headers.set(name, value);
    return copy;
  }
}

function json(data: unknown, status: number, headers: Headers): Response {
  headers.set("content-type", "application/json; charset=utf-8");
  const text = JSON.stringify(data);
  const response = new Response(text, { status, headers });
  knownBodies.set(response, text);
  return response;
}

export function createApp<const Models extends readonly AnyModel[] = [], const Modules extends readonly AnyModule[] = []>(
  config: AppConfig<Models, Modules> = {},
): App<[...Models, ...ModuleModels<Modules>]> {
  // Everything the app logs goes through the redactor: credentials and secrets never reach the logs.
  const redactor = createRedactor([...redactValues(config.redact), ...Object.values(config.ai?.providers ?? {}).flatMap((p) => secretsOf(p))]);
  const logging = loggingOptions(config.logging, config.logger !== undefined);
  checkLogger(config.logger);
  if (config.onError !== undefined && typeof config.onError !== "function") {
    throw new InferloError("IL6055", `createApp({ onError }) must be a function, got ${config.onError === null ? "null" : typeof config.onError}.`, {
      fix: 'Pass a function: createApp({ onError: (error, info) => tracker.report(error, info) }), or sentryOnError(Sentry) from "@browserlessapi/inferlo/sentry".',
    });
  }
  const logger: Logger = redactingLogger(config.logger ?? defaultLogger(logging.format, config.name ?? "inferlo-app"), redactor);
  /** Hands an unexpected error to createApp({ onError }); the hook never breaks the request or job it came from. */
  const reportError = (error: unknown, info: ErrorInfo): void => {
    const hook = config.onError;
    if (!hook) return;
    const failed = (hookError: unknown) => logger.error("createApp({ onError }) failed", hookError, info.requestId ? { requestId: info.requestId } : undefined);
    try {
      const result = hook(redactor.value(error), info);
      if (result && typeof (result as Promise<void>).then === "function") (result as Promise<void>).then(undefined, failed);
    } catch (hookError) {
      failed(hookError);
    }
  };
  const tracing = requestTracing(config.tracing, config.name ?? "inferlo-app", config.version ?? "0.0.0");
  const tracingApi = tracing ? config.tracing!.api : undefined;
  // The server span of each request, for errors recorded while it runs.
  const requestSpans = new WeakMap<Request, OtelSpan>();
  const { modules, modelOwner } = resolveModules(config.modules, config.models ?? []);
  const models = [...(config.models ?? []), ...modules.flatMap((m) => m.models)] as unknown as [...Models, ...ModuleModels<Modules>];
  const modelNames = new Set<string>();
  for (const m of models) {
    if (modelNames.has(m.name)) throw new InferloError("IL6004", `Two models are named "${m.name}".`, { fix: "Model names must be unique." });
    modelNames.add(m.name);
  }
  for (const m of models) {
    for (const [field, schema] of Object.entries(m.fields as Record<string, AnySchema>)) {
      const ref = schema.def.refTable;
      if (ref && !modelNames.has(ref)) {
        throw new InferloError("IL6005", `${m.name}.${field} references "${ref}", which is not a registered model.${didYouMean(ref, modelNames)}`, {
          fix: `Add the "${ref}" model to createApp({ models: [...] }) or fix the name in t.ref().`,
        });
      }
    }
  }

  // Routes of the app itself, then each module's; routeModule remembers which module a route came from.
  const routeModule = new Map<RouteDef, string>();
  const routes = collectRoutes(config.routes);
  for (const m of modules) {
    for (const r of collectRoutes(m.routes as RouteSource[])) {
      routeModule.set(r, m.name);
      routes.push(r);
    }
  }
  const compiled = routes.map(compile).sort((a, b) => b.score - a.score);
  const signatures = new Map<string, RouteDef>();
  for (const r of routes) {
    const sig = `${r.method} ${r.path.replace(/:[^/]+/g, ":")}`;
    if (signatures.has(sig)) {
      throw new InferloError("IL6001", `Duplicate route ${r.method} ${r.path}.`, { fix: "Each method and path may only be defined once." });
    }
    signatures.set(sig, r);
  }
  const names = new Map<string, RouteDef>();
  for (const r of routes) {
    if (!r.name) continue;
    if (names.has(r.name) && names.get(r.name) !== r) {
      throw new InferloError("IL6006", `Two routes are exported as "${r.name}".`, { fix: "Give each route export a unique name; it is used for MCP tools and describe." });
    }
    names.set(r.name, r);
  }
  // Routes with t.file() fields take multipart/form-data bodies up to maxBodySize plus their files' maxBytes.
  const fileBudgets = new Map<RouteDef, number>();
  for (const r of routes) {
    checkFileFields(r);
    const budget = fileBudget(r.options.body);
    if (budget > 0) fileBudgets.set(r, budget);
  }
  const needsAuth = routes.filter((r) => (r.options.auth ?? "user") !== "public");
  if (needsAuth.length && !config.auth) {
    throw new InferloError("IL3003", `${needsAuth.length} route(s) require a signed-in user, but createApp has no auth configured: ${needsAuth.map((r) => `${r.method} ${r.path}`).join(", ")}.`, {
      fix: 'Routes are private by default. Add auth: "public" to routes anyone may call, or pass createApp({ auth: { resolve(req) { ... } } }).',
    });
  }

  if (config.permissions !== undefined && !isPermissions(config.permissions)) {
    throw new InferloError("IL6026", "createApp({ permissions }) takes the result of permissions({ ... }).", { fix: 'Define them with permissions({ "tickets.update": ({ user, ticket }) => ticket.ownerId === user.id }) and pass that value.' });
  }
  for (const r of routes) {
    const name = r.options.permission;
    if (name === undefined) continue;
    const where = `${r.method} ${r.path}`;
    if (typeof name !== "string" || !config.permissions?.has(name)) {
      throw new InferloError("IL6026", config.permissions ? `The route ${where} uses the unknown permission "${String(name)}".` : `The route ${where} uses the permission "${String(name)}", but createApp has no permissions.`, {
        fix: config.permissions ? `Use one of: ${config.permissions.list.map((p) => p.name).join(", ")}, or add it to permissions({ ... }).` : "Pass createApp({ permissions }) with the value from permissions({ ... }).",
      });
    }
    if (r.options.auth === "public") {
      throw new InferloError("IL6026", `The route ${where} has a permission but auth: "public".`, { fix: 'A permission needs a signed-in user: remove auth: "public" from the route.' });
    }
  }

  for (const r of routes) if (r.options.rateLimit !== undefined) checkRateLimit(r.options.rateLimit, `${r.method} ${r.path}`);
  for (const r of routes) {
    if (!r.websocket) continue;
    const message = (r.options as { message?: unknown }).message;
    if (message !== undefined && !(message instanceof Schema)) {
      throw new InferloError("IL6035", `The WebSocket route ${r.path} has a message option that is not a schema.`, { fix: 'Pass a schema: route.ws("/chat", { message: t.object({ text: t.string() }) }).' });
    }
  }
  for (const r of routes) if (r.options.cache !== undefined) checkRouteCache(r.options.cache, r.method, `${r.method} ${r.path}`);
  for (const r of routes) if (r.options.idempotency !== undefined) checkRouteIdempotency(r.options.idempotency, r.method, `${r.method} ${r.path}`);
  for (const r of routes) if (r.options.webhook !== undefined) checkRouteWebhook(r.options.webhook, r, `${r.method} ${r.path}`, fileBudgets.has(r));
  const requestTimeoutMs = config.requestTimeoutMs === undefined ? 60_000 : checkTimeout(config.requestTimeoutMs, "createApp({ requestTimeoutMs })");
  const validateResponses = resolveValidateResponses(config.validateResponses);
  const warnedResponses = new Set<RouteDef>();
  for (const r of routes) if (r.options.timeoutMs !== undefined) checkTimeout(r.options.timeoutMs, `${r.method} ${r.path} { timeoutMs }`);
  const deprecations = new Map<RouteDef, ResolvedDeprecation>();
  for (const r of routes) {
    const resolved = resolveDeprecation(r.options.deprecated, `${r.method} ${r.path}`);
    if (resolved) deprecations.set(r, resolved);
  }
  const storeName = config.rateLimit?.store ?? "memory";
  if (storeName !== "memory" && storeName !== "database" && storeName !== "redis") {
    throw new InferloError("IL6007", `Invalid rateLimit store "${String(storeName)}".`, { fix: 'Use createApp({ rateLimit: { store: "memory" } }), { store: "database" } or { store: "redis" }.' });
  }
  const redis = checkRedisClient(config.redis);
  if (storeName === "redis" && !redis) throw redisMissing("rateLimit");

  const openapiPath = config.openapi === undefined ? "/openapi.json" : config.openapi;
  const hasTools = routes.some((r) => r.options.tool);
  const mcpPath = config.mcp === undefined ? (hasTools ? "/mcp" : false) : config.mcp;
  const mcpClients = checkMcpClients(config.mcpClients);
  const health = resolveHealth(config.health, routes, [openapiPath, mcpPath], [...(redis ? ["redis"] : []), ...(mcpClients.length ? ["mcp"] : [])]);
  // apiVersion("v1", ...) routes get their own OpenAPI document at /v1/openapi.json.
  const versions = versionsOf(routes);
  const versionDocs = new Map<string, string>(openapiPath ? versions.map((v) => [versionDocPath(v, openapiPath), v]) : []);
  for (const docPath of versionDocs.keys()) {
    const clash = routes.find((r) => r.method === "GET" && r.path.replace(/\/+$/, "") === docPath);
    if (clash) throw new InferloError("IL6025", `The route GET ${clash.path} has the path of the OpenAPI document of API version ${versionDocs.get(docPath)}.`, { fix: "Rename the route; Inferlo serves each version's OpenAPI document there." });
  }
  const metricsConfig = resolveMetrics(config.metrics, [
    ...[...versionDocs.keys()].map((path) => ({ path, what: "an OpenAPI document path" })),
    { path: openapiPath, what: "the OpenAPI path" },
    { path: mcpPath, what: "the MCP path" },
    { path: health?.path ?? false, what: "the health path" },
    { path: health?.readyPath ?? false, what: "the readiness path" },
    ...routes.filter((r) => r.method === "GET").map((r) => ({ path: r.path, what: `the route GET ${r.path}` })),
  ]);
  // With tracing, database queries made while a request or job is traced get client spans.
  const appTracing: TracingConfig | undefined = tracing ? { ...config.tracing!, tracerName: config.tracing!.tracerName ?? config.name ?? "inferlo-app" } : undefined;
  const adapter = appTracing ? traceAdapter(config.db ?? memory(), clientTracing(appTracing, "inferlo-app", config.version ?? "0.0.0")) : (config.db ?? memory());
  const db = createDb(models, adapter);
  const rateLimits: RateLimitStore =
    storeName === "redis" ? redisRateLimitStore(redis!, redisPrefix(config.name)) : storeName === "database" ? databaseRateLimitStore(adapter) : memoryRateLimitStore();
  const cacheConfig = resolveCacheConfig(config.cache);
  if (cacheConfig.store === "redis" && !redis) throw redisMissing("cache");
  const cacheStore =
    cacheConfig.store === "redis" ? redisCacheStore(redis!, redisPrefix(config.name)) : cacheConfig.store === "database" ? databaseCacheStore(adapter) : memoryCacheStore(cacheConfig.maxEntries);
  const cache = createCache(cacheStore, cacheConfig.store);
  const storage = createStorage(checkStorageStore(config.storage));
  const mail = createMail(checkMailer(config.mail)) as unknown as AppMail;
  const metrics: AppMetrics | undefined = metricsConfig
    ? createMetrics({ app: config.name ?? "inferlo-app", version: config.version ?? "0.0.0", inferlo: INFERLO_VERSION }, metricsConfig.buckets)
    : undefined;
  // With metrics on, every AI call that reports usage is counted before the app's own onUsage runs.
  // With tracing, AI calls get client spans too (unless the AI config has its own tracing).
  const aiConfig: AIConfig | undefined = config.ai
    ? {
        ...config.ai,
        // ai.generate({ cache }) keeps answers in the app's cache, so every instance shares them with a shared store.
        cache: config.ai.cache ?? cache,
        ...(metrics ? { onUsage: (usage: Usage) => (metrics.ai(usage), config.ai!.onUsage?.(usage)) } : {}),
        ...(appTracing ? { tracing: config.ai.tracing ?? appTracing } : {}),
      }
    : config.ai;
  const ai = createAI(aiConfig);
  const jobModule = new Map<string, string>();
  for (const m of modules) for (const j of collectJobs(m.jobs)) jobModule.set(j.name, m.name);
  const moduleInfo: ModuleInfo = { modules, routeModule, modelOwner, jobModule };
  const jobSources: JobSource[] = [...(config.jobs ?? []), ...modules.flatMap((m) => m.jobs)];
  const transportOption = checkEventsConfig(config.events);
  let eventTransport: EventTransport | undefined;
  if (transportOption === "redis") {
    if (!redis) throw new InferloError("IL6031", 'events transport "redis" needs a Redis client, but createApp has no redis option.', { fix: 'Create and connect a client with the redis package: const redis = await createClient({ url: process.env.REDIS_URL }).connect(); then createApp({ name: "billing", redis, events: { transport: "redis" } }).' });
    // The app name is the consumer group: two services with one name would split each other's events.
    if (!config.name) throw invalidTransport('events transport "redis" needs createApp({ name }): each service reads events as its own consumer group, named after the app.');
    eventTransport = redisEventTransport(redis, { group: config.name });
  } else eventTransport = transportOption;
  const socketSubscriber = checkSocketsConfig(config.sockets, redis, config.name);
  const socketHub = createSocketHub(
    socketSubscriber ? redisSocketRelay(redis!, socketSubscriber, `${redisPrefix(config.name)}sockets`, (message, error) => logger.error(`WebSocket broadcasts: ${message}`, error ?? "")) : undefined,
  );
  const jobStore = jobStoreFor(config.jobQueue, adapter, () => {
    if (!redis) throw redisMissing("jobQueue");
    return redisJobStore(redis, redisPrefix(config.name));
  });
  const agentList = collectAgents(config.agents);
  checkAgentStore(agentList, jobStore, jobQueueName(config.jobQueue));
  const agentJobs = new Map(agentList.map((a) => [a.name, agentJob(a, jobStore)]));
  const jobs = createJobs(
    [...collectJobs(jobSources), ...agentJobs.values()],
    {
      db: db as never,
      ai,
      cache,
      storage,
      mail,
      sockets: socketHub,
      audit: (run) => createAudit(models, redactor, () => db as never, { userId: null, tenantId: run.tenantId, source: `job ${run.name}` }),
      store: jobStore,
      queue: jobQueueName(config.jobQueue),
      logger,
      onError: config.onError ? reportError : undefined,
      onRun: metrics ? (name, outcome, ms) => metrics.job(name, outcome, ms / 1000) : undefined,
      tracing: appTracing ? jobTracing(appTracing, "inferlo-app", config.version ?? "0.0.0") : undefined,
      eventTransport,
    },
    collectCrons(jobSources),
    collectSubscriptions(jobSources),
  );
  const events = jobs.events;
  const agents = createAgents(agentList, agentJobs, jobs, jobStore);
  const maxBody = config.maxBodySize ?? 1024 * 1024;
  const secureHeaders = resolveSecureHeaders(config.secureHeaders);
  const compression = resolveCompression(config.compression);
  const cors: CorsConfig | undefined = config.cors === true ? { origin: "*" } : config.cors || undefined;

  // Readiness: the database answers, every AI alias points to a configured provider, and the app's own checks pass.
  const readinessChecks: Record<string, HealthCheck> = {
    database: async () => {
      if (adapter.sql) await adapter.sql("select 1");
    },
  };
  const aiProviders = Object.keys(config.ai?.providers ?? {});
  if (aiProviders.length || Object.keys(config.ai?.models ?? {}).length) {
    readinessChecks.ai = () => {
      for (const [alias, targets] of Object.entries(ai.aliases)) {
        for (const target of targets) {
          const provider = target.split(":")[0]!;
          if (!aiProviders.includes(provider)) {
            throw new InferloError("IL5001", `AI alias "${alias}" uses provider "${provider}", which is not configured.`, { status: 503, expose: true });
          }
        }
      }
    };
  }
  if (redis) readinessChecks.redis = () => pingRedis(redis);
  if (mcpClients.length) {
    readinessChecks.mcp = async () => {
      const results = await Promise.allSettled(mcpClients.map((client) => client.ping()));
      const down = mcpClients.filter((_, i) => results[i]!.status === "rejected").map((client) => client.url);
      if (down.length) throw new InferloError("IL5057", `MCP server ${down.join(", ")} did not answer a ping.`, { status: 503, fix: "Check that the MCP server is running and reachable from this app." });
    };
  }
  Object.assign(readinessChecks, health?.checks);
  const runCheck = async (name: string, check: HealthCheck): Promise<CheckResult> => {
    const started = Date.now();
    const timeoutMs = health?.timeoutMs ?? 5000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = Symbol("timeout");
    try {
      const outcome = await Promise.race([
        Promise.resolve().then(check),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(timedOut), timeoutMs);
        }),
      ]);
      if (outcome === timedOut) {
        logger.error(`Readiness check "${name}" timed out after ${timeoutMs} ms`);
        return { status: "error", durationMs: Date.now() - started, error: `Timed out after ${timeoutMs} ms.` };
      }
      return { status: "ok", durationMs: Date.now() - started };
    } catch (error) {
      logger.error(`Readiness check "${name}" failed`, error);
      const shown = (error instanceof InferloError && error.expose) || (config.exposeErrors && error instanceof Error);
      return { status: "error", durationMs: Date.now() - started, error: shown ? redactor.text((error as Error).message) : "Check failed." };
    } finally {
      clearTimeout(timer);
    }
  };

  // Routes passed to ai.generate({ tools }) are matched to the registered route by method and path.
  const registeredTool = (route: RouteDef) => {
    const found = routes.find((r) => r.method === route?.method && r.path === route?.path);
    if (!found) {
      throw new InferloError("IL5011", `Tool ${route?.method} ${route?.path} is not a route of this app.`, {
        fix: "Pass routes that are registered in createApp({ routes }) to ai.generate({ tools }).",
      });
    }
    if (fileBudgets.has(found)) {
      throw new InferloError("IL1004", `Route ${found.method} ${found.path} takes files, so it cannot be an AI tool (tools send JSON).`, {
        fix: "Pass routes without t.file() fields to ai.generate({ tools }).",
      });
    }
    return toolDefinition(found);
  };
  const describeTool = (route: RouteDef) => {
    const { name, description, inputSchema } = registeredTool(route);
    return { name, description, inputSchema };
  };
  // Runs a registered route with the credentials of a request (a tool call of ctx.ai, a GraphQL field).
  const runAs =
    (req: Request): ToolRunner =>
    async (route, input) => {
      const tool = registeredTool(route);
      const response = await callTool(app, tool, input as Record<string, unknown>, req, testUsers);
      const text = await response.text();
      let output: unknown = text;
      try {
        output = text ? JSON.parse(text) : null;
      } catch {
        // Not JSON: the model sees the text as it is.
      }
      return { name: tool.name, status: response.status, output, text: text || String(response.status) };
    };
  const toolsFor = (req: Request, signal: AbortSignal): AI => bindTools(ai, runAs(req), describeTool, signal);

  const tenantScope = (user: AppUser | null): TenantScope => {
    if (!user) return "none";
    const id = config.auth?.tenant ? config.auth.tenant(user) : (user as { tenantId?: unknown }).tenantId;
    return id === null || id === undefined ? "none" : { tenant: checkTenantId(id) };
  };
  const tenantOf = (scope: TenantScope): string | null => (typeof scope === "object" ? scope.tenant : null);
  const roles = (user: AppUser): string[] => config.auth?.roles?.(user) ?? ((user as { roles?: string[] }).roles ?? []);

  // The signed-in user of each request, for errors reported to createApp({ onError }).
  const requestUsers = new WeakMap<Request, AppUser>();
  const userInfo = (user: AppUser | null | undefined): Pick<ErrorInfo, "userId" | "tenantId"> => {
    if (!user) return {};
    const scope = tenantScope(user);
    return { userId: String(user.id), ...(typeof scope === "object" ? { tenantId: scope.tenant } : {}) };
  };

  const errorResponse = (error: unknown, headers: Headers, req: Request, requestId: string, route?: string): Response => {
    const span = requestSpans.get(req);
    const fields = { requestId, ...traceFields(span) };
    if (span && !(error instanceof InferloError && error.status < 500)) span.recordException(error);
    const report = () => {
      if (!config.onError) return;
      let user: AppUser | undefined;
      try {
        user = requestUsers.get(req);
        reportError(error, { source: "request", requestId, method: req.method.toUpperCase(), path: new URL(req.url).pathname, ...(route ? { route } : {}), ...userInfo(user), ...traceFields(span) });
      } catch (infoError) {
        logger.error("createApp({ onError }) failed", infoError, { requestId });
      }
    };
    if (error instanceof InferloError) {
      if (error.status >= 500) {
        logger.error(`${req.method} ${new URL(req.url).pathname} failed: ${error.format()}`, error.cause ?? "", fields);
        report();
      }
      const body = error.toJSON();
      if (config.exposeErrors && !error.expose) (body.error as Record<string, unknown>).message = redactor.text(error.message);
      return json(body, error.status, headers);
    }
    logger.error(`${req.method} ${new URL(req.url).pathname} failed`, error, fields);
    report();
    const message = config.exposeErrors && error instanceof Error ? redactor.text(error.message) : "Internal server error";
    return json({ error: { code: "IL9000", message, docs: new InferloError("IL9000", "").docs } }, 500, headers);
  };

  // Rate limit counts are kept per route and per user, tenant or IP. by "tenant" counts users without a tenant one by
  // one; by "user" and "tenant" count requests without a user by IP.
  const rateLimitKey = (def: RouteDef, user: AppUser | null, ip: string): string => {
    const by = def.options.rateLimit!.by ?? "user";
    const scope = by === "tenant" && user ? tenantScope(user) : "none";
    const who = typeof scope === "object" ? `tenant:${scope.tenant}` : by !== "ip" && user ? `user:${user.id}` : `ip:${ip}`;
    return `${def.method} ${def.path} ${who}`;
  };

  // Open WebSockets, closed with 1001 by app.close().
  const sockets = new Set<() => void>();
  const encoder = new TextEncoder();

  /** The JSON error message a socket gets when one of its messages fails (the same body as an HTTP error answer). */
  const socketError = (error: unknown, def: RouteDef, requestId: string, user: AppUser | null = null, path?: string): unknown => {
    const report = () => reportError(error, { source: "websocket", requestId, method: "GET", ...(path ? { path } : {}), route: def.path, ...userInfo(user) });
    if (error instanceof InferloError) {
      if (error.status >= 500) {
        logger.error(`WS ${def.path} message failed: ${error.format()}`, error.cause ?? "", { requestId });
        report();
      }
      const body = error.toJSON();
      if (config.exposeErrors && !error.expose) (body.error as Record<string, unknown>).message = redactor.text(error.message);
      return body;
    }
    logger.error(`WS ${def.path} message failed`, error, { requestId });
    report();
    const message = config.exposeErrors && error instanceof Error ? redactor.text(error.message) : "Internal server error";
    return { error: { code: "IL9000", message, docs: new InferloError("IL9000", "").docs } };
  };

  /** Checks the upgrade request of a WebSocket route (after auth, permissions, rate limits and input) and accepts it. */
  const acceptSocket = async (def: RouteDef, req: Request, url: URL, headers: Headers, rest: unknown[], conn: { user: AppUser | null; params: unknown; query: unknown; requestId: string; ip: string }): Promise<Response> => {
    if (req.method.toUpperCase() !== "GET" || req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      headers.set("upgrade", "websocket");
      throw new InferloError("IL2010", `${def.path} is a WebSocket route: open it with a WebSocket client.`, { status: 426, fix: `Connect with new WebSocket("wss://<host>${def.path}"); plain HTTP requests are not answered.` });
    }
    if (req.headers.get("sec-websocket-version") !== "13" || !validKey(req.headers.get("sec-websocket-key"))) {
      headers.set("sec-websocket-version", "13");
      throw new InferloError("IL2010", "Invalid WebSocket handshake.", { status: 400, fix: "Use a WebSocket client that speaks RFC 6455 (Sec-WebSocket-Version: 13 with a Sec-WebSocket-Key)." });
    }
    // Browsers send cookies with WebSocket upgrades from any page, so only the app's own origin (and the origins
    // allowed by createApp({ cors })) may connect. Clients without an Origin header (servers, CLIs) may.
    const origin = req.headers.get("origin");
    if (origin !== null && !socketOriginAllowed(origin, req, url)) {
      throw new InferloError("IL3006", `Connections from the origin ${origin} are not allowed.`, { status: 403, fix: "Open the socket from a page of the app's own origin, or list the page's origin in createApp({ cors: { origin: [...] } })." });
    }
    const upgrader = upgraders.get(req) ?? denoUpgrader(req, rest[0]) ?? bunUpgrader(req, rest[0]);
    if (!upgrader) {
      throw new InferloError("IL2011", "This server cannot accept WebSocket connections.", {
        status: 501,
        fix: 'Serve the app with app.listen() or serve(app), with Deno.serve(app.fetch) or deno serve on Deno, or with Bun.serve({ fetch: app.fetch, websocket: bunWebSocket }) on Bun. On a Node.js server another framework created, add server.on("upgrade", toNodeUpgradeHandler(app)). app.request() cannot upgrade: test against await app.listen(0).',
      });
    }
    // With sockets: { transport: "redis" }, the first connection subscribes this instance to the app's broadcasts.
    await socketHub.ready();
    const response = await upgrader((transport) => openSocket(def, req, url, transport, conn));
    upgrades.set(req, response ?? null);
    // On Node.js and Bun the server already answered the handshake; this response is never sent.
    return response ?? new Response(null, { status: 200, headers });
  };

  const socketOriginAllowed = (origin: string, req: Request, url: URL): boolean => {
    try {
      if (new URL(origin).host === (req.headers.get("host") ?? url.host)) return true;
    } catch {
      return false;
    }
    if (!cors) return false;
    return cors.origin === "*" || (Array.isArray(cors.origin) ? cors.origin : [cors.origin]).includes(origin);
  };

  /** One open WebSocket: runs the route's handler for each message, in order. */
  const openSocket = (def: RouteDef, req: Request, url: URL, transport: SocketTransport, conn: { user: AppUser | null; params: unknown; query: unknown; requestId: string; ip: string }): SocketListener => {
    const { user, requestId, ip } = conn;
    const opts = def.options as RouteDef["options"] & { message?: AnySchema };
    const closed = new AbortController();
    let open = true;
    const member = {
      sendText: (text: string) => {
        if (open) transport.send(text);
      },
    };
    const finish = () => {
      closed.abort();
      sockets.delete(shutdown);
      socketHub.drop(member);
    };
    const end = (code: number, reason: string) => {
      if (!open) return;
      open = false;
      transport.close(code, reason);
      finish();
    };
    const shutdown = () => end(1001, "Server shutting down");
    sockets.add(shutdown);
    socketHub.open(member);
    const scope = tenantScope(user);
    const socket: Socket = {
      id: crypto.randomUUID(),
      send: (data) => {
        if (open) transport.send(JSON.stringify(data));
      },
      close: (code = 1000, reason = "") => {
        if (!(code === 1000 || (Number.isInteger(code) && code >= 3000 && code <= 4999))) {
          throw new InferloError("IL2012", `Invalid WebSocket close code ${String(code)}.`, { fix: "Close with 1000 (normal), or an application code from 3000 to 4999: socket.close(4000, \"reason\")." });
        }
        end(code, reason);
      },
      join: (room) => socketHub.join(member, room, tenantOf(scope)),
      leave: (room) => socketHub.leave(member, room, tenantOf(scope)),
      stream: async (result) => {
        if (!result || typeof (result as Partial<StreamResult>)[Symbol.asyncIterator] !== "function" || typeof (result as Partial<StreamResult>).usage !== "function") {
          throw new InferloError("IL2013", "socket.stream() takes the result of ai.stream(...).", { fix: 'Pass the stream itself: await socket.stream(ai.stream({ model: "fast", prompt })).' });
        }
        let text = "";
        // After the socket closes, sends do nothing; with ctx.ai the stream itself is cancelled by ctx.signal.
        // Tool calls and each tool's status are sent too; what the tools returned stays on the server.
        const events = typeof (result as Partial<StreamResult>).events === "function" ? result.events() : undefined;
        if (events) {
          for await (const event of events) {
            if (event.type === "text") {
              text += event.text;
              socket.send({ type: "text", text: event.text });
            } else if (event.type === "tool-call") socket.send({ type: "tool-call", id: event.id, name: event.name, input: event.input });
            else socket.send({ type: "tool-result", id: event.id, name: event.name, status: event.status, isError: event.isError });
          }
        } else {
          for await (const chunk of result) {
            text += chunk;
            socket.send({ type: "text", text: chunk });
          }
        }
        const usage = await result.usage();
        socket.send({ type: "done", usage });
        return { text, usage };
      },
    };
    let socketDb: Db<Models> | undefined;
    let socketRooms: ReturnType<typeof socketHub.forTenant> | undefined;
    let queues: { jobs: Jobs; events: Events } | undefined;
    const tenantQueues = () => (queues ??= typeof scope === "object" ? withTenant({ jobs, events }, scope.tenant) : { jobs, events });

    const handleMessage = async (data: string | Uint8Array): Promise<void> => {
      if (typeof data !== "string") return end(1003, "Send JSON text messages");
      if (data.length > maxBody / 3 && encoder.encode(data).byteLength > maxBody) return end(1009, "Message too big");
      try {
        let raw: unknown;
        try {
          raw = JSON.parse(data);
        } catch {
          throw new InferloError("IL2003", "Message is not valid JSON.", { status: 400, fix: "Send each message as JSON text: socket.send(JSON.stringify(message))." });
        }
        if (opts.rateLimit) {
          const limited = rateLimitResult(opts.rateLimit, await rateLimits.hit(rateLimitKey(def, user, ip), windowMs(opts.rateLimit)));
          if (limited.error) throw limited.error;
        }
        const message = opts.message ? parseOrThrow(opts.message, raw, "message", false) : raw;
        const ctx = {
          message,
          query: conn.query,
          params: conn.params,
          user,
          socket,
          get db() {
            return (socketDb ??= bindDb(models, adapter, scope)) as never;
          },
          get ai() {
            const value = toolsFor(req, closed.signal);
            Object.defineProperty(ctx, "ai", { value, enumerable: true });
            return value;
          },
          get jobs() {
            return tenantQueues().jobs;
          },
          get events() {
            return tenantQueues().events;
          },
          cache,
          storage,
          mail,
          get sockets() {
            return (socketRooms ??= socketHub.forTenant(tenantOf(scope)));
          },
          get audit() {
            const value = createAudit(models, redactor, () => ctx.db as never, { userId: user?.id ?? null, tenantId: tenantOf(scope), source: `WS ${def.path}`, requestId });
            Object.defineProperty(ctx, "audit", { value, enumerable: true });
            return value;
          },
          signal: closed.signal,
          requestId,
          url,
          headers: req.headers,
        };
        const result = await def.handler(ctx as unknown as AnyContext);
        if (result !== undefined) socket.send(result);
      } catch (error) {
        if (open) transport.send(JSON.stringify(socketError(error, def, requestId, user, url.pathname)));
      }
    };

    let chain: Promise<void> = Promise.resolve();
    return {
      message(data) {
        if (!open) return;
        // One message at a time, in order; app.close() waits for the one running.
        const next = chain.then(() => (open ? handleMessage(data) : undefined));
        chain = next;
        tasks.add(next);
        void next.finally(() => {
          tasks.delete(next);
          settle();
        });
      },
      close() {
        open = false;
        finish();
      },
    };
  };

  const dispatch = async (req: Request, url: URL, state: Record<string, unknown>, pending: Promise<unknown>[], ip: string, requestId: string, seen: { route: string }, rest: unknown[]): Promise<Response> => {
    const headers = new Headers();
    if (cors) for (const [k, v] of Object.entries(corsHeaders(cors, req.headers.get("origin")))) headers.set(k, v);
    try {
      const method = req.method.toUpperCase();
      if (method === "OPTIONS" && cors) {
        headers.set("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        headers.set("access-control-allow-headers", (cors.headers ?? ["content-type", "authorization", "x-csrf-token"]).join(", "));
        headers.set("access-control-max-age", String(cors.maxAge ?? 600));
        return new Response(null, { status: 204, headers });
      }
      if (health && (method === "GET" || method === "HEAD") && (url.pathname === health.path || url.pathname === health.readyPath)) {
        headers.set("cache-control", "no-store");
        const report = url.pathname === health.path ? { status: "ok" } : await app.checkReady();
        const response = json(report, report.status === "not_ready" ? 503 : 200, headers);
        return method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
      }
      if (metricsConfig && url.pathname === metricsConfig.path && (method === "GET" || method === "HEAD")) {
        headers.set("cache-control", "no-store");
        if (metricsConfig.token && !hasMetricsToken(req, metricsConfig.token)) {
          headers.set("www-authenticate", 'Bearer realm="metrics"');
          throw new InferloError("IL3001", "Sign in required.", { status: 401, fix: "Send the metrics token as Authorization: Bearer <token> (bearer_token in the Prometheus scrape config)." });
        }
        headers.set("content-type", "text/plain; version=0.0.4; charset=utf-8");
        return new Response(method === "HEAD" ? null : metrics!.render(), { status: 200, headers });
      }
      if (refusing) {
        headers.set("connection", "close");
        throw new InferloError("IL2006", "The server is shutting down.", { status: 503, fix: "Retry the request; another instance will answer it." });
      }
      if (method === "GET" && versionDocs.has(url.pathname)) {
        seen.route = url.pathname;
        return json(app.openapi({ version: versionDocs.get(url.pathname)! }), 200, headers);
      }
      if (openapiPath && url.pathname === openapiPath && method === "GET") {
        seen.route = openapiPath;
        return json(app.openapi(), 200, headers);
      }
      if (mcpPath && url.pathname === mcpPath) {
        seen.route = mcpPath;
        // tools/list leaves out tools that need a role or permission the caller does not have.
        let caller: Promise<AppUser | null> | undefined;
        const visible = async (def: RouteDef): Promise<boolean> => {
          const level = def.options.auth ?? "user";
          if (!def.options.permission && (level === "public" || level === "user")) return true;
          caller ??= testUsers.has(req) ? Promise.resolve(testUsers.get(req) ?? null) : config.auth ? Promise.resolve(config.auth.resolve(req, { db: db as never, url })).then((u) => u ?? null) : Promise.resolve(null);
          const user = await caller;
          if (!user) return false;
          if (level !== "public" && level !== "user" && !roles(user).includes(level)) return false;
          if (!def.options.permission) return true;
          return config.permissions!.can(def.options.permission, { user }).catch(() => false);
        };
        return await handleMcp(app, req, headers, testUsers, visible);
      }

      const lookup = method === "HEAD" ? "GET" : method;
      let match: { route: CompiledRoute; values: string[] } | undefined;
      const allowed: string[] = [];
      for (const c of compiled) {
        const m = c.regex.exec(url.pathname);
        if (!m) continue;
        if (c.def.method === lookup) {
          match = { route: c, values: m.slice(1) };
          break;
        }
        allowed.push(c.def.method);
      }
      if (!match) {
        if (allowed.length) {
          headers.set("allow", [...new Set(allowed)].join(", "));
          throw new InferloError("IL2002", `${method} is not allowed on ${url.pathname}. Allowed: ${[...new Set(allowed)].join(", ")}.`, { status: 405 });
        }
        const near = suggest(url.pathname, routes.map((r) => r.path));
        throw new InferloError("IL2001", `No route matches ${method} ${url.pathname}.${near ? ` Closest route: ${near}.` : ""}`, { status: 404 });
      }
      const { def, keys } = match.route;
      seen.route = def.path;
      // Deprecation headers go on every answer of the route, errors included.
      for (const [name, value] of deprecations.get(def)?.headers ?? []) headers.set(name, value);
      const opts = def.options;
      const limit = opts.timeoutMs === undefined ? requestTimeoutMs : opts.timeoutMs;
      // timeout aborts when the route takes too long; signal (ctx.signal) also when the client disconnects.
      const timeout = new AbortController();
      // Combined on first use: AbortSignal.any is costly, and most handlers never read ctx.signal.
      let combined: AbortSignal | undefined;
      const signal = () => (combined ??= AbortSignal.any([clientSignals.get(req) ?? req.signal, timeout.signal]));
      let requestDb: Db<Models> | undefined;
      let queues: { jobs: Jobs; events: Events } | undefined;
      let requestUser: AppUser | null = null;
      const tenantQueues = () => {
        if (queues) return queues;
        const scope = tenantScope(requestUser);
        return (queues = typeof scope === "object" ? withTenant({ jobs, events }, scope.tenant) : { jobs, events });
      };
      const run = async (): Promise<Response> => {
        // Auth
        let user: AppUser | null = null;
        if (testUsers.has(req)) user = testUsers.get(req) ?? null;
        else if (config.auth) user = (await config.auth.resolve(req, { db: db as never, url })) ?? null;
        requestUser = user;
        if (user) requestUsers.set(req, user);
        const level = opts.auth ?? "user";
        if (level !== "public") {
          if (!user) throw new InferloError("IL3001", "Sign in required.", { status: 401, fix: "Send valid credentials, e.g. an Authorization: Bearer <token> header." });
          if (level !== "user" && !roles(user).includes(level)) throw new InferloError("IL3002", `This requires the "${level}" role.`, { status: 403 });
        }
        if (opts.permission) await config.permissions!.authorize(opts.permission, { user });

        // Rate limit: counted per user, tenant or IP, after auth so failed sign-ins on private routes do not use it up.
        // by "tenant" counts users without a tenant one by one; by "user" and "tenant" count requests without a user by IP.
        if (opts.rateLimit) {
          const hit = await rateLimits.hit(rateLimitKey(def, user, ip), windowMs(opts.rateLimit));
          const limited = rateLimitResult(opts.rateLimit, hit);
          for (const [k, v] of Object.entries(limited.headers)) headers.set(k, v);
          if (limited.error) throw limited.error;
        }

        // Input
        const rawParams: Record<string, string> = {};
        keys.forEach((key, i) => {
          const v = match!.values[i];
          if (v !== undefined) rawParams[key] = decodeURIComponent(v);
        });
        const params = opts.params ? parseOrThrow(opts.params, rawParams, "path parameters", true) : rawParams;
        const rawQuery = queryObject(url);
        const query = opts.query ? parseOrThrow(opts.query.strip(), rawQuery, "query string", true) : rawQuery;
        // WebSocket routes answer the upgrade here; their handler then runs once per message.
        if (def.websocket) return await acceptSocket(def, req, url, headers, rest, { user, params, query, requestId, ip });
        let body: unknown;
        const contentType = req.headers.get("content-type") ?? "";
        const filesLimit = fileBudgets.get(def);
        if (opts.body && filesLimit !== undefined && isMultipart(contentType) && method !== "GET" && method !== "HEAD") {
          // File uploads: read with the route's limit (maxBodySize plus its files' maxBytes), then check sizes,
          // types and file contents before the handler runs.
          const bytes = await readBytes(req, maxBody + filesLimit, timeout.signal);
          body = parseOrThrow(opts.body, await readMultipart(bytes, contentType, opts.body), "request body", true);
          const issues = await checkFileContents(opts.body, body as Record<string, unknown>);
          if (issues.length) throw new ValidationError(issues, "request body");
        }
        else if (opts.webhook && !opts.body) {
          // Webhook routes without a body schema still have their signature checked over the raw body.
          await verifyWebhook(opts.webhook, req.headers, await readBody(req, maxBody, timeout.signal));
        }
        else if (opts.body) {
          const text = method === "GET" || method === "HEAD" ? "" : await readBody(req, maxBody, timeout.signal);
          // The signature covers the exact bytes sent, so it is checked before the body is parsed.
          if (opts.webhook) await verifyWebhook(opts.webhook, req.headers, text);
          const type = contentType;
          let raw: unknown = undefined;
          if (text) {
            if (type.includes("application/x-www-form-urlencoded")) {
              // _csrf is the sessions() CSRF field of HTML forms, checked before the handler and not part of the body.
              const form = new URLSearchParams(text);
              form.delete("_csrf");
              raw = Object.fromEntries(form);
            }
            else {
              try {
                raw = JSON.parse(text);
              } catch {
                throw new InferloError("IL2003", "Request body is not valid JSON.", { status: 400, fix: "Send JSON with Content-Type: application/json." });
              }
            }
          }
          body = parseOrThrow(opts.body, raw, "request body", type.includes("application/x-www-form-urlencoded"));
        }

        // Response cache: after auth, permissions, rate limits and input checks, so a cached response is only
        // served to callers who may call the route with valid input.
        const routeCache = opts.cache;
        const cacheKey = routeCache ? await routeCacheKey(def.method, def.path, routeCache, user?.id, url, routeCache.by === "tenant" && user ? tenantOf(tenantScope(user)) : undefined) : undefined;
        const cacheHeaders = (outcome: "HIT" | "MISS", etag: string) => {
          headers.set("x-inferlo-cache", outcome);
          headers.set("etag", etag);
          if (!headers.has("cache-control")) headers.set("cache-control", `${(routeCache!.by ?? "user") === "public" && (opts.auth ?? "user") === "public" ? "public" : "private"}, no-cache`);
          if ((routeCache!.by ?? "user") !== "public") headers.append("vary", "Authorization, Cookie");
        };
        const cachedAnswer = (body: string, etag: string): Response => {
          if (etagMatches(req.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
          headers.set("content-type", "application/json; charset=utf-8");
          return new Response(method === "HEAD" ? null : body, { status: 200, headers });
        };
        if (cacheKey) {
          const hit = await cache.get<CachedResponse>(cacheKey);
          if (hit) {
            for (const [name, value] of hit.headers) headers.set(name, value);
            cacheHeaders("HIT", hit.etag);
            return cachedAnswer(JSON.stringify(hit.body), hit.etag);
          }
        }
        // Idempotency keys: a repeat of a finished request gets its stored answer instead of running again.
        const idempotent = opts.idempotency
          ? await beginIdempotency({
              store: cacheStore,
              option: opts.idempotency,
              method,
              route: def.path,
              url,
              key: req.headers.get(IDEMPOTENCY_HEADER),
              userId: user?.id,
              body,
              runningTtlMs: (limit === false ? 300_000 : limit) + 30_000,
            })
          : null;
        if (idempotent instanceof Response) {
          headers.forEach((v, k) => {
            if (!idempotent.headers.has(k)) idempotent.headers.set(k, v);
          });
          return idempotent;
        }
        if (!idempotent) return await answer();
        let answered: Response;
        try {
          answered = await answer();
        } catch (error) {
          await idempotent.release().catch((e: unknown) => logger.error("idempotency key: releasing failed", e, { requestId }));
          throw error;
        }
        await idempotent.finish(answered).catch((e: unknown) => logger.error("idempotency key: storing the answer failed", e, { requestId }));
        return answered;

        async function answer(): Promise<Response> {
          const handlerHeaders: [string, string][] = [];

          let status = 0;
          const ctx: AnyContext = {
            body,
            query,
            params,
            user,
            get db() {
              // Built on first use: after a timeout, new queries fail with IL2007 instead of running.
              // Tenant-scoped tables are filtered by the signed-in user's tenant (none without one).
              return (requestDb ??= bindDb(models, guardAdapter(adapter, timeout.signal), tenantScope(user))) as never;
            },
            // ctx.ai and ctx.audit are built on first use too, so routes that do not use them pay nothing.
            get ai() {
              const value = toolsFor(req, signal());
              Object.defineProperty(ctx, "ai", { value, enumerable: true });
              return value;
            },
            get signal() {
              return signal();
            },
            requestId,
            // With a tenant, jobs and events queued by the request carry it.
            get jobs() {
              return tenantQueues().jobs;
            },
            get events() {
              return tenantQueues().events;
            },
            get agents() {
              return agents.forJobs(tenantQueues().jobs, tenantOf(tenantScope(user)));
            },
            cache,
            storage,
            mail,
            get sockets() {
              return socketHub.forTenant(tenantOf(tenantScope(user)));
            },
            req,
            url,
            headers: req.headers,
            state,
            status: (code: number) => void (status = code),
            header: (name: string, value: string) => {
              // Set-Cookie is added, not replaced, so a handler can set several cookies.
              if (name.toLowerCase() === "set-cookie") headers.append(name, value);
              else headers.set(name, value);
              handlerHeaders.push([name.toLowerCase(), value]);
            },
            waitUntil: (p: Promise<unknown>) => void pending.push(p.catch((e) => logger.error("waitUntil task failed", e, { requestId }))),
            get audit() {
              const value = createAudit(models, redactor, () => ctx.db as never, { userId: user?.id ?? null, tenantId: tenantOf(tenantScope(user)), source: `${def.method} ${def.path}`, requestId });
              Object.defineProperty(ctx, "audit", { value, enumerable: true });
              return value;
            },
          };
          const result = await def.handler(ctx);
          if (result instanceof Response) {
            headers.forEach((v, k) => {
              if (k !== "set-cookie" && !result.headers.has(k)) result.headers.set(k, v);
            });
            for (const cookie of headers.getSetCookie()) result.headers.append("set-cookie", cookie);
            return result;
          }
          if (result === undefined) return new Response(null, { status: status || 204, headers });
          if (validateResponses && opts.response && (status || 200) < 300) {
            const issues = answerIssues(opts.response, result);
            if (issues) {
              const where = `${def.method} ${def.path}`;
              const summary = issues.slice(0, 5).map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`).join("; ") + (issues.length > 5 ? ` (and ${issues.length - 5} more)` : "");
              if (validateResponses === "error") {
                throw new InferloError("IL2016", `${where}: the response does not match the route's response schema. ${summary}`, {
                  expose: true,
                  fix: "Return what the route's response schema describes, or change the schema. Fields not in an object schema count as mismatches, so the check also finds fields that should not be sent.",
                  details: issues.map((i) => ({ path: i.path, code: i.code, message: i.message })),
                });
              }
              if (!warnedResponses.has(def)) {
                warnedResponses.add(def);
                logger.error(`IL2016 ${where}: the response does not match the route's response schema (sent anyway; logged once per route). ${summary}`, undefined, { requestId });
              }
            }
          }
          // Only plain 200 JSON answers are cached, never one that sets a cookie.
          if (cacheKey && (status || 200) === 200 && !handlerHeaders.some(([name]) => name === "set-cookie")) {
            const body = JSON.stringify(result);
            const etag = await etagFor(body);
            await cache.set(cacheKey, { body: JSON.parse(body), headers: handlerHeaders, etag } satisfies CachedResponse, { ttlMs: routeCache!.ttlMs, tags: routeCache!.tags ?? [] });
            cacheHeaders("MISS", etag);
            return cachedAnswer(body, etag);
          }
          const response = json(result, status || 200, headers);
          return method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
        }
      };
      if (limit === false) return await run();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const running = run();
      // After a timeout the handler keeps running; its later result or error is dropped.
      running.catch(() => {});
      try {
        return await Promise.race([
          running,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              const error = new InferloError("IL2007", `The request took longer than ${limit} ms.`, {
                status: 503,
                expose: true,
                fix: `Make the handler faster or move slow work to a background job; raise the route's timeoutMs or createApp({ requestTimeoutMs }) if it needs more time.`,
              });
              timeout.abort(error);
              reject(error);
            }, limit);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      return errorResponse(error, headers, req, requestId, seen.route === "unmatched" ? undefined : seen.route);
    }
  };

  // Shutdown state: closing makes /ready answer 503, refusing (after delayMs) answers new requests with 503.
  let closing = false;
  let refusing = false;
  let closed: Promise<void> | undefined;
  let inFlight = 0;
  const tasks = new Set<Promise<unknown>>();
  const servers = new Set<Server>();
  let idle: (() => void)[] = [];
  const settle = () => {
    if (inFlight > 0 || tasks.size > 0) return;
    for (const resolve of idle) resolve();
    idle = [];
  };
  const whenIdle = () => new Promise<void>((resolve) => {
    idle.push(resolve);
    settle();
  });
  /** Resolves true when promise settled before ms passed, false otherwise. */
  const within = async (promise: Promise<unknown>, ms: number): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([promise.then(() => true, () => true), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms)))]);
    } finally {
      clearTimeout(timer);
    }
  };

  async function handle(req: Request, rest: unknown[]): Promise<Response> {
    const url = new URL(req.url);
    // Health and metrics endpoints are called every few seconds by load balancers and scrapers: not logged, counted or traced.
    const probe = url.pathname === health?.path || url.pathname === health?.readyPath || url.pathname === metricsConfig?.path;
    if (!tracing || probe) return handleTraced(req, rest, url, probe, undefined);
    return tracing.run(req, url, async (span) => {
      requestSpans.set(req, span);
      let status = 500;
      try {
        const response = await handleTraced(req, rest, url, probe, span);
        status = response.status;
        return response;
      } finally {
        span.setAttribute("http.response.status_code", status);
        if (status >= 500) span.setStatus({ code: tracingApi!.SpanStatusCode.ERROR });
        span.end();
      }
    });
  }

  async function handleTraced(req: Request, rest: unknown[], url: URL, probe: boolean, span: OtelSpan | undefined): Promise<Response> {
    const started = performance.now();
    // Behind a trusted proxy, keep the id it sent so log entries line up across services.
    const incoming = config.trustProxy ? req.headers.get("x-request-id") : null;
    const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
    const ip = clientIp(req, Boolean(config.trustProxy), rest[0]);
    if (ip !== "unknown") clientIps.set(req, ip);
    const state: Record<string, unknown> = {};
    const pending: Promise<unknown>[] = [];
    const chain = [...(config.middleware ?? [])];
    // The matched route pattern, for metrics ("unmatched" for 404s and responses from middleware).
    const seen = { route: "unmatched" };
    const run = (i: number): Promise<Response> => {
      const mw = chain[i];
      if (!mw) return dispatch(req, url, state, pending, ip, requestId, seen, rest);
      return mw({ req, url, state, requestId }, () => run(i + 1));
    };
    let response: Response;
    try {
      response = await run(0);
    } catch (error) {
      response = errorResponse(error, new Headers(), req, requestId, seen.route === "unmatched" ? undefined : seen.route);
    }
    response = withHeader(response, "x-request-id", requestId);
    if (span && seen.route !== "unmatched") {
      span.updateName(`${req.method.toUpperCase()} ${seen.route}`);
      span.setAttribute("http.route", seen.route);
    }
    if (!probe) {
      const elapsed = performance.now() - started;
      const method = req.method.toUpperCase();
      // An accepted WebSocket upgrade is logged and counted as the 101 the client gets.
      const status = upgrades.has(req) ? 101 : response.status;
      metrics?.request(method, seen.route, status, elapsed / 1000);
      if (logging.requests) {
        const durationMs = Math.round(elapsed * 10) / 10;
        logger.info(`${method} ${url.pathname} ${status} ${durationMs}ms`, undefined, { requestId, ...traceFields(span), method, path: url.pathname, status, durationMs });
      }
    }
    if (secureHeaders.length) {
      const https = url.protocol === "https:" || (Boolean(config.trustProxy) && req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https");
      response = applySecureHeaders(response, secureHeaders, https);
    }
    if (compression && !upgrades.has(req)) response = compressResponse(response, req, compression);
    if (pending.length) {
      const all = Promise.all(pending);
      const execution = platformWaitUntil(rest);
      if (execution) execution(all);
      else {
        // Kept until it settles, so app.close() waits for it.
        tasks.add(all);
        void all.finally(() => {
          tasks.delete(all);
          settle();
        });
      }
    }
    return response;
  }

  const app: App<[...Models, ...ModuleModels<Modules>]> = {
    name: config.name ?? "inferlo-app",
    version: config.version ?? "0.0.0",
    routes,
    models,
    modules,
    db,
    ai,
    jobs,
    events,
    agents: { list: agents.list, start: agents.start, get: agents.get, resume: agents.resume, waiting: agents.waiting },
    cache,
    storage,
    mail,
    sockets: { broadcast: socketHub.broadcast, count: socketHub.count },

    get closing() {
      return closing;
    },

    async fetch(req, ...rest) {
      inFlight++;
      metrics?.inFlight(1);
      try {
        const response = await handle(req, rest);
        // Deno needs its own upgrade response back, untouched; Bun.serve wants undefined for a request it upgraded.
        const upgrade = upgrades.get(req);
        if (upgrade) return upgrade;
        if (upgrade === null) return undefined as unknown as Response;
        if (rest.length) keepEventStreamOpen(rest[0], req, response);
        return response;
      } finally {
        inFlight--;
        metrics?.inFlight(-1);
        settle();
      }
    },

    async request(path, options = {}) {
      const url = new URL(path, "http://inferlo.test");
      for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
      const headers: Record<string, string> = { ...options.headers };
      let body = options.body;
      if (options.json !== undefined) {
        body = JSON.stringify(options.json);
        headers["content-type"] ??= "application/json";
      }
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        // Sent as bytes: on Node.js 24, cancelling a request body stream made from FormData (as a too large upload
        // does) raises an unhandled rejection inside fetch's FormData encoder.
        const encoded = new Response(body);
        headers["content-type"] ??= encoded.headers.get("content-type")!;
        body = new Uint8Array(await encoded.arrayBuffer());
      }
      // A stream body (an upload sent as a ReadableStream) needs duplex: "half" in fetch's Request.
      const streamed = typeof ReadableStream !== "undefined" && body instanceof ReadableStream;
      const req = new Request(url, { method: (options.method ?? "GET").toUpperCase(), headers, body, ...(streamed ? { duplex: "half" } : {}) } as RequestInit);
      if ("as" in options) testUsers.set(req, options.as ?? null);
      return app.fetch(req);
    },

    async listen(port = 3000, hostname = "0.0.0.0") {
      const { serve } = await import("./serve.ts");
      const server = await serve(app, { port, hostname });
      servers.add(server);
      return {
        port: server.port,
        close: async () => {
          servers.delete(server);
          await server.close();
        },
      };
    },

    async checkReady() {
      if (closing) return { status: "not_ready", checks: { shutdown: { status: "error", durationMs: 0, error: "The app is shutting down." } } };
      const names = Object.keys(readinessChecks);
      const results = await Promise.all(names.map((name) => runCheck(name, readinessChecks[name]!)));
      const checks: Record<string, CheckResult> = {};
      names.forEach((name, i) => (checks[name] = results[i]!));
      return { status: results.every((r) => r.status === "ok") ? "ready" : "not_ready", checks };
    },

    close(options = {}) {
      if (closed) return closed;
      const delayMs = options.delayMs ?? 0;
      const timeoutMs = options.timeoutMs ?? 10_000;
      for (const [key, value] of [["delayMs", delayMs], ["timeoutMs", timeoutMs]] as const) {
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
          throw new InferloError("IL6015", `app.close({ ${key} }) must be a number of milliseconds of 0 or more, got ${String(value)}.`, {
            fix: "Use app.close({ delayMs: 5000, timeoutMs: 10000 }) or app.close().",
          });
        }
      }
      closing = true;
      closed = (async () => {
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        refusing = true;
        // Open WebSockets are told the server is going away (1001); a message being handled still finishes.
        for (const shutdown of [...sockets]) shutdown();
        const deadline = Date.now() + timeoutMs;
        let workersStopped = false;
        const drained = Promise.all([whenIdle(), stopWorkers(jobs).then(() => void (workersStopped = true))]);
        if (!(await within(drained, timeoutMs))) {
          const left = [`${inFlight} request(s)`, `${tasks.size} waitUntil task(s)`];
          if (!workersStopped) left.push("the running job");
          logger.error(`app.close(): stopped waiting after ${timeoutMs} ms with ${left.join(", ")} still running`);
        }
        const { forceClosers } = servers.size ? await import("./serve.ts") : { forceClosers: undefined };
        await Promise.all([...servers].map(async (server) => {
          servers.delete(server);
          if (!(await within(server.close(), Math.max(0, deadline - Date.now())))) forceClosers?.get(server)?.();
        }));
        await socketHub.stop().catch((error: unknown) => logger.error("WebSocket broadcasts: unsubscribing failed", error));
        await eventTransport?.close?.().catch((error: unknown) => logger.error("events transport: closing failed", error));
        await Promise.all(mcpClients.map((client) => Promise.resolve().then(() => client.close()).catch((error: unknown) => logger.error(`MCP client ${client.url}: closing failed`, error))));
        await db.$close();
      })();
      return closed;
    },

    describe() {
      return describeApp(app, {
        auth: Boolean(config.auth),
        openapi: openapiPath,
        mcp: mcpPath,
        health: health?.path ?? false,
        ready: health?.readyPath ?? false,
        metrics: metricsConfig?.path ?? false,
        secureHeaders: secureHeaders.map(([name]) => name),
        compression: compression ? { threshold: compression.threshold, encodings: compression.encodings } : false,
        requestTimeoutMs,
        logging: { format: config.logger ? "custom" : logging.format, requests: logging.requests },
        description: config.description,
        modules: moduleInfo,
        versions: versions.map((v) => ({ name: v, openapi: openapiPath ? versionDocPath(v, openapiPath) : false })),
        permissions: config.permissions?.list.map((p) => (p.roles ? { name: p.name, roles: [...p.roles] } : { name: p.name })) ?? [],
        mcpClients: mcpClients.map((client) => ({ url: client.url, server: { name: client.server.name, version: client.server.version }, tools: client.tools.map((tool) => tool.name) })),
      });
    },

    openapi(options = {}) {
      if (options.version !== undefined && !versions.includes(options.version)) {
        throw new InferloError("IL6025", `The app has no API version ${JSON.stringify(options.version)}.${versions.length ? ` Its versions: ${versions.join(", ")}.` : " It has no apiVersion() routes."}`, {
          fix: 'Pass a version used in apiVersion("v1", routes), or call app.openapi() for every route.',
        });
      }
      return buildOpenAPI(app, { description: config.description, auth: Boolean(config.auth), modules: moduleInfo, version: options.version });
    },
  };
  registerRequestRunner(app, runAs);
  // Built-in endpoints with the methods dispatch answers them for (MCP takes every method).
  const readEndpoints = [health?.path, health?.readyPath, metricsConfig?.path].filter((p): p is string => typeof p === "string");
  registerRequestMatcher(app, (rawMethod, pathname) => {
    const method = rawMethod.toUpperCase();
    if (mcpPath && pathname === mcpPath) return true;
    if (method === "GET" && ((openapiPath && pathname === openapiPath) || versionDocs.has(pathname))) return true;
    if ((method === "GET" || method === "HEAD") && readEndpoints.includes(pathname)) return true;
    const lookup = method === "HEAD" ? "GET" : method;
    // A CORS preflight belongs to the app when any of its routes has this path.
    return compiled.some((c) => (method === "OPTIONS" || c.def.method === lookup) && c.regex.test(pathname));
  });
  return app;
}

function resolveHealth(option: AppConfig<any>["health"], routes: RouteDef[], taken: (string | false)[], builtIn: string[]): (Required<Omit<HealthConfig, "checks">> & { checks: Record<string, HealthCheck> }) | undefined {
  if (option === undefined || option === false) return undefined;
  const bad = (message: string, fix: string) => new InferloError("IL6014", message, { fix });
  if (option !== true && (typeof option !== "object" || option === null)) throw bad("health must be true or an object.", "Use createApp({ health: true }) or createApp({ health: { checks: { ... } } }).");
  const o: HealthConfig = option === true ? {} : option;
  const resolved = { path: o.path ?? "/health", readyPath: o.readyPath ?? "/ready", timeoutMs: o.timeoutMs ?? 5000, checks: o.checks ?? {} };
  for (const [key, value] of [["path", resolved.path], ["readyPath", resolved.readyPath]] as const) {
    if (typeof value !== "string" || !value.startsWith("/")) throw bad(`health.${key} must be a path starting with "/", got ${JSON.stringify(value)}.`, `Use health: { ${key}: "/${String(value).replace(/^\/+/, "")}" }.`);
  }
  if (resolved.path === resolved.readyPath) throw bad(`health.path and health.readyPath are both "${resolved.path}".`, 'Use different paths, for example "/health" and "/ready".');
  if (!Number.isFinite(resolved.timeoutMs) || resolved.timeoutMs <= 0) throw bad(`health.timeoutMs must be a positive number of milliseconds, got ${String(resolved.timeoutMs)}.`, "Use health: { timeoutMs: 5000 }.");
  if (typeof resolved.checks !== "object" || resolved.checks === null) throw bad("health.checks must be an object of functions.", "Use health: { checks: { search: () => search.ping() } }.");
  for (const [name, check] of Object.entries(resolved.checks)) {
    if (name === "database" || name === "ai" || builtIn.includes(name)) throw bad(`health.checks.${name} is built in.`, `Give your check another name, for example "${name}Replica".`);
    if (typeof check !== "function") throw bad(`health.checks.${name} must be a function.`, `Use health: { checks: { ${name}: async () => { ... } } }; throw when it is not ready.`);
  }
  for (const path of [resolved.path, resolved.readyPath]) {
    if (taken.includes(path)) throw bad(`The health endpoint ${path} is also the OpenAPI or MCP path.`, "Choose another health.path or health.readyPath.");
    const route = routes.find((r) => r.method === "GET" && r.path.replace(/\/+$/, "") === path.replace(/\/+$/, ""));
    if (route) throw bad(`The health endpoint ${path} is also the route GET ${route.path}.`, `Remove the GET ${route.path} route (createApp({ health }) answers it now), or choose another health.path or health.readyPath.`);
  }
  return resolved;
}

/** createApp({ mcpClients }): a list of mcpTools() results. */
function checkMcpClients(value: unknown): McpTools[] {
  if (value === undefined) return [];
  const isClient = (c: unknown): c is McpTools => {
    const x = c as McpTools;
    return typeof x === "object" && x !== null && Array.isArray(x.tools) && typeof x.close === "function" && typeof x.ping === "function" && typeof x.url === "string" && typeof x.server === "object" && x.server !== null;
  };
  if (!Array.isArray(value) || !value.every(isClient)) {
    throw new InferloError("IL6073", "createApp({ mcpClients }) must be a list of MCP clients from mcpTools().", {
      fix: 'Use const crm = await mcpTools({ url: "https://crm.example.com/mcp", allow: ["searchCustomers"] }), then createApp({ mcpClients: [crm] }).',
    });
  }
  return [...value];
}

function checkTimeout(value: unknown, where: string): number | false {
  if (value === false || (typeof value === "number" && Number.isFinite(value) && value > 0)) return value;
  throw new InferloError("IL6017", `${where} must be a positive number of milliseconds or false, got ${typeof value === "string" ? JSON.stringify(value) : String(value)}.`, {
    fix: "Use a number such as 30000 (30 seconds), or false for no timeout.",
  });
}

function parseOrThrow(schema: AnySchema, value: unknown, where: string, coerce: boolean): unknown {
  const result = schema.safeParse(value, { coerce });
  if (!result.ok) throw new ValidationError(result.issues, where);
  return result.value;
}

function resolveValidateResponses(value: "warn" | "error" | false | undefined): "warn" | "error" | false {
  if (value === undefined) return (readEnv("INFERLO_ENV") || readEnv("NODE_ENV") || "development") === "production" ? false : "warn";
  if (value === "warn" || value === "error" || value === false) return value;
  throw new InferloError("IL6040", `Invalid validateResponses option ${JSON.stringify(value)}.`, {
    fix: 'Use createApp({ validateResponses: "warn" }) (the default outside production), "error" in tests, or false to turn the check off.',
  });
}

/** The issues of the answer as clients receive it (JSON), or undefined when it matches. */
function answerIssues(schema: AnySchema, result: unknown): Issue[] | undefined {
  let sent: unknown;
  try {
    sent = JSON.parse(JSON.stringify(result));
  } catch {
    return undefined; // Not JSON: the answer itself fails with its own error.
  }
  const issues = responseIssues(schema, sent);
  return issues.length ? issues : undefined;
}
