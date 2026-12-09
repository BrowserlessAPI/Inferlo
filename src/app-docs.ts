/**
 * inferlo docs: an llms.txt file or an AGENTS.md section for one app, written from describe(), so coding agents
 * and AI tools that read the repository see the app's models, routes, jobs, agents and AI aliases without running it.
 * The output depends only on the app (no dates, no Inferlo version), so `inferlo docs --check` is stable in CI.
 */
import type { AppDescription } from "./describe.ts";
import type { JSONSchema } from "./schema.ts";

/** The markers around the generated section in a Markdown file such as AGENTS.md. */
export const APP_DOCS_START = "<!-- inferlo:app-map start: written by `inferlo docs`, do not edit by hand -->";
export const APP_DOCS_END = "<!-- inferlo:app-map end -->";

type Schema = JSONSchema & Record<string, any>;

function wrap(type: string): string {
  return type.includes(" | ") ? `(${type})` : type;
}

/** A compact, TypeScript-like reading of a JSON Schema: `{ title: string, limit?: integer }`. */
export function schemaText(schema: Schema | undefined): string {
  if (!schema || typeof schema !== "object") return "unknown";
  if (Array.isArray(schema.enum)) return schema.enum.map((v: unknown) => JSON.stringify(v)).join(" | ");
  if ("const" in schema) return JSON.stringify(schema.const);
  const union = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(union)) return union.map((s: Schema) => schemaText(s)).join(" | ");
  if (Array.isArray(schema.type)) return schema.type.map((type: string) => schemaText({ ...schema, type })).join(" | ");
  switch (schema.type) {
    case "string":
      if (schema.format === "uuid") return "uuid";
      if (schema.format === "date-time") return "date";
      if (schema.format === "binary") return schema.contentMediaType ? `file (${schema.contentMediaType})` : "file";
      if (schema.format === "email") return "email";
      if (schema.format === "uri") return "url";
      return "string";
    case "integer":
    case "number":
    case "boolean":
    case "null":
      return schema.type;
    case "array": {
      if (schema.minItems !== undefined && schema.minItems === schema.maxItems && schema.items?.type === "number") return `vector(${schema.minItems})`;
      return `${wrap(schemaText(schema.items))}[]`;
    }
    case "object": {
      const props = Object.entries<Schema>(schema.properties ?? {});
      if (!props.length) return "{}";
      const required = new Set<string>(schema.required ?? []);
      return `{ ${props.map(([k, s]) => `${k}${required.has(k) ? "" : "?"}: ${schemaText(s)}`).join(", ")} }`;
    }
    default:
      return "unknown";
  }
}

function code(text: string): string {
  return `\`${text.replaceAll("`", "'")}\``;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function routeLine(r: AppDescription["routes"][number]): string[] {
  const facts = [`auth: ${r.auth}`];
  if (r.permission) facts.push(`permission: ${r.permission}`);
  if (r.tool) facts.push(`MCP tool: ${r.tool}`);
  if (r.webhook) facts.push(`webhook: ${r.webhook}`);
  if (r.rateLimit) facts.push(`rate limit: ${r.rateLimit.max} per ${r.rateLimit.per} by ${r.rateLimit.by}`);
  if (r.cache) facts.push(`cached ${r.cache.ttlMs} ms by ${r.cache.by}`);
  if (r.timeoutMs !== undefined) facts.push(`timeout: ${r.timeoutMs === false ? "none" : `${r.timeoutMs} ms`}`);
  if (r.deprecated) facts.push(r.deprecated !== true && r.deprecated.sunset ? `deprecated, sunset ${r.deprecated.sunset}` : "deprecated");
  if (r.module) facts.push(`module: ${r.module}`);
  const head = `- ${code(`${r.websocket ? "WS" : r.method} ${r.path}`)}${r.name ? ` ${r.name}` : ""} (${facts.join(", ")})${r.summary ? `: ${oneLine(r.summary)}` : ""}`;
  const lines = [head];
  if (r.params) lines.push(`  - params: ${code(schemaText(r.params))}`);
  if (r.query) lines.push(`  - query: ${code(schemaText(r.query))}`);
  if (r.body) lines.push(`  - body${r.bodyType ? ` (${r.bodyType})` : ""}: ${code(schemaText(r.body))}`);
  if (r.message) lines.push(`  - message: ${code(schemaText(r.message))}`);
  if (r.graphql) lines.push(`  - GraphQL fields: ${[...Object.entries(r.graphql.query).map(([k, v]) => `Query.${k} -> ${v}`), ...Object.entries(r.graphql.mutation).map(([k, v]) => `Mutation.${k} -> ${v}`)].join(", ")}`);
  return lines;
}

export interface AppDocsOptions {
  /** "llms": a whole llms.txt file. "section": the part between the markers of AGENTS.md. */
  format: "llms" | "section";
}

/** The app's docs as Markdown, from describe(). */
export function appDocs(d: AppDescription, options: AppDocsOptions): string {
  const h = options.format === "llms" ? "##" : "###";
  const out: string[] = [];
  if (options.format === "llms") {
    out.push(`# ${d.name}`, "");
    out.push(`> ${d.description ? oneLine(d.description) : `The ${d.name} backend, an Inferlo app.`}`, "");
  } else {
    out.push(APP_DOCS_START, "", `## App map`, "");
  }
  out.push(
    `${d.name} ${d.version} is built with Inferlo, the enterprise-ready TypeScript backend framework with AI models built in. Database: ${d.database}. This map is written by \`inferlo docs\` from the app's \`describe()\`; run it again after changing models or routes (\`npx inferlo describe --json\` has every detail). The Inferlo reference is in \`node_modules/@browserlessapi/inferlo/llms.txt\`.`,
    "",
  );

  if (d.modules.length) {
    out.push(`${h} Modules`, "");
    for (const m of d.modules) out.push(`- ${m.name}${m.description ? `: ${oneLine(m.description)}` : ""}${m.imports.length ? ` (imports ${m.imports.join(", ")})` : ""}`);
    out.push("");
  }

  out.push(`${h} Models`, "");
  if (!d.models.length) out.push("No models.");
  for (const m of d.models) {
    const notes = [m.tenant ? "tenant-scoped: ctx.db filters and stamps the tenant" : "", m.module ? `module: ${m.module}` : ""].filter(Boolean);
    out.push(`- ${code(m.name)} (\`db.${m.name}\`${notes.length ? `; ${notes.join("; ")}` : ""})`);
    for (const [name, f] of Object.entries(m.fields)) {
      const facts = [
        f.type === "enum" && f.values ? f.values.map((v) => JSON.stringify(v)).join(" | ") : f.type === "vector" && f.dimensions !== undefined ? `vector(${f.dimensions})` : f.type === "ref" ? "uuid" : f.type,
        f.required ? "required" : "",
        f.nullable ? "nullable" : "",
        f.unique ? "unique" : "",
        f.index ? "indexed" : "",
        f.references ? `references ${f.references}` : "",
        f.default !== undefined ? `default ${JSON.stringify(f.default)}` : "",
      ].filter(Boolean);
      out.push(`  - ${name}: ${facts.join(", ")}${f.description ? `. ${oneLine(f.description)}` : ""}`);
    }
  }
  out.push("");

  out.push(`${h} Routes`, "");
  out.push("Routes without `auth` need a signed-in user; `public` routes need none; any other value is a role.", "");
  if (!d.routes.length) out.push("No routes.");
  for (const r of d.routes) out.push(...routeLine(r));
  out.push("");

  if (d.jobs.length || d.crons.length) {
    out.push(`${h} Jobs`, "", `Queue: ${d.jobQueue}.`, "");
    for (const j of d.jobs) out.push(`- ${code(j.name)}${j.summary ? `: ${oneLine(j.summary)}` : ""} (retries ${j.retries}${j.module ? `, module: ${j.module}` : ""}). Input: ${code(schemaText(j.input))}`);
    for (const c of d.crons) out.push(`- cron ${code(c.schedule)} (UTC) runs ${code(c.job)}`);
    out.push("");
  }

  if (d.events.length) {
    out.push(`${h} Events`, "");
    if (d.eventTransport) out.push(`Delivered to other services through ${d.eventTransport}.`, "");
    for (const e of d.events) out.push(`- ${code(e.name)}${e.summary ? `: ${oneLine(e.summary)}` : ""}. Payload: ${code(schemaText(e.payload))}. Jobs: ${e.jobs.join(", ") || "none"}`);
    out.push("");
  }

  if (d.agents.length) {
    out.push(`${h} Agents`, "");
    for (const a of d.agents) {
      const facts = [a.model ? `model: ${a.model}` : "", a.tools.length ? `tools: ${a.tools.join(", ")}` : "no tools", a.approval.length ? `approval: ${a.approval.join(", ")}` : "", `max steps ${a.maxSteps}`].filter(Boolean);
      out.push(`- ${code(a.name)}${a.summary ? `: ${oneLine(a.summary)}` : ""} (${facts.join("; ")}). Input: ${code(schemaText(a.input))}`);
    }
    out.push("");
  }

  out.push(`${h} AI`, "");
  const aliases = Object.entries(d.ai.aliases);
  if (!d.ai.configured) out.push("No AI models configured.");
  else if (!aliases.length) out.push("AI is configured without aliases.");
  else {
    out.push("Call models by alias (`model: \"<alias>\"`), never by provider model id. Each alias tries its models in order.", "");
    for (const [alias, ids] of aliases) out.push(`- ${code(alias)}: ${ids.map(code).join(", then ")}`);
  }
  out.push("");
  // describe() of an app from an older Inferlo version has no mcpClients.
  for (const m of d.mcpClients ?? []) out.push(`- MCP server ${code(m.url)}${m.server.name ? ` (${m.server.name})` : ""}: tools ${m.tools.map(code).join(", ")}`);
  if (d.mcpClients?.length) out.push("");

  const facts: string[] = [];
  if (d.endpoints.openapi) facts.push(`OpenAPI: ${code(d.endpoints.openapi)}`);
  if (d.versions.length) facts.push(`API versions: ${d.versions.map((v) => v.name).join(", ")}`);
  if (d.endpoints.mcp) facts.push(`MCP server: ${code(d.endpoints.mcp)}`);
  if (d.endpoints.health) facts.push(`Health: ${code(d.endpoints.health)} and ${code(String(d.endpoints.ready))}`);
  if (d.endpoints.metrics) facts.push(`Metrics: ${code(d.endpoints.metrics)}`);
  if (d.permissions.length) facts.push(`Permissions: ${d.permissions.map((p) => (p.roles ? `${p.name} (${p.roles.join(", ")})` : p.name)).join(", ")}`);
  facts.push(`Cache: ${d.cache}`);
  if (d.storage) facts.push(`File storage: ${d.storage}`);
  if (d.mail) facts.push(`Mail: ${d.mail.transport}${d.mail.templates.length ? ` (templates: ${d.mail.templates.join(", ")})` : ""}`);
  out.push(`${h} Endpoints and services`, "", ...facts.map((f) => `- ${f}`), "");

  if (options.format === "section") out.push(APP_DOCS_END);
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

/**
 * The new content of a Markdown file with the app map: the part between the markers is replaced, or the section
 * is added at the end when the file has no markers yet. Returns undefined when the markers are broken.
 */
export function withAppSection(current: string | undefined, section: string): string | undefined {
  if (current === undefined || current.trim() === "") return section;
  const start = current.indexOf(APP_DOCS_START);
  const end = current.indexOf(APP_DOCS_END);
  if (start === -1 && end === -1) return `${current.replace(/\n*$/, "")}\n\n${section}`;
  if (start === -1 || end === -1 || end < start || current.indexOf(APP_DOCS_START, start + 1) !== -1) return undefined;
  const after = current.slice(end + APP_DOCS_END.length).replace(/^\n/, "");
  return current.slice(0, start) + section + after;
}
