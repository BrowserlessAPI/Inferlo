# Support policy

This page says which Inferlo versions get fixes, how versions are numbered, how features are deprecated and removed, and which runtimes, databases and frameworks each release supports. It applies to the npm package `@browserlessapi/inferlo` and all of its entry points (`/ai`, `/postgres`, `/testing` and the framework integrations).

## Versions

Inferlo follows [semantic versioning](https://semver.org): `MAJOR.MINOR.PATCH`.

| Change | Before 1.0 (now) | From 1.0 |
|---|---|---|
| Bug and security fixes | patch (`0.4.1`) | patch (`1.2.1`) |
| New features, backwards compatible | minor (`0.5.0`) | minor (`1.3.0`) |
| Breaking changes | minor (`0.5.0`), always listed under "Breaking" in the [changelog](../CHANGELOG.md) | major only (`2.0.0`) |

What counts as public API, and therefore as breaking when it changes:

- everything exported from the package's entry points, and the documented behaviour of those exports. [api-report.md](../api-report.md) lists every export of every entry point with its type signature; CI checks that it matches the code, so every change to the public API is visible in review;
- error codes (`ILxxxx`): a code is never reused or given another meaning, and the `code`, `status` and JSON shape of errors stay the same;
- the CLI's commands, flags and `--json` output;
- the HTTP behaviour of an app: status codes, response shapes, default headers, `/health`, `/ready`, `/openapi.json` and `/mcp`;
- files Inferlo writes and reads: migration files, `migrations/snapshot.json` and the tables `inferlo_migrations`, `inferlo_jobs` and `inferlo_rate_limits`;
- the supported versions below (dropping one is breaking, except when it reached end of life upstream).

Not public API: anything not exported or documented, the text of error messages (match on `code`), log message text (use the structured `fields`, see [Observability](observability.md)), the exact format of `inferlo describe` without `--json`, and the wording of the app map that `inferlo docs` writes.

Releases are published to npm by CI only, with [provenance](https://docs.npmjs.com/generating-provenance-statements), and each one has a GitHub release with its changelog entries. While Inferlo is below 1.0, releases go out as often as daily when there are changes.

## Which versions get fixes

Before 1.0 only the latest minor version gets fixes. Upgrade to the latest release to get a fix; the changelog lists every breaking change with how to upgrade.

From 1.0:

| Release line | Bug fixes | Security fixes |
|---|---|---|
| Latest major (`1.x`), latest minor | Yes | Yes |
| Latest major, older minors | No, upgrade within the major (no breaking changes) | No, upgrade within the major |
| Previous major (LTS) | Critical bugs only | Yes, for 12 months after the next major is released |
| Older majors | No | No |

Each new major version keeps the previous one supported for security fixes for 12 months, so teams have a year to upgrade. A major version is released at most once a year.

## Deprecations

Public APIs are never removed or renamed without a deprecation first:

1. The old API keeps working and is marked `@deprecated` in its types (editors and AI coding tools show it), with the replacement named.
2. The changelog entry that deprecates it has a migration note: what to change, with a before and after example.
3. Where possible, using it logs one warning per process naming the replacement.
4. It is removed no earlier than the next major version (before 1.0: no earlier than the next minor version, listed under "Breaking").

Runtime, database and framework versions follow their upstream end of life instead (below).

### Deprecated exports

Before the API is frozen for 1.0, every export in [api-report.md](../api-report.md) was reviewed. These were internal helpers exported by mistake; they are deprecated (marked `/** @deprecated */` in api-report.md) and will be removed before 1.0. Each keeps working until then.

| Entry point | Deprecated exports | Use instead |
|---|---|---|
| `@browserlessapi/inferlo` | `columnName`, `docsUrl`, `extractJson`, `retryDelayMs` | the `column` of each field in `app.describe().models`; `error.docs` on an `InferloError`; `ai.generate({ output })` or `JSON.parse`; a job's `runAt` from `app.jobs.get(id)`. Each logs one warning per process. |
| `@browserlessapi/inferlo/ai` | `extractJson` | `ai.generate({ output })` or `JSON.parse` (logs one warning per process) |
| `@browserlessapi/inferlo/postgres` | `columnDefinition`, `columnType`, `createTableSql`, `defaultSql`, `modelIndexes`, `needsVectorExtension`, `sortByReferences`, `SYSTEM_COLUMNS`, `VECTOR_EXTENSION` | `planMigration(models, previous)` or `inferlo migrate` for the SQL of your models |
| `@browserlessapi/inferlo/mysql` | `columnDefinition`, `columnType`, `constraintName`, `createTableSql`, `defaultSql`, `foreignKeySql`, `modelIndexes`, `sortByReferences` | `planMigration(models, previous, { dialect: "mysql" })` or `inferlo migrate` |
| `@browserlessapi/inferlo/sqlite` | `columnDefinition`, `createTableSql`, `kindOf`, `likeToGlob`, `literal`, `modelIndexes`, `sortByReferences`, `SQL_TYPE` | `planMigration(models, previous, { dialect: "sqlite" })` or `inferlo migrate` |
| `@browserlessapi/inferlo/mastra` | `mastraPromptToMessages` | pass the prompt to the model from `toMastraModel()`, which converts it |
| `@browserlessapi/inferlo/openai-agents` | `agentInputToMessages` | pass the input to the model from `toOpenAIAgentsModel()`, which converts it |

The database, Mastra and OpenAI Agents helpers are used by Inferlo itself on every call, so they are marked in their types only and log no warning.

Reviewed and kept: the type guards `isRoute`, `isModule`, `isJob`, `isCron`, `isEvent`, `isPermissions`, `isTool`, `isAgent` and `isEvalSuite` (one per kind of definition, for tests and tools that look through a file's exports; see [Testing](testing.md)), `safeEqual` (constant-time comparison of secrets; see [Authentication](auth.md#api-keys)), and `MigrationSnapshotV1` (the type of snapshots written by Inferlo 0.2.0, which `planMigration` still accepts).

## Supported runtimes, databases and frameworks

Every version range below is tested in CI on its oldest supported and its latest version, and every PostgreSQL major version still supported upstream is tested. A weekly CI run tests new upstream releases even when Inferlo did not change.

| Component | Supported |
|---|---|
| Node.js | 22.18 and newer (`engines` in package.json), every LTS line still maintained upstream and the current release |
| Bun | 1.3.0 and newer |
| Cloudflare Workers (`export default app`) | Compatibility date 2025-04-01 and later with `nodejs_compat`, tested in workerd through Miniflare 4.20250405.0 (the first Miniflare 4 release) and the latest Miniflare |
| Deno | 2.9.0 and newer (Deno supports only its newest minor line) |
| Other runtimes with Web APIs | Work through `app.fetch`; not tested in CI |
| PostgreSQL | Every major version still supported upstream: 15 to 19 (14 reached its end of life on 2026-11-12; 15 is supported until 2027-11-11) |
| MySQL (`mysql()` from `/mysql`) | MySQL 8.4 (the oldest line still supported upstream; 8.0 ended in April 2026) and newer, with `mysql2` 3.0.0 and newer |
| SQLite (`sqlite()` from `/sqlite`) | The SQLite built into the runtime: `node:sqlite` on Node.js 22.18 and newer, Bun 1.3.0 and newer and Deno 2.9.0 and newer |
| pgvector (`t.vector(n)` fields and vector search) | 0.5.0 and newer |
| Redis (`createApp({ redis })`) | Redis 6.2 (supported upstream until 2027-04-01) and newer, with the `redis` package 5.0.0 and newer |
| TypeScript | 5.9 and newer |
| Hono (`/hono`) | 4.0.0 and newer |
| Express (`/express`, `toNodeHandler`) | 4 (newest 4.x) and 5 |
| Fastify (`/fastify`) | 5.0.0 and newer |
| hapi (`/hapi`) | 21.1.0 and newer |
| ElysiaJS (`/elysia`), on Node.js and Bun | 1.0.0 and newer, including Elysia 2 |
| NestJS (`/nestjs`) | 11.0.0 and newer |
| tRPC (`/trpc`) | 11.0.0 and newer |
| AdonisJS (`/adonisjs`) | 6.2.0 and newer (AdonisJS 7 needs Node.js 24) |
| Ts.ED (`/tsed`) | 8.0.1 and newer |
| Koa (`/koa`) | 2 (newest 2.x) and 3 |
| Encore.ts (`toNodeHandler` in a raw endpoint, `/ai` in services) | encore.dev 1.51.0 and newer |
| S3-compatible object stores (`s3Storage()`) | AWS S3, Cloudflare R2 and any S3-compatible server; tested against SeaweedFS 4.00 and latest and RustFS 1.0.0 and latest |
| Next.js (`/nextjs`, App Router) | 15 (newest 15.x) and 16 |
| Nuxt, Nitro and h3 (`/h3`) | h3 1 (newest 1.x: Nitro 2, Nuxt 3 and 4) and h3 2 (Nitro 3) |
| Vercel AI SDK UI (`toResponse({ format: "ai-sdk" })` for `useChat`) | `ai` package 5.0.0 and newer (UI message stream protocol v1) |
| Vercel AI SDK Core (`toAISdkModel`, `toAISdkTools` for `generateText`, `streamText` and agents) | `ai` package 5.0.0 and newer (language model specification v2) |
| LangChain.js (`/langchain`: `toLangChainModel`, `toLangChainTools`) | `@langchain/core` 0.3 (newest 0.3.x) and 1.x |
| LlamaIndex.TS (`/llamaindex`: `toLlamaIndexLLM`, `toLlamaIndexEmbedding`, `toLlamaIndexTools`) | `@llamaindex/core` 0.6.0 and newer |
| OpenAI Agents SDK (`/openai-agents`: `toOpenAIAgentsModel`, `toOpenAIAgentsTools`) | `@openai/agents-core` 0.20.0 and newer |
| GraphQL (`/graphql`: `graphqlRoute`, `graphqlSchema`) | `graphql` 16 (newest 16.x) and 17 |
| GraphQL Yoga (`/graphql`: `graphqlSchema` with `graphqlContext`) | `graphql-yoga` 5 (newest 5.x, with `graphql` 16) and 6 |
| Apollo Server (`/graphql`: `graphqlSchema` with `graphqlContext`) | `@apollo/server` 5.0.0 and newer, with `graphql` 16 |
| Mastra (`/mastra`: `toMastraModel`, `toMastraTools`) | `@mastra/core` 1.0.0 and newer |
| Zod, ArkType and Valibot schemas in the AI module (`ai.generate({ output })`, `tool()` input) | zod 4.2 and later, arktype 2.1.28 and later, `@valibot/to-json-schema` 1.5 and later |
| NATS JetStream events (`/nats`: `natsEventTransport`) | nats-server 2.14 and newer with JetStream, `@nats-io/jetstream` 3.0.0 and newer |
| RabbitMQ events (`/rabbitmq`: `rabbitmqEventTransport`) | RabbitMQ 4.3 and newer, `amqplib` 0.10.9 and newer |
| Kafka events (`/kafka`: `kafkaEventTransport`) | Apache Kafka 4.1 and newer, `@confluentinc/kafka-javascript` 1.0.0 and newer (on Node.js; on Node.js 24 and later, a client release with prebuilt binaries for it) |
| BullMQ job queue (`/bullmq`: `bullmqJobStore`) | `bullmq` 5.0.0 and newer, on Redis 6.2 and newer |
| Vercel AI SDK providers (`aiSdk(provider)`) | `@ai-sdk/*` provider packages for `ai` 5 and newer (language model specifications v2, v3 and v4); tested with `@ai-sdk/openai-compatible` 1.0.0, 2 and the latest |
| Drizzle ORM (next to Inferlo on one Postgres database, `db.$pgClient()`) | `drizzle-orm` 0.44.0 and newer |
| Kysely (next to Inferlo on one Postgres database, `db.$pgClient()`) | `kysely` 0.28.0 and newer |
| Prisma (next to Inferlo on one Postgres database, through `@prisma/adapter-pg`) | Prisma 6 (with `engineType = "client"`) and 7 |
| TypeORM (next to Inferlo on one Postgres database) | TypeORM 0.3 (newest 0.3.x) and 1.x |
| Knex (next to Inferlo on one Postgres database, `db.$pgClient()`) | `knex` 3.1.0 and newer |
| MikroORM (next to Inferlo on one Postgres database) | MikroORM 6 (newest 6.x) and 7 |
| postgres.js (`@browserlessapi/inferlo/postgres-js`: `postgresJsPool(sql)`, one pool and one transaction with Inferlo) | `postgres` 3.4.0 and newer (tested on the newest 3.x and 4) |
| Better Auth (`@browserlessapi/inferlo/better-auth`) | `better-auth` 1.6.0 and newer |
| Auth.js (`@browserlessapi/inferlo/authjs`) | `@auth/core` 0.41.0 and newer |
| Passport.js (`@browserlessapi/inferlo/passport`, with Express 4 or 5) | `passport` 0.6.0 and newer |
| Pino (`@browserlessapi/inferlo/pino`) | `pino` 9.14.0 (newest 9.x) and newer |
| Sentry (`@browserlessapi/inferlo/sentry`: `sentryOnError`) | `@sentry/node` 9.0.0 and newer (and the other Sentry SDKs of the same versions) |
| ioredis (`@browserlessapi/inferlo/ioredis`) | `ioredis` 5.3.0 and newer |
| Winston (`@browserlessapi/inferlo/winston`) | `winston` 3.18.0 and newer 3.x |
| Sequelize (next to Inferlo on one Postgres database) | `sequelize` 6.36.0 and newer 6.x |
| OpenID Connect providers (`oidc()`) | any provider that publishes an OpenID configuration and signs ID tokens with RS, PS, ES or EdDSA; tested against `oidc-provider` 9.0.0 and the latest |
| OpenTelemetry API (`createApp({ tracing })`) | 1.3.0 and newer |
| SvelteKit (`/sveltekit`) | 2 (newest 2.x) and 3 |
| Astro (`/astro`) | 5 (newest 5.x) and newer |
| React Router, framework mode, formerly Remix (`/react-router`) | 7 (newest 7.x) and 8 |
| TanStack Start (`/tanstack-start`): server routes | `@tanstack/react-start` 1.132.0 and newer |
| AWS Lambda (`/lambda`): function URLs, API Gateway HTTP API and REST API | Node.js runtimes `nodejs22.x` and `nodejs24.x` (tested through the Node.js 22 and 24 jobs) |
| Vercel Functions (`export default app`) and Netlify Functions 2.0 (`export default app.fetch`) | Vercel Node.js runtimes 22.x and 24.x, Netlify Functions on Node.js 22 and newer (tested through the Node.js 22 and 24 jobs) |
| Azure Functions (`/azure`): HTTP triggers in the Node.js programming model v4 | `@azure/functions` 4.3.0 and newer, on Node.js 22 and 24 |
| Google Cloud Run functions (`toNodeHandler` with the Functions Framework) | `@google-cloud/functions-framework` 4.0.0 and newer, on Node.js 22 and 24 |

When a version reaches end of life upstream, the next Inferlo release stops supporting it: the minimum moves forward, `engines` and these docs change, and the changelog lists it under "Breaking". When a new major version is released upstream, it is added to CI and supported as soon as it passes.

## Reporting problems

- Bugs and feature requests: [GitHub issues](https://github.com/BrowserlessAPI/Inferlo/issues). Include the Inferlo version (`inferlo --version` or `describe().inferlo`), the runtime and its version, and the error code if there is one.
- Security vulnerabilities: do not open a public issue. A private reporting process (`SECURITY.md`) is being set up; until then, contact BrowserlessAPI through the GitHub organization profile.
