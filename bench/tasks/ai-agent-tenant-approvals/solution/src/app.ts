import { anthropic, bearer, createApp, hashToken, memory, openai } from "@browserlessapi/inferlo";
import { postgres } from "@browserlessapi/inferlo/postgres";
import * as agents from "./agents.ts";
import { refunds } from "./lib/refund-agent.ts";
import { settings } from "./config.ts";
import { models } from "./models.ts";
import * as approvals from "./routes/approvals.ts";
import * as notes from "./routes/notes.ts";
import * as reviews from "./routes/reviews.ts";

export const app = createApp({
  name: "{{name}}",
  version: "0.1.0",
  models,
  // inferlo:routes
  routes: [notes, reviews, approvals],
  // Durable agents (src/agents.ts): AI runs in the background, resumed from their last step after a restart.
  agents: [agents, refunds],
  // GET /health (liveness) and GET /ready (readiness: database and AI configuration).
  health: true,
  // Config secrets never appear in logs (provider keys, tokens and passwords in URLs are hidden too).
  redact: [settings],
  // One log line per request with its id (also in the X-Request-Id header), status and duration.
  // Use format: "json" for one JSON object per line when a log collector reads the output.
  logging: { requests: true },
  // Prometheus metrics at GET /metrics (requests, jobs, AI calls, tokens and cost) when METRICS_TOKEN is set.
  metrics: settings.METRICS_TOKEN ? { token: settings.METRICS_TOKEN } : false,
  db: settings.DATABASE_URL ? postgres({ url: settings.DATABASE_URL }) : memory(),

  // Requests send "Authorization: Bearer <api key>". Keys are stored as SHA-256 hashes.
  auth: bearer(async (token, { db }) => {
    const key = await db.api_keys.findOne({ hash: await hashToken(token) });
    if (!key) return null;
    const user = await db.users.find(key.userId);
    return user ? { id: user.id, email: user.email, name: user.name, roles: [user.role] } : null;
  }),

  ai: {
    providers: {
      anthropic: anthropic({ apiKey: settings.ANTHROPIC_API_KEY }),
      openai: openai({ apiKey: settings.OPENAI_API_KEY }),
    },
    // Aliases keep model ids in one place. A list means: try in order.
    models: {
      fast: ["anthropic:claude-haiku-4-5", "openai:gpt-5-mini"],
      smart: ["anthropic:claude-sonnet-4-5", "openai:gpt-5"],
    },
  },
});

export default app;
