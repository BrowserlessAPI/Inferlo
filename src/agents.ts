/**
 * Durable agents: a model that calls tools in a loop, run as a background job whose every model step and tool result
 * is stored as it happens, so a run that stops (a restart, a crash, a provider outage) continues from its last stored
 * step without calling the model or a finished tool again.
 *
 *   export const researcher = agent("researcher", {
 *     model: "smart",
 *     system: "Answer support questions. Look things up before you answer.",
 *     tools: [searchDocs, getOrder],
 *     input: t.object({ question: t.string() }),
 *   });
 *
 *   createApp({ agents: [researcher] })                         // or import * as agents from "./agents.ts"
 *   const run = await ctx.agents.start(researcher, { question })  // queued, returns { id, status: "pending", ... }
 *   await app.agents.get(run.id)                                 // status, steps, usage and output
 *
 * Agents are plain values like jobs and routes. They run where jobs run (app.jobs.start(), inferlo worker,
 * app.jobs.runDue() in tests), with the job queue's retries and stores.
 */
import { callModel, type AI } from "./ai/index.ts";
import type { Message, ToolCall } from "./ai/providers.ts";
import { functionToolSpec, isTool, runFunctionTool, type ToolDecision, type ToolDef } from "./ai/tool.ts";
import { InferloError } from "./errors.ts";
import { event } from "./events.ts";
import { AGENT_JOB_PREFIX, failWithoutRetry, isFinalError, JOB_WAITS, type EnqueueOptions, type JobContext, type JobDef, type JobRecord, type Jobs, type JobStatus, type JobStore } from "./jobs.ts";
import { t, ValidationError, type AnySchema, type InferInput } from "./schema.ts";

export interface AgentOptions<I extends AnySchema> {
  /** Schema of the run's input, checked when a run starts. The model gets it as the first user message (JSON, or the string itself). */
  input: I;
  /** Alias ("smart") or "provider:model". Default: the AI's default model. */
  model?: string;
  /** The system message: the agent's job and rules. */
  system?: string;
  /** Tools the model may call: function tools made with tool(name, { description, input }).handle(fn). */
  tools?: readonly ToolDef[];
  /**
   * Tools (from tools) that only run after a person approves the call: the run stops as "waiting" with the call
   * stored, and app.agents.resume(id, { approve, note }) continues it.
   */
  approval?: readonly ToolDef[];
  /** Most model calls in one run, tool rounds plus the final answer (default 10, at most 100). More fails the run with IL5010. */
  maxSteps?: number;
  /** Extra attempts after a failure (a provider outage, a tool that throws), each continuing from the last stored step. Default 3. */
  retries?: number;
  /** One line shown in describe. */
  summary?: string;
}

/** An agent made with agent(name, options). */
export interface AgentDef<Input = any> {
  readonly kind: "inferlo.agent";
  readonly name: string;
  readonly options: AgentOptions<AnySchema>;
  /** Type only: what start accepts. */
  readonly $input?: Input;
}

/**
 * The run a durable agent's tool works for (ToolContext.run): what a job gets (db scoped to the run's tenant, jobs,
 * events, cache, storage, mail, sockets, audit, ai, attempt and tenantId), with id the run's id, agent its agent's name
 * and for who it runs for. Jobs and events queued from a tool keep the run's tenant.
 *
 *   tool("openTicket", { description, input }).handle(async ({ input, run }) => {
 *     if (!run) throw new Error("openTicket is a tool of the support agent");
 *     return run.db.tickets.insert({ ...input, requestedBy: run.for });
 *   })
 */
export interface AgentToolRun extends Omit<JobContext<unknown>, "input"> {
  /** The agent's name. */
  agent: string;
  /** Who the run is for (start's for option). */
  for?: string;
}

/** What start accepts for an agent. */
export type AgentInput<A> = A extends AgentDef<infer I> ? I : never;

export interface StartOptions extends EnqueueOptions {
  /** Who the run is for (user or tenant id): the usage of its model calls is recorded for it, and budgets apply. */
  for?: string;
}

/** One tool call of an agent step, with what the tool returned. */
export interface AgentToolCall {
  id: string;
  name: string;
  input: unknown;
  /** 200, 404 (unknown tool), 422 (invalid arguments) or the status of the httpError the tool threw. */
  status: number;
  /** What the tool returned, exactly what the model saw. */
  output: unknown;
  isError: boolean;
}

/** One model call of a run and the tools it called. */
export interface AgentStep {
  text: string;
  /** The tool calls that finished (all of them, except in the step a run is working on). */
  toolCalls: AgentToolCall[];
  usage: AgentUsage;
}

export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  /** USD, when pricing is configured for the model. Otherwise 0. */
  cost: number;
}

/**
 * Published when an agent run ends: "done" with its output, or "failed" after its last attempt failed (with the
 * error). Subscribe jobs with on(agentFinished, notifyUser) in createApp({ jobs }); the job's input is the payload
 * (input: agentFinished.payload). The event id is the run id, so the subscribed jobs are queued once per run, in the
 * run's tenant.
 */
export const agentFinished = event("agent.finished", {
  payload: t.object({
    id: t.string(),
    agent: t.string(),
    status: t.enum(["done", "failed"]),
    output: t.string().nullable(),
    error: t.string().optional(),
    for: t.string().optional(),
    usage: t.object({ inputTokens: t.int(), outputTokens: t.int(), cost: t.number() }),
  }),
  summary: "An agent run finished (done or failed)",
});

/** The payload of agent.finished: { id, agent, status, output, error, for, usage }. */
export type AgentFinished = NonNullable<(typeof agentFinished)["$payload"]>;

/**
 * "pending": queued or waiting for a retry, "running", "waiting" (for a person to approve a tool call, see approval),
 * "done" (output is set) or "failed" (error says why).
 */
export type AgentRunStatus = JobStatus;

export interface AgentRun {
  /** The run's id (also its job id). */
  id: string;
  /** The agent's name. */
  agent: string;
  status: AgentRunStatus;
  /** The input as stored (JSON). */
  input: unknown;
  /** Who the run is for (start's for option). */
  for?: string;
  /** Every model call so far, in order. */
  steps: AgentStep[];
  /** Totals over every step. */
  usage: AgentUsage;
  /** The model's final answer once the run is done, otherwise null. */
  output: string | null;
  /** The tool call waiting for approval, while status is "waiting". */
  approval?: AgentApproval;
  /** Message of the last failure (a run that failed, or one waiting for a retry). */
  error?: string;
  /** Attempts started so far. */
  attempts: number;
  /** The tenant the run works for (multi-tenancy). */
  tenantId?: string;
  createdAt: Date;
  updatedAt: Date;
}

/** A tool call that waits for a person's decision. */
export interface AgentApproval {
  /** The tool call's id. */
  toolCallId: string;
  /** The tool's name. */
  name: string;
  /** The arguments the model chose, as the tool would get them. */
  input: unknown;
  /** Why the run waits, when the tool called pause(reason). Absent for tools in the agent's approval option. */
  reason?: string;
}

/** app.agents.resume(id, decision). */
export interface ResumeOptions {
  /** true runs the tool call; false sends the model a refusal instead (status 403), with the note. */
  approve: boolean;
  /** Why, for the model (up to 2000 characters): "Refunds over 100 EUR need a manager." */
  note?: string;
}

/**
 * ctx.agents in route handlers and app.agents: start, read and resume runs. In a request with a tenant, ctx.agents
 * only sees that tenant's runs (get returns null, resume raises IL5049 and waiting leaves the others out).
 */
export interface Agents {
  /** Validate the input and queue a run. Returns the run, status "pending". */
  start<A extends AgentDef>(agent: A, input: AgentInput<A>, options?: StartOptions): Promise<AgentRun>;
  /** A run by id, or null. */
  get(id: string): Promise<AgentRun | null>;
  /**
   * Decide on the tool call a waiting run stopped for: approve runs it, otherwise the model gets the refusal. The run
   * is queued to continue (status "pending") and returned. IL5048 for an invalid decision, IL5049 for an unknown run, IL5050 for a run that is not waiting.
   */
  resume(id: string, decision: ResumeOptions): Promise<AgentRun>;
  /** Runs waiting for approval, longest waiting first (at most limit, default 100). */
  waiting(options?: { limit?: number }): Promise<AgentRun[]>;
}

/** app.agents: ctx.agents for the whole app, and the registered agents. */
export interface AppAgents extends Agents {
  /** The registered agents. */
  readonly list: readonly AgentDef[];
}

const AGENT_NAME = /^[a-z][a-z0-9-]{0,62}$/;
const MAX_STEPS = 100;
const MAX_RETRIES = 25;

const PAUSE = Symbol.for("inferlo.agent.pause");

/**
 * Stop the durable agent run whose tool calls this until a person decides: the run ends as "waiting" with the reason
 * stored (run.approval.reason), and app.agents.resume(id, { approve, note }) continues it. The tool then runs again with
 * the same input and the decision in ctx.decision, so it decides what happens on approval and on refusal:
 *
 *   tool("transfer", { description, input }).handle(({ input, decision }) => {
 *     if (input.amount > 1000 && !decision) pause("Transfers over 1000 need a second person.");
 *     if (decision && !decision.approve) return { transferred: false, reason: decision.note };
 *     return moveMoney(input);
 *   })
 *
 * Only in tools of an agent(...): elsewhere (ai.generate, framework integrations) it raises IL5051. Work the tool did
 * before pause() is done again on its next run, so pause before changing anything.
 */
export function pause(reason: string): never {
  if (typeof reason !== "string" || !reason.trim() || reason.length > 2000) {
    throw new InferloError("IL5052", "pause(reason) needs a reason of 1 to 2000 characters.", {
      fix: 'Say what the person must decide: pause("Transfers over 1000 EUR need a second person.").',
    });
  }
  const error = new InferloError("IL5051", "pause() was called in a tool that is not running in a durable agent. pause() works only in tools of a durable agent (agent(name, { tools })).", {
    fix: "Use the tool in an agent(name, { tools: [...] }) started with ctx.agents.start(), or check the condition in the route before calling ai.generate.",
  });
  Object.defineProperty(error, PAUSE, { value: reason });
  throw error;
}

function pausedReason(error: unknown): string | undefined {
  return error instanceof Error ? (error as unknown as Record<symbol, string | undefined>)[PAUSE] : undefined;
}

/** Define a durable agent: agent("researcher", { model, system, tools, input: t.object({ ... }) }). */
export function agent<I extends AnySchema>(name: string, options: AgentOptions<I>): AgentDef<InferInput<I>> {
  const o = options as AgentOptions<AnySchema> | undefined;
  const problems: string[] = [];
  if (typeof name !== "string" || !AGENT_NAME.test(name)) problems.push("the name must be lowercase letters, digits and dashes, starting with a letter");
  if (!o || typeof o !== "object") problems.push("options must be an object with an input schema");
  else {
    if (!o.input || typeof (o.input as AnySchema).safeParse !== "function") problems.push("input must be a schema such as t.object({ ... })");
    if (o.model !== undefined && (typeof o.model !== "string" || !o.model)) problems.push('model must be an alias ("smart") or "provider:model"');
    if (o.system !== undefined && typeof o.system !== "string") problems.push("system must be a string");
    if (o.tools !== undefined) {
      if (!Array.isArray(o.tools)) problems.push("tools must be an array of tool() values");
      else {
        const names = new Set<string>();
        for (const entry of o.tools as unknown[]) {
          if (!isTool(entry)) {
            problems.push("tools must be function tools made with tool(name, { description, input }).handle(fn); routes need a signed-in user, which a background run does not have");
            break;
          }
          if (names.has(entry.name)) problems.push(`two tools are named "${entry.name}"`);
          names.add(entry.name);
        }
      }
    }
    if (o.approval !== undefined) {
      if (!Array.isArray(o.approval) || !o.approval.every((entry) => isTool(entry) && Array.isArray(o.tools) && o.tools.includes(entry))) {
        problems.push("approval must be an array of tools that are also in tools");
      }
    }
    if (o.maxSteps !== undefined && (!Number.isInteger(o.maxSteps) || o.maxSteps < 1 || o.maxSteps > MAX_STEPS)) problems.push(`maxSteps must be a whole number from 1 to ${MAX_STEPS}`);
    if (o.retries !== undefined && (!Number.isInteger(o.retries) || o.retries < 0 || o.retries > MAX_RETRIES)) problems.push(`retries must be a whole number from 0 to ${MAX_RETRIES}`);
    if (o.summary !== undefined && typeof o.summary !== "string") problems.push("summary must be a string");
  }
  if (problems.length) {
    throw new InferloError("IL5045", `Invalid agent "${String(name)}": ${problems.join(", ")}.`, {
      fix: 'Use agent("researcher", { model: "smart", system: "...", tools: [searchDocs], maxSteps: 10, input: t.object({ question: t.string() }) }).',
    });
  }
  return { kind: "inferlo.agent", name, options: o as AgentOptions<AnySchema> };
}

export function isAgent(value: unknown): value is AgentDef {
  return typeof value === "object" && value !== null && (value as AgentDef).kind === "inferlo.agent";
}

/** Anything that contains agents: an agent, an array, or a module (import * as agents from "./agents.ts"). */
export type AgentSource = AgentDef | readonly AgentSource[] | { readonly [name: string]: unknown };

/** The agents in createApp({ agents }). Two agents with one name raise IL5046. */
export function collectAgents(sources: readonly AgentSource[] | undefined): AgentDef[] {
  const out: AgentDef[] = [];
  const seen = new Set<unknown>();
  const visit = (source: unknown) => {
    if (!source || typeof source !== "object" || seen.has(source)) return;
    seen.add(source);
    if (isAgent(source)) out.push(source);
    else if (Array.isArray(source)) source.forEach(visit);
    else for (const value of Object.values(source)) if (isAgent(value) || Array.isArray(value)) visit(value);
  };
  visit(sources);
  const names = new Set<string>();
  for (const a of out) {
    if (names.has(a.name)) throw new InferloError("IL5046", `Two agents are named "${a.name}".`, { fix: "Give each agent a unique name." });
    names.add(a.name);
  }
  return out;
}

/** What is stored for a run after every model step and tool result. */
interface AgentState {
  steps: StoredStep[];
  output?: string;
  /** The call the run waits for a decision on. */
  waiting?: AgentApproval;
  /** Decisions on approval calls and paused calls, by tool call id. paused: the decision was on the tool's own pause(). */
  decisions?: Record<string, ResumeOptions & { paused?: boolean }>;
}

interface StoredStep {
  text: string;
  /** The tool calls the model asked for. */
  calls: ToolCall[];
  /** Results of the calls that finished, in the order of calls, with the text the model gets. */
  results: (AgentToolCall & { text: string })[];
  usage: AgentUsage;
}

/** A store that keeps agent steps: the memory, Postgres, MySQL, Redis and BullMQ job stores. */
type StateStore = JobStore & Required<Pick<JobStore, "getState" | "setState" | "waiting">>;

/** Raise IL5047 when agents are registered but the job store cannot keep their steps. */
export function checkAgentStore(agents: readonly AgentDef[], store: JobStore, queue: string): asserts store is StateStore {
  if (!agents.length || (typeof store.getState === "function" && typeof store.setState === "function" && typeof store.waiting === "function")) return;
  throw new InferloError("IL5047", `Agents need a job store that keeps their steps, but the "${queue}" job store does not.`, {
    fix: 'Use createApp({ jobQueue: { store: "database" } }) on Postgres or MySQL, { store: "redis" } with createApp({ redis }), bullmqJobStore(queue, worker), or the default memory store in development and tests.',
  });
}

/** The job that runs an agent: named "agent.<name>", which no job() can be named, so it never clashes with the app's jobs. */
export function agentJob(def: AgentDef, store: StateStore): JobDef {
  const o = def.options;
  const maxSteps = o.maxSteps ?? 10;
  const maxAttempts = 1 + (o.retries ?? 3);
  const tools = new Map((o.tools ?? []).map((tool) => [tool.name, tool]));
  const specs = tools.size ? [...tools.values()].map(functionToolSpec) : undefined;
  const needsApproval = new Set((o.approval ?? []).map((tool) => tool.name));
  const firstMessage = (input: unknown): string => (typeof input === "string" ? input : JSON.stringify(input));

  const messagesOf = (input: unknown, state: AgentState): Message[] => {
    const messages: Message[] = [];
    if (o.system) messages.push({ role: "system", content: o.system });
    messages.push({ role: "user", content: firstMessage(input) });
    for (const step of state.steps) {
      messages.push({ role: "assistant", content: step.text, ...(step.calls.length ? { toolCalls: step.calls } : {}) });
      for (const r of step.results) messages.push({ role: "tool", toolCallId: r.id, content: r.text, ...(r.isError ? { isError: true } : {}) });
    }
    return messages;
  };

  const runCall = async (call: ToolCall, decision: (ResumeOptions & { paused?: boolean }) | undefined, run: AgentToolRun): Promise<AgentToolCall & { text: string }> => {
    const base = { id: call.id, name: call.name, input: call.input };
    // A refused approval call never runs; a refused pause() goes back to the tool, which decides what the model gets.
    if (decision && !decision.approve && !decision.paused) {
      const output = { error: "not_approved", message: "A person did not approve this tool call.", ...(decision.note ? { note: decision.note } : {}) };
      return { ...base, status: 403, output, isError: true, text: JSON.stringify(output) };
    }
    const tool = tools.get(call.name);
    if (!tool) {
      const text = `Unknown tool "${call.name}". Available tools: ${[...tools.keys()].join(", ") || "none"}.`;
      return { ...base, status: 404, output: text, isError: true, text };
    }
    if (typeof call.input !== "object" || call.input === null || Array.isArray(call.input)) {
      const text = "Tool arguments must be a JSON object.";
      return { ...base, status: 422, output: text, isError: true, text };
    }
    const told: ToolDecision | undefined = decision ? { approve: decision.approve, ...(decision.note ? { note: decision.note } : {}) } : undefined;
    const result = await runFunctionTool(tool, call.input, undefined, told, run);
    return { ...base, status: result.status, output: result.output, isError: result.status >= 400, text: result.text };
  };

  return {
    kind: "inferlo.job",
    name: AGENT_JOB_PREFIX + def.name,
    options: { input: t.object({ input: o.input, for: t.string().min(1).max(200).optional() }), retries: maxAttempts - 1, summary: o.summary },
    handler: async (ctx) => {
      const { input, for: forId } = ctx.input as { input: unknown; for?: string };
      const { input: _jobInput, ...jobContext } = ctx;
      const run: AgentToolRun = { ...jobContext, agent: def.name, ...(forId !== undefined ? { for: forId } : {}) };
      const state = ((await store.getState(ctx.id)) as AgentState | null) ?? { steps: [] };
      const save = () => store.setState(ctx.id, state);
      // agent.finished, published with the run id as the event id: a run that is retried after publishing it (its
      // worker stopped before the run was marked done) queues the subscribed jobs only once.
      const finished = (status: "done" | "failed", output: string | null, error?: string) =>
        ctx.events.publish(
          agentFinished,
          { id: ctx.id, agent: def.name, status, output, ...(error !== undefined ? { error } : {}), ...(forId ? { for: forId } : {}), usage: usageOf(state) },
          { id: ctx.id },
        );
      try {
        return await steps();
      } catch (error) {
        if (ctx.attempt >= maxAttempts || isFinalError(error)) {
          // The run fails for good. A failure to publish must not hide why the run failed, so it is not thrown.
          await finished("failed", null, error instanceof Error ? error.message : String(error)).catch(() => {});
        }
        throw error;
      }

      async function steps(): Promise<typeof JOB_WAITS | undefined> {
        while (true) {
          const last = state.steps.at(-1);
          // Tool calls of the last step that have no stored result yet: run them, storing each result as it comes.
          if (last && last.results.length < last.calls.length) {
            for (const call of last.calls.slice(last.results.length)) {
              const decision = state.decisions?.[call.id];
              if (needsApproval.has(call.name) && !decision) {
                // Stop until a person decides (app.agents.resume); the job ends as "waiting" and is not claimed again.
                state.waiting = { toolCallId: call.id, name: call.name, input: call.input };
                await save();
                return JOB_WAITS;
              }
              let result: AgentToolCall & { text: string };
              try {
                result = await runCall(call, decision, run);
              } catch (error) {
                const reason = pausedReason(error);
                if (reason === undefined) throw error;
                // The tool called pause(reason): stop until a person decides, then run the tool again with the decision.
                state.waiting = { toolCallId: call.id, name: call.name, input: call.input, reason };
                await save();
                return JOB_WAITS;
              }
              last.results.push(result);
              await save();
            }
            continue;
          }
          if (last && !last.calls.length) {
            state.output = last.text;
            await save();
            await finished("done", state.output);
            return;
          }
          const response = await callModel(ctx.ai as AI, { model: o.model, messages: messagesOf(input, state), tools: specs, ...(forId ? { for: forId } : {}) });
          const calls = specs ? response.toolCalls : [];
          state.steps.push({ text: response.text, calls, results: [], usage: { inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens, cost: response.usage.cost } });
          await save();
          if (calls.length && state.steps.length >= maxSteps) {
            throw failWithoutRetry(
              new InferloError("IL5010", `Agent "${def.name}" was still calling tools after ${maxSteps} steps.`, {
                status: 502,
                expose: false,
                fix: "Raise the agent's maxSteps, give it fewer and more specific tools, or say in its system message when to stop.",
              }),
            );
          }
        }
      }
    },
  };
}

/** Totals of a run's stored steps. */
function usageOf(state: AgentState): AgentUsage {
  return state.steps.reduce((sum, s) => ({ inputTokens: sum.inputTokens + s.usage.inputTokens, outputTokens: sum.outputTokens + s.usage.outputTokens, cost: sum.cost + s.usage.cost }), { inputTokens: 0, outputTokens: 0, cost: 0 });
}

function runOf(record: JobRecord, state: AgentState | null): AgentRun {
  const waiting = record.status === "waiting" ? state?.waiting : undefined;
  const stored = (record.input ?? {}) as { input?: unknown; for?: string };
  const steps: AgentStep[] = (state?.steps ?? []).map((s) => ({ text: s.text, toolCalls: s.results.map(({ text: _text, ...call }) => call), usage: s.usage }));
  const usage = steps.reduce((sum, s) => ({ inputTokens: sum.inputTokens + s.usage.inputTokens, outputTokens: sum.outputTokens + s.usage.outputTokens, cost: sum.cost + s.usage.cost }), { inputTokens: 0, outputTokens: 0, cost: 0 });
  const run: AgentRun = {
    id: record.id,
    agent: record.name.slice(AGENT_JOB_PREFIX.length),
    status: record.status,
    input: stored.input ?? null,
    steps,
    usage,
    output: record.status === "done" ? (state?.output ?? null) : null,
    attempts: record.attempts,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  if (stored.for) run.for = stored.for;
  if (waiting) run.approval = { ...waiting };
  if (record.lastError && record.status !== "done") run.error = record.lastError;
  if (record.tenantId) run.tenantId = record.tenantId;
  return run;
}

/** app.agents, and ctx.agents for a request (start through the request's ctx.jobs, so runs keep its tenant). Internal. */
export function createAgents(list: readonly AgentDef[], jobDefs: ReadonlyMap<string, JobDef>, jobs: Jobs, store: JobStore): AppAgents & { forJobs(jobs: Jobs, tenantId: string | null): Agents } {
  const states = store as StateStore;
  const read = async (id: string, tenantId: string | null): Promise<{ record: JobRecord; state: AgentState | null } | null> => {
    const record = typeof id === "string" ? await store.get(id) : null;
    if (!record || !record.name.startsWith(AGENT_JOB_PREFIX) || !list.length) return null;
    if (tenantId !== null && record.tenantId !== tenantId) return null;
    return { record, state: ((await states.getState(id)) as AgentState | null) ?? null };
  };
  const registered = (a: AgentDef): JobDef => {
    const found = isAgent(a) && list.includes(a) ? jobDefs.get(a.name) : undefined;
    if (!found) {
      const name = isAgent(a) ? `"${a.name}"` : "This value";
      throw new InferloError("IL5046", `${name} is not a registered agent.`, { fix: "Pass an agent defined with agent(name, { ... }) and add it (or its module) to createApp({ agents: [...] })." });
    }
    return found;
  };
  const startWith = (queue: Jobs): Agents["start"] => async (a, input, options = {}) => {
    const job = registered(a);
    // Checked here too, so the error names the agent and its own fields.
    const parsed = a.options.input.safeParse(input);
    if (!parsed.ok) throw new ValidationError(parsed.issues, `input for agent "${a.name}"`);
    const { for: forId, ...enqueue } = options;
    const record = await queue.enqueue(job, { input, ...(forId === undefined ? {} : { for: forId }) } as never, enqueue);
    return runOf(record, null);
  };
  const scoped = (queue: Jobs, tenantId: string | null): Agents => ({
    start: startWith(queue),
    async get(id) {
      const found = await read(id, tenantId);
      return found ? runOf(found.record, found.state) : null;
    },
    async resume(id, decision) {
      const d = decision as Partial<ResumeOptions> | undefined;
      if (!d || typeof d !== "object" || typeof d.approve !== "boolean" || (d.note !== undefined && (typeof d.note !== "string" || d.note.length > 2000))) {
        throw new InferloError("IL5048", "app.agents.resume(id, decision) needs { approve: true } or { approve: false, note }, with a note of at most 2000 characters.", {
          status: 400,
          fix: 'Call app.agents.resume(run.id, { approve: true }) to run the tool call, or { approve: false, note: "Refunds over 100 EUR need a manager." } to refuse it.',
        });
      }
      const found = await read(id, tenantId);
      if (!found) throw new InferloError("IL5049", `No agent run has the id "${String(id).slice(0, 100)}".`, { status: 404, fix: "Pass the id of a run that ctx.agents.start() or app.agents.start() returned." });
      const { record, state } = found;
      if (record.status !== "waiting" || !state?.waiting) {
        throw new InferloError("IL5050", `Agent run ${record.id} is ${record.status}, not waiting for approval.`, {
          status: 409,
          fix: 'Resume only runs with status "waiting" (app.agents.waiting() lists them); a run is resumed once per tool call that needs approval.',
        });
      }
      const call = state.waiting;
      state.decisions = { ...state.decisions, [call.toolCallId]: { approve: d.approve, ...(d.note ? { note: d.note } : {}), ...(call.reason !== undefined ? { paused: true } : {}) } };
      delete state.waiting;
      await states.setState(record.id, state);
      // Queued to continue now: the next worker poll (or runDue) picks it up, on any instance.
      await store.update(record.id, { status: "pending", runAt: new Date() });
      return runOf({ ...record, status: "pending", runAt: new Date(), updatedAt: new Date() }, state);
    },
    async waiting(options = {}) {
      const limit = options.limit ?? 100;
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
        throw new InferloError("IL5048", "app.agents.waiting({ limit }) takes a whole number from 1 to 1000.", { status: 400, fix: "Leave limit out (100) or pass limit: 50." });
      }
      const names = list.map((a) => AGENT_JOB_PREFIX + a.name);
      if (!names.length) return [];
      const records = await states.waiting({ names, limit, ...(tenantId === null ? {} : { tenantId }) });
      return Promise.all(records.map(async (record) => runOf(record, ((await states.getState(record.id)) as AgentState | null) ?? null)));
    },
  });
  return { list, ...scoped(jobs, null), forJobs: scoped };
}
