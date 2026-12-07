# AGENTS.md: working on the Inferlo framework itself

This file is for AI agents and contributors changing the framework in this repository. (Apps built with Inferlo get their own AGENTS.md from `templates/app/AGENTS.md`.)

## Goal

Inferlo is the enterprise-ready TypeScript backend framework, with AI models built in. It must be a complete, production-grade, general-purpose backend framework at the level of NestJS and Fastify (structure for large codebases, security, observability, performance, scalability, stability and long-term support), not only an AI tool. Built-in AI model support (providers, fallback, structured output, streaming, tool calling, embeddings, usage tracking, MCP) is its distinguishing strength. It is also designed so AI coding tools write correct Inferlo code easily. Every change must keep Inferlo simple and must not make it harder to use for people or for AI coding tools. When in doubt, choose the option a model would guess correctly without reading docs.

## Design rules (do not break these)

1. **One obvious way.** Do not add a second API for something that already has one.
2. **No hidden behaviour.** No decorators, no dependency injection containers, no global registries, no import side effects.
3. **Familiar shapes.** Stay close to Hono (routes) and Zod (schemas), which models already know.
4. **Secure by default.** Routes private unless `auth: "public"`. Every database value parameterised. Every insert and update validated.
5. **Errors explain the fix.** Every new error uses `InferloError` with a new stable code (`ILxxxx`), a plain message, a `fix`, and an entry in `docs/errors.md`. Never reuse or change the meaning of an existing code.
6. **Zero runtime dependencies.** `pg` stays an optional peer dependency. Do not add runtime dependencies.
7. **Runs everywhere.** Use Web APIs (fetch, Request, Response, Web Crypto, streams). Node-only APIs only in `src/serve.ts`, `src/disk-storage.ts`, `src/smtp.ts` and `src/db/sqlite.ts` (`node:` modules loaded with a dynamic `import()` on first use) and `src/cli/`.
8. **Stable API.** Do not rename or remove public exports. Deprecate first, with a migration note in CHANGELOG.md.
9. **Erasable TypeScript only.** No enums, namespaces or parameter properties (`erasableSyntaxOnly`), so Node can run the source directly. Relative imports end in `.ts`.
10. **No emojis** in code, docs, CLI output or commit messages.

## Layout

```
src/
  index.ts         public exports (everything public is exported here)
  app.ts           createApp, request pipeline, auth enforcement, errors
  route.ts         route builder, Context type, Register interface
  schema.ts        t.* schemas, validation, JSON Schema
  model.ts         model(), Row types
  db/              table client, memory, postgres, sqlite and mysql adapters
  ai/              createAI, providers (anthropic, openai, openaiCompatible, gemini, ollama, mock)
  mcp.ts           MCP server (Streamable HTTP); ai/mcp-client.ts: mcpTools(), the MCP client
  graphql.ts       GraphQL endpoint over routes (@browserlessapi/inferlo/graphql, graphql peer dependency)
  openapi.ts       OpenAPI 3.1
  describe.ts      app map
  auth.ts          bearer(), tokens, password hashing
  storage.ts       ctx.storage, memoryStorage(); disk-storage.ts: diskStorage()
  mail.ts          ctx.mail, mail(), memoryMail(), MIME messages; smtp.ts: the SMTP client
  cli/main.ts      inferlo CLI
templates/app/     project created by `inferlo new`
examples/          example apps with tests
docs/              documentation (source for llms-full.txt)
bench/             AI success benchmark
test/              framework tests
```

## Supported versions (test oldest and latest)

Every runtime, database and language Inferlo supports is tested in CI at its **oldest supported version** and its **latest version**, and every PostgreSQL major version that is still supported upstream is tested. The matrix lives in `.github/workflows/ci.yml`; CI also runs weekly so new upstream releases are tested even when Inferlo did not change.

| Component | Oldest tested | Latest tested |
|---|---|---|
| Node.js | 22.18 (`engines` in package.json) and the oldest LTS line still maintained | newest LTS and `current` |
| Bun | 1.3.0 | `latest` |
| Deno (`npm run test:deno`: the whole suite with the examples; Ts.ED with `--unsafe-proto`, which Ts.ED needs on Deno) | 2.9.0 (Deno supports only its newest minor line; its LTS releases ended 2026-04-30) | `latest` |
| PostgreSQL | oldest major still supported upstream: 15 (until 2027-11-11; 14 ended 2026-11-12), and every major after it, including 19 | `latest` |
| MySQL (`@browserlessapi/inferlo/mysql`: `mysql({ url })` on `mysql2`; test/mysql.test.ts, test/migrate-mysql.test.ts and the db, relations, paginate, tenant, audit, jobs-queue, cache, idempotency and rate-limit suites with `INFERLO_TEST_MYSQL_URL`) | MySQL 8.4 (the oldest line still supported upstream: the 8.4 LTS; 8.0 ended in April 2026) and the 9.7 LTS, with `mysql2` 3.0.0 (the first 3.x release; mysql2 has one release line) and the latest `mysql2` | `latest` (server, calendar-versioned since 26.x, and `mysql2`) |
| SQLite (`@browserlessapi/inferlo/sqlite`: `sqlite({ path })` on the runtime's `node:sqlite`; test/sqlite.test.ts, test/migrate-sqlite.test.ts and the db, relations, paginate, tenant and audit suites) | The SQLite built into Node.js 22.18 (the oldest Node.js `engines` allows), Bun 1.3.0 and Deno 2.9.0, covered by those jobs; SQLite fixes only its newest release, and each runtime bundles its own | The SQLite in Node.js `current`, Bun `latest` and Deno `latest` |
| pgvector (`t.vector(n)` fields and `db.<table>.search()`; test/vector.test.ts with `INFERLO_TEST_PGVECTOR=1`) | 0.5.0 (the first release with HNSW indexes, which `.index()` creates; pgvector has no long-term support releases), on PostgreSQL 15 | `latest` (its newest release tag), on the latest PostgreSQL |
| TypeScript | 5.9, and 6.0 (the last JavaScript-based line) | `latest` (7, the native compiler) |
| Redis (`createApp({ redis })`: rate limits, cache, job queue, events transport and WebSocket broadcasts) | Redis 6.2 (oldest version still supported upstream, until 2027-04-01; 7.2 is tested too), `redis` package 5.0.0 (node-redis 4 gets no more releases) | `latest` (server and package) |
| Hono (`@browserlessapi/inferlo/hono`, examples/with-hono) | 4.0.0 | `latest` |
| Express (`@browserlessapi/inferlo/express`, examples/with-express) | 4 (newest 4.x, maintained upstream) | `latest` (5) |
| Fastify (`@browserlessapi/inferlo/fastify`, examples/with-fastify) | 5.0.0 (Fastify 4 reached end of life 2025-06-30) | `latest` |
| hapi (`@browserlessapi/inferlo/hapi`, examples/with-hapi) | 21.1.0 (hapi 21 is the supported major; 21.1.0 is its first release with its own TypeScript types) | `latest` |
| ElysiaJS (`@browserlessapi/inferlo/elysia`, examples/with-elysia), on Node.js and Bun | 1.0.0 | `latest` (2: npm's `latest` tag points at Elysia 2 release candidates since 2.0.0-rc.4, installed with its peer dependencies `typebox`, `exact-mirror` and `openapi-types`) |
| NestJS (`@browserlessapi/inferlo/nestjs`, examples/with-nestjs) | 11.0.0 (oldest major with security support; 10 ended 2025-01-20) | `latest` (12) |
| tRPC (`@browserlessapi/inferlo/trpc`, examples/with-trpc) | 11.0.0 (tRPC 10 is no longer maintained) | `latest` |
| AdonisJS (`@browserlessapi/inferlo/adonisjs`, examples/with-adonisjs) | 6.2.0 (first stable 6.x; AdonisJS 6 is still maintained) | `latest` (7, on Node.js 24) |
| Ts.ED (`@browserlessapi/inferlo/tsed`, examples/with-tsed) | 8.0.1 (8.0.0 cannot be imported as native ES modules; Ts.ED 7 has had no release since December 2025) | `latest` |
| Koa (`@browserlessapi/inferlo/koa`, examples/with-koa) | 2 (newest 2.x, still maintained upstream) | `latest` (3) |
| Next.js (`@browserlessapi/inferlo/nextjs`, examples/with-nextjs) | 15 (newest 15.x, still maintained upstream with backports) | `latest` (16) |
| Nuxt, Nitro and h3 (`@browserlessapi/inferlo/h3`, examples/with-nitro) | h3 1 (newest 1.x: used by Nitro 2, Nuxt 3 and Nuxt 4, and still maintained) | `latest` (2, Nitro 3) |
| SvelteKit (`@browserlessapi/inferlo/sveltekit`, examples/with-sveltekit) | 2 (newest 2.x, the line before SvelteKit 3) | `latest` (3) |
| Astro (`@browserlessapi/inferlo/astro`, examples/with-astro) | 5 (newest 5.x; endpoints, the API context and middleware are the same in Astro 5, 6 and 7, and Astro 5 is still widely deployed) | `latest` (7) |
| React Router, framework mode (`@browserlessapi/inferlo/react-router`, examples/with-react-router) | 7 (newest 7.x, still maintained upstream) | `latest` (8) |
| TanStack Start (`@browserlessapi/inferlo/tanstack-start`, examples/with-tanstack-start), through TanStack Start's own request handler | `@tanstack/react-start` 1.132.0 (the first release of the TanStack Start 1 API, September 2025, with server routes as `server.handlers`; TanStack Start has no long-term support releases and fixes only its newest release) | `latest` |
| AWS Lambda (`@browserlessapi/inferlo/lambda`, examples/with-lambda) | Lambda runtime `nodejs22.x` (oldest Node.js runtime Lambda supports that meets `engines`), covered by the Node.js 22 jobs; event payload formats 1.0 and 2.0 | `nodejs24.x`, covered by the Node.js 24 job |
| Vercel Functions (`export default app`, examples/with-vercel) and Netlify Functions 2.0 (`export default app.fetch`, examples/with-netlify) | Vercel Node.js 22.x runtime and Netlify Node.js 22, covered by the Node.js 22 jobs; client address from `X-Real-IP` (Vercel) and `context.ip` (Netlify) | Vercel Node.js 24.x, covered by the Node.js 24 job |
| Azure Functions (`@browserlessapi/inferlo/azure`, examples/with-azure) | `@azure/functions` 4.3.0 (the v4 programming model is the supported one; 4.3.0 is its first release with HTTP streams), on the Node.js 22 and 24 jobs | `latest` |
| Google Cloud Run functions (`toNodeHandler` with `@google-cloud/functions-framework`, examples/with-cloud-run-functions) | Functions Framework 4.0.0 (3.x has had no release since March 2025), on the Node.js 22 and 24 jobs | `latest` |
| Vercel AI SDK UI (`toResponse({ format: "ai-sdk" })`, `uiChatBody`, `fromUIMessages`; test/ai-sdk-ui.test.ts) | `ai` 5.0.0 (the first release with the UI message stream protocol v1 that `useChat` speaks; ai 4 is no longer maintained) | `latest` |
| Vercel AI SDK Core (`toAISdkModel`, `toAISdkTools`; test/ai-sdk-model.test.ts, in the AI SDK CI job) | `ai` 5.0.0 (the first release of AI SDK 5, the oldest specification v2 caller; ai 4 is no longer maintained), and 6 | `latest` (7) |
| LangChain.js (`@browserlessapi/inferlo/langchain`, test/langchain.test.ts) | `@langchain/core` 0.3 (newest 0.3.x: LangChain 0.3 is in maintenance until December 2026) | `latest` (1.x, the long-term support line) |
| LlamaIndex.TS (`@browserlessapi/inferlo/llamaindex`, test/llamaindex.test.ts) | `@llamaindex/core` 0.6.0 (LlamaIndex.TS has no long-term support releases and fixes only its newest release; 0.6.0, March 2025, starts the 0.6 line every current LlamaIndex.TS package uses) | `latest` |
| OpenAI Agents SDK (`@browserlessapi/inferlo/openai-agents`, test/openai-agents.test.ts) | `@openai/agents-core` 0.20.0 (the Agents SDK has no long-term support releases and fixes only its newest release; 0.20.0, October 2026, starts the minor line before the current one) | `latest` |
| GraphQL (`@browserlessapi/inferlo/graphql`, test/graphql.test.ts) | `graphql` 16 (newest 16.x: graphql-js 16 still gets releases next to 17) | `latest` (17) |
| GraphQL Yoga (`graphqlSchema()` with `graphqlContext(app, request)` from `@browserlessapi/inferlo/graphql`, test/graphql-yoga.test.ts) | `graphql-yoga` 5 (newest 5.x: Yoga 5 still gets releases next to 6; with `graphql` 16, which Yoga 5 needs) | `latest` (6), with the latest `graphql` |
| Apollo Server (`graphqlSchema()` with `graphqlContext(app, req)` from `@browserlessapi/inferlo/graphql`, standalone and with `@as-integrations/express5`; test/graphql-apollo.test.ts) | `@apollo/server` 5.0.0 (the first release of Apollo Server 5; Apollo Server 4 reached end of life on 2026-01-26), with `graphql` 16, which Apollo Server 5 needs | `latest`, with `graphql` 16 |
| Mastra (`@browserlessapi/inferlo/mastra`, test/mastra.test.ts) | `@mastra/core` 1.0.0 (the first release of Mastra 1, its stable major; Mastra has no long-term support releases and 0.x gets no more releases) | `latest` |
| Standard Schema in the AI module (`ai.generate({ output })` and `tool()` input, test/ai-standard-schema.test.ts) | zod 4.2.0, arktype 2.1.28 and `@valibot/to-json-schema` 1.5.0 with valibot 1.2.0 (the first releases with Standard JSON Schema) | `latest` |
| NATS JetStream events (`@browserlessapi/inferlo/nats`, test/nats-events.test.ts) | nats-server 2.14 (oldest line still getting releases: NATS patches its two newest lines, 2.15 and 2.14; 2.12 ended with 2.12.15) with `@nats-io/jetstream` and `@nats-io/transport-node` 3.0.0 | `latest` (server and clients) |
| RabbitMQ events (`@browserlessapi/inferlo/rabbitmq`, test/rabbitmq-events.test.ts) | RabbitMQ 4.3 (oldest series with community support, until 2027-01-31) with `amqplib` 0.10.9 (newest 0.10.x, the line before 1.0; amqplib has one release line) | `latest` (server and amqplib) |
| Kafka events (`@browserlessapi/inferlo/kafka`: `kafkaEventTransport(kafka, { service })`, test/kafka-events.test.ts; the client is a native Node.js addon, so the broker tests run on Node.js) | Apache Kafka 4.1 (the oldest release line still supported upstream; 4.0 and 3.9 ended 2026-07-03) with `@confluentinc/kafka-javascript` 1.0.0 (its first stable release, on Node.js 22: its prebuilt binaries stop there; kafkajs has had no release since February 2023) | 4.4.0 and `latest` (server; the image's `latest` tag can lag behind the newest release) and the latest client |
| ioredis (`@browserlessapi/inferlo/ioredis`: `createApp({ redis: ioredisClient(connection) })`, test/ioredis.test.ts) | `ioredis` 5.3.0 (the first release that exports `Redis` by name, as its docs import it; BullMQ 5 needs 5.3.2 or later, and ioredis 5 still gets releases next to 6), on Redis 6.2 | `latest`, on Redis 6.2 and the latest Redis |
| BullMQ job queue (`@browserlessapi/inferlo/bullmq`, test/bullmq.test.ts) | `bullmq` 5.0.0 (first release of BullMQ 5, the oldest major still getting releases), on Redis 6.2 | `latest` (6), on Redis 6.2 and the latest Redis |
| Vercel AI SDK providers (`aiSdk(provider)`; test/ai-sdk-provider.test.ts, in the AI SDK CI job) | `@ai-sdk/openai-compatible` 1.0.0 (LanguageModelV2, the oldest specification, made for `ai` 5), and 2 (LanguageModelV3, `ai` 6) | `latest` (LanguageModelV4, `ai` 7) |
| Drizzle ORM (next to Inferlo on one Postgres database, `db.$pgClient()`; test/drizzle.test.ts, examples/with-drizzle) | `drizzle-orm` 0.44.0 (Drizzle has no long-term support releases and fixes only its newest release; 0.44.0, May 2025, starts the minor line before the current one), on PostgreSQL 15 | `latest`, on the latest PostgreSQL |
| TypeORM (next to Inferlo on one Postgres database; examples/with-typeorm) | 0.3 (newest 0.3.x: the `legacy` line, still released next to 1.x), on PostgreSQL 15 | `latest` (1), on the latest PostgreSQL |
| Kysely (next to Inferlo on one Postgres database, `db.$pgClient()`; examples/with-kysely) | `kysely` 0.28.0 (Kysely has no long-term support releases and fixes only its newest release; 0.28.0, April 2025, starts the minor line before the current one), on PostgreSQL 15 | `latest`, on the latest PostgreSQL |
| Knex (next to Inferlo on one Postgres database, `.connection(await tx.$pgClient())`; examples/with-knex) | `knex` 3.1.0 (Knex has no long-term support releases and fixes only its newest release; 3.1.0, December 2023, was the newest release for more than two years), on PostgreSQL 15 | `latest`, on the latest PostgreSQL |
| MikroORM (next to Inferlo on one Postgres database, with `schemaGenerator.skipTables`; examples/with-mikro-orm) | `@mikro-orm/postgresql` 6 (newest 6.x, still released next to 7), on PostgreSQL 15 | `latest` (7), on the latest PostgreSQL |
| postgres.js (`@browserlessapi/inferlo/postgres-js`: Inferlo's Postgres adapter on the app's postgres.js pool with `postgresJsPool(sql)`; test/db.test.ts, relations and paginate tests on both drivers, examples/with-postgres-js) | `postgres` 3 (newest 3.x, the line before 4; `reserve()` from 3.4.0 is needed), on PostgreSQL 15 | `latest` (4), on the latest PostgreSQL |
| Better Auth (`@browserlessapi/inferlo/better-auth`, examples/with-better-auth) | `better-auth` 1.6.0 (Better Auth has no long-term support releases and fixes only its newest release; 1.6.0, April 2026, starts the minor line before the current one), on PostgreSQL 15 | `latest`, on the latest PostgreSQL |
| Auth.js (`@browserlessapi/inferlo/authjs`, test/authjs.test.ts) | `@auth/core` 0.41.0 (Auth.js is maintained for security fixes on its newest minor line only; 0.41.0, October 2025, starts that line) | `latest` |
| Passport.js (`@browserlessapi/inferlo/passport`, test/passport.test.ts, also in the Express jobs on Express 4 and 5) | `passport` 0.6.0 (the first release that regenerates the session at login; Passport has a single release line and 0.7.0 is its newest release) | `latest` |
| Pino (`@browserlessapi/inferlo/pino`, test/pino.test.ts) | `pino` 9.14.0 (newest 9.x: Fastify 5 still accepts pino 9 from 9.14.0, and pino 10 changed no API Inferlo uses) | `latest` |
| Winston (`@browserlessapi/inferlo/winston`, test/winston.test.ts) | `winston` 3.18.0 (winston 3 is the only maintained major and fixes only its newest release; 3.18.0, September 2025, starts the minor line before the current one) | `latest` |
| Sentry (`@browserlessapi/inferlo/sentry`, test/sentry.test.ts) | `@sentry/node` 9.0.0 (first release of the oldest major that still gets releases; 8 had its last release in April 2026) | `latest` |
| Sequelize (next to Inferlo on one Postgres database; examples/with-sequelize) | `sequelize` 6.36.0 (Sequelize 6 is the maintained major and fixes only its newest release; 6.36.0, February 2024, starts the minor line before the current one), on PostgreSQL 15 | `latest`, on the latest PostgreSQL |
| Prisma (next to Inferlo on one Postgres database through `@prisma/adapter-pg`; examples/with-prisma) | Prisma 6 (newest 6.x, still patched upstream; `prisma-client` generator with `engineType = "client"`), on PostgreSQL 15 | `latest` (the latest `@prisma/client`, 7; the `prisma` package's own `latest` tag can be a release candidate of its next CLI), on the latest PostgreSQL |
| OpenID Connect sign-in (`oidc()`; test/oidc-provider.test.ts against oidc-provider, a certified OpenID Connect server) | `oidc-provider` 9.0.0 (the first release of its maintained major; oidc-provider fixes only its newest major) | `latest` |
| OpenTelemetry API (`createApp({ tracing: { api } })`, optional peer dependency) | 1.3.0 (the oldest the OpenTelemetry JS SDK 2.x accepts) | `latest` |
| Cloudflare Workers (`export default app`, examples/with-cloudflare-workers, test/cloudflare-workers.test.ts), in workerd through Miniflare | Miniflare 4.20250405.0 (the first Miniflare 4 release, workerd from April 2025; Miniflare 3 gets no more releases), compatibility date 2025-04-01 with `nodejs_compat` (the first date that puts bindings in the environment) | `latest` |
| S3-compatible servers (`s3Storage()`, test/s3-servers.test.ts with `INFERLO_TEST_S3_ENDPOINT`; started with `docker run` in CI, because a service container cannot be given a command) | SeaweedFS 4.00 (SeaweedFS fixes only its newest release; 4.00, November 2025, starts the 4.x line) and RustFS 1.0.0 (its first stable release, September 2026). MinIO's server is no longer published on Docker Hub, so it is not run | `latest` (both) |
| Encore.ts (`toNodeHandler` in a raw endpoint and `@browserlessapi/inferlo/ai` in services, examples/with-encore) | encore.dev 1.51.0 (Encore.ts has no long-term support releases and fixes only its newest release; 1.51.0, October 2025, is about a year of releases) | `latest` |

Rules:

1. When a new major version is released (Node, Bun, PostgreSQL, TypeScript, or any database or runtime added later, such as MySQL or Deno), add it to the matrix before or together with the next change.
2. When a version reaches end of life upstream, move "oldest tested" forward, update `engines`, README, docs/getting-started.md and docs/support.md, and note it in CHANGELOG.md under "Breaking".
3. Never drop or skip a version just to make CI pass. If a version fails, fix Inferlo for it.
4. Anything new Inferlo starts supporting (a database adapter, a runtime) gets its oldest supported and latest versions in the matrix in the same change.
5. Local runs cover one version; CI covers the full matrix. A change is only done when every CI job is green.
6. Keep the table in docs/support.md (the user-facing support policy) in step with this table.

## Checks (all must pass before every commit)

```bash
npm run typecheck                    # framework + examples
npm test                             # node:test, includes examples
npm run test:bun                     # Bun compatibility (bun test ./test/ ./examples/ ./templates/)
npm run test:deno                    # Deno compatibility (needs deno on PATH)
INFERLO_TEST_DATABASE_URL=postgres://... npm test   # PostgreSQL adapter tests
npm run build                        # emits dist/
node scripts/build-llms.ts --check   # llms-full.txt is up to date
npx tsc --noEmit -p tsconfig.api-report.json && node scripts/api-report.ts --check   # api-report.md is up to date
```

If you change docs, run `npm run llms` to regenerate `llms-full.txt`. If you change anything exported (a new export, a new option, a changed type), run `npm run api-report` and commit `api-report.md`: its diff is the public API change, and it must match the CHANGELOG entry. Before 1.0 a removed or renamed export still needs the deprecation from rule 8; after 1.0 a removed or narrowed signature needs a major version.

CI also runs `npm run bench:perf:check`, which fails when Inferlo's throughput relative to Fastify drops below a floor in `bench/perf/limits.json`. When a change makes Inferlo faster, raise the floors; never lower them to let a slower change through.

## How to make a change

1. Work through ROADMAP.md from the top: up to three items per run, each as its own complete commit. Fix bugs you find first.
2. Write or update tests first. Every feature needs tests; every bug fix needs a regression test.
3. Implement it following the design rules.
4. Update the docs page for the feature, `docs/errors.md` for new error codes, `templates/app` if the default project should use it, and `CHANGELOG.md` under "Unreleased".
5. Run every check above.
6. Tick the ROADMAP item and commit with a clear message: `feat: ...`, `fix: ...`, `docs: ...`, `test: ...`, `perf: ...`, `refactor: ...`.

## Releases

Releases are published to npm by `.github/workflows/release.yml` when a commit on main changes `package.json` to a version that is not on npm yet. The workflow also creates the `vX.Y.Z` tag and GitHub release, so never push tags yourself. Release at most once a day, and only when the latest CI run on main is green and CHANGELOG.md has entries under "Unreleased":

1. Choose the version: before 1.0, bump the minor version (0.2.0) if anything under "Unreleased" adds features or is breaking, otherwise the patch version (0.1.1).
2. Set it in `package.json` and `src/describe.ts` (`INFERLO_VERSION`), move the "Unreleased" entries under `## X.Y.Z - YYYY-MM-DD`, leave an empty "Unreleased" heading, and run all checks.
3. Commit as `release: vX.Y.Z` and push to main. That starts the Release workflow.
4. Check that the Release workflow succeeded and `npm view @browserlessapi/inferlo version` shows the new version. If it failed for a code reason, fix it and push; the workflow retries on the next package.json change, or run it by hand with `gh workflow run release.yml`.
