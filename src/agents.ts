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
import { functionToolSpec, isTool, runFunctionTool, type ToolDef } from "./ai/tool.ts";
import { InferloError } from "./errors.ts";
import { AGENT_JOB_PREFIX, failWithoutRetry, type EnqueueOptions, type JobDef, type JobRecord, type Jobs, type JobStatus, type JobStore } from "./jobs.ts";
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

/** "pending": queued or waiting for a retry, "running", "done" (output is set) or "failed" (error says why). */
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
  /** Message of the last failure (a run that failed, or one waiting for a retry). */
  error?: string;
  /** Attempts started so far. */
  attempts: number;
  /** The tenant the run works for (multi-tenancy). */
  tenantId?: string;
  createdAt: Date;
  updatedAt: Date;
}

/** ctx.agents in route handlers: start runs. */
export interface Agents {
  /** Validate the input and queue a run. Returns the run, status "pending". */
  start<A extends AgentDef>(agent: A, input: AgentInput<A>, options?: StartOptions): Promise<AgentRun>;
}

/** app.agents: start and inspect runs. */
export interface AppAgents extends Agents {
  /** The registered agents. */
  readonly list: readonly AgentDef[];
  /** A run by id, or null. */
  get(id: string): Promise<AgentRun | null>;
}

const AGENT_NAME = /^[a-z][a-z0-9-]{0,62}$/;
const MAX_STEPS = 100;
const MAX_RETRIES = 25;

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
}

interface StoredStep {
  text: string;
  /** The tool calls the model asked for. */
  calls: ToolCall[];
  /** Results of the calls that finished, in the order of calls, with the text the model gets. */
  results: (AgentToolCall & { text: string })[];
  usage: AgentUsage;
}

/** A store that keeps agent steps: the memory and Postgres job stores. */
type StateStore = JobStore & Required<Pick<JobStore, "getState" | "setState">>;

/** Raise IL5047 when agents are registered but the job store cannot keep their steps. */
export function checkAgentStore(agents: readonly AgentDef[], store: JobStore, queue: string): asserts store is StateStore {
  if (!agents.length || (typeof store.getState === "function" && typeof store.setState === "function")) return;
  throw new InferloError("IL5047", `Agents need a job store that keeps their steps, but the "${queue}" job store does not.`, {
    fix: 'Use createApp({ jobQueue: { store: "database" } }) on Postgres, or the default memory store in development and tests.',
  });
}

/** The job that runs an agent: named "agent.<name>", which no job() can be named, so it never clashes with the app's jobs. */
export function agentJob(def: AgentDef, store: StateStore): JobDef {
  const o = def.options;
  const maxSteps = o.maxSteps ?? 10;
  const tools = new Map((o.tools ?? []).map((tool) => [tool.name, tool]));
  const specs = tools.size ? [...tools.values()].map(functionToolSpec) : undefined;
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

  const runCall = async (call: ToolCall): Promise<AgentToolCall & { text: string }> => {
    const base = { id: call.id, name: call.name, input: call.input };
    const tool = tools.get(call.name);
    if (!tool) {
      const text = `Unknown tool "${call.name}". Available tools: ${[...tools.keys()].join(", ") || "none"}.`;
      return { ...base, status: 404, output: text, isError: true, text };
    }
    if (typeof call.input !== "object" || call.input === null || Array.isArray(call.input)) {
      const text = "Tool arguments must be a JSON object.";
      return { ...base, status: 422, output: text, isError: true, text };
    }
    const result = await runFunctionTool(tool, call.input, undefined);
    return { ...base, status: result.status, output: result.output, isError: result.status >= 400, text: result.text };
  };

  return {
    kind: "inferlo.job",
    name: AGENT_JOB_PREFIX + def.name,
    options: { input: t.object({ input: o.input, for: t.string().min(1).max(200).optional() }), retries: o.retries ?? 3, summary: o.summary },
    handler: async (ctx) => {
      const { input, for: forId } = ctx.input as { input: unknown; for?: string };
      const state = ((await store.getState(ctx.id)) as AgentState | null) ?? { steps: [] };
      const save = () => store.setState(ctx.id, state);
      while (true) {
        const last = state.steps.at(-1);
        // Tool calls of the last step that have no stored result yet: run them, storing each result as it comes.
        if (last && last.results.length < last.calls.length) {
          for (const call of last.calls.slice(last.results.length)) {
            last.results.push(await runCall(call));
            await save();
          }
          continue;
        }
        if (last && !last.calls.length) {
          state.output = last.text;
          await save();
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
    },
  };
}

function runOf(record: JobRecord, state: AgentState | null): AgentRun {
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
  if (record.lastError && record.status !== "done") run.error = record.lastError;
  if (record.tenantId) run.tenantId = record.tenantId;
  return run;
}

/** app.agents, and ctx.agents for a request (start through the request's ctx.jobs, so runs keep its tenant). Internal. */
export function createAgents(list: readonly AgentDef[], jobDefs: ReadonlyMap<string, JobDef>, jobs: Jobs, store: JobStore): AppAgents & { forJobs(jobs: Jobs): Agents } {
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
  return {
    list,
    start: startWith(jobs),
    forJobs: (queue) => ({ start: startWith(queue) }),
    async get(id) {
      const record = await store.get(id);
      if (!record || !record.name.startsWith(AGENT_JOB_PREFIX)) return null;
      return runOf(record, ((await store.getState?.(id)) as AgentState | null | undefined) ?? null);
    },
  };
}
