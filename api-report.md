# API report

Every export of every entry point of `@browserlessapi/inferlo`, with its type signature from the published `.d.ts` files (comments removed, sorted by name; deprecated exports are marked `/** @deprecated */` and listed in docs/support.md). Written by `node scripts/api-report.ts`; CI fails when it is out of date (`--check`). A change here is a change to the public API: before 1.0 it needs a CHANGELOG entry, and after 1.0 a removed or changed signature needs a major version (see docs/support.md).

## @browserlessapi/inferlo

376 exports.

```ts
type AccessToken = () => string | Promise<string>;
interface Adapter {
    readonly dialect: string;
    connect?(models: AnyModel[]): Promise<void> | void;
    insert(model: AnyModel, row: DbRecord): Promise<DbRecord>;
    select(model: AnyModel, query: Query): Promise<DbRecord[]>;
    update(model: AnyModel, where: Condition[], patch: DbRecord): Promise<DbRecord[]>;
    delete(model: AnyModel, where: Condition[]): Promise<number>;
    count(model: AnyModel, where: Condition[]): Promise<number>;
    search?(model: AnyModel, query: SearchQuery): Promise<{
        row: DbRecord;
        distance: number;
    }[]>;
    sync(models: AnyModel[], options?: {
        dryRun?: boolean;
    }): Promise<string[]>;
    transaction?<T>(fn: (tx: Adapter) => Promise<T>, options?: {
        isolation?: "read committed";
    }): Promise<T>;
    sql?(text: string, params?: unknown[]): Promise<DbRecord[]>;
    client?(): Promise<unknown>;
    close?(): Promise<void>;
}
function agent<I extends AnySchema>(name: string, options: AgentOptions<I>): AgentDef<InferInput<I>>;
interface AgentApproval {
    toolCallId: string;
    name: string;
    input: unknown;
    reason?: string;
}
interface AgentDef<Input = any> {
    readonly kind: "inferlo.agent";
    readonly name: string;
    readonly options: AgentOptions<AnySchema>;
    readonly $input?: Input;
}
interface AgentEvalCase<A extends AgentDef = AgentDef> {
    name?: string;
    agent: A;
    input: AgentInput<A>;
    for?: string;
    tenantId?: string;
    expect: AgentEvalExpect;
}
interface AgentEvalExpect {
    exact?: string;
    contains?: string | readonly string[];
    judge?: string;
    tools?: readonly string[];
    notTools?: readonly string[];
    maxSteps?: number;
    approval?: string;
}
const agentFinished: import("./events.ts").EventDef<{
    status: "done" | "failed";
    id: string;
    output: string | null;
    usage: {
        inputTokens: number;
        outputTokens: number;
        cost: number;
    };
    agent: string;
    error?: string | undefined;
    for?: string | undefined;
}, {
    status: "done" | "failed";
    id: string;
    output: string | null;
    usage: {
        inputTokens: number;
        outputTokens: number;
        cost: number;
    };
    agent: string;
    error?: string | undefined;
    for?: string | undefined;
}, import("./schema.ts").ObjectSchema<{
    id: import("./schema.ts").Schema<string, string>;
    agent: import("./schema.ts").Schema<string, string>;
    status: import("./schema.ts").Schema<"done" | "failed", "done" | "failed">;
    output: import("./schema.ts").Schema<string | null, string | null>;
    error: import("./schema.ts").Schema<string | undefined, string | undefined>;
    for: import("./schema.ts").Schema<string | undefined, string | undefined>;
    usage: import("./schema.ts").ObjectSchema<{
        inputTokens: import("./schema.ts").Schema<number, number>;
        outputTokens: import("./schema.ts").Schema<number, number>;
        cost: import("./schema.ts").Schema<number, number>;
    }>;
}>>;
type AgentFinished = NonNullable<(typeof agentFinished)["$payload"]>;
type AgentInput<A> = A extends AgentDef<infer I> ? I : never;
interface AgentOptions<I extends AnySchema> {
    input: I;
    model?: string;
    system?: string;
    tools?: readonly ToolDef[];
    approval?: readonly ToolDef[];
    maxSteps?: number;
    retries?: number;
    summary?: string;
}
interface AgentRun {
    id: string;
    agent: string;
    status: AgentRunStatus;
    input: unknown;
    for?: string;
    steps: AgentStep[];
    usage: AgentUsage;
    output: string | null;
    approval?: AgentApproval;
    error?: string;
    attempts: number;
    tenantId?: string;
    createdAt: Date;
    updatedAt: Date;
}
type AgentRunStatus = JobStatus;
interface Agents {
    start<A extends AgentDef>(agent: A, input: AgentInput<A>, options?: StartOptions): Promise<AgentRun>;
    get(id: string): Promise<AgentRun | null>;
    resume(id: string, decision: ResumeOptions): Promise<AgentRun>;
    waiting(options?: {
        limit?: number;
    }): Promise<AgentRun[]>;
}
type AgentSource = AgentDef | readonly AgentSource[] | {
    readonly [name: string]: unknown;
};
interface AgentStep {
    text: string;
    toolCalls: AgentToolCall[];
    usage: AgentUsage;
}
interface AgentToolCall {
    id: string;
    name: string;
    input: unknown;
    status: number;
    output: unknown;
    isError: boolean;
}
interface AgentToolRun extends Omit<JobContext<unknown>, "input"> {
    agent: string;
    for?: string;
}
interface AgentUsage {
    inputTokens: number;
    outputTokens: number;
    cost: number;
}
interface AI {
    generate<O extends AnySchema | StandardSchema | undefined = undefined>(options: GenerateOptions<O>): Promise<GenerateResult<O extends undefined ? undefined : InferOutput<O>>>;
    stream(options: StreamOptions): StreamResult;
    embed(options: {
        model?: string;
        input: string | string[];
        for?: string;
        signal?: AbortSignal;
    }): Promise<{
        embeddings: number[][];
        usage: Usage;
    }>;
    transcribe(options: TranscribeOptions): Promise<TranscribeResult>;
    speak(options: SpeakOptions): Promise<SpeechResult>;
    readonly aliases: Record<string, string[]>;
    readonly configured: boolean;
}
type AICache = Pick<Cache, "get" | "set">;
interface AIConfig {
    providers: Record<string, Provider>;
    models?: Record<string, string | string[]>;
    defaultModel?: string;
    pricing?: Record<string, Pricing>;
    cache?: AICache;
    onUsage?: (usage: Usage) => void | Promise<void>;
    allow?: (info: {
        for: string;
        model: string;
    }) => boolean | Promise<boolean>;
    tracing?: TracingConfig;
    guardrails?: Record<string, Guardrails>;
    promptCache?: boolean | readonly string[];
}
function aiSdk(provider: AISdkProvider, options?: AISdkOptions): Provider;
interface AISdkEmbeddingModel {
    readonly specificationVersion: string;
    readonly modelId: string;
    readonly maxEmbeddingsPerCall?: PromiseLike<number | undefined> | number | undefined;
    doEmbed(options: {
        values: string[];
        abortSignal?: AbortSignal;
    }): PromiseLike<{
        embeddings: number[][];
        usage?: {
            tokens: number;
        };
    }>;
}
interface AISdkLanguageModel {
    readonly specificationVersion: string;
    readonly provider: string;
    readonly modelId: string;
    doGenerate(options: any): PromiseLike<{
        content: readonly object[];
        usage: unknown;
    }>;
    doStream(options: any): PromiseLike<{
        stream: ReadableStream<any>;
    }>;
}
interface AISdkModelOptions {
    model?: string;
    for?: string;
}
interface AISdkOptions {
    name?: string;
}
interface AISdkProvider {
    readonly specificationVersion?: string;
    languageModel(modelId: string): AISdkLanguageModel;
    embeddingModel?(modelId: string): AISdkEmbeddingModel;
    textEmbeddingModel?(modelId: string): AISdkEmbeddingModel;
}
interface AISdkTool {
    type: "function";
    description: string;
    inputSchema: any;
    execute: (input: unknown, options?: {
        abortSignal?: AbortSignal;
    }) => Promise<string>;
}
function anthropic(options: {
    apiKey: string;
    baseURL?: string;
    version?: string;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
type AnyModel = Model<string, any, boolean>;
type AnyModule = Module<string, readonly AnyModel[], any>;
type AnySchema = Schema<any, any>;
function apiVersion(version: string, routes: readonly RouteSource[], options?: ApiVersionOptions): RouteDef[];
interface ApiVersionOptions {
    deprecated?: boolean | Deprecation;
}
interface App<Models extends readonly AnyModel[]> {
    readonly name: string;
    readonly version: string;
    readonly routes: readonly RouteDef[];
    readonly models: Models;
    readonly modules: readonly AnyModule[];
    readonly db: Db<Models>;
    readonly ai: AI;
    readonly jobs: AppJobs;
    readonly events: AppEvents;
    readonly agents: AppAgents;
    readonly cache: Cache;
    readonly storage: Storage;
    readonly mail: Omit<AppMail, "transport"> & {
        readonly transport: string | null;
    };
    readonly sockets: AppSockets;
    fetch(req: Request, ...rest: unknown[]): Promise<Response>;
    request(path: string, options?: RequestOptions): Promise<Response>;
    listen(port?: number, hostname?: string): Promise<{
        port: number;
        close(): Promise<void>;
    }>;
    checkReady(): Promise<ReadinessReport>;
    readonly closing: boolean;
    close(options?: CloseOptions): Promise<void>;
    describe(): AppDescription;
    openapi(options?: {
        version?: string;
    }): Record<string, unknown>;
}
interface AppAgents extends Agents {
    readonly list: readonly AgentDef[];
}
interface AppConfig<Models extends readonly AnyModel[], Modules extends readonly AnyModule[] = readonly AnyModule[]> {
    name?: string;
    version?: string;
    description?: string;
    models?: Models;
    modules?: Modules;
    routes?: RouteSource[];
    jobs?: JobSource[];
    jobQueue?: JobQueueConfig;
    agents?: AgentSource[];
    events?: EventsConfig;
    cache?: CacheConfig;
    storage?: StorageStore;
    mail?: Mailer<any>;
    db?: Adapter;
    auth?: AuthConfig;
    permissions?: Permissions<any>;
    ai?: AIConfig;
    cors?: boolean | CorsConfig;
    middleware?: Middleware[];
    openapi?: string | false;
    mcp?: string | false;
    mcpClients?: readonly McpTools[];
    maxBodySize?: number;
    redis?: RedisClient;
    sockets?: SocketsConfig;
    rateLimit?: RateLimitConfig;
    trustProxy?: boolean;
    health?: boolean | HealthConfig;
    secureHeaders?: boolean | SecureHeadersConfig;
    compression?: boolean | CompressionConfig;
    requestTimeoutMs?: number | false;
    validateResponses?: "warn" | "error" | false;
    redact?: readonly (string | object | undefined | null)[];
    exposeErrors?: boolean;
    logger?: Logger;
    logging?: LoggingConfig;
    onError?: OnError;
    metrics?: boolean | MetricsConfig;
    tracing?: TracingConfig;
}
type AppDb = Db<AppModels>;
interface AppDescription {
    inferlo: string;
    name: string;
    version: string;
    description?: string;
    database: string;
    auth: boolean;
    endpoints: {
        openapi: string | false;
        mcp: string | false;
        health: string | false;
        ready: string | false;
        metrics: string | false;
    };
    secureHeaders: string[];
    compression: {
        threshold: number;
        encodings: string[];
    } | false;
    requestTimeoutMs: number | false;
    logging: {
        format: "text" | "json" | "custom";
        requests: boolean;
    };
    modules: {
        name: string;
        description?: string;
        imports: string[];
        models: string[];
        routes: string[];
        jobs: string[];
        provides: string[];
    }[];
    models: {
        name: string;
        module?: string;
        tenant?: true;
        fields: Record<string, FieldDescription>;
    }[];
    versions: {
        name: string;
        openapi: string | false;
    }[];
    permissions: {
        name: string;
        roles?: string[];
    }[];
    routes: {
        version?: string;
        module?: string;
        name?: string;
        method: string;
        path: string;
        websocket?: true;
        message?: JSONSchema;
        auth: string;
        permission?: string;
        summary?: string;
        tool?: string;
        webhook?: "standard" | "stripe" | "github";
        rateLimit?: {
            max: number;
            per: string;
            by: string;
        };
        timeoutMs?: number | false;
        deprecated?: true | {
            since?: string;
            sunset?: string;
            link?: string;
        };
        cache?: {
            ttlMs: number;
            by: "user" | "tenant" | "public";
            tags: string[];
        };
        params?: JSONSchema;
        query?: JSONSchema;
        body?: JSONSchema;
        bodyType?: "multipart/form-data";
        graphql?: GraphQLFieldsDescription;
        graphqlFields?: string[];
    }[];
    ai: {
        configured: boolean;
        aliases: Record<string, string[]>;
    };
    jobs: {
        name: string;
        module?: string;
        summary?: string;
        retries: number;
        input: JSONSchema;
    }[];
    agents: {
        name: string;
        summary?: string;
        model?: string;
        tools: string[];
        approval: string[];
        maxSteps: number;
        retries: number;
        input: JSONSchema;
    }[];
    crons: {
        schedule: string;
        job: string;
    }[];
    events: {
        name: string;
        summary?: string;
        payload: JSONSchema;
        jobs: string[];
    }[];
    eventTransport?: string;
    jobQueue: JobQueueName;
    cache: "memory" | "database" | "redis";
    storage: string | null;
    mail: {
        transport: string;
        templates: string[];
    } | null;
    mcpClients: {
        url: string;
        server: {
            name: string;
            version: string;
        };
        tools: string[];
    }[];
}
interface AppEvents extends Events {
    readonly list: readonly EventDef[];
    readonly subscriptions: readonly OnDef[];
    readonly transport: string | undefined;
    receive(): Promise<number>;
}
interface AppJobs extends Jobs {
    readonly list: readonly JobDef[];
    readonly crons: readonly CronDef[];
    readonly queue: JobQueueName;
    get(id: string): Promise<JobRecord | null>;
    runDue(options?: {
        now?: Date;
    }): Promise<RunResult>;
    start(options?: {
        pollMs?: number;
    }): Worker;
}
function applyMigrations(db: SqlDb, migrations: readonly Migration[], options?: ApplyMigrationsOptions): Promise<string[]>;
interface ApplyMigrationsOptions {
    onEdited?: (names: string[]) => void;
}
type AppPermission = Registered<"permissions", undefined> extends Permissions<infer R> ? {
    [K in keyof R & string]: {
        user: AppUser;
    } extends PermissionInput<R[K]> ? K : never;
}[keyof R & string] : string;
interface AppSockets extends Sockets {
    count(room?: string, options?: BroadcastOptions): number;
}
type AppUser = Registered<"user", {
    id: string;
    roles?: string[];
}>;
class ArraySchema<I extends AnySchema> extends Schema<Infer<I>[], InferInput<I>[]> {
    get item(): I;
}
type Audit = (action: string, entry?: AuditEntry) => Promise<void>;
interface AuditChange {
    from: unknown;
    to: unknown;
}
function auditChanges(before: object | null | undefined, after: object | null | undefined): Record<string, AuditChange | typeof REDACTED>;
interface AuditEntry {
    model?: string;
    recordId?: string;
    before?: object | null;
    after?: object | null;
    data?: Record<string, unknown>;
    userId?: string | null;
    tenantId?: string | null;
}
const AuditLog: import("./model.ts").Model<"audit_log", {
    action: import("./schema.ts").Schema<string, string>;
    userId: import("./schema.ts").Schema<string | undefined, string | undefined>;
    model: import("./schema.ts").Schema<string | undefined, string | undefined>;
    recordId: import("./schema.ts").Schema<string | undefined, string | undefined>;
    changes: import("./schema.ts").Schema<Record<string, "[redacted]" | AuditChange> | undefined, Record<string, "[redacted]" | AuditChange> | undefined>;
    data: import("./schema.ts").Schema<Record<string, unknown> | undefined, Record<string, unknown> | undefined>;
    source: import("./schema.ts").Schema<string | undefined, string | undefined>;
    requestId: import("./schema.ts").Schema<string | undefined, string | undefined>;
    tenantId: import("./schema.ts").Schema<string | undefined, string | undefined>;
}, false>;
type Auth = "public" | "user" | (string & {});
interface AuthConfig {
    resolve(req: Request, ctx: {
        db: AppDb;
        url: URL;
    }): AppUser | null | undefined | Promise<AppUser | null | undefined>;
    roles?(user: AppUser): string[];
    tenant?(user: AppUser): string | null | undefined;
}
interface AwsCredentials {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
}
function azureOpenAI(options: {
    resource?: string;
    baseURL?: string;
    apiKey?: string;
    token?: AccessToken;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
function badRequest(message: string, details?: unknown): InferloError;
function bearer(verify: Verify, options?: {
    roles?: (user: AppUser) => string[];
    tenant?: (user: AppUser) => string | null | undefined;
    header?: string;
}): AuthConfig;
function bedrock(options: BedrockOptions): Provider;
interface BedrockOptions {
    region: string;
    credentials?: AwsCredentials | (() => AwsCredentials | Promise<AwsCredentials>);
    apiKey?: string;
    baseURL?: string;
    fetch?: typeof fetch;
}
interface BroadcastOptions {
    tenantId?: string | null;
}
const bunWebSocket: {
    open(ws: BunSocket): void;
    message(ws: BunSocket, data: string | Uint8Array): void;
    close(ws: BunSocket, code: number, reason: string): void;
};
interface Cache {
    readonly store: "memory" | "database" | "redis";
    get<T = unknown>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown, options: CacheSetOptions): Promise<void>;
    getOrSet<T>(key: string, options: CacheSetOptions, compute: () => T | Promise<T>): Promise<T>;
    delete(key: string): Promise<void>;
    invalidate(tags: string | readonly string[]): Promise<void>;
    clear(): Promise<void>;
}
interface CacheConfig {
    store?: "memory" | "database" | "redis";
    maxEntries?: number;
}
interface CacheSetOptions {
    ttlMs: number;
    tags?: readonly string[];
}
interface CallContext {
    requestId: string;
    signal: AbortSignal;
}
type CallInput<R extends TypedRoute> = ParamsInput<R["$input"]["params"]> & BodyInput<R["$input"]["body"]> & {
    query?: Partial<R["$input"]["query"]>;
} & CallOptions;
interface CallOptions {
    ctx?: CallContext;
    signal?: AbortSignal;
    headers?: Record<string, string>;
}
type CallResult<R extends TypedRoute> = R["$response"] extends Response ? Response : R["$response"] extends void | undefined ? undefined : R["$response"];
interface CheckResult {
    status: "ok" | "error";
    durationMs: number;
    error?: string;
}
interface ChunkOptions {
    maxChars?: number;
    overlap?: number;
}
function chunkText(text: string, options?: ChunkOptions): string[];
interface CloseOptions {
    delayMs?: number;
    timeoutMs?: number;
}
/** @deprecated */
function columnName(field: string): string;
interface CompressionConfig {
    threshold?: number;
    encodings?: CompressionEncoding[];
}
type CompressionEncoding = "gzip" | "deflate";
interface Condition {
    field: string;
    op: Op;
    value: unknown;
}
function config<const S extends Shape>(options: ConfigOptions<S>): Config<S>;
type Config<S extends Shape> = Readonly<Infer<ObjectSchema<S>>>;
interface ConfigOptions<S extends Shape> {
    schema: ObjectSchema<S>;
    secrets?: readonly Key<S>[];
    environments?: Readonly<Record<string, Readonly<Partial<Record<Key<S>, string | number | boolean>>>>>;
    environment?: string;
}
interface Context<Body, Query, Params, User> {
    body: Body;
    query: Query;
    params: Params;
    user: User;
    db: AppDb;
    ai: AI;
    jobs: Jobs;
    events: Events;
    agents: Agents;
    cache: Cache;
    storage: Storage;
    mail: AppMail;
    sockets: Sockets;
    req: Request;
    url: URL;
    headers: Headers;
    status(code: number): void;
    header(name: string, value: string): void;
    state: Record<string, unknown>;
    signal: AbortSignal;
    requestId: string;
    waitUntil(promise: Promise<unknown>): void;
    audit: Audit;
}
interface CorsConfig {
    origin: string | string[];
    credentials?: boolean;
    headers?: string[];
    maxAge?: number;
}
function cosineSimilarity(a: number[], b: number[]): number;
function createAI(config?: AIConfig): AI;
function createApp<const Models extends readonly AnyModel[] = [
], const Modules extends readonly AnyModule[] = [
]>(config?: AppConfig<Models, Modules>): App<[
    ...Models,
    ...ModuleModels<Modules>
]>;
function createDb<const Models extends readonly AnyModel[]>(models: Models, adapter: Adapter): Db<Models>;
type CreateInput<M extends AnyModel> = M["$create"];
function createToken(prefix?: string, bytes?: number): string;
function cron<J extends JobDef>(schedule: string, job: J): CronDef<J>;
interface CronDef<J extends JobDef = JobDef> {
    readonly kind: "inferlo.cron";
    readonly schedule: string;
    readonly job: J;
    next(after: Date): Date;
}
type Db<Models extends readonly AnyModel[]> = {
    [M in Models[number] as M["name"]]: Table<M, Models>;
} & DbHelpers;
type DbRecord = Record<string, unknown>;
interface Deprecation {
    since?: string | Date;
    sunset?: string | Date;
    link?: string;
}
function diskStorage(options: DiskStorageOptions): StorageStore;
interface DiskStorageOptions {
    dir: string;
}
/** @deprecated */
function docsUrl(code: string): string;
interface EnqueueOptions {
    runAt?: Date;
    tenantId?: string | null;
}
const env: EnvFn;
interface ErrorInfo {
    source: "request" | "websocket" | "job";
    requestId?: string;
    method?: string;
    path?: string;
    route?: string;
    userId?: string;
    tenantId?: string;
    traceId?: string;
    spanId?: string;
    job?: string;
    jobId?: string;
    attempt?: number;
    maxAttempts?: number;
    final?: boolean;
}
interface EvalAgentRun {
    status: "done" | "waiting" | "failed";
    steps: number;
    tools: string[];
    approval?: string;
}
interface EvalApp {
    readonly ai: AI;
    readonly jobs: object;
}
interface EvalCase {
    name?: string;
    prompt: string;
    system?: string;
    expect: EvalExpect;
}
interface EvalCaseResult {
    name: string;
    passed: boolean;
    answer: string;
    run?: EvalAgentRun;
    failures: string[];
    usage: EvalUsage;
    durationMs: number;
}
interface EvalExpect {
    exact?: string;
    contains?: string | readonly string[];
    schema?: AnySchema | StandardSchema;
    judge?: string;
}
interface EvalReport {
    ok: boolean;
    passed: number;
    total: number;
    rate: number;
    usage: EvalUsage;
    suites: EvalSuiteResult[];
}
function evalSuite(name: string, options: EvalSuiteOptions): EvalSuite;
interface EvalSuite {
    readonly kind: "inferlo.evalSuite";
    readonly name: string;
    readonly options: EvalSuiteOptions;
}
interface EvalSuiteOptions {
    model?: string;
    judge?: string;
    system?: string;
    threshold?: number;
    temperature?: number;
    cases: readonly (EvalCase | AgentEvalCase)[];
}
interface EvalSuiteResult {
    name: string;
    model: string;
    passed: number;
    total: number;
    rate: number;
    threshold: number;
    ok: boolean;
    usage: EvalUsage;
    cases: EvalCaseResult[];
}
interface EvalUsage {
    inputTokens: number;
    outputTokens: number;
    cost: number;
}
function event<P extends AnySchema>(name: string, options: EventOptions<P>): EventDef<InferInput<P>, Infer<P>, P>;
interface EventDef<Input = any, Payload = any, S extends AnySchema = AnySchema> {
    readonly kind: "inferlo.event";
    readonly name: string;
    readonly payload: S;
    readonly summary?: string;
    readonly $input?: Input;
    readonly $payload?: Payload;
}
interface EventMessage {
    id: string;
    name: string;
    payload: unknown;
    publishedAt: Date;
    trace?: JobTraceContext;
    tenantId?: string;
}
interface EventOptions<P extends AnySchema> {
    payload: P;
    summary?: string;
}
type EventPayload<E> = E extends EventDef<infer I, any, any> ? I : never;
interface Events {
    publish<E extends EventDef>(event: E, payload: EventPayload<E>, options?: PublishOptions): Promise<PublishedEvent>;
}
interface EventsConfig {
    transport?: "redis" | EventTransport;
}
interface EventTransport {
    readonly name: string;
    send(message: EventMessage): Promise<void>;
    receive(names: readonly string[], deliver: (message: EventMessage) => Promise<void>): Promise<number>;
    close?(): Promise<void>;
}
/** @deprecated */
function extractJson(text: string): unknown;
interface FileOptions {
    maxBytes?: number;
    types?: readonly string[];
}
interface FindManyOptions<R> {
    where?: Where<R>;
    orderBy?: OrderBy<R>;
    limit?: number;
    offset?: number;
}
interface FindOptions<I> {
    include?: I;
}
function forbidden(message?: string): InferloError;
function fromNodeRequest(req: NodeRequest, options?: FromNodeRequestOptions): Request;
interface FromNodeRequestOptions extends NodeHandlerOptions {
    signal?: AbortSignal;
}
function fromUIMessages(messages: readonly {
    role: "system" | "user" | "assistant";
    parts: readonly {
        type: string;
        text?: string;
    }[];
}[]): Message[];
interface FunctionToolOptions<I extends ObjectSchema<Shape> | StandardSchema> {
    description: string;
    input: I;
}
function gemini(options: {
    apiKey: string;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
interface GenerateOptions<O extends AnySchema | StandardSchema | undefined> {
    model?: string;
    prompt?: string;
    images?: Image[];
    system?: string;
    messages?: Message[];
    output?: O;
    temperature?: number;
    maxTokens?: number;
    for?: string;
    signal?: AbortSignal;
    repairAttempts?: number;
    tools?: readonly (ToolDef | RouteDef)[];
    maxSteps?: number;
    promptId?: string;
    cache?: {
        ttlMs: number;
        tags?: readonly string[];
    };
    guardrails?: Guardrails;
    promptCache?: boolean;
}
interface GenerateResult<O> {
    text: string;
    object: O;
    cached?: boolean;
    usage: Usage;
    steps: Step[];
}
function githubOAuth(options: GitHubOAuthOptions): GitHubOAuth;
type GitHubOAuth = {
    githubLogin: RouteDef;
    githubCallback: RouteDef;
    loginPath: string;
};
interface GitHubOAuthOptions {
    clientId: string;
    clientSecret: string;
    session: Sessions;
    userId: (profile: GitHubProfile, ctx: {
        db: AppDb;
        req: Request;
        tokens: GitHubTokens;
    }) => string | null | undefined | Promise<string | null | undefined>;
    scopes?: string[];
    redirectUri?: string;
    basePath?: string;
    url?: string;
    allowSignup?: boolean;
}
interface GitHubProfile {
    id: number;
    login: string;
    name: string | null;
    email: string | null;
    verifiedEmails: string[];
    avatarUrl: string | null;
    raw: Record<string, unknown>;
}
interface GitHubTokens {
    accessToken: string;
    scope: string;
    refreshToken?: string;
    expiresIn?: number;
}
interface Guardrails {
    maxInputChars?: number;
    maxTokens?: number;
    blockedTerms?: readonly string[];
    redact?: readonly PiiKind[];
}
function hashPassword(password: string, iterations?: number): Promise<string>;
function hashToken(token: string): Promise<string>;
type HealthCheck = () => unknown | Promise<unknown>;
interface HealthConfig {
    path?: string;
    readyPath?: string;
    checks?: Record<string, HealthCheck>;
    timeoutMs?: number;
}
function httpError(status: number, message: string, options?: {
    code?: string;
    fix?: string;
    details?: unknown;
}): InferloError;
type Image = {
    url: string;
} | {
    base64: string;
    mediaType: ImageMediaType;
};
type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
type Include<M extends AnyModel, Models extends readonly AnyModel[] = readonly [
]> = {
    [R in keyof Relations<M> | keyof ReverseRelations<M, Models>]?: boolean;
};
type Infer<S> = S extends Schema<infer O, any> ? O : never;
type InferInput<S> = S extends Schema<any, infer I> ? I : never;
const INFERLO_VERSION: unknown;
class InferloAISdkModel {
    readonly specificationVersion: "v2";
    readonly provider = "inferlo";
    readonly modelId: string;
    readonly supportedUrls: Record<string, RegExp[]>;
    readonly ai: AI;
    readonly options: AISdkModelOptions;
    readonly integration: AISdkIntegration;
    constructor(ai: AI, options?: AISdkModelOptions, integration?: AISdkIntegration);
    doGenerate(options: AISdkCallOptions): Promise<AISdkGenerateResult>;
    doStream(options: AISdkCallOptions): Promise<{
        stream: ReadableStream<AISdkStreamPart>;
        request: {
            body?: unknown;
        };
        response: {
            headers?: Record<string, string>;
        };
    }>;
}
class InferloError extends Error {
    readonly code: string;
    readonly status: number;
    readonly fix: string | undefined;
    readonly details: unknown;
    readonly expose: boolean;
    constructor(code: string, message: string, options?: InferloErrorOptions);
    get docs(): string;
    toJSON(): {
        error: Record<string, unknown>;
    };
    format(): string;
}
function isAgent(value: unknown): value is AgentDef;
function isCron(value: unknown): value is CronDef;
function isEvalSuite(value: unknown): value is EvalSuite;
function isEvent(value: unknown): value is EventDef;
function isJob(value: unknown): value is JobDef;
function isModule(value: unknown): value is AnyModule;
function isPermissions(value: unknown): value is Permissions;
function isRoute(value: unknown): value is RouteDef;
interface Issue {
    path: (string | number)[];
    code: string;
    message: string;
}
function isTool(value: unknown): value is ToolDef;
function job<I extends AnySchema>(name: string, options: JobOptions<I>): JobBuilder<I>;
interface JobContext<Input> {
    input: Input;
    db: AppDb;
    ai: AI;
    jobs: Jobs;
    events: Events;
    cache: Cache;
    storage: Storage;
    mail: AppMail;
    sockets: Sockets;
    id: string;
    attempt: number;
    tenantId: string | null;
    audit: Audit;
}
interface JobDef<Input = any, Output = any> {
    readonly kind: "inferlo.job";
    readonly name: string;
    readonly options: JobOptions<AnySchema>;
    readonly handler: (ctx: JobContext<Output>) => unknown;
    readonly $input?: Input;
}
type JobInput<J> = J extends JobDef<infer I, any> ? I : never;
interface JobOptions<I extends AnySchema> {
    input: I;
    retries?: number;
    summary?: string;
}
interface JobQueueConfig {
    store?: "memory" | "database" | "redis" | JobStore;
}
type JobQueueName = "memory" | "database" | "redis" | "bullmq" | "custom";
interface JobRecord {
    id: string;
    name: string;
    input: unknown;
    status: JobStatus;
    attempts: number;
    maxAttempts: number;
    runAt: Date;
    lastError?: string;
    trace?: JobTraceContext;
    tenantId?: string;
    createdAt: Date;
    updatedAt: Date;
}
interface Jobs {
    enqueue<J extends JobDef>(job: J, input: JobInput<J>, options?: EnqueueOptions): Promise<JobRecord>;
}
type JobSource = JobDef | CronDef | OnDef | readonly JobSource[] | {
    readonly [name: string]: unknown;
};
type JobStatus = "pending" | "running" | "done" | "failed" | "waiting";
interface JobStore {
    add(record: JobRecord): Promise<void>;
    claim(now: Date, limit: number, names: readonly string[]): Promise<JobRecord[]>;
    update(id: string, patch: Partial<Pick<JobRecord, "status" | "runAt" | "lastError">>): Promise<void>;
    get(id: string): Promise<JobRecord | null>;
    touch?(id: string): Promise<void>;
    readonly queue?: JobQueueName;
    getState?(id: string): Promise<unknown>;
    setState?(id: string, state: unknown): Promise<void>;
    waiting?(query: {
        names: readonly string[];
        limit: number;
        tenantId?: string;
    }): Promise<JobRecord[]>;
}
interface JobTraceContext {
    traceparent?: string;
    tracestate?: string;
}
type JSONSchema = Record<string, unknown>;
function jwt(options: JwtOptions): AuthConfig;
type JwtAlgorithm = "RS256" | "RS384" | "RS512" | "PS256" | "PS384" | "PS512" | "ES256" | "ES384" | "ES512" | "EdDSA" | "Ed25519" | "HS256" | "HS384" | "HS512";
interface JwtClaims {
    sub: string;
    iss: string;
    aud: string | string[];
    exp: number;
    iat?: number;
    nbf?: number;
    [claim: string]: unknown;
}
interface JwtOptions {
    issuer: string;
    audience: string | string[];
    jwksUrl?: string;
    secret?: string;
    algorithms?: JwtAlgorithm[];
    user?: (claims: JwtClaims, ctx: {
        db: AppDb;
        req: Request;
    }) => AppUser | null | undefined | Promise<AppUser | null | undefined>;
    clockToleranceSeconds?: number;
    cacheMs?: number;
    roles?: (user: AppUser) => string[];
    tenant?: (user: AppUser) => string | null | undefined;
}
type LogFields = Record<string, string | number | boolean | undefined>;
interface Logger {
    info(message: string, data?: unknown, fields?: LogFields): void;
    error(message: string, data?: unknown, fields?: LogFields): void;
}
interface LoggingConfig {
    format?: "text" | "json";
    requests?: boolean;
}
function mail<const Templates extends Record<string, MailTemplate> = {}>(options: MailOptions<Templates>): Mailer<Templates>;
type Mail<Templates extends Record<string, MailTemplate> = Record<string, MailTemplate>> = Mailer<Templates>;
interface MailAttachment {
    filename: string;
    content: string | Uint8Array | ArrayBuffer | Blob;
    type?: string;
}
interface Mailer<Templates extends Record<string, MailTemplate> = Record<string, MailTemplate>> {
    readonly transport: string;
    readonly templates: string[];
    send(message: MailMessage<Templates>): Promise<SentMailInfo>;
}
type MailMessage<Templates extends Record<string, MailTemplate> = Record<string, MailTemplate>> = (MessageBase & {
    subject: string;
    text?: string;
    html?: string;
    template?: never;
    data?: never;
}) | (string extends keyof Templates ? MessageBase & {
    template: string;
    data: Record<string, string | number>;
    subject?: never;
    text?: never;
    html?: never;
} : {
    [K in keyof Templates & string]: MessageBase & {
        template: K;
        data: TemplateData<Templates[K]>;
        subject?: never;
        text?: never;
        html?: never;
    };
}[keyof Templates & string]);
interface MailOptions<Templates extends Record<string, MailTemplate>> {
    smtp?: string | SmtpOptions;
    transport?: MailTransport;
    from: string;
    replyTo?: string;
    templates?: Templates;
}
interface MailTemplate {
    subject: string;
    text?: string;
    html?: string;
}
interface MailTransport {
    readonly name: string;
    send(mail: OutgoingMail): Promise<void>;
}
function mcpTools(options: McpToolsOptions): Promise<McpTools>;
interface McpTools {
    readonly tools: ToolDef<Record<string, unknown>>[];
    readonly server: {
        name: string;
        version: string;
    };
    readonly url: string;
    ping(): Promise<void>;
    close(): Promise<void>;
}
interface McpToolsOptions {
    url: string;
    headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
    allow: readonly string[];
    maxResultBytes?: number;
    timeoutMs?: number;
    fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}
function memory(): Adapter;
function memoryMail(): MemoryMailTransport;
interface MemoryMailTransport extends MailTransport {
    readonly sent: OutgoingMail[];
}
function memoryStorage(): StorageStore;
interface Message {
    role: "system" | "user" | "assistant" | "tool";
    content: string;
    images?: Image[];
    toolCalls?: ToolCall[];
    toolCallId?: string;
    isError?: boolean;
}
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
interface MetricsConfig {
    path?: string;
    token?: string;
    buckets?: readonly number[];
}
type Middleware = (ctx: MiddlewareContext, next: () => Promise<Response>) => Promise<Response>;
interface MiddlewareContext {
    req: Request;
    url: URL;
    state: Record<string, unknown>;
    requestId: string;
}
interface Migration {
    name: string;
    sql: string;
}
interface MigrationPlan {
    statements: string[];
    snapshot: MigrationSnapshot;
    drops: string[];
    changes: string[];
    renames: string[];
}
interface MigrationSnapshot {
    inferlo: 2;
    dialect?: "mysql" | "sqlite";
    tables: Record<string, {
        columns: Record<string, MigrationSnapshotColumn>;
        indexes: Record<string, string>;
    }>;
}
interface MigrationSnapshotColumn {
    type: string;
    notNull: boolean;
    default?: string;
    enum?: string[];
    references?: {
        table: string;
        onDelete: "restrict" | "cascade" | "set null";
    };
    primaryKey?: true;
}
interface MigrationSnapshotV1 {
    inferlo: 1;
    tables: Record<string, {
        columns: Record<string, string>;
        indexes: Record<string, string>;
    }>;
}
function mistral(options: {
    apiKey: string;
    baseURL?: string;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
function mockProvider(options: {
    name?: string;
    respond: (request: ProviderRequest) => MockReply | Promise<MockReply>;
    transcribe?: (request: TranscribeRequest) => string | Promise<string>;
    speak?: (request: SpeakRequest) => Uint8Array | string | Promise<Uint8Array | string>;
}): Provider & {
    calls: ProviderRequest[];
};
type MockReply = string | {
    text?: string;
    toolCalls?: {
        id?: string;
        name: string;
        input?: unknown;
    }[];
};
function model<const N extends string, S extends Shape>(name: N, fields: S): Model<N, S>;
function model<const N extends string, S extends Shape, const O extends ModelOptions>(name: N, fields: S, options: O): Model<N, S, O["tenant"] extends true ? true : false>;
class Model<N extends string = string, S extends Shape = Shape, T extends boolean = false> {
    readonly name: N;
    readonly fields: S;
    readonly row: ObjectSchema<SystemShape & S & (T extends true ? TenantShape : {})>;
    readonly tenant: T;
    readonly create: ObjectSchema<S>;
    readonly update: ObjectSchema<PartialShape<S>>;
    readonly $row: ShapeOutput<SystemShape & S & (T extends true ? TenantShape : {})>;
    readonly $create: ShapeInput<S>;
    constructor(name: N, fields: S, options?: ModelOptions);
    pick<K extends keyof S & string>(...keys: K[]): ObjectSchema<Pick<S, K>>;
    omit<K extends keyof S & string>(...keys: K[]): ObjectSchema<Omit<S, K>>;
}
interface ModelOptions {
    tenant?: boolean;
}
function module<const Name extends string, const Models extends readonly AnyModel[] = [
], const Provides extends Record<string, unknown> = {}>(name: Name, options?: ModuleOptions<Models, Provides>): Module<Name, Models, Provides>;
interface Module<Name extends string = string, Models extends readonly AnyModel[] = readonly AnyModel[], Provides extends Record<string, unknown> = Record<string, unknown>> {
    readonly kind: "inferlo.module";
    readonly name: Name;
    readonly description?: string;
    readonly imports: readonly AnyModule[];
    readonly models: Models;
    readonly routes: readonly RouteSource[];
    readonly jobs: readonly JobSource[];
    readonly provides: Readonly<Provides>;
}
type ModuleModels<M extends readonly AnyModule[]> = M extends readonly [
    infer H extends AnyModule,
    ...infer R extends readonly AnyModule[]
] ? [
    ...H["models"],
    ...ModuleModels<R>
] : M extends readonly [
] ? [
] : M[number]["models"][number][];
interface ModuleOptions<Models extends readonly AnyModel[] = readonly AnyModel[], Provides extends Record<string, unknown> = Record<string, unknown>> {
    description?: string;
    imports?: readonly AnyModule[];
    models?: Models;
    routes?: readonly RouteSource[];
    jobs?: readonly JobSource[];
    provides?: Provides;
}
type NodeHandler = (req: NodeRequest, res: NodeResponse, next?: (error?: unknown) => void) => Promise<void>;
interface NodeHandlerOptions {
    prefix?: string;
    fallthrough?: boolean;
}
interface NodeRequest {
    method?: string;
    url?: string;
    headers: Record<string, string | string[] | undefined>;
    socket?: {
        remoteAddress?: string;
        encrypted?: boolean;
    } | null;
    body?: unknown;
    rawBody?: unknown;
    [Symbol.asyncIterator](): AsyncIterator<unknown>;
}
interface NodeResponse {
    readonly headersSent: boolean;
    readonly writableFinished?: boolean;
    writeHead(status: number, headers: Record<string, string | string[]>): unknown;
    write(chunk: Uint8Array): boolean;
    end(chunk?: string): unknown;
    once(event: "drain", listener: () => void): unknown;
    on(event: "close", listener: () => void): unknown;
}
interface NodeSocket {
    write(data: Uint8Array | string): boolean;
    end(data?: Uint8Array | string): void;
    destroy(): void;
    setNoDelay?(noDelay: boolean): void;
    on(event: "data", listener: (chunk: Uint8Array) => void): unknown;
    on(event: "close" | "end", listener: () => void): unknown;
    on(event: "error", listener: (error: unknown) => void): unknown;
}
type NodeUpgradeHandler = (req: NodeRequest, socket: NodeSocket, head: Uint8Array) => void;
function notFound(message?: string, details?: unknown): InferloError;
class ObjectSchema<S extends Shape> extends Schema<ShapeOutput<S>, ShapeInput<S>> {
    get shape(): S;
    pick<K extends keyof S & string>(...keys: K[]): ObjectSchema<Pick<S, K>>;
    omit<K extends keyof S & string>(...keys: K[]): ObjectSchema<Omit<S, K>>;
    partial(): ObjectSchema<PartialShape<S>>;
    extend<E extends Shape>(extra: E): ObjectSchema<Omit<S, keyof E> & E>;
    strip(): this;
}
function oidc(options: OidcOptions): Oidc;
type Oidc = {
    oidcLogin: RouteDef;
    oidcCallback: RouteDef;
    oidcLogout: RouteDef;
    loginPath: string;
    logoutPath: string;
};
interface OidcClaims extends JwtClaims {
    nonce?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
}
interface OidcOptions {
    issuer: string;
    clientId: string;
    clientSecret?: string;
    session: Sessions;
    userId: (claims: OidcClaims, ctx: {
        db: AppDb;
        req: Request;
        tokens: OidcTokens;
    }) => string | null | undefined | Promise<string | null | undefined>;
    redirectUri?: string;
    scopes?: string[];
    basePath?: string;
    authorizationParams?: Record<string, string>;
    postLogoutRedirectUri?: string;
}
interface OidcTokens {
    idToken: string;
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
    scope?: string;
}
function ollama(options?: {
    baseURL?: string;
    fetch?: FetchLike;
}): Provider;
function on<E extends EventDef, J extends JobDef>(event: E, job: J & (NonNullable<E["$payload"]> extends JobInput<J> ? unknown : never)): OnDef<E, J>;
interface OnDef<E extends EventDef = EventDef, J extends JobDef = JobDef> {
    readonly kind: "inferlo.on";
    readonly event: E;
    readonly job: J;
}
type OnError = (error: unknown, info: ErrorInfo) => void | Promise<void>;
function openai(options: {
    apiKey: string;
    baseURL?: string;
    organization?: string;
    fetch?: FetchLike;
}): Provider;
function openaiCompatible(options: OpenAICompatibleOptions): Provider;
type OrderBy<R> = {
    [K in keyof R]?: "asc" | "desc";
} | [
    keyof R & string,
    "asc" | "desc"
][];
interface OtelApi {
    trace: {
        getTracer(name: string, version?: string): {
            startSpan(name: string, options?: {
                kind?: number;
                attributes?: Record<string, string | number | boolean>;
            }, context?: unknown): OtelSpan;
        };
        setSpan(context: unknown, span: OtelSpan): unknown;
        getSpan?(context: unknown): OtelSpan | undefined;
    };
    context: {
        active(): unknown;
        with<T>(context: unknown, fn: () => T): T;
    };
    propagation: {
        extract(context: unknown, carrier: unknown, getter?: unknown): unknown;
        inject?(context: unknown, carrier: unknown, setter?: unknown): void;
    };
    SpanKind: {
        SERVER: number;
        CLIENT?: number;
        CONSUMER?: number;
    };
    SpanStatusCode: {
        ERROR: number;
    };
}
interface OtelSpan {
    spanContext(): {
        traceId: string;
        spanId: string;
        traceFlags: number;
    };
    setAttribute(key: string, value: string | number | boolean): unknown;
    setStatus(status: {
        code: number;
        message?: string;
    }): unknown;
    recordException(exception: unknown): void;
    updateName(name: string): unknown;
    end(): void;
    isRecording(): boolean;
}
interface OutgoingMail {
    envelope: {
        from: string;
        to: string[];
    };
    messageId: string;
    raw: string;
    message: {
        from: string;
        to: string[];
        cc: string[];
        bcc: string[];
        replyTo?: string;
        subject: string;
        text?: string;
        html?: string;
        attachments: {
            filename: string;
            type: string;
            content: Uint8Array;
        }[];
        headers: Record<string, string>;
    };
}
interface Page<T> {
    items: T[];
    nextCursor: string | null;
}
interface PaginateOptions<R> {
    where?: Where<R>;
    orderBy?: OrderBy<R>;
    cursor?: string | null;
    limit?: number;
}
function parsePromptFile(source: string, fileName: string): PromptFile;
type ParseResult<T> = {
    ok: true;
    value: T;
} | {
    ok: false;
    issues: Issue[];
};
function pause(reason: string): never;
type PermissionInput<R> = R extends (input: infer I) => unknown ? I : {
    user: AppUser | null | undefined;
};
type PermissionRule = ((input: any) => boolean | Promise<boolean>) | {
    readonly roles: readonly string[];
};
function permissions<const Rules extends Record<string, PermissionRule>>(rules: Rules): Permissions<Rules>;
interface Permissions<Rules extends Record<string, PermissionRule> = Record<string, PermissionRule>> {
    readonly kind: "inferlo.permissions";
    readonly list: readonly {
        readonly name: string;
        readonly roles?: readonly string[];
    }[];
    can<K extends keyof Rules & string>(name: K, input: PermissionInput<Rules[K]>): Promise<boolean>;
    authorize<K extends keyof Rules & string>(name: K, input: PermissionInput<Rules[K]>): Promise<void>;
    has(name: string): boolean;
}
interface PgClient {
    query(text: string, params?: unknown[]): Promise<{
        rows: DbRecord[];
        rowCount: number | null;
    }>;
}
type PiiKind = "email" | "phone" | "card" | "iban" | "ip";
function planMigration(models: readonly AnyModel[], previous?: MigrationSnapshot | MigrationSnapshotV1, options?: PlanMigrationOptions): MigrationPlan;
interface PlanMigrationOptions {
    allowDrop?: boolean;
    allowChange?: boolean;
    renames?: Readonly<Record<string, string>>;
    dialect?: "postgres" | "mysql" | "sqlite";
}
interface Pricing {
    input: number;
    output: number;
    cachedInput?: number;
    cacheWrite?: number;
}
function prompt<S extends Shape>(definition: PromptDefinition<S>): Prompt<S>;
interface Prompt<S extends Shape> {
    readonly name: string;
    readonly version: string;
    readonly id: string;
    readonly description?: string;
    readonly variables: ObjectSchema<S>;
    render(variables: InferInput<ObjectSchema<S>>): RenderedPrompt;
}
interface PromptDefinition<S extends Shape> {
    name: string;
    version: string;
    description?: string;
    system?: string;
    text: string;
    variables: ObjectSchema<S>;
}
interface PromptFile {
    name: string;
    version: string;
    description?: string;
    system?: string;
    text: string;
    variables: Record<string, PromptVariableType>;
}
type PromptVariableType = "string" | "text" | "number" | "int" | "boolean";
interface Provider {
    readonly name: string;
    generate(request: ProviderRequest): Promise<ProviderResponse>;
    stream?(request: ProviderRequest): AsyncIterable<StreamPart>;
    embed?(request: {
        model: string;
        input: string[];
        signal?: AbortSignal;
    }): Promise<{
        embeddings: number[][];
        usage: ProviderUsage;
    }>;
    transcribe?(request: TranscribeRequest): Promise<{
        text: string;
        usage: ProviderUsage;
        durationSeconds?: number;
    }>;
    speak?(request: SpeakRequest): Promise<{
        body: ReadableStream<Uint8Array>;
        mediaType: string;
        usage: ProviderUsage;
    }>;
}
class ProviderError extends InferloError {
    readonly retryable: boolean;
    constructor(provider: string, status: number, body: string);
}
interface ProviderRequest {
    model: string;
    messages: Message[];
    temperature?: number;
    maxTokens?: number;
    json?: boolean;
    jsonSchema?: Record<string, unknown>;
    tools?: ToolSpec[];
    promptCache?: boolean;
    signal?: AbortSignal;
}
interface ProviderResponse {
    text: string;
    usage: ProviderUsage;
    toolCalls?: ToolCall[];
}
interface PublishedEvent {
    id: string;
    name: string;
    publishedAt: Date;
    jobs: string[];
}
interface PublishOptions {
    id?: string;
    tenantId?: string | null;
}
interface Query {
    where: Condition[];
    orderBy: [
        field: string,
        direction: "asc" | "desc"
    ][];
    limit?: number;
    offset?: number;
}
function rag<M extends AnyModel>(table: Table<M, any>, options: RagOptions<M>): Rag<M>;
interface Rag<M extends AnyModel> {
    add(options: RagAddOptions<M>): Promise<Row<M>[]>;
    search(options: RagSearchOptions<M>): Promise<RagHit<M>[]>;
}
interface RagAddOptions<M extends AnyModel> {
    text: string;
    fields?: Partial<CreateInput<M>>;
    for?: string;
    signal?: AbortSignal;
}
interface RagHit<M extends AnyModel> {
    text: string;
    distance: number;
    row: Row<M>;
}
interface RagOptions<M extends AnyModel> {
    ai: AI;
    model?: string;
    textField?: StringField<Row<M>>;
    vectorField?: VectorFieldOf<Row<M>>;
    chunk?: ChunkOptions;
}
interface RagSearchOptions<M extends AnyModel> {
    query: string;
    where?: Where<Row<M>>;
    limit?: number;
    maxDistance?: number;
    for?: string;
    signal?: AbortSignal;
}
interface RateLimit {
    max: number;
    per: "second" | "minute" | "hour" | "day";
    by?: "user" | "tenant" | "ip";
}
interface RateLimitConfig {
    store?: "memory" | "database" | "redis";
}
interface ReadinessReport {
    status: "ready" | "not_ready";
    checks: Record<string, CheckResult>;
}
interface RedisClient {
    sendCommand(args: string[]): Promise<unknown>;
}
interface RedisSubscriber {
    subscribe(channel: string, listener: (message: string, channel: string) => void): Promise<unknown>;
    unsubscribe(channel: string): Promise<unknown>;
}
class RefSchema<Table extends string, Out = string, In = Out> extends Schema<Out, In> {
    readonly _ref: Table;
    optional(): RefSchema<Table, Out | undefined, In | undefined>;
    nullable(): RefSchema<Table, Out | null, In | null>;
    default(value: Exclude<Out, undefined> | (() => Exclude<Out, undefined>)): RefSchema<Table, Exclude<Out, undefined>, In | undefined>;
}
interface Register {
}
type Relations<M extends AnyModel> = {
    [K in keyof M["fields"] & string as K extends `${infer R}Id` ? ([
        RefTable<M["fields"][K]>
    ] extends [
        never
    ] ? never : R) : never]: RefTable<M["fields"][K]>;
};
interface RenderedPrompt {
    system?: string;
    prompt: string;
    promptId: string;
}
interface RequestOptions {
    method?: Method | Lowercase<Method> | "OPTIONS" | "HEAD";
    headers?: Record<string, string>;
    json?: unknown;
    body?: BodyInit;
    query?: Record<string, string | number | boolean | undefined>;
    as?: AppUser | null;
}
interface ResumeOptions {
    approve: boolean;
    note?: string;
}
/** @deprecated */
function retryDelayMs(attempt: number): number;
type ReverseRelations<M extends AnyModel, Models extends readonly AnyModel[]> = {
    [X in Models[number] as Exclude<ReverseKey<X, M["name"]>, keyof M["fields"] | keyof Relations<M> | "id" | "createdAt" | "updatedAt">]: X;
};
const route: {
    get: <const Path extends string, B extends AnySchema | undefined = undefined, Q extends ObjectSchema<any> | undefined = undefined, P extends ObjectSchema<any> | undefined = undefined, const A extends Auth = "user">(path: Path, options?: RouteOptions<B, Q, P> & {
        auth?: A;
    }) => RouteBuilder<Path, B, Q, P, A>;
    post: <const Path extends string, B extends AnySchema | undefined = undefined, Q extends ObjectSchema<any> | undefined = undefined, P extends ObjectSchema<any> | undefined = undefined, const A extends Auth = "user">(path: Path, options?: RouteOptions<B, Q, P> & {
        auth?: A;
    }) => RouteBuilder<Path, B, Q, P, A>;
    put: <const Path extends string, B extends AnySchema | undefined = undefined, Q extends ObjectSchema<any> | undefined = undefined, P extends ObjectSchema<any> | undefined = undefined, const A extends Auth = "user">(path: Path, options?: RouteOptions<B, Q, P> & {
        auth?: A;
    }) => RouteBuilder<Path, B, Q, P, A>;
    patch: <const Path extends string, B extends AnySchema | undefined = undefined, Q extends ObjectSchema<any> | undefined = undefined, P extends ObjectSchema<any> | undefined = undefined, const A extends Auth = "user">(path: Path, options?: RouteOptions<B, Q, P> & {
        auth?: A;
    }) => RouteBuilder<Path, B, Q, P, A>;
    delete: <const Path extends string, B extends AnySchema | undefined = undefined, Q extends ObjectSchema<any> | undefined = undefined, P extends ObjectSchema<any> | undefined = undefined, const A extends Auth = "user">(path: Path, options?: RouteOptions<B, Q, P> & {
        auth?: A;
    }) => RouteBuilder<Path, B, Q, P, A>;
    ws: <const Path extends string, M extends AnySchema | undefined = undefined, Q extends ObjectSchema<any> | undefined = undefined, P extends ObjectSchema<any> | undefined = undefined, const A extends Auth = "user">(path: Path, options?: SocketRouteOptions<M, Q, P> & {
        auth?: A;
    }) => SocketRouteBuilder<Path, M, Q, P, A>;
};
interface RouteCache {
    ttlMs: number;
    by?: "user" | "tenant" | "public";
    tags?: readonly string[];
}
interface RouteDef {
    readonly kind: "inferlo.route";
    readonly method: Method;
    readonly path: string;
    readonly options: RouteOptions<any, any, any>;
    readonly handler: Handler<AnyContext, unknown>;
    name?: string;
    readonly version?: string;
    readonly websocket?: true;
}
interface RouteIdempotency {
    ttlMs?: number;
    required?: boolean;
}
interface RouteInput<Path extends string, B, Q, P> {
    body: B extends AnySchema ? InferInput<B> : undefined;
    query: Q extends AnySchema ? InferInput<Q> : Record<string, string | undefined>;
    params: P extends AnySchema ? InferInput<P> : PathParams<Path>;
}
interface RouteOptions<B extends AnySchema | undefined, Q extends ObjectSchema<any> | undefined, P extends ObjectSchema<any> | undefined> {
    auth?: Auth;
    permission?: AppPermission;
    body?: B;
    query?: Q;
    params?: P;
    response?: AnySchema;
    summary?: string;
    description?: string;
    tags?: string[];
    tool?: boolean | ToolOptions;
    rateLimit?: RateLimit;
    timeoutMs?: number | false;
    deprecated?: boolean | Deprecation;
    cache?: RouteCache;
    idempotency?: true | RouteIdempotency;
    webhook?: RouteWebhook;
}
type RouteSource = RouteDef | readonly RouteSource[] | {
    readonly [name: string]: unknown;
};
interface RouteWebhook {
    scheme: WebhookScheme;
    secret: string | readonly string[];
    toleranceMs?: number;
}
type Row<M extends AnyModel> = M["$row"];
function runEvals(target: AI | EvalApp, suites: readonly EvalSuite[], options?: RunEvalsOptions): Promise<EvalReport>;
interface RunEvalsOptions {
    model?: string;
    onCase?: (suite: string, result: EvalCaseResult) => void;
    signal?: AbortSignal;
}
interface RunResult {
    done: number;
    retried: number;
    failed: number;
}
function s3Storage(options: S3StorageOptions): StorageStore;
interface S3StorageOptions {
    bucket: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
    endpoint?: string;
    pathStyle?: boolean;
    timeoutMs?: number;
}
function safeEqual(a: string, b: string): boolean;
class Schema<Out, In = Out> {
    readonly def: Def;
    readonly _output: Out;
    readonly _input: In;
    constructor(def: Def);
    protected with(changes: Partial<Def>): this;
    optional(): Schema<Out | undefined, In | undefined>;
    nullable(): Schema<Out | null, In | null>;
    default(value: Exclude<Out, undefined> | (() => Exclude<Out, undefined>)): Schema<Exclude<Out, undefined>, In | undefined>;
    min(n: number): this;
    max(n: number): this;
    regex(pattern: RegExp): this;
    describe(description: string): this;
    example(value: Out): this;
    unique(): this;
    index(): this;
    parse(input: unknown, options?: ParseOptions): Out;
    safeParse(input: unknown, options?: ParseOptions): ParseResult<Out>;
    toJSONSchema(): JSONSchema;
}
interface SearchOptions<R> {
    vector: number[];
    field?: VectorField<R>;
    where?: Where<R>;
    limit?: number;
}
interface SearchResult<R> {
    row: R;
    distance: number;
}
type SecureHeadersConfig = Record<string, string | false>;
interface SentMailInfo {
    messageId: string;
    accepted: string[];
}
function serve(app: Pick<App<any>, "fetch">, options?: ServeOptions): Promise<Server>;
interface ServeOptions {
    port?: number;
    hostname?: string;
}
interface Server {
    port: number;
    close(): Promise<void>;
}
class ServiceCallError extends InferloError {
    readonly remoteStatus: number;
    readonly remoteCode: string | undefined;
    constructor(message: string, remoteStatus: number, remoteCode: string | undefined, fix: string, details: Record<string, unknown>);
}
function serviceClient(options: ServiceClientOptions): ServiceClient;
interface ServiceClient {
    call<R extends TypedRoute>(route: R, ...input: {} extends CallInput<R> ? [
        input?: CallInput<R>
    ] : [
        input: CallInput<R>
    ]): Promise<CallResult<R>>;
}
interface ServiceClientOptions {
    baseUrl: string;
    token?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    retries?: number;
    fetch?: (request: Request) => Promise<Response>;
    tracing?: TracingConfig;
}
interface SessionCookieOptions {
    name?: string;
    sameSite?: "lax" | "strict";
    secure?: boolean;
    domain?: string;
    path?: string;
}
interface SessionData {
    userId: string;
    issuedAt: number;
}
interface SessionResponseContext {
    url: URL;
    header(name: string, value: string): void;
}
function sessions(options: SessionsOptions): Sessions;
interface Sessions extends AuthConfig {
    signIn(ctx: SessionResponseContext, userId: string): Promise<{
        csrfToken: string;
    }>;
    signOut(ctx: SessionResponseContext): void;
    csrfToken(req: Request): Promise<string | null>;
}
interface SessionsOptions {
    secret: string | readonly string[];
    user: (session: SessionData, ctx: {
        db: AppDb;
        req: Request;
    }) => AppUser | null | undefined | Promise<AppUser | null | undefined>;
    maxAgeMs?: number;
    cookie?: SessionCookieOptions;
    roles?: (user: AppUser) => string[];
    tenant?: (user: AppUser) => string | null | undefined;
}
function setEnv(values: Record<string, string | undefined> | undefined): void;
type Shape = Record<string, AnySchema>;
interface SmtpOptions {
    host: string;
    port?: number;
    secure?: boolean;
    user?: string;
    pass?: string;
    requireTLS?: boolean;
    ca?: string | string[];
    name?: string;
    timeoutMs?: number;
}
interface Socket {
    readonly id: string;
    send(data: unknown): void;
    close(code?: number, reason?: string): void;
    join(room: string): void;
    leave(room: string): void;
    stream(result: StreamResult): Promise<{
        text: string;
        usage: Usage;
    }>;
}
interface SocketContext<Message, Query, Params, User> {
    message: Message;
    query: Query;
    params: Params;
    user: User;
    socket: Socket;
    db: AppDb;
    ai: AI;
    jobs: Jobs;
    events: Events;
    cache: Cache;
    storage: Storage;
    mail: AppMail;
    sockets: Sockets;
    audit: Audit;
    signal: AbortSignal;
    requestId: string;
    url: URL;
    headers: Headers;
}
interface SocketRouteOptions<M extends AnySchema | undefined, Q extends ObjectSchema<any> | undefined, P extends ObjectSchema<any> | undefined> {
    auth?: Auth;
    permission?: AppPermission;
    message?: M;
    query?: Q;
    params?: P;
    rateLimit?: RateLimit;
    summary?: string;
    description?: string;
    tags?: string[];
}
interface Sockets {
    broadcast(room: string, data: unknown, options?: BroadcastOptions): Promise<void>;
}
interface SocketsConfig {
    transport?: "redis";
    subscriber?: RedisSubscriber;
}
interface SpeakOptions {
    model?: string;
    text: string;
    voice?: string;
    format?: SpeechFormat;
    instructions?: string;
    speed?: number;
    for?: string;
    signal?: AbortSignal;
}
interface SpeakRequest {
    model: string;
    text: string;
    voice: string;
    format: SpeechFormat;
    instructions?: string;
    speed?: number;
    signal?: AbortSignal;
}
type SpeechFormat = "mp3" | "wav" | "opus" | "aac" | "flac" | "pcm";
interface SpeechResult {
    readonly body: ReadableStream<Uint8Array>;
    readonly mediaType: string;
    readonly usage: Usage;
    blob(): Promise<Blob>;
    toResponse(init?: ResponseInit): Response;
}
interface StandardSchema<Output = unknown> {
    readonly "~standard": {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
        readonly types?: {
            readonly input: unknown;
            readonly output: Output;
        } | undefined;
        readonly jsonSchema?: {
            readonly input: (options: {
                readonly target: string;
            }) => Record<string, unknown>;
        };
    };
}
interface StartOptions extends EnqueueOptions {
    for?: string;
}
interface Step {
    text: string;
    toolCalls: ToolCallResult[];
    usage: ProviderUsage;
}
interface Storage {
    readonly store: string | null;
    put(key: string, data: StorageData, options?: StoragePutOptions): Promise<StoredFile>;
    get(key: string): Promise<File | null>;
    stream(key: string): Promise<StoredStream | null>;
    delete(key: string): Promise<boolean>;
    url(key: string, options: StorageUrlOptions): Promise<string>;
}
type StorageData = Blob | Uint8Array | ArrayBuffer | string | ReadableStream<Uint8Array>;
interface StoragePutOptions {
    type?: string;
    size?: number;
}
interface StorageStore {
    readonly name: string;
    put(key: string, bytes: Uint8Array, type: string): Promise<void>;
    get(key: string): Promise<{
        bytes: Uint8Array;
        type: string;
    } | null>;
    delete(key: string): Promise<boolean>;
    url?(key: string, expiresIn: number): Promise<string>;
    putStream?(key: string, body: ReadableStream<Uint8Array>, size: number, type: string): Promise<void>;
    getStream?(key: string): Promise<{
        body: ReadableStream<Uint8Array>;
        size: number;
        type: string;
    } | null>;
}
interface StorageUrlOptions {
    expiresIn: number;
}
interface StoredFile {
    key: string;
    size: number;
    type: string;
}
interface StoredStream extends StoredFile {
    body: ReadableStream<Uint8Array>;
}
type StreamEvent = {
    type: "text";
    text: string;
} | {
    type: "tool-call";
    id: string;
    name: string;
    input: unknown;
} | ({
    type: "tool-result";
} & ToolCallResult);
type StreamOptions = Omit<GenerateOptions<undefined>, "output" | "cache">;
interface StreamResponseInit extends ResponseInit {
    format?: "sse" | "ai-sdk";
    toolOutputs?: boolean;
}
interface StreamResult {
    [Symbol.asyncIterator](): AsyncIterator<string>;
    events(): AsyncIterable<StreamEvent>;
    text(): Promise<string>;
    steps(): Promise<Step[]>;
    toResponse(init?: StreamResponseInit): Response;
    usage(): Promise<Usage>;
}
const t: {
    string: () => Schema<string, string>;
    text: () => Schema<string, string>;
    email: () => Schema<string, string>;
    url: () => Schema<string, string>;
    uuid: () => Schema<string, string>;
    number: () => Schema<number, number>;
    int: () => Schema<number, number>;
    boolean: () => Schema<boolean, boolean>;
    date: () => Schema<Date, string | Date>;
    enum: <const V extends readonly [
        string,
        ...string[]
    ]>(values: V) => Schema<V[number], V[number]>;
    literal: <const V extends string | number | boolean>(value: V) => Schema<V, V>;
    json: <T = unknown>() => Schema<T, T>;
    array: <I extends AnySchema>(item: I) => ArraySchema<I>;
    object: <S extends Shape>(shape: S) => ObjectSchema<S>;
    ref: <const Table extends string>(table: Table, options?: {
        onDelete?: "restrict" | "cascade" | "set null";
    }) => RefSchema<Table, string, string>;
    any: () => Schema<unknown, unknown>;
    file: (options?: FileOptions) => Schema<File, File>;
    vector: (dimensions: number) => Schema<number[], number[]>;
};
class Table<M extends AnyModel, Models extends readonly AnyModel[] = readonly AnyModel[]> {
    readonly model: M;
    constructor(model: M, adapter: () => Adapter, models?: readonly AnyModel[], scope?: TenantScope);
    insert(data: CreateInput<M>): Promise<Row<M>>;
    insertMany(items: CreateInput<M>[]): Promise<Row<M>[]>;
    find<const I extends Include<M, Models> = {}>(id: string, options?: FindOptions<I>): Promise<WithInclude<M, Models, I> | null>;
    get<const I extends Include<M, Models> = {}>(id: string, options?: FindOptions<I>): Promise<WithInclude<M, Models, I>>;
    findOne<const I extends Include<M, Models> = {}>(where: Where<Row<M>>, options?: FindOptions<I>): Promise<WithInclude<M, Models, I> | null>;
    findMany<const I extends Include<M, Models> = {}>(options?: FindManyOptions<Row<M>> & FindOptions<I>): Promise<WithInclude<M, Models, I>[]>;
    paginate<const I extends Include<M, Models> = {}>(options?: PaginateOptions<Row<M>> & FindOptions<I>): Promise<Page<WithInclude<M, Models, I>>>;
    search(options: SearchOptions<Row<M>>): Promise<SearchResult<Row<M>>[]>;
    count(where?: Where<Row<M>>): Promise<number>;
    update(id: string, patch: UpdateInput<M>): Promise<Row<M>>;
    updateMany(where: Where<Row<M>>, patch: UpdateInput<M>): Promise<Row<M>[]>;
    delete(id: string): Promise<boolean>;
    deleteMany(where: Where<Row<M>>): Promise<number>;
}
function toAISdkModel(ai: AI, options?: AISdkModelOptions): InferloAISdkModel;
function toAISdkTools(tools: readonly (ToolDef | RouteDef)[], options?: {
    ai?: AI;
}): Record<string, AISdkTool>;
function toJSONSchema(schema: AnySchema): JSONSchema;
function toNodeHandler(app: Pick<App<any>, "fetch">, options?: NodeHandlerOptions): NodeHandler;
function toNodeUpgradeHandler(app: Pick<App<any>, "fetch">, options?: NodeHandlerOptions): NodeUpgradeHandler;
function tool<I extends ObjectSchema<Shape> | StandardSchema>(name: string, options: FunctionToolOptions<I>): ToolBuilder<I>;
class ToolBuilder<I extends ObjectSchema<Shape> | StandardSchema> {
    readonly name: string;
    readonly options: FunctionToolOptions<I>;
    constructor(name: string, options: FunctionToolOptions<I>);
    handle(handler: (ctx: ToolContext<InferOutput<I>>) => unknown): ToolDef<InferOutput<I>>;
}
interface ToolCall {
    id: string;
    name: string;
    input: unknown;
}
interface ToolCallResult {
    id: string;
    name: string;
    input: unknown;
    status: number;
    output: unknown;
    isError: boolean;
}
interface ToolContext<Input> {
    input: Input;
    signal?: AbortSignal;
    decision?: ToolDecision;
    run?: AgentToolRun;
}
interface ToolDecision {
    approve: boolean;
    note?: string;
}
interface ToolDef<Input = any> {
    readonly kind: "inferlo.tool";
    readonly name: string;
    readonly description: string;
    readonly input: ObjectSchema<Shape> | StandardSchema;
    readonly handler: (ctx: ToolContext<Input>) => unknown;
}
interface ToolOptions {
    name?: string;
    description?: string;
}
interface ToolSpec {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}
interface TracingConfig {
    api: OtelApi;
    tracerName?: string;
}
interface TranscribeOptions {
    model?: string;
    audio: Blob | ArrayBuffer | Uint8Array;
    mediaType?: string;
    language?: string;
    prompt?: string;
    for?: string;
    signal?: AbortSignal;
}
interface TranscribeRequest {
    model: string;
    audio: Blob;
    filename: string;
    language?: string;
    prompt?: string;
    signal?: AbortSignal;
}
interface TranscribeResult {
    text: string;
    usage: Usage;
    durationSeconds?: number;
}
type TypedRoute = RouteDef & {
    readonly $response: unknown;
    readonly $input: {
        body: unknown;
        query: unknown;
        params: unknown;
    };
};
const uiChatBody: import("../schema.ts").ObjectSchema<{
    messages: import("../schema.ts").ArraySchema<import("../schema.ts").ObjectSchema<{
        role: import("../schema.ts").Schema<"system" | "user" | "assistant", "system" | "user" | "assistant">;
        parts: import("../schema.ts").ArraySchema<import("../schema.ts").ObjectSchema<{
            type: import("../schema.ts").Schema<string, string>;
            text: import("../schema.ts").Schema<string | undefined, string | undefined>;
        }>>;
    }>>;
}>;
type UIChatMessage = Infer<typeof uiMessage>;
type UpdateInput<M extends AnyModel> = Partial<M["$create"]>;
interface Usage {
    requested: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    for?: string;
    kind: "generate" | "stream" | "embed" | "transcribe" | "speak";
    durationMs: number;
    prompt?: string;
    cached?: boolean;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
}
class ValidationError extends InferloError {
    readonly issues: Issue[];
    constructor(issues: Issue[], where?: string);
}
type VectorField<R> = {
    [K in keyof R & string]: NonNullable<R[K]> extends number[] ? K : never;
}[keyof R & string];
function verifyPassword(password: string, stored: string): Promise<boolean>;
function vertexAI(options: {
    project: string;
    location?: string;
    token: AccessToken;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
type WebhookScheme = "standard" | "stripe" | "github";
type Where<R> = {
    [K in keyof R]?: R[K] | Comparable<NonNullable<R[K]>>;
};
type WithInclude<M extends AnyModel, Models extends readonly AnyModel[], I> = Row<M> & {
    [R in keyof I & keyof Relations<M> & string as I[R] extends true ? R : never]: Row<ModelNamed<Models, Relations<M>[R]>> | (null extends RefValue<M, R> ? null : undefined extends RefValue<M, R> ? null : never);
} & {
    [R in keyof I & keyof ReverseRows<M, Models> & string as I[R] extends true ? R : never]: ReverseRows<M, Models>[R];
};
interface Worker {
    stop(): Promise<void>;
}
```

## @browserlessapi/inferlo/adonisjs

2 exports.

```ts
interface AdonisApplicationLike {
    config: {
        get(key: string, defaultValue?: unknown): unknown;
    };
    container: {
        singleton(binding: "ai", resolver: () => AI | Promise<AI>): void;
        make(binding: "ai"): Promise<AI>;
    };
}
class default {
    protected app: AdonisApplicationLike;
    constructor(app: AdonisApplicationLike);
    register(): void;
    boot(): Promise<void>;
}
```

## @browserlessapi/inferlo/ai

91 exports.

```ts
type AccessToken = () => string | Promise<string>;
interface AI {
    generate<O extends AnySchema | StandardSchema | undefined = undefined>(options: GenerateOptions<O>): Promise<GenerateResult<O extends undefined ? undefined : InferOutput<O>>>;
    stream(options: StreamOptions): StreamResult;
    embed(options: {
        model?: string;
        input: string | string[];
        for?: string;
        signal?: AbortSignal;
    }): Promise<{
        embeddings: number[][];
        usage: Usage;
    }>;
    transcribe(options: TranscribeOptions): Promise<TranscribeResult>;
    speak(options: SpeakOptions): Promise<SpeechResult>;
    readonly aliases: Record<string, string[]>;
    readonly configured: boolean;
}
type AICache = Pick<Cache, "get" | "set">;
interface AIConfig {
    providers: Record<string, Provider>;
    models?: Record<string, string | string[]>;
    defaultModel?: string;
    pricing?: Record<string, Pricing>;
    cache?: AICache;
    onUsage?: (usage: Usage) => void | Promise<void>;
    allow?: (info: {
        for: string;
        model: string;
    }) => boolean | Promise<boolean>;
    tracing?: TracingConfig;
    guardrails?: Record<string, Guardrails>;
    promptCache?: boolean | readonly string[];
}
function aiSdk(provider: AISdkProvider, options?: AISdkOptions): Provider;
interface AISdkEmbeddingModel {
    readonly specificationVersion: string;
    readonly modelId: string;
    readonly maxEmbeddingsPerCall?: PromiseLike<number | undefined> | number | undefined;
    doEmbed(options: {
        values: string[];
        abortSignal?: AbortSignal;
    }): PromiseLike<{
        embeddings: number[][];
        usage?: {
            tokens: number;
        };
    }>;
}
interface AISdkLanguageModel {
    readonly specificationVersion: string;
    readonly provider: string;
    readonly modelId: string;
    doGenerate(options: any): PromiseLike<{
        content: readonly object[];
        usage: unknown;
    }>;
    doStream(options: any): PromiseLike<{
        stream: ReadableStream<any>;
    }>;
}
interface AISdkModelOptions {
    model?: string;
    for?: string;
}
interface AISdkOptions {
    name?: string;
}
interface AISdkProvider {
    readonly specificationVersion?: string;
    languageModel(modelId: string): AISdkLanguageModel;
    embeddingModel?(modelId: string): AISdkEmbeddingModel;
    textEmbeddingModel?(modelId: string): AISdkEmbeddingModel;
}
interface AISdkTool {
    type: "function";
    description: string;
    inputSchema: any;
    execute: (input: unknown, options?: {
        abortSignal?: AbortSignal;
    }) => Promise<string>;
}
function anthropic(options: {
    apiKey: string;
    baseURL?: string;
    version?: string;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
type AnySchema = Schema<any, any>;
class ArraySchema<I extends AnySchema> extends Schema<Infer<I>[], InferInput<I>[]> {
    get item(): I;
}
interface AwsCredentials {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
}
function azureOpenAI(options: {
    resource?: string;
    baseURL?: string;
    apiKey?: string;
    token?: AccessToken;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
function bedrock(options: BedrockOptions): Provider;
interface BedrockOptions {
    region: string;
    credentials?: AwsCredentials | (() => AwsCredentials | Promise<AwsCredentials>);
    apiKey?: string;
    baseURL?: string;
    fetch?: typeof fetch;
}
function cosineSimilarity(a: number[], b: number[]): number;
function createAI(config?: AIConfig): AI;
const env: EnvFn;
/** @deprecated */
function extractJson(text: string): unknown;
function fromUIMessages(messages: readonly {
    role: "system" | "user" | "assistant";
    parts: readonly {
        type: string;
        text?: string;
    }[];
}[]): Message[];
interface FunctionToolOptions<I extends ObjectSchema<Shape> | StandardSchema> {
    description: string;
    input: I;
}
function gemini(options: {
    apiKey: string;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
interface GenerateOptions<O extends AnySchema | StandardSchema | undefined> {
    model?: string;
    prompt?: string;
    images?: Image[];
    system?: string;
    messages?: Message[];
    output?: O;
    temperature?: number;
    maxTokens?: number;
    for?: string;
    signal?: AbortSignal;
    repairAttempts?: number;
    tools?: readonly (ToolDef | RouteDef)[];
    maxSteps?: number;
    promptId?: string;
    cache?: {
        ttlMs: number;
        tags?: readonly string[];
    };
    guardrails?: Guardrails;
    promptCache?: boolean;
}
interface GenerateResult<O> {
    text: string;
    object: O;
    cached?: boolean;
    usage: Usage;
    steps: Step[];
}
interface Guardrails {
    maxInputChars?: number;
    maxTokens?: number;
    blockedTerms?: readonly string[];
    redact?: readonly PiiKind[];
}
function httpError(status: number, message: string, options?: {
    code?: string;
    fix?: string;
    details?: unknown;
}): InferloError;
type Image = {
    url: string;
} | {
    base64: string;
    mediaType: ImageMediaType;
};
type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
type Infer<S> = S extends Schema<infer O, any> ? O : never;
type InferInput<S> = S extends Schema<any, infer I> ? I : never;
class InferloAISdkModel {
    readonly specificationVersion: "v2";
    readonly provider = "inferlo";
    readonly modelId: string;
    readonly supportedUrls: Record<string, RegExp[]>;
    readonly ai: AI;
    readonly options: AISdkModelOptions;
    readonly integration: AISdkIntegration;
    constructor(ai: AI, options?: AISdkModelOptions, integration?: AISdkIntegration);
    doGenerate(options: AISdkCallOptions): Promise<AISdkGenerateResult>;
    doStream(options: AISdkCallOptions): Promise<{
        stream: ReadableStream<AISdkStreamPart>;
        request: {
            body?: unknown;
        };
        response: {
            headers?: Record<string, string>;
        };
    }>;
}
class InferloError extends Error {
    readonly code: string;
    readonly status: number;
    readonly fix: string | undefined;
    readonly details: unknown;
    readonly expose: boolean;
    constructor(code: string, message: string, options?: InferloErrorOptions);
    get docs(): string;
    toJSON(): {
        error: Record<string, unknown>;
    };
    format(): string;
}
interface Issue {
    path: (string | number)[];
    code: string;
    message: string;
}
function isTool(value: unknown): value is ToolDef;
type JSONSchema = Record<string, unknown>;
function mcpTools(options: McpToolsOptions): Promise<McpTools>;
interface McpTools {
    readonly tools: ToolDef<Record<string, unknown>>[];
    readonly server: {
        name: string;
        version: string;
    };
    readonly url: string;
    ping(): Promise<void>;
    close(): Promise<void>;
}
interface McpToolsOptions {
    url: string;
    headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
    allow: readonly string[];
    maxResultBytes?: number;
    timeoutMs?: number;
    fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}
interface Message {
    role: "system" | "user" | "assistant" | "tool";
    content: string;
    images?: Image[];
    toolCalls?: ToolCall[];
    toolCallId?: string;
    isError?: boolean;
}
function mistral(options: {
    apiKey: string;
    baseURL?: string;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
function mockProvider(options: {
    name?: string;
    respond: (request: ProviderRequest) => MockReply | Promise<MockReply>;
    transcribe?: (request: TranscribeRequest) => string | Promise<string>;
    speak?: (request: SpeakRequest) => Uint8Array | string | Promise<Uint8Array | string>;
}): Provider & {
    calls: ProviderRequest[];
};
type MockReply = string | {
    text?: string;
    toolCalls?: {
        id?: string;
        name: string;
        input?: unknown;
    }[];
};
class ObjectSchema<S extends Shape> extends Schema<ShapeOutput<S>, ShapeInput<S>> {
    get shape(): S;
    pick<K extends keyof S & string>(...keys: K[]): ObjectSchema<Pick<S, K>>;
    omit<K extends keyof S & string>(...keys: K[]): ObjectSchema<Omit<S, K>>;
    partial(): ObjectSchema<PartialShape<S>>;
    extend<E extends Shape>(extra: E): ObjectSchema<Omit<S, keyof E> & E>;
    strip(): this;
}
function ollama(options?: {
    baseURL?: string;
    fetch?: FetchLike;
}): Provider;
function openai(options: {
    apiKey: string;
    baseURL?: string;
    organization?: string;
    fetch?: FetchLike;
}): Provider;
function openaiCompatible(options: OpenAICompatibleOptions): Provider;
interface OpenAICompatibleOptions {
    name?: string;
    baseURL: string;
    apiKey?: string;
    headers?: Record<string, string>;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}
interface OtelApi {
    trace: {
        getTracer(name: string, version?: string): {
            startSpan(name: string, options?: {
                kind?: number;
                attributes?: Record<string, string | number | boolean>;
            }, context?: unknown): OtelSpan;
        };
        setSpan(context: unknown, span: OtelSpan): unknown;
        getSpan?(context: unknown): OtelSpan | undefined;
    };
    context: {
        active(): unknown;
        with<T>(context: unknown, fn: () => T): T;
    };
    propagation: {
        extract(context: unknown, carrier: unknown, getter?: unknown): unknown;
        inject?(context: unknown, carrier: unknown, setter?: unknown): void;
    };
    SpanKind: {
        SERVER: number;
        CLIENT?: number;
        CONSUMER?: number;
    };
    SpanStatusCode: {
        ERROR: number;
    };
}
interface OtelSpan {
    spanContext(): {
        traceId: string;
        spanId: string;
        traceFlags: number;
    };
    setAttribute(key: string, value: string | number | boolean): unknown;
    setStatus(status: {
        code: number;
        message?: string;
    }): unknown;
    recordException(exception: unknown): void;
    updateName(name: string): unknown;
    end(): void;
    isRecording(): boolean;
}
type PiiKind = "email" | "phone" | "card" | "iban" | "ip";
interface Pricing {
    input: number;
    output: number;
    cachedInput?: number;
    cacheWrite?: number;
}
interface Provider {
    readonly name: string;
    generate(request: ProviderRequest): Promise<ProviderResponse>;
    stream?(request: ProviderRequest): AsyncIterable<StreamPart>;
    embed?(request: {
        model: string;
        input: string[];
        signal?: AbortSignal;
    }): Promise<{
        embeddings: number[][];
        usage: ProviderUsage;
    }>;
    transcribe?(request: TranscribeRequest): Promise<{
        text: string;
        usage: ProviderUsage;
        durationSeconds?: number;
    }>;
    speak?(request: SpeakRequest): Promise<{
        body: ReadableStream<Uint8Array>;
        mediaType: string;
        usage: ProviderUsage;
    }>;
}
class ProviderError extends InferloError {
    readonly retryable: boolean;
    constructor(provider: string, status: number, body: string);
}
interface ProviderRequest {
    model: string;
    messages: Message[];
    temperature?: number;
    maxTokens?: number;
    json?: boolean;
    jsonSchema?: Record<string, unknown>;
    tools?: ToolSpec[];
    promptCache?: boolean;
    signal?: AbortSignal;
}
interface ProviderResponse {
    text: string;
    usage: ProviderUsage;
    toolCalls?: ToolCall[];
}
interface ProviderUsage {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
}
class Schema<Out, In = Out> {
    readonly def: Def;
    readonly _output: Out;
    readonly _input: In;
    constructor(def: Def);
    protected with(changes: Partial<Def>): this;
    optional(): Schema<Out | undefined, In | undefined>;
    nullable(): Schema<Out | null, In | null>;
    default(value: Exclude<Out, undefined> | (() => Exclude<Out, undefined>)): Schema<Exclude<Out, undefined>, In | undefined>;
    min(n: number): this;
    max(n: number): this;
    regex(pattern: RegExp): this;
    describe(description: string): this;
    example(value: Out): this;
    unique(): this;
    index(): this;
    parse(input: unknown, options?: ParseOptions): Out;
    safeParse(input: unknown, options?: ParseOptions): ParseResult<Out>;
    toJSONSchema(): JSONSchema;
}
interface SpeakOptions {
    model?: string;
    text: string;
    voice?: string;
    format?: SpeechFormat;
    instructions?: string;
    speed?: number;
    for?: string;
    signal?: AbortSignal;
}
interface SpeakRequest {
    model: string;
    text: string;
    voice: string;
    format: SpeechFormat;
    instructions?: string;
    speed?: number;
    signal?: AbortSignal;
}
type SpeechFormat = "mp3" | "wav" | "opus" | "aac" | "flac" | "pcm";
interface SpeechResult {
    readonly body: ReadableStream<Uint8Array>;
    readonly mediaType: string;
    readonly usage: Usage;
    blob(): Promise<Blob>;
    toResponse(init?: ResponseInit): Response;
}
interface StandardSchema<Output = unknown> {
    readonly "~standard": {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
        readonly types?: {
            readonly input: unknown;
            readonly output: Output;
        } | undefined;
        readonly jsonSchema?: {
            readonly input: (options: {
                readonly target: string;
            }) => Record<string, unknown>;
        };
    };
}
interface Step {
    text: string;
    toolCalls: ToolCallResult[];
    usage: ProviderUsage;
}
type StreamEvent = {
    type: "text";
    text: string;
} | {
    type: "tool-call";
    id: string;
    name: string;
    input: unknown;
} | ({
    type: "tool-result";
} & ToolCallResult);
type StreamOptions = Omit<GenerateOptions<undefined>, "output" | "cache">;
interface StreamResponseInit extends ResponseInit {
    format?: "sse" | "ai-sdk";
    toolOutputs?: boolean;
}
interface StreamResult {
    [Symbol.asyncIterator](): AsyncIterator<string>;
    events(): AsyncIterable<StreamEvent>;
    text(): Promise<string>;
    steps(): Promise<Step[]>;
    toResponse(init?: StreamResponseInit): Response;
    usage(): Promise<Usage>;
}
const t: {
    string: () => Schema<string, string>;
    text: () => Schema<string, string>;
    email: () => Schema<string, string>;
    url: () => Schema<string, string>;
    uuid: () => Schema<string, string>;
    number: () => Schema<number, number>;
    int: () => Schema<number, number>;
    boolean: () => Schema<boolean, boolean>;
    date: () => Schema<Date, string | Date>;
    enum: <const V extends readonly [
        string,
        ...string[]
    ]>(values: V) => Schema<V[number], V[number]>;
    literal: <const V extends string | number | boolean>(value: V) => Schema<V, V>;
    json: <T = unknown>() => Schema<T, T>;
    array: <I extends AnySchema>(item: I) => ArraySchema<I>;
    object: <S extends Shape>(shape: S) => ObjectSchema<S>;
    ref: <const Table extends string>(table: Table, options?: {
        onDelete?: "restrict" | "cascade" | "set null";
    }) => RefSchema<Table, string, string>;
    any: () => Schema<unknown, unknown>;
    file: (options?: FileOptions) => Schema<File, File>;
    vector: (dimensions: number) => Schema<number[], number[]>;
};
function toAISdkModel(ai: AI, options?: AISdkModelOptions): InferloAISdkModel;
function toAISdkTools(tools: readonly (ToolDef | RouteDef)[], options?: {
    ai?: AI;
}): Record<string, AISdkTool>;
function toJSONSchema(schema: AnySchema): JSONSchema;
function tool<I extends ObjectSchema<Shape> | StandardSchema>(name: string, options: FunctionToolOptions<I>): ToolBuilder<I>;
class ToolBuilder<I extends ObjectSchema<Shape> | StandardSchema> {
    readonly name: string;
    readonly options: FunctionToolOptions<I>;
    constructor(name: string, options: FunctionToolOptions<I>);
    handle(handler: (ctx: ToolContext<InferOutput<I>>) => unknown): ToolDef<InferOutput<I>>;
}
interface ToolCall {
    id: string;
    name: string;
    input: unknown;
}
interface ToolCallResult {
    id: string;
    name: string;
    input: unknown;
    status: number;
    output: unknown;
    isError: boolean;
}
interface ToolContext<Input> {
    input: Input;
    signal?: AbortSignal;
    decision?: ToolDecision;
    run?: AgentToolRun;
}
interface ToolDecision {
    approve: boolean;
    note?: string;
}
interface ToolDef<Input = any> {
    readonly kind: "inferlo.tool";
    readonly name: string;
    readonly description: string;
    readonly input: ObjectSchema<Shape> | StandardSchema;
    readonly handler: (ctx: ToolContext<Input>) => unknown;
}
interface ToolSpec {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}
interface TracingConfig {
    api: OtelApi;
    tracerName?: string;
}
interface TranscribeOptions {
    model?: string;
    audio: Blob | ArrayBuffer | Uint8Array;
    mediaType?: string;
    language?: string;
    prompt?: string;
    for?: string;
    signal?: AbortSignal;
}
interface TranscribeRequest {
    model: string;
    audio: Blob;
    filename: string;
    language?: string;
    prompt?: string;
    signal?: AbortSignal;
}
interface TranscribeResult {
    text: string;
    usage: Usage;
    durationSeconds?: number;
}
const uiChatBody: import("../schema.ts").ObjectSchema<{
    messages: import("../schema.ts").ArraySchema<import("../schema.ts").ObjectSchema<{
        role: import("../schema.ts").Schema<"system" | "user" | "assistant", "system" | "user" | "assistant">;
        parts: import("../schema.ts").ArraySchema<import("../schema.ts").ObjectSchema<{
            type: import("../schema.ts").Schema<string, string>;
            text: import("../schema.ts").Schema<string | undefined, string | undefined>;
        }>>;
    }>>;
}>;
type UIChatMessage = Infer<typeof uiMessage>;
interface Usage {
    requested: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    for?: string;
    kind: "generate" | "stream" | "embed" | "transcribe" | "speak";
    durationMs: number;
    prompt?: string;
    cached?: boolean;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
}
class ValidationError extends InferloError {
    readonly issues: Issue[];
    constructor(issues: Issue[], where?: string);
}
function vertexAI(options: {
    project: string;
    location?: string;
    token: AccessToken;
    nativeStructuredOutput?: boolean;
    fetch?: FetchLike;
}): Provider;
```

## @browserlessapi/inferlo/astro

6 exports.

```ts
interface AstroContextLike {
    request: Request;
    readonly clientAddress?: string;
    locals: object;
}
type AstroHandler = (context: AstroContextLike) => Promise<Response>;
interface AstroHandlerOptions {
    prefix?: string;
}
type AstroMiddleware = (context: {
    locals: object;
}, next: () => Promise<Response>) => Promise<Response>;
function inferloAI(ai: AI): AstroMiddleware;
function toAstroHandler(app: Pick<InferloApp<any>, "fetch">, options?: AstroHandlerOptions): AstroHandler;
```

## @browserlessapi/inferlo/authjs

6 exports.

```ts
interface AuthJsConfigLike {
    providers: unknown[];
    basePath?: string;
    [option: string]: unknown;
}
type AuthJsHandler = (request: Request, config: any) => Promise<Response>;
function authJsSession(Auth: AuthJsHandler, config: AuthJsConfigLike, options?: AuthJsSessionOptions): AuthJsSession;
interface AuthJsSession extends AuthConfig {
    middleware: Middleware;
    basePath: string;
}
interface AuthJsSessionData {
    user?: {
        id?: string;
        email?: string | null;
        name?: string | null;
        image?: string | null;
        [field: string]: unknown;
    };
    expires: string;
    [field: string]: unknown;
}
interface AuthJsSessionOptions {
    user?: (session: AuthJsSessionData, ctx: {
        db: AppDb;
        req: Request;
    }) => AppUser | null | undefined | Promise<AppUser | null | undefined>;
    trustedOrigins?: string[];
    roles?: (user: AppUser) => string[];
    tenant?: (user: AppUser) => string | null | undefined;
}
```

## @browserlessapi/inferlo/azure

6 exports.

```ts
interface AzureCookie {
    name: string;
    value: string;
    domain?: string;
    path?: string;
    expires?: Date | number;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: "Strict" | "Lax" | "None";
    maxAge?: number;
}
interface AzureHandlerOptions {
    prefix?: string;
}
type AzureHttpHandler = (request: AzureHttpRequest, context?: unknown) => Promise<AzureHttpResponseInit>;
interface AzureHttpRequest {
    readonly method: string;
    readonly url: string;
    readonly headers: {
        get(name: string): string | null;
        entries?(): IterableIterator<[
            string,
            string
        ]>;
    } & Iterable<[
        string,
        string
    ]>;
    arrayBuffer(): Promise<ArrayBuffer>;
}
interface AzureHttpResponseInit {
    status: number;
    headers: Record<string, string>;
    cookies: AzureCookie[];
    body?: ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
}
function toAzureHandler(app: Pick<App<any>, "fetch">, options?: AzureHandlerOptions): AzureHttpHandler;
```

## @browserlessapi/inferlo/better-auth

6 exports.

```ts
interface BetterAuthLike {
    handler(request: Request): Promise<Response>;
    api: {
        getSession(context: {
            headers: Headers;
        }): Promise<{
            user: BetterAuthUser;
            session: BetterAuthSessionData;
        } | null | undefined>;
    };
    options: {
        basePath?: string;
        baseURL?: unknown;
        trustedOrigins?: unknown;
        advanced?: unknown;
    };
}
function betterAuthSession(auth: BetterAuthLike, options?: BetterAuthSessionOptions): BetterAuthSession;
interface BetterAuthSession extends AuthConfig {
    middleware: Middleware;
    basePath: string;
}
interface BetterAuthSessionData {
    id: string;
    userId: string;
    expiresAt: Date;
    activeOrganizationId?: string | null;
    [field: string]: unknown;
}
interface BetterAuthSessionOptions {
    user?: (data: {
        user: BetterAuthUser;
        session: BetterAuthSessionData;
    }, ctx: {
        db: AppDb;
        req: Request;
    }) => AppUser | null | undefined | Promise<AppUser | null | undefined>;
    trustedOrigins?: string[];
    roles?: (user: AppUser) => string[];
    tenant?: (user: AppUser) => string | null | undefined;
}
interface BetterAuthUser {
    id: string;
    email: string;
    name: string;
    emailVerified?: boolean;
    image?: string | null;
    role?: string | null;
    [field: string]: unknown;
}
```

## @browserlessapi/inferlo/bullmq

5 exports.

```ts
const BULLMQ_KEEP_FINISHED_MS: number;
interface BullMQJob {
    id?: string;
    name: string;
    data: any;
    timestamp: number;
    delay?: number;
    processedOn?: number;
    finishedOn?: number;
    failedReason?: string;
    attemptsStarted?: number;
    getState(): Promise<string>;
    updateData(data: any): Promise<unknown>;
    extendLock(token: string, duration: number): Promise<unknown>;
    moveToCompleted(returnValue: any, token: string, fetchNext?: boolean): Promise<unknown>;
    moveToFailed(error: Error, token: string, fetchNext?: boolean): Promise<unknown>;
    moveToDelayed(timestamp: number, token?: string): Promise<unknown>;
    promote?(): Promise<unknown>;
}
function bullmqJobStore(queue: BullMQQueue, worker: BullMQWorker): JobStore;
interface BullMQQueue {
    readonly name: string;
    add(name: string, data: any, options?: any): Promise<unknown>;
    getJob(id: string): Promise<BullMQJob | undefined | null>;
    getDelayed?(start?: number, end?: number): Promise<(BullMQJob | undefined)[]>;
}
interface BullMQWorker {
    readonly name: string;
    opts: {
        autorun?: boolean;
        lockDuration?: number;
        [key: string]: unknown;
    };
    getNextJob(token: string, options?: {
        block?: boolean;
    }): Promise<BullMQJob | undefined>;
    startStalledCheckTimer(): Promise<void>;
}
```

## @browserlessapi/inferlo/elysia

1 exports.

```ts
function inferloAI(ai: AI): (app: Elysia) => Elysia<"", {
    decorator: {
        ai: AI;
    };
    store: {};
    derive: {};
    resolve: {};
}, {
    typebox: {};
    error: {};
}, {
    schema: {};
    standaloneSchema: {};
    macro: {};
    macroFn: {};
    parser: {};
    response: {};
}, {}, {
    derive: {};
    resolve: {};
    schema: {};
    standaloneSchema: {};
    response: {};
}, {
    derive: {};
    resolve: {};
    schema: {};
    standaloneSchema: {};
    response: {};
}>;
```

## @browserlessapi/inferlo/express

4 exports.

```ts
interface ExpressRequestLike {
    ai?: AI;
}
function inferloAI(ai: AI): InferloAIMiddleware;
type InferloAIMiddleware = (req: ExpressRequestLike, res: unknown, next: (error?: unknown) => void) => void;
function sendResponse(res: NodeResponse, response: Response): Promise<void>;
```

## @browserlessapi/inferlo/fastify

3 exports.

```ts
const inferloPlugin: InferloPlugin;
type InferloPlugin = FastifyPluginAsync<InferloPluginOptions>;
interface InferloPluginOptions {
    ai?: AI;
    app?: {
        fetch(req: Request, ...rest: unknown[]): Promise<Response>;
        ai?: AI;
    };
    prefix?: string;
    fallthrough?: boolean;
}
```

## @browserlessapi/inferlo/graphql

7 exports.

```ts
function graphqlContext(app: App<any>, request: Request | NodeRequestLike): GraphQLContext;
interface GraphQLContext {
    readonly inferlo: {
        run(route: RouteDef, input: unknown): Promise<{
            status: number;
            output: unknown;
            text: string;
        }>;
    };
}
const GraphQLJSON: GraphQLScalarType<unknown, unknown>;
interface GraphQLRelation {
    model: AnyModel;
    field: string;
    route: RouteDef;
    from: string;
    to?: string;
    arg?: string;
    many?: boolean;
}
function graphqlRoute(options: GraphQLRouteOptions): RouteDef;
interface GraphQLRouteOptions {
    query: Record<string, RouteDef>;
    mutation?: Record<string, RouteDef>;
    path?: string;
    auth?: Auth;
    rateLimit?: RateLimit;
    introspection?: boolean;
    maxFields?: number;
    relations?: GraphQLRelation[];
}
function graphqlSchema(options: Pick<GraphQLRouteOptions, "query" | "mutation" | "relations">): GraphQLSchema;
```

## @browserlessapi/inferlo/h3

6 exports.

```ts
interface H3EventLike {
    req?: {
        url: string;
        method: string;
        headers: HeadersInit;
        body?: ReadableStream<Uint8Array> | null;
        signal?: AbortSignal;
        ip?: string;
    };
    url?: URL;
    node?: {
        req: unknown;
        res: {
            on(event: "close", listener: () => void): unknown;
            writableFinished?: boolean;
        };
    };
    path?: string;
    context: H3EventContext | Record<string, unknown>;
}
type H3Handler = ((event: H3EventLike) => Promise<Response>) & {
    readonly __is_handler__: true;
};
interface H3HandlerOptions {
    prefix?: string;
}
function inferloAI(ai: AI): NitroPlugin;
type NitroPlugin = (nitroApp: {
    hooks: {
        hook(name: "request", fn: (event: H3EventLike) => void): unknown;
    };
}) => void;
function toH3Handler(app: Pick<App<any>, "fetch">, options?: H3HandlerOptions): H3Handler;
```

## @browserlessapi/inferlo/hapi

3 exports.

```ts
const inferloPlugin: InferloPlugin;
type InferloPlugin = Plugin<InferloPluginOptions>;
interface InferloPluginOptions {
    ai?: AI;
    app?: {
        fetch(req: Request, ...rest: unknown[]): Promise<Response>;
        ai?: AI;
    };
}
```

## @browserlessapi/inferlo/hono

4 exports.

```ts
interface HonoContextLike {
    set(key: "ai", value: AI): void;
}
function inferloAI(ai: AI): InferloAIMiddleware;
type InferloAIMiddleware = (c: HonoContextLike, next: () => Promise<void>) => Promise<void>;
type InferloVariables = {
    ai: AI;
};
```

## @browserlessapi/inferlo/ioredis

4 exports.

```ts
function ioredisClient(redis: IoredisLike): RedisClient;
interface IoredisLike {
    call(command: string, ...args: string[]): Promise<unknown>;
}
function ioredisSubscriber(connection: IoredisSubscriberLike): RedisSubscriber;
interface IoredisSubscriberLike {
    subscribe(...channels: string[]): Promise<unknown>;
    unsubscribe(...channels: string[]): Promise<unknown>;
    on(event: "message", listener: (channel: string, message: string) => void): unknown;
}
```

## @browserlessapi/inferlo/kafka

7 exports.

```ts
interface KafkaAdmin {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    createTopics(options: {
        topics: {
            topic: string;
            numPartitions?: number;
        }[];
    }): Promise<boolean>;
}
interface KafkaClient {
    producer(config?: object): KafkaProducer;
    consumer(config: object): KafkaConsumer;
    admin(config?: object): KafkaAdmin;
}
interface KafkaConsumer {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    subscribe(subscription: {
        topics: string[];
    }): Promise<void>;
    run(config: {
        eachMessage: (payload: {
            topic: string;
            partition: number;
            message: KafkaMessage;
        }) => Promise<void>;
    }): Promise<void>;
}
function kafkaEventTransport(kafka: KafkaClient, options: KafkaEventTransportOptions): EventTransport & {
    close(): Promise<void>;
};
interface KafkaEventTransportOptions {
    service: string;
    topicPrefix?: string;
    partitions?: number;
    fromBeginning?: boolean;
    staleAfterMs?: number;
    batch?: number;
}
interface KafkaMessage {
    value: Uint8Array | string | null;
    offset: string;
}
interface KafkaProducer {
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    send(record: {
        topic: string;
        messages: {
            key: string;
            value: string;
            headers?: Record<string, string>;
        }[];
    }): Promise<unknown>;
}
```

## @browserlessapi/inferlo/koa

5 exports.

```ts
function inferloAI(ai: AI): KoaMiddleware;
interface KoaContextLike {
    ai?: AI;
    req: NodeRequest & {
        readableEnded?: boolean;
    };
    res: NodeResponse;
    method: string;
    respond?: boolean;
    request: object;
}
type KoaMiddleware = (ctx: KoaContextLike, next: () => Promise<unknown>) => Promise<void>;
function sendResponse(ctx: Pick<KoaContextLike, "res" | "method" | "respond">, response: Response): Promise<void>;
function toKoaMiddleware(app: Pick<App<any>, "fetch">, options?: NodeHandlerOptions): KoaMiddleware;
```

## @browserlessapi/inferlo/lambda

12 exports.

```ts
interface AwsLambdaGlobal {
    streamifyResponse(handler: LambdaStreamingHandler): LambdaStreamingHandler;
    HttpResponseStream: {
        from(stream: LambdaResponseStream, metadata: {
            statusCode: number;
            headers: Record<string, string>;
            cookies?: string[];
        }): LambdaResponseStream;
    };
}
type LambdaHandler = (event: LambdaHttpEvent, context?: unknown) => Promise<LambdaResult>;
interface LambdaHandlerOptions {
    prefix?: string;
    streaming?: boolean;
    awslambda?: AwsLambdaGlobal;
}
type LambdaHttpEvent = LambdaHttpEventV2 | LambdaHttpEventV1;
interface LambdaHttpEventV1 {
    version?: "1.0";
    httpMethod: string;
    path: string;
    headers?: Record<string, string | undefined> | null;
    multiValueHeaders?: Record<string, string[] | undefined> | null;
    queryStringParameters?: Record<string, string | undefined> | null;
    multiValueQueryStringParameters?: Record<string, string[] | undefined> | null;
    body?: string | null;
    isBase64Encoded?: boolean;
    requestContext?: {
        domainName?: string;
        identity?: {
            sourceIp?: string;
        };
    };
}
interface LambdaHttpEventV2 {
    version: "2.0";
    rawPath: string;
    rawQueryString?: string;
    headers?: Record<string, string | undefined>;
    cookies?: string[];
    body?: string | null;
    isBase64Encoded?: boolean;
    requestContext: {
        domainName?: string;
        http: {
            method: string;
            sourceIp?: string;
        };
    };
}
interface LambdaResponseStream {
    write(chunk: Uint8Array): boolean;
    end(): void;
    once?(event: "drain" | "error" | "close", listener: (...args: unknown[]) => void): unknown;
}
type LambdaResult = LambdaResultV2 | LambdaResultV1;
interface LambdaResultV1 {
    statusCode: number;
    headers: Record<string, string>;
    multiValueHeaders: Record<string, string[]>;
    body: string;
    isBase64Encoded: boolean;
}
interface LambdaResultV2 {
    statusCode: number;
    headers: Record<string, string>;
    cookies?: string[];
    body: string;
    isBase64Encoded: boolean;
}
type LambdaStreamingHandler = (event: LambdaHttpEvent, responseStream: LambdaResponseStream, context?: unknown) => Promise<void>;
function toLambdaHandler(app: Pick<App<any>, "fetch">, options?: LambdaHandlerOptions & {
    streaming?: false;
}): LambdaHandler;
function toLambdaHandler(app: Pick<App<any>, "fetch">, options: LambdaHandlerOptions & {
    streaming: true;
}): LambdaStreamingHandler;
```

## @browserlessapi/inferlo/langchain

5 exports.

```ts
class InferloChatModel extends BaseChatModel<InferloChatModelCallOptions, AIMessageChunk> {
    readonly ai: AI;
    readonly options: LangChainModelOptions;
    constructor(ai: AI, options?: LangChainModelOptions);
    static lc_name(): string;
    _llmType(): string;
    bindTools(tools: (BindToolsInput | ToolDef)[], kwargs?: Partial<InferloChatModelCallOptions>): any;
    _generate(messages: BaseMessage[], options: this["ParsedCallOptions"]): Promise<ChatResult>;
    _streamResponseChunks(messages: BaseMessage[], options: this["ParsedCallOptions"], runManager?: {
        handleLLMNewToken(token: string): Promise<unknown>;
    }): AsyncGenerator<ChatGenerationChunk>;
}
interface InferloChatModelCallOptions extends BaseChatModelCallOptions {
    tools?: BindToolsInput[];
}
interface LangChainModelOptions {
    model?: string;
    for?: string;
    temperature?: number;
    maxTokens?: number;
}
function toLangChainModel(ai: AI, options?: LangChainModelOptions): InferloChatModel;
function toLangChainTools(tools: readonly (ToolDef | RouteDef)[], options?: {
    ai?: AI;
}): DynamicStructuredTool[];
```

## @browserlessapi/inferlo/llamaindex

7 exports.

```ts
class InferloEmbedding extends BaseEmbedding {
    readonly ai: AI;
    readonly options: LlamaIndexEmbeddingOptions;
    constructor(ai: AI, options?: LlamaIndexEmbeddingOptions);
    getTextEmbedding(text: string): Promise<number[]>;
}
class InferloLLM extends ToolCallLLM {
    readonly ai: AI;
    readonly options: LlamaIndexLLMOptions;
    supportToolCall: boolean;
    constructor(ai: AI, options?: LlamaIndexLLMOptions);
    get metadata(): LLMMetadata;
    chat(params: LLMChatParamsStreaming<object, ToolCallLLMMessageOptions>): Promise<AsyncIterable<ChatResponseChunk<ToolCallLLMMessageOptions>>>;
    chat(params: LLMChatParamsNonStreaming<object, ToolCallLLMMessageOptions>): Promise<ChatResponse<ToolCallLLMMessageOptions>>;
    complete(params: LLMCompletionParamsStreaming): Promise<AsyncIterable<CompletionResponse>>;
    complete(params: LLMCompletionParamsNonStreaming): Promise<CompletionResponse>;
}
interface LlamaIndexEmbeddingOptions {
    model?: string;
    for?: string;
    batchSize?: number;
}
interface LlamaIndexLLMOptions {
    model?: string;
    for?: string;
    temperature?: number;
    maxTokens?: number;
    contextWindow?: number;
}
function toLlamaIndexEmbedding(ai: AI, options?: LlamaIndexEmbeddingOptions): InferloEmbedding;
function toLlamaIndexLLM(ai: AI, options?: LlamaIndexLLMOptions): InferloLLM;
function toLlamaIndexTools(tools: readonly (ToolDef | RouteDef)[], options?: {
    ai?: AI;
}): BaseToolWithCall[];
```

## @browserlessapi/inferlo/mastra

10 exports.

```ts
class InferloMastraModel extends InferloAISdkModel {
    constructor(ai: AI, options?: MastraModelOptions);
}
type MastraCallOptions = AISdkCallOptions;
type MastraCallWarning = AISdkCallWarning;
type MastraContent = AISdkContent;
type MastraGenerateResult = AISdkGenerateResult;
type MastraModelOptions = AISdkModelOptions;
/** @deprecated */
function mastraPromptToMessages(prompt: readonly Record<string, any>[]): Message[];
type MastraStreamPart = AISdkStreamPart;
function toMastraModel(ai: AI, options?: MastraModelOptions): InferloMastraModel;
function toMastraTools(tools: readonly (ToolDef | RouteDef)[], options?: {
    ai?: AI;
}): Record<string, ReturnType<typeof createTool>>;
```

## @browserlessapi/inferlo/mysql

13 exports.

```ts
/** @deprecated */
function columnDefinition(field: string, schema: AnySchema, forAlter?: boolean): string;
/** @deprecated */
function columnType(schema: AnySchema): string;
/** @deprecated */
function constraintName(name: string): string;
/** @deprecated */
function createTableSql(model: AnyModel): string;
/** @deprecated */
function defaultSql(schema: AnySchema): string | undefined;
/** @deprecated */
function foreignKeySql(table: string, field: string, schema: AnySchema): string;
/** @deprecated */
function modelIndexes(model: AnyModel): [
    string,
    string
][];
function mysql(options?: MysqlOptions): Adapter;
interface MysqlConnection extends MysqlQueryable {
    beginTransaction(): Promise<void>;
    commit(): Promise<void>;
    rollback(): Promise<void>;
    release(): void;
}
interface MysqlOptions {
    url?: string;
    pool?: MysqlPool;
    max?: number;
    debug?: boolean;
}
interface MysqlPool extends MysqlQueryable {
    getConnection(): Promise<MysqlConnection>;
    end(): Promise<void>;
}
interface MysqlQueryable {
    query(sql: string, values?: unknown[]): Promise<[
        unknown,
        unknown
    ]>;
}
/** @deprecated */
function sortByReferences(models: AnyModel[]): AnyModel[];
```

## @browserlessapi/inferlo/nats

4 exports.

```ts
const NATS_SUBJECT_PREFIX: unknown;
type NatsConnection = Parameters<typeof jetstream>[0];
function natsEventTransport(connection: NatsConnection, options: NatsEventTransportOptions): EventTransport;
interface NatsEventTransportOptions {
    service: string;
    stream?: string;
    maxAgeMs?: number;
    staleAfterMs?: number;
    batch?: number;
}
```

## @browserlessapi/inferlo/nestjs

4 exports.

```ts
const INFERLO_AI: unknown;
class InferloModule {
    static forRoot(options: InferloModuleOptions): DynamicModule;
    static forRootAsync(options: InferloModuleAsyncOptions): DynamicModule;
}
interface InferloModuleAsyncOptions {
    imports?: DynamicModule["imports"];
    inject?: unknown[];
    useFactory: (...args: any[]) => AI | Promise<AI>;
    global?: boolean;
}
interface InferloModuleOptions {
    ai: AI;
    global?: boolean;
}
```

## @browserlessapi/inferlo/nextjs

4 exports.

```ts
interface NextHandlers {
    GET: NextRouteHandler;
    POST: NextRouteHandler;
    PUT: NextRouteHandler;
    PATCH: NextRouteHandler;
    DELETE: NextRouteHandler;
    HEAD: NextRouteHandler;
    OPTIONS: NextRouteHandler;
}
interface NextHandlersOptions {
    prefix?: string;
}
type NextRouteHandler = (request: Request, context?: unknown) => Promise<Response>;
function toNextHandlers(app: Pick<App<any>, "fetch">, options?: NextHandlersOptions): NextHandlers;
```

## @browserlessapi/inferlo/openai-agents

5 exports.

```ts
/** @deprecated */
function agentInputToMessages(input: ModelRequest["input"], systemInstructions?: string): Message[];
class InferloAgentsModel implements Model {
    readonly ai: AI;
    readonly options: OpenAIAgentsModelOptions;
    constructor(ai: AI, options?: OpenAIAgentsModelOptions);
    getResponse(request: ModelRequest): Promise<ModelResponse>;
    getStreamedResponse(request: ModelRequest): AsyncIterable<StreamEvent>;
}
interface OpenAIAgentsModelOptions {
    model?: string;
    for?: string;
}
function toOpenAIAgentsModel(ai: AI, options?: OpenAIAgentsModelOptions): InferloAgentsModel;
function toOpenAIAgentsTools(tools: readonly (ToolDef | RouteDef)[], options?: {
    ai?: AI;
}): FunctionTool[];
```

## @browserlessapi/inferlo/passport

3 exports.

```ts
interface PassportRequestLike {
    user?: unknown;
    session?: {
        passport?: {
            user?: unknown;
        };
    } | null;
}
function passportSession<PassportUser = any>(options?: PassportSessionOptions<PassportUser>): AuthConfig;
interface PassportSessionOptions<PassportUser = any> {
    user?: (user: PassportUser, ctx: {
        db: AppDb;
        req: Request;
        nodeRequest: PassportRequestLike;
    }) => AppUser | null | undefined | Promise<AppUser | null | undefined>;
    trustedOrigins?: string[];
    roles?: (user: AppUser) => string[];
    tenant?: (user: AppUser) => string | null | undefined;
}
```

## @browserlessapi/inferlo/pino

2 exports.

```ts
interface PinoLike {
    info(object: object, message?: string): void;
    error(object: object, message?: string): void;
}
function pinoLogger(logger: PinoLike): Logger;
```

## @browserlessapi/inferlo/postgres

11 exports.

```ts
/** @deprecated */
function columnDefinition(model: AnyModel, field: string, schema: AnySchema, forAlter?: boolean): string;
/** @deprecated */
function columnType(schema: AnySchema): string;
/** @deprecated */
function createTableSql(model: AnyModel): string[];
/** @deprecated */
function defaultSql(schema: AnySchema): string | undefined;
/** @deprecated */
function modelIndexes(model: AnyModel): [
    name: string,
    sql: string
][];
/** @deprecated */
function needsVectorExtension(statements: readonly string[]): boolean;
function postgres(options?: PostgresOptions): Adapter;
interface PostgresOptions {
    url?: string;
    pool?: PoolLike;
    max?: number;
    debug?: boolean;
}
/** @deprecated */
function sortByReferences(models: AnyModel[]): AnyModel[];
/** @deprecated */
const SYSTEM_COLUMNS: [
    column: string,
    definition: string
][];
/** @deprecated */
const VECTOR_EXTENSION: unknown;
```

## @browserlessapi/inferlo/postgres-js

5 exports.

```ts
interface PostgresJsClient<S = PostgresJsQueryable> {
    readonly sql: S;
    query(text: string, params?: unknown[]): Promise<{
        rows: Record<string, unknown>[];
        rowCount: number | null;
    }>;
}
function postgresJsPool<S extends PostgresJsSql>(sql: S): PostgresJsPool<S>;
interface PostgresJsPool<S = PostgresJsSql> extends PostgresJsClient<S> {
    connect(): Promise<PostgresJsClient & {
        release(): void;
    }>;
    end(): Promise<void>;
}
interface PostgresJsQueryable {
    unsafe(query: string, parameters?: any[]): PromiseLike<unknown[] & {
        count?: number | null;
    }>;
}
interface PostgresJsSql extends PostgresJsQueryable {
    reserve(): Promise<PostgresJsQueryable & {
        release(): void;
    }>;
}
```

## @browserlessapi/inferlo/rabbitmq

6 exports.

```ts
interface AmqpChannel {
    assertExchange(exchange: string, type: string, options?: object): Promise<unknown>;
    assertQueue(queue: string, options?: object): Promise<unknown>;
    bindQueue(queue: string, exchange: string, pattern: string): Promise<unknown>;
    get(queue: string, options?: {
        noAck?: boolean;
    }): Promise<AmqpMessage | false>;
    ack(message: AmqpMessage): void;
    nack(message: AmqpMessage, allUpTo?: boolean, requeue?: boolean): void;
    close(): Promise<void>;
    on(event: string, listener: (...args: any[]) => void): unknown;
}
interface AmqpConfirmChannel extends AmqpChannel {
    publish(exchange: string, routingKey: string, content: Uint8Array, options: object, callback: (error: unknown) => void): boolean;
}
interface AmqpConnection {
    createChannel(): Promise<AmqpChannel>;
    createConfirmChannel(): Promise<AmqpConfirmChannel>;
}
interface AmqpMessage {
    content: Uint8Array;
    fields: {
        routingKey: string;
        deliveryTag?: number;
    };
    properties: {
        messageId?: string;
        [key: string]: unknown;
    };
}
function rabbitmqEventTransport(connection: AmqpConnection, options: RabbitmqEventTransportOptions): EventTransport;
interface RabbitmqEventTransportOptions {
    service: string;
    exchange?: string;
    queueType?: "quorum" | "classic";
    staleAfterMs?: number;
    batch?: number;
}
```

## @browserlessapi/inferlo/react-router

5 exports.

```ts
interface ReactRouterArgsLike {
    request: Request;
}
type ReactRouterHandler = (args: ReactRouterArgsLike) => Promise<Response>;
interface ReactRouterHandlers {
    loader: ReactRouterHandler;
    action: ReactRouterHandler;
}
interface ReactRouterHandlersOptions {
    prefix?: string;
}
function toReactRouterHandlers(app: Pick<App<any>, "fetch">, options?: ReactRouterHandlersOptions): ReactRouterHandlers;
```

## @browserlessapi/inferlo/sentry

2 exports.

```ts
interface SentryLike {
    captureException(exception: unknown, captureContext?: any): unknown;
}
function sentryOnError(sentry: SentryLike): OnError;
```

## @browserlessapi/inferlo/sqlite

10 exports.

```ts
/** @deprecated */
function columnDefinition(field: string, schema: AnySchema, forAlter?: boolean): string;
/** @deprecated */
function createTableSql(model: AnyModel): string;
/** @deprecated */
function kindOf(schema: AnySchema): Kind;
/** @deprecated */
function likeToGlob(pattern: string): string;
/** @deprecated */
function literal(kind: Kind, value: unknown): string;
/** @deprecated */
function modelIndexes(model: AnyModel): [
    string,
    string
][];
/** @deprecated */
function sortByReferences(models: AnyModel[]): AnyModel[];
/** @deprecated */
const SQL_TYPE: Record<Kind, string>;
function sqlite(options?: SqliteOptions): Adapter;
interface SqliteOptions {
    path?: string;
    busyTimeoutMs?: number;
    debug?: boolean;
}
```

## @browserlessapi/inferlo/sveltekit

7 exports.

```ts
function inferloAI(ai: AI): SvelteKitHandle;
interface SvelteKitEventLike {
    request: Request;
    getClientAddress?: () => string;
    locals: object;
}
type SvelteKitHandle = (input: {
    event: {
        locals: object;
    };
    resolve: (event: any, opts?: any) => Response | Promise<Response>;
}) => Response | Promise<Response>;
interface SvelteKitHandlers {
    GET: SvelteKitRequestHandler;
    POST: SvelteKitRequestHandler;
    PUT: SvelteKitRequestHandler;
    PATCH: SvelteKitRequestHandler;
    DELETE: SvelteKitRequestHandler;
    HEAD: SvelteKitRequestHandler;
    OPTIONS: SvelteKitRequestHandler;
    fallback: SvelteKitRequestHandler;
}
interface SvelteKitHandlersOptions {
    prefix?: string;
}
type SvelteKitRequestHandler = (event: SvelteKitEventLike) => Promise<Response>;
function toSvelteKitHandlers(app: Pick<InferloApp<any>, "fetch">, options?: SvelteKitHandlersOptions): SvelteKitHandlers;
```

## @browserlessapi/inferlo/tanstack-start

5 exports.

```ts
interface TanStackHandlerContextLike {
    request: Request;
}
interface TanStackHandlers {
    GET: TanStackRouteHandler;
    POST: TanStackRouteHandler;
    PUT: TanStackRouteHandler;
    PATCH: TanStackRouteHandler;
    DELETE: TanStackRouteHandler;
    HEAD: TanStackRouteHandler;
    OPTIONS: TanStackRouteHandler;
}
interface TanStackHandlersOptions {
    prefix?: string;
}
type TanStackRouteHandler = (ctx: TanStackHandlerContextLike) => Promise<Response>;
function toTanStackHandlers(app: Pick<App<any>, "fetch">, options?: TanStackHandlersOptions): TanStackHandlers;
```

## @browserlessapi/inferlo/testing

4 exports.

```ts
function memory(): Adapter;
function mockProvider(options: {
    name?: string;
    respond: (request: ProviderRequest) => MockReply | Promise<MockReply>;
    transcribe?: (request: TranscribeRequest) => string | Promise<string>;
    speak?: (request: SpeakRequest) => Uint8Array | string | Promise<Uint8Array | string>;
}): Provider & {
    calls: ProviderRequest[];
};
function readEvents(response: Response): Promise<{
    event: string;
    data: unknown;
}[]>;
function readJson<T = any>(response: Response, expectedStatus?: number): Promise<T>;
```

## @browserlessapi/inferlo/trpc

4 exports.

```ts
function inferloAI(ai: AI): MiddlewareFunction<any, any, any, {
    ai: AI;
}, any>;
type TrpcToolProcedure = string | {
    description: string;
    input: ObjectSchema<Shape>;
};
function trpcTools(router: object, options: TrpcToolsOptions): ToolDef[];
interface TrpcToolsOptions {
    caller: object;
    procedures: Record<string, TrpcToolProcedure>;
}
```

## @browserlessapi/inferlo/tsed

3 exports.

```ts
function inferloAI(ai: AI): InferloAIProvider;
abstract class InferloAI {
}
interface InferloAI extends AI {
}
interface InferloAIProvider {
    token: typeof InferloAI;
    use: AI;
}
```

## @browserlessapi/inferlo/winston

2 exports.

```ts
interface WinstonLike {
    info(message: string, meta?: object): unknown;
    error(message: string, meta?: object): unknown;
}
function winstonLogger(logger: WinstonLike): Logger;
```
