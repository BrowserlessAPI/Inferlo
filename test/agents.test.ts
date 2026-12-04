import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { createClient } from "redis";
import { agent, agentFinished, createApp, httpError, InferloError, isAgent, job, mockProvider, model, on, pause, route, t, tool, type AgentFinished, type AgentInput, type AgentToolRun, type JobStore } from "../src/index.ts";
import { postgres } from "../src/db/postgres.ts";
import type { Adapter } from "../src/index.ts";
import { MYSQL_URL, mysqlAdapter } from "./mysql-adapter.ts";
import { AGENT_JOB_PREFIX, databaseJobStore, memoryJobStore } from "../src/jobs.ts";
import { readJson } from "../src/testing.ts";
import type { RedisClient } from "../src/redis.ts";
import { bullmqJobStore, type BullMQJob, type BullMQQueue, type BullMQWorker } from "../src/bullmq.ts";

const PG_URL = process.env.INFERLO_TEST_DATABASE_URL;
const REDIS_URL = process.env.INFERLO_TEST_REDIS_URL;
const quiet = { info: () => {}, error: () => {} };

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <T extends true>() => void 0 as unknown as T;

/** Counts how often each tool ran, across app instances. */
const ran = { lookup: 0, save: 0 };
let saveFailures = 0;

const lookup = tool("lookup", { description: "Find an order", input: t.object({ orderId: t.string() }) }).handle(({ input }) => {
  ran.lookup++;
  if (input.orderId === "missing") throw httpError(404, "No such order");
  return { orderId: input.orderId, status: "shipped" };
});
const save = tool("save", { description: "Save a note", input: t.object({ note: t.string() }) }).handle(({ input }) => {
  ran.save++;
  if (saveFailures > 0) {
    saveFailures--;
    throw new Error("note store unavailable");
  }
  return { saved: input.note };
});

const support = agent("support", {
  model: "smart",
  system: "Answer order questions.",
  tools: [lookup, save],
  input: t.object({ question: t.string(), orderId: t.string() }),
  summary: "Answers order questions",
});

/**
 * A model that looks the order up, saves a note, then answers with what the tools returned. It decides from the
 * conversation alone, like a real model, so a resumed run gets the same answers.
 */
const scripted = () =>
  mockProvider({
    respond: (r) => {
      const assistant = r.messages.filter((m) => m.role === "assistant").length;
      const first = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { orderId: string };
      if (assistant === 0) return { text: "Looking it up.", toolCalls: [{ name: "lookup", input: { orderId: first.orderId } }] };
      if (assistant === 1) return { toolCalls: [{ name: "save", input: { note: "asked about order" } }] };
      const tools = r.messages.filter((m) => m.role === "tool").map((m) => m.content);
      return `Done: ${tools.join(" | ")}`;
    },
  });

const appWith = (provider: ReturnType<typeof mockProvider>, options: { store?: JobStore } = {}) =>
  createApp({
    ai: { providers: { mock: provider }, models: { smart: "mock:big" }, pricing: { "mock:big": { input: 1, output: 2 } } },
    agents: [support],
    jobQueue: options.store ? { store: options.store } : undefined,
    logger: quiet,
    routes: [
      route.post("/ask", { auth: "public", body: t.object({ question: t.string(), orderId: t.string() }) }).handle(async ({ body, agents, status }) => {
        const run = await agents.start(support, body, { for: "user-1" });
        status(202);
        return { id: run.id, status: run.status };
      }),
    ],
  });

describe("agent(): definitions", () => {
  test("an agent is a plain value with typed input", () => {
    assert.ok(isAgent(support));
    assert.equal(support.name, "support");
    assertType<Equal<AgentInput<typeof support>, { question: string; orderId: string }>>();
  });

  test("invalid definitions raise IL5045 naming the problem", () => {
    const invalid = (fn: () => unknown, pattern: RegExp) => assert.throws(fn, (e: unknown) => e instanceof InferloError && e.code === "IL5045" && pattern.test(e.message));
    invalid(() => agent("Support Bot", { input: t.object({}) }), /lowercase/);
    invalid(() => agent("a", {} as never), /input must be a schema/);
    invalid(() => agent("a", { input: t.object({}), maxSteps: 0 }), /maxSteps/);
    invalid(() => agent("a", { input: t.object({}), retries: 26 }), /retries/);
    const aRoute = route.get("/x", { auth: "public" }).handle(() => ({}));
    invalid(() => agent("a", { input: t.object({}), tools: [aRoute as never] }), /function tools/);
    invalid(() => agent("a", { input: t.object({}), tools: [lookup, lookup] }), /two tools are named "lookup"/);
  });

  test("two agents with one name, and starting an agent that is not registered, raise IL5046", async () => {
    const other = agent("support", { input: t.object({}) });
    assert.throws(() => createApp({ agents: [support, other] }), (e: unknown) => e instanceof InferloError && e.code === "IL5046");
    const app = createApp({ agents: [support], logger: quiet });
    await assert.rejects(app.agents.start(other as never, {} as never), (e: unknown) => e instanceof InferloError && e.code === "IL5046" && /not a registered agent/.test(e.message));
  });

  test("a job store that cannot keep steps raises IL5047 when agents are registered", () => {
    const base = memoryJobStore();
    const store: JobStore = { add: base.add, claim: base.claim, update: base.update, get: base.get, queue: "custom" };
    assert.throws(() => createApp({ agents: [support], jobQueue: { store: { ...store, getState: base.getState, setState: base.setState } } }), (e: unknown) => e instanceof InferloError && e.code === "IL5047");
    assert.throws(() => createApp({ agents: [support], jobQueue: { store } }), (e: unknown) => e instanceof InferloError && e.code === "IL5047" && /"custom"/.test(e.message));
    assert.doesNotThrow(() => createApp({ jobQueue: { store } }));
  });

  test("describe lists agents with their model, tools and input, and app.jobs.list leaves their jobs out", () => {
    const app = appWith(scripted());
    const d = app.describe();
    assert.deepEqual(d.agents, [
      { name: "support", summary: "Answers order questions", model: "smart", tools: ["lookup", "save"], approval: [], maxSteps: 10, retries: 3, input: support.options.input.toJSONSchema() },
    ]);
    assert.deepEqual(d.jobs, []);
    assert.deepEqual(app.jobs.list, []);
    assert.deepEqual(app.agents.list, [support]);
  });
});

describe("agent runs", () => {
  test("ctx.agents.start queues a run; it runs as a job and stores every step, tool result and the usage", async () => {
    ran.lookup = ran.save = 0;
    const provider = scripted();
    const app = appWith(provider);
    const res = await app.request("/ask", { method: "POST", json: { question: "Where is it?", orderId: "A1" } });
    assert.equal(res.status, 202);
    const { id, status } = await readJson<{ id: string; status: string }>(res);
    assert.equal(status, "pending");
    assert.equal(provider.calls.length, 0);
    const queued = await app.agents.get(id);
    assert.equal(queued!.status, "pending");
    assert.deepEqual(queued!.input, { question: "Where is it?", orderId: "A1" });
    assert.equal(queued!.for, "user-1");

    assert.deepEqual(await app.jobs.runDue(), { done: 1, retried: 0, failed: 0 });
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(run.agent, "support");
    assert.equal(run.output, 'Done: {"orderId":"A1","status":"shipped"} | {"saved":"asked about order"}');
    assert.equal(run.steps.length, 3);
    assert.equal(run.steps[0]!.text, "Looking it up.");
    assert.deepEqual(run.steps[0]!.toolCalls, [{ id: run.steps[0]!.toolCalls[0]!.id, name: "lookup", input: { orderId: "A1" }, status: 200, output: { orderId: "A1", status: "shipped" }, isError: false }]);
    assert.deepEqual(run.steps[2]!.toolCalls, []);
    assert.equal(run.usage.inputTokens, run.steps.reduce((n, s) => n + s.usage.inputTokens, 0));
    assert.ok(run.usage.cost > 0);
    assert.equal(run.error, undefined);
    assert.deepEqual(ran, { lookup: 1, save: 1 });
    // The model got the system message, the input as JSON and the tools.
    const firstCall = provider.calls[0]!;
    assert.deepEqual(firstCall.messages.slice(0, 2), [
      { role: "system", content: "Answer order questions." },
      { role: "user", content: '{"question":"Where is it?","orderId":"A1"}' },
    ]);
    assert.deepEqual(firstCall.tools!.map((s) => s.name), ["lookup", "save"]);
    assert.equal(firstCall.model, "big");
  });

  test("a run that stops resumes from its last stored step: no model call or finished tool runs again", async () => {
    ran.lookup = ran.save = 0;
    saveFailures = 1;
    const store = memoryJobStore();
    const first = scripted();
    const before = appWith(first, { store });
    const started = await before.agents.start(support, { question: "Where?", orderId: "B2" });
    // The save tool fails: the attempt fails after two model calls and one finished tool, and waits for a retry.
    assert.deepEqual(await before.jobs.runDue(), { done: 0, retried: 1, failed: 0 });
    assert.equal(first.calls.length, 2);
    const waiting = (await before.agents.get(started.id))!;
    assert.equal(waiting.status, "pending");
    assert.equal(waiting.error, "note store unavailable");
    assert.equal(waiting.steps.length, 2);
    assert.equal(waiting.steps[1]!.toolCalls.length, 0);
    assert.equal(waiting.output, null);

    // A new instance (after a restart) on the same store picks the run up when the retry is due.
    const second = scripted();
    const after = appWith(second, { store });
    assert.deepEqual(await after.jobs.runDue({ now: new Date(Date.now() + 60_000) }), { done: 1, retried: 0, failed: 0 });
    assert.equal(second.calls.length, 1, "only the final answer was asked for");
    assert.deepEqual(ran, { lookup: 1, save: 2 });
    const run = (await after.agents.get(started.id))!;
    assert.equal(run.status, "done");
    assert.equal(run.attempts, 2);
    assert.equal(run.steps.length, 3);
    assert.equal(run.output, 'Done: {"orderId":"B2","status":"shipped"} | {"saved":"asked about order"}');
    assert.equal(run.error, undefined);
  });

  test("failed tool results (httpError, unknown tools, bad arguments) go back to the model", async () => {
    const provider = mockProvider({
      respond: (r) =>
        r.messages.some((m) => m.role === "tool")
          ? `Saw: ${r.messages.filter((m) => m.role === "tool").map((m) => m.content).join(" | ")}`
          : { toolCalls: [{ name: "lookup", input: { orderId: "missing" } }, { name: "refund", input: {} }, { name: "save", input: "text" }] },
    });
    const app = appWith(provider);
    const { id } = await app.agents.start(support, { question: "?", orderId: "x" });
    await app.jobs.runDue();
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.deepEqual(run.steps[0]!.toolCalls.map((c) => [c.name, c.status, c.isError]), [["lookup", 404, true], ["refund", 404, true], ["save", 422, true]]);
    assert.match(run.output!, /No such order/);
    assert.match(run.output!, /Unknown tool "refund"\. Available tools: lookup, save\./);
    // The tool messages are marked as errors for the provider.
    assert.ok(provider.calls[1]!.messages.filter((m) => m.role === "tool").every((m) => (m as { isError?: boolean }).isError));
  });

  test("a run still calling tools at maxSteps fails at once with IL5010, without retries", async () => {
    const looping = agent("looping", { model: "smart", tools: [lookup], maxSteps: 2, input: t.string() });
    const provider = mockProvider({ respond: () => ({ toolCalls: [{ name: "lookup", input: { orderId: "L" } }] }) });
    const app = createApp({ ai: { providers: { mock: provider }, models: { smart: "mock:m" } }, agents: [looping], logger: quiet });
    const { id } = await app.agents.start(looping, "Keep going");
    assert.deepEqual(await app.jobs.runDue({ now: new Date(Date.now() + 3_600_000) }), { done: 0, retried: 0, failed: 1 });
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "failed");
    assert.equal(run.attempts, 1);
    assert.match(run.error!, /Agent "looping" was still calling tools after 2 steps/);
    assert.equal(provider.calls.length, 2);
    // A string input is the first user message as it is.
    assert.equal(provider.calls[0]!.messages[0]!.content, "Keep going");
  });

  test("invalid input is refused when the run starts; unknown ids and plain jobs are not runs", async () => {
    const app = appWith(scripted());
    await assert.rejects(app.agents.start(support, { question: "?" } as never), (e: unknown) => e instanceof InferloError && e.code === "IL1001" && /Invalid input for agent "support"\. orderId: Required/.test(e.message));
    assert.equal(await app.agents.get("00000000-0000-4000-8000-000000000000"), null);
    assert.equal(await app.agents.get("not-an-id"), null);
  });
});

let refunds = 0;
const refund = tool("refund", { description: "Refund an order", input: t.object({ orderId: t.string() }) }).handle(({ input }) => {
  refunds++;
  return { refunded: input.orderId };
});
const refunder = agent("refunder", { model: "smart", tools: [lookup, refund], approval: [refund], input: t.object({ orderId: t.string() }) });

/** Looks the order up and asks for a refund in one step, then answers with what the tools returned. */
const refundModel = () =>
  mockProvider({
    respond: (r) => {
      const results = r.messages.filter((m) => m.role === "tool");
      if (results.length) return `Result: ${results.map((m) => m.content).join(" | ")}`;
      const { orderId } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { orderId: string };
      return { toolCalls: [{ name: "lookup", input: { orderId } }, { name: "refund", input: { orderId } }] };
    },
  });
const refundApp = (provider: ReturnType<typeof mockProvider>, store?: JobStore) =>
  createApp({ ai: { providers: { mock: provider }, models: { smart: "mock:m" } }, agents: [refunder], jobQueue: store ? { store } : undefined, logger: quiet });

describe("agent approval", () => {
  test("a call to an approval tool stops the run as waiting; approving runs the tool and the run continues", async () => {
    ran.lookup = 0;
    refunds = 0;
    const provider = refundModel();
    const app = refundApp(provider);
    assert.deepEqual(app.describe().agents[0]!.approval, ["refund"]);
    const { id } = await app.agents.start(refunder, { orderId: "R1" });
    assert.deepEqual(await app.jobs.runDue(), { done: 1, retried: 0, failed: 0 });
    const waiting = (await app.agents.get(id))!;
    assert.equal(waiting.status, "waiting");
    assert.deepEqual(waiting.approval, { toolCallId: waiting.approval!.toolCallId, name: "refund", input: { orderId: "R1" } });
    assert.equal(refunds, 0, "the refund waits for a person");
    assert.equal(ran.lookup, 1, "tools before it in the step ran");
    assert.deepEqual(waiting.steps[0]!.toolCalls.map((c) => c.name), ["lookup"]);
    assert.deepEqual((await app.agents.waiting()).map((r) => r.id), [id]);
    // A waiting run is not claimed again, however late it is.
    assert.deepEqual(await app.jobs.runDue({ now: new Date(Date.now() + 86_400_000) }), { done: 0, retried: 0, failed: 0 });
    assert.equal(provider.calls.length, 1);

    const resumed = await app.agents.resume(id, { approve: true });
    assert.equal(resumed.status, "pending");
    assert.equal(resumed.approval, undefined);
    assert.deepEqual(await app.agents.waiting(), []);
    await app.jobs.runDue();
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(refunds, 1);
    assert.equal(ran.lookup, 1);
    assert.equal(provider.calls.length, 2, "the model was not asked again for the step it answered");
    assert.equal(run.output, 'Result: {"orderId":"R1","status":"shipped"} | {"refunded":"R1"}');
    // A run is resumed once per approval.
    await assert.rejects(app.agents.resume(id, { approve: true }), (e: unknown) => e instanceof InferloError && e.code === "IL5050" && e.status === 409 && /is done, not waiting/.test(e.message));
  });

  test("refusing sends the model a 403 tool result with the note, and the tool does not run", async () => {
    refunds = 0;
    const app = refundApp(refundModel());
    const { id } = await app.agents.start(refunder, { orderId: "R2" });
    await app.jobs.runDue();
    await app.agents.resume(id, { approve: false, note: "Refunds need a manager." });
    await app.jobs.runDue();
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(refunds, 0);
    const refused = run.steps[0]!.toolCalls[1]!;
    assert.deepEqual([refused.name, refused.status, refused.isError], ["refund", 403, true]);
    assert.deepEqual(refused.output, { error: "not_approved", message: "A person did not approve this tool call.", note: "Refunds need a manager." });
    assert.match(run.output!, /not_approved.*Refunds need a manager/);
  });

  test("invalid decisions raise IL5048, unknown runs IL5049, and approval tools must be in tools (IL5045)", async () => {
    const app = refundApp(refundModel());
    const { id } = await app.agents.start(refunder, { orderId: "R3" });
    await app.jobs.runDue();
    for (const bad of [undefined, {}, { approve: "yes" }, { approve: false, note: "x".repeat(2001) }]) {
      await assert.rejects(app.agents.resume(id, bad as never), (e: unknown) => e instanceof InferloError && e.code === "IL5048" && e.status === 400);
    }
    await assert.rejects(app.agents.resume("00000000-0000-4000-8000-000000000000", { approve: true }), (e: unknown) => e instanceof InferloError && e.code === "IL5049" && e.status === 404);
    await assert.rejects(app.agents.waiting({ limit: 0 }), (e: unknown) => e instanceof InferloError && e.code === "IL5048");
    assert.equal((await app.agents.get(id))!.status, "waiting");
    assert.throws(() => agent("x", { input: t.object({}), tools: [lookup], approval: [refund] }), (e: unknown) => e instanceof InferloError && e.code === "IL5045" && /approval must be an array of tools that are also in tools/.test(e.message));
  });

  test("a waiting run survives a restart and is resumed from another instance", async () => {
    refunds = 0;
    const store = memoryJobStore();
    const before = refundApp(refundModel(), store);
    const { id } = await before.agents.start(refunder, { orderId: "R4" });
    await before.jobs.runDue();
    const after = refundApp(refundModel(), store);
    const [waiting] = await after.agents.waiting();
    assert.equal(waiting!.id, id);
    await after.agents.resume(id, { approve: true });
    await after.jobs.runDue();
    assert.equal((await after.agents.get(id))!.status, "done");
    assert.equal(refunds, 1);
  });
});

/** A transfer tool that asks a person before moving more than 1000, and is told the decision when it runs again. */
const transfers: { amount: number; decision?: { approve: boolean; note?: string } }[] = [];
const transfer = tool("transfer", { description: "Move money", input: t.object({ amount: t.number() }) }).handle(({ input, decision }) => {
  transfers.push({ amount: input.amount, ...(decision ? { decision } : {}) });
  if (input.amount > 1000 && !decision) pause(`Transfer of ${input.amount} needs a second person.`);
  if (decision && !decision.approve) return { transferred: false, reason: decision.note ?? "refused" };
  return { transferred: input.amount };
});
const treasurer = agent("treasurer", { model: "smart", tools: [lookup, transfer], input: t.object({ amount: t.number() }) });
const transferModel = () =>
  mockProvider({
    respond: (r) => {
      const results = r.messages.filter((m) => m.role === "tool");
      if (results.length) return `Result: ${results.map((m) => m.content).join(" | ")}`;
      const { amount } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { amount: number };
      return { toolCalls: [{ name: "lookup", input: { orderId: "T" } }, { name: "transfer", input: { amount } }] };
    },
  });
const transferApp = (provider: ReturnType<typeof mockProvider>, store?: JobStore) =>
  createApp({ ai: { providers: { mock: provider }, models: { smart: "mock:m" } }, agents: [treasurer], jobQueue: store ? { store } : undefined, logger: quiet });

describe("pause() in agent tools", () => {
  test("pause(reason) stops the run as waiting; on approval the tool runs again and is told the decision", async () => {
    transfers.length = 0;
    ran.lookup = 0;
    const provider = transferModel();
    const app = transferApp(provider);
    const { id } = await app.agents.start(treasurer, { amount: 5000 });
    assert.deepEqual(await app.jobs.runDue(), { done: 1, retried: 0, failed: 0 });
    const waiting = (await app.agents.get(id))!;
    assert.equal(waiting.status, "waiting");
    assert.deepEqual(waiting.approval, { toolCallId: waiting.approval!.toolCallId, name: "transfer", input: { amount: 5000 }, reason: "Transfer of 5000 needs a second person." });
    assert.equal(waiting.attempts, 1);
    assert.equal(waiting.error, undefined, "a pause is not a failure");
    assert.deepEqual(waiting.steps[0]!.toolCalls.map((c) => c.name), ["lookup"], "the paused call has no result yet");
    assert.deepEqual((await app.agents.waiting()).map((r) => r.id), [id]);
    assert.deepEqual(await app.jobs.runDue({ now: new Date(Date.now() + 86_400_000) }), { done: 0, retried: 0, failed: 0 });

    await app.agents.resume(id, { approve: true, note: "Checked by Ana." });
    await app.jobs.runDue();
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.deepEqual(transfers, [{ amount: 5000 }, { amount: 5000, decision: { approve: true, note: "Checked by Ana." } }]);
    assert.equal(ran.lookup, 1, "finished tools do not run again");
    assert.equal(provider.calls.length, 2);
    assert.equal(run.output, 'Result: {"orderId":"T","status":"shipped"} | {"transferred":5000}');
    await assert.rejects(app.agents.resume(id, { approve: true }), (e: unknown) => e instanceof InferloError && e.code === "IL5050");
  });

  test("on refusal the tool still runs again, told the decision, and decides what the model gets", async () => {
    transfers.length = 0;
    const app = transferApp(transferModel());
    const { id } = await app.agents.start(treasurer, { amount: 2000 });
    await app.jobs.runDue();
    await app.agents.resume(id, { approve: false, note: "Over the daily limit." });
    await app.jobs.runDue();
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.deepEqual(transfers.at(-1), { amount: 2000, decision: { approve: false, note: "Over the daily limit." } });
    const call = run.steps[0]!.toolCalls[1]!;
    assert.deepEqual([call.name, call.status, call.output], ["transfer", 200, { transferred: false, reason: "Over the daily limit." }]);
  });

  test("a tool that does not pause runs once and never sees a decision", async () => {
    transfers.length = 0;
    const app = transferApp(transferModel());
    const { id } = await app.agents.start(treasurer, { amount: 10 });
    await app.jobs.runDue();
    assert.equal((await app.agents.get(id))!.status, "done");
    assert.deepEqual(transfers, [{ amount: 10 }]);
  });

  test("a paused run survives a restart and is resumed from another instance", async () => {
    transfers.length = 0;
    const store = memoryJobStore();
    const before = transferApp(transferModel(), store);
    const { id } = await before.agents.start(treasurer, { amount: 3000 });
    await before.jobs.runDue();
    const after = transferApp(transferModel(), store);
    const [waiting] = await after.agents.waiting();
    assert.equal(waiting!.approval!.reason, "Transfer of 3000 needs a second person.");
    await after.agents.resume(id, { approve: true });
    await after.jobs.runDue();
    assert.equal((await after.agents.get(id))!.status, "done");
    assert.deepEqual(transfers.at(-1), { amount: 3000, decision: { approve: true } });
  });

  test("an approval tool is told the approval; when it pauses too, the refusal of its pause goes to the tool, not to the model as not_approved", async () => {
    const seen: unknown[] = [];
    const wire = tool("transfer", { description: "Move money", input: t.object({ amount: t.number() }) }).handle(({ decision }) => {
      seen.push(decision);
      if (decision?.note !== "second") pause("A second person must check the account.");
      return decision!.approve ? { transferred: true } : { transferred: false };
    });
    const careful = agent("careful", { model: "smart", tools: [lookup, wire], approval: [wire], input: t.object({ amount: t.number() }) });
    const app = createApp({ ai: { providers: { mock: transferModel() }, models: { smart: "mock:m" } }, agents: [careful], logger: quiet });
    const { id } = await app.agents.start(careful, { amount: 4000 });
    await app.jobs.runDue();
    assert.equal((await app.agents.get(id))!.approval!.reason, undefined, "first the approval the agent asks for");
    assert.deepEqual(seen, [], "an approval tool does not run before the approval");
    await app.agents.resume(id, { approve: true, note: "first" });
    await app.jobs.runDue();
    const paused = (await app.agents.get(id))!;
    assert.equal(paused.status, "waiting");
    assert.equal(paused.approval!.reason, "A second person must check the account.");
    await app.agents.resume(id, { approve: false, note: "second" });
    await app.jobs.runDue();
    const run = (await app.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.deepEqual(seen, [{ approve: true, note: "first" }, { approve: false, note: "second" }]);
    const call = run.steps[0]!.toolCalls[1]!;
    assert.deepEqual([call.status, call.output], [200, { transferred: false }]);
  });

  test("pause() outside an agent raises IL5051; an invalid reason raises IL5052", async () => {
    assert.throws(() => pause(""), (e: unknown) => e instanceof InferloError && e.code === "IL5052");
    assert.throws(() => pause("x".repeat(2001)), (e: unknown) => e instanceof InferloError && e.code === "IL5052");
    const app = createApp({
      ai: { providers: { mock: mockProvider({ respond: (r) => (r.messages.some((m) => m.role === "tool") ? "ok" : { toolCalls: [{ name: "transfer", input: { amount: 5000 } }] }) }) }, models: { smart: "mock:m" } },
      logger: quiet,
    });
    await assert.rejects(app.ai.generate({ model: "smart", prompt: "Move 5000", tools: [transfer] }), (e: unknown) => e instanceof InferloError && e.code === "IL5051" && /only in tools of a durable agent/.test(e.message));
  });
});

describe("agent.finished event", () => {
  const seen: AgentFinished[] = [];
  const notify = job("notify-agent-finished", { input: agentFinished.payload }).handle(({ input, tenantId }) => {
    seen.push({ ...input, ...(tenantId ? { tenant: tenantId } : {}) } as AgentFinished);
  });
  const fragile = agent("fragile", { model: "smart", tools: [lookup, save], retries: 1, input: t.object({ question: t.string(), orderId: t.string() }) });
  const make = (provider: ReturnType<typeof mockProvider>) =>
    createApp({
      ai: { providers: { mock: provider }, models: { smart: "mock:big" }, pricing: { "mock:big": { input: 1, output: 2 } } },
      agents: [support, fragile, refunder],
      jobs: [on(agentFinished, notify)],
      logger: quiet,
    });

  test("a finished run publishes agent.finished once, with its output, usage and who it ran for", async () => {
    seen.length = 0;
    ran.lookup = ran.save = 0;
    saveFailures = 0;
    const app = make(scripted());
    assert.deepEqual(app.events.subscriptions.map((s) => [s.event.name, s.job.name]), [["agent.finished", "notify-agent-finished"]]);
    const { id } = await app.agents.start(support, { question: "Where?", orderId: "E1" }, { for: "user-7" });
    await app.jobs.runDue();
    assert.equal(seen.length, 1);
    const run = (await app.agents.get(id))!;
    assert.deepEqual(seen[0], { id, agent: "support", status: "done", output: run.output, for: "user-7", usage: run.usage });
    assertType<Equal<AgentFinished["status"], "done" | "failed">>();
    // The event id is the run id, so publishing it again (a retry after a crash) queues nothing new.
    assert.deepEqual((await app.events.publish(agentFinished, seen[0]!, { id })).jobs.length, 1);
    await app.jobs.runDue();
    assert.equal(seen.length, 1);
  });

  test("a run publishes nothing while it is retried or waits for a person, and failed once its last attempt fails", async () => {
    seen.length = 0;
    saveFailures = 5;
    refunds = 0;
    const app = make(scripted());
    const { id } = await app.agents.start(fragile, { question: "Where?", orderId: "E2" });
    assert.deepEqual(await app.jobs.runDue(), { done: 0, retried: 1, failed: 0 });
    assert.equal(seen.length, 0, "a retried attempt is not the end of the run");
    assert.deepEqual(await app.jobs.runDue({ now: new Date(Date.now() + 60_000) }), { done: 1, retried: 0, failed: 1 }, "the last attempt fails, then the subscribed job runs");
    assert.deepEqual(seen, [{ id, agent: "fragile", status: "failed", output: null, error: "note store unavailable", usage: (await app.agents.get(id))!.usage }]);

    const waiting = make(refundModel());
    const run = await waiting.agents.start(refunder, { orderId: "E3" });
    await waiting.jobs.runDue();
    assert.equal((await waiting.agents.get(run.id))!.status, "waiting");
    assert.equal(seen.length, 1, "a waiting run has not finished");
    await waiting.agents.resume(run.id, { approve: false });
    await waiting.jobs.runDue();
    assert.equal(seen.length, 2);
    assert.equal(seen[1]!.status, "done");
    saveFailures = 0;
  });

  test("a run that stops at its step limit publishes failed with IL5010", async () => {
    seen.length = 0;
    const looping = agent("looping", { model: "smart", tools: [lookup], maxSteps: 2, input: t.string() });
    const app = createApp({
      ai: { providers: { mock: mockProvider({ respond: () => ({ toolCalls: [{ name: "lookup", input: { orderId: "L" } }] }) }) }, models: { smart: "mock:m" } },
      agents: [looping],
      jobs: [on(agentFinished, notify)],
      logger: quiet,
    });
    const { id } = await app.agents.start(looping, "go");
    assert.deepEqual(await app.jobs.runDue(), { done: 1, retried: 0, failed: 1 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.id, id);
    assert.equal(seen[0]!.status, "failed");
    assert.match(seen[0]!.error!, /still calling tools after 2 steps/);
  });

  test("the subscribed job runs in the run's tenant", async () => {
    seen.length = 0;
    saveFailures = 0;
    const app = make(scripted());
    const { id } = await app.agents.start(support, { question: "Where?", orderId: "E4" }, { tenantId: "org-a" });
    await app.jobs.runDue();
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.id, id);
    assert.equal((seen[0] as AgentFinished & { tenant?: string }).tenant, "org-a");
  });
});

describe("agents and tenants", () => {
  test("ctx.agents in a tenant's request starts runs for that tenant and sees only its runs", async () => {
    const app = createApp({
      ai: { providers: { mock: refundModel() }, models: { smart: "mock:m" } },
      agents: [refunder],
      auth: { resolve: () => null },
      logger: quiet,
      routes: [
        route.post("/refunds", { body: t.object({ orderId: t.string() }) }).handle(({ body, agents }) => agents.start(refunder, body)),
        route.get("/refunds/waiting").handle(async ({ agents }) => (await agents.waiting()).map((r) => r.id)),
        route.get("/refunds/:id", { params: t.object({ id: t.uuid() }) }).handle(async ({ params, agents }) => (await agents.get(params.id))?.status ?? "none"),
        route.post("/refunds/:id/approve", { params: t.object({ id: t.uuid() }) }).handle(({ params, agents }) => agents.resume(params.id, { approve: true })),
      ],
    });
    const a = { id: "11111111-1111-4111-8111-111111111111", tenantId: "org-a" };
    const b = { id: "22222222-2222-4222-8222-222222222222", tenantId: "org-b" };
    const started = await readJson<{ id: string; tenantId?: string }>(await app.request("/refunds", { method: "POST", as: a, json: { orderId: "T1" } }));
    assert.equal(started.tenantId, "org-a");
    await app.jobs.runDue();
    assert.deepEqual(await readJson(await app.request("/refunds/waiting", { as: a })), [started.id]);
    assert.deepEqual(await readJson(await app.request("/refunds/waiting", { as: b })), []);
    assert.equal(await readJson(await app.request(`/refunds/${started.id}`, { as: b })), "none");
    assert.equal(await readJson(await app.request(`/refunds/${started.id}`, { as: a })), "waiting");
    const refused = await app.request(`/refunds/${started.id}/approve`, { method: "POST", as: b });
    assert.equal(refused.status, 404);
    assert.equal((await readJson<{ error: { code: string } }>(refused, 404)).error.code, "IL5049");
    assert.equal((await app.request(`/refunds/${started.id}/approve`, { method: "POST", as: a })).status, 200);
    assert.deepEqual((await app.agents.waiting()).map((r) => r.id), []);
  });
});

describe("agent runs on Postgres", { skip: !PG_URL && "set INFERLO_TEST_DATABASE_URL" }, () => {
  test("steps are stored in inferlo_jobs, so a run resumes on another instance after a restart", async () => {
    ran.lookup = ran.save = 0;
    saveFailures = 1;
    const db1 = postgres({ url: PG_URL! });
    const first = scripted();
    const make = (provider: ReturnType<typeof mockProvider>, db: ReturnType<typeof postgres>) =>
      createApp({ db, ai: { providers: { mock: provider }, models: { smart: "mock:big" } }, agents: [support], jobQueue: { store: "database" }, logger: quiet });
    const before = make(first, db1);
    const { id } = await before.agents.start(support, { question: "Where?", orderId: "PG1" }, { for: "user-9" });
    // Other runs in this database are left alone: only run this one by claiming it until it is not due.
    const result = await before.jobs.runDue();
    assert.ok(result.retried >= 1);
    const waiting = (await before.agents.get(id))!;
    assert.equal(waiting.status, "pending");
    assert.equal(waiting.steps.length, 2);
    assert.equal(waiting.for, "user-9");
    await before.close();

    const db2 = postgres({ url: PG_URL! });
    const second = scripted();
    const after = make(second, db2);
    await after.jobs.runDue({ now: new Date(Date.now() + 60_000) });
    const run = (await after.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(second.calls.length, 1);
    assert.deepEqual(ran, { lookup: 1, save: 2 });
    assert.equal(run.output, 'Done: {"orderId":"PG1","status":"shipped"} | {"saved":"asked about order"}');
    await after.close();
  });

  test("a waiting run is stored with its call, listed and resumed on another instance", async () => {
    refunds = 0;
    const make = (db: ReturnType<typeof postgres>) =>
      createApp({ db, ai: { providers: { mock: refundModel() }, models: { smart: "mock:m" } }, agents: [refunder], jobQueue: { store: "database" }, logger: quiet });
    const before = make(postgres({ url: PG_URL! }));
    const { id } = await before.agents.start(refunder, { orderId: "PG2" });
    await before.jobs.runDue();
    assert.equal((await before.agents.get(id))!.status, "waiting");
    await before.close();
    const after = make(postgres({ url: PG_URL! }));
    const waiting = await after.agents.waiting({ limit: 1000 });
    const run = waiting.find((r) => r.id === id)!;
    assert.deepEqual(run.approval, { toolCallId: run.approval!.toolCallId, name: "refund", input: { orderId: "PG2" } });
    await after.agents.resume(id, { approve: true });
    await after.jobs.runDue();
    const done = (await after.agents.get(id))!;
    assert.equal(done.status, "done");
    assert.equal(done.output, 'Result: {"orderId":"PG2","status":"shipped"} | {"refunded":"PG2"}');
    assert.equal(refunds, 1);
    await after.close();
  });
});

describe("agent runs on MySQL", { skip: !MYSQL_URL && "set INFERLO_TEST_MYSQL_URL" }, () => {
  // One database for the suite, shared by the app instances that stand for a restart.
  const db = MYSQL_URL ? mysqlAdapter() : (undefined as unknown as Adapter);
  after(async () => {
    if (MYSQL_URL) await db.close?.();
  });

  test("a table from an earlier version gets the state column on first use", async () => {
    await db.sql!(
      "CREATE TABLE `inferlo_jobs` (`id` CHAR(36) PRIMARY KEY, `name` VARCHAR(255) NOT NULL, `input` JSON NOT NULL, `status` VARCHAR(16) NOT NULL, `attempts` INT NOT NULL, `max_attempts` INT NOT NULL, `run_at` DATETIME(3) NOT NULL, `last_error` MEDIUMTEXT, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `traceparent` TEXT, `tracestate` TEXT, `tenant_id` TEXT, INDEX `inferlo_jobs_due_idx` (`status`, `run_at`, `created_at`)) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
      [],
    );
    // Two instances starting at once both find the column missing; only one adds it.
    await Promise.all([1, 2].map(() => createApp({ db, agents: [support], jobQueue: { store: "database" }, logger: quiet }).jobs.runDue()));
    const columns = await db.sql!("SELECT `COLUMN_NAME` AS `name`, `DATA_TYPE` AS `type` FROM information_schema.COLUMNS WHERE `TABLE_SCHEMA` = DATABASE() AND `TABLE_NAME` = 'inferlo_jobs' AND `COLUMN_NAME` = 'state'", []);
    assert.deepEqual(columns.map((c) => [c.name, String(c.type).toLowerCase()]), [["state", "json"]]);
  });

  test("steps are stored in inferlo_jobs, so a run resumes on another instance after a restart", async () => {
    ran.lookup = ran.save = 0;
    saveFailures = 1;
    const make = (provider: ReturnType<typeof mockProvider>) =>
      createApp({ db, ai: { providers: { mock: provider }, models: { smart: "mock:big" } }, agents: [support], jobQueue: { store: "database" }, logger: quiet });
    const before = make(scripted());
    const { id } = await before.agents.start(support, { question: "Where?", orderId: "MY1" }, { for: "user-9" });
    assert.deepEqual(await before.jobs.runDue(), { done: 0, retried: 1, failed: 0 });
    const stopped = (await before.agents.get(id))!;
    assert.equal(stopped.status, "pending");
    assert.equal(stopped.steps.length, 2);
    assert.equal(stopped.for, "user-9");

    const second = scripted();
    const after = make(second);
    assert.deepEqual(await after.jobs.runDue({ now: new Date(Date.now() + 60_000) }), { done: 1, retried: 0, failed: 0 });
    const run = (await after.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(second.calls.length, 1);
    assert.deepEqual(ran, { lookup: 1, save: 2 });
    assert.equal(run.output, 'Done: {"orderId":"MY1","status":"shipped"} | {"saved":"asked about order"}');
  });

  test("waiting runs are stored with their call, listed per tenant, longest waiting first, and resumed on another instance", async () => {
    refunds = 0;
    const make = () => createApp({ db, ai: { providers: { mock: refundModel() }, models: { smart: "mock:m" } }, agents: [refunder], jobQueue: { store: "database" }, logger: quiet });
    const before = make();
    const first = await before.agents.start(refunder, { orderId: "MY2" }, { tenantId: "org-a" });
    await before.jobs.runDue();
    const second = await before.agents.start(refunder, { orderId: "MY3" }, { tenantId: "org-b" });
    await before.jobs.runDue();
    assert.equal((await before.agents.get(first.id))!.status, "waiting");
    // Waiting runs are not claimed again, however late it is.
    assert.deepEqual(await before.jobs.runDue({ now: new Date(Date.now() + 365 * 86_400_000) }), { done: 0, retried: 0, failed: 0 });

    const after = make();
    assert.deepEqual((await after.agents.waiting()).map((r) => r.id), [first.id, second.id]);
    assert.deepEqual((await after.agents.waiting({ limit: 1 })).map((r) => r.id), [first.id]);
    const [run] = await databaseJobStore(db).waiting!({ names: [AGENT_JOB_PREFIX + refunder.name], limit: 10, tenantId: "org-b" });
    assert.equal(run!.id, second.id);
    assert.equal((await after.agents.get(second.id))!.tenantId, "org-b");
    const waitingRun = (await after.agents.waiting()).find((r) => r.id === second.id)!;
    assert.deepEqual(waitingRun.approval, { toolCallId: waitingRun.approval!.toolCallId, name: "refund", input: { orderId: "MY3" } });
    await after.agents.resume(first.id, { approve: true });
    await after.agents.resume(second.id, { approve: false });
    assert.deepEqual(await after.agents.waiting(), []);
    await after.jobs.runDue();
    assert.equal((await after.agents.get(first.id))!.output, 'Result: {"orderId":"MY2","status":"shipped"} | {"refunded":"MY2"}');
    assert.match((await after.agents.get(second.id))!.output!, /not_approved/);
    assert.equal(refunds, 1);
  });
});

describe("agent runs on Redis", { skip: !REDIS_URL && "set INFERLO_TEST_REDIS_URL" }, () => {
  const connected = REDIS_URL ? createClient({ url: REDIS_URL }).connect() : undefined;
  const redis: RedisClient = { sendCommand: async (args) => (await connected!).sendCommand(args) };
  after(async () => {
    if (connected) await (await connected).close();
  });
  // Each app name has its own keys, so every run of this file starts from an empty queue.
  const name = `agents-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  test("steps are stored in the job's hash, so a run resumes on another instance after a restart", async () => {
    ran.lookup = ran.save = 0;
    saveFailures = 1;
    const make = (provider: ReturnType<typeof mockProvider>) =>
      createApp({ name, redis, ai: { providers: { mock: provider }, models: { smart: "mock:big" } }, agents: [support], jobQueue: { store: "redis" }, logger: quiet });
    const before = make(scripted());
    assert.equal(before.jobs.queue, "redis");
    const { id } = await before.agents.start(support, { question: "Where?", orderId: "RD1" });
    assert.deepEqual(await before.jobs.runDue(), { done: 0, retried: 1, failed: 0 });
    assert.equal((await before.agents.get(id))!.steps.length, 2);
    const second = scripted();
    const after = make(second);
    assert.deepEqual(await after.jobs.runDue({ now: new Date(Date.now() + 60_000) }), { done: 1, retried: 0, failed: 0 });
    assert.equal(second.calls.length, 1);
    assert.deepEqual(ran, { lookup: 1, save: 2 });
    const run = (await after.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(run.output, 'Done: {"orderId":"RD1","status":"shipped"} | {"saved":"asked about order"}');
  });

  test("waiting runs are kept without expiry, listed per tenant and resumed on another instance", async () => {
    refunds = 0;
    const make = () => createApp({ name, redis, ai: { providers: { mock: refundModel() }, models: { smart: "mock:m" } }, agents: [refunder], jobQueue: { store: "redis" }, logger: quiet });
    const before = make();
    const first = await before.agents.start(refunder, { orderId: "RD2" }, { tenantId: "org-a" });
    const second = await before.agents.start(refunder, { orderId: "RD3" }, { tenantId: "org-b" });
    await before.jobs.runDue();
    assert.equal(Number(await redis.sendCommand(["PTTL", `inferlo:${name}:jobs:job:${first.id}`])), -1);
    const after = make();
    assert.deepEqual((await after.agents.waiting()).map((r) => r.id), [first.id, second.id]);
    assert.deepEqual((await after.agents.waiting({ limit: 1 })).map((r) => r.id), [first.id]);
    await after.agents.resume(first.id, { approve: true });
    await after.agents.resume(second.id, { approve: false });
    assert.deepEqual(await after.agents.waiting(), []);
    await after.jobs.runDue();
    assert.equal((await after.agents.get(first.id))!.output, 'Result: {"orderId":"RD2","status":"shipped"} | {"refunded":"RD2"}');
    assert.match((await after.agents.get(second.id))!.output!, /not_approved/);
    assert.equal(refunds, 1);
    // Finished runs expire like other finished jobs.
    assert.ok(Number(await redis.sendCommand(["PTTL", `inferlo:${name}:jobs:job:${first.id}`])) > 0);
  });
});

// A BullMQ Queue and Worker, typed with what the tests use (bullmq and ioredis are dev dependencies).
type BullQueue = Omit<BullMQQueue, "getJob"> & { close(): Promise<void>; obliterate(options: { force: boolean }): Promise<void>; getJob(id: string): Promise<(BullMQJob & { promote(): Promise<void> }) | undefined> };
type BullWorker = BullMQWorker & { close(): Promise<void> };
type Bull = { Queue: new (name: string, options: object) => BullQueue; Worker: new (name: string, processor: null, options: object) => BullWorker };
const bull = REDIS_URL ? ((await import("bullmq" as string)) as Bull) : undefined;
const IORedis = REDIS_URL ? ((await import("ioredis" as string)) as { default: new (url: string, options: object) => { quit(): Promise<unknown> } }).default : undefined;

// describe.skip, because Bun 1.3.0 ignores { skip } on describe.
(REDIS_URL ? describe : describe.skip)("agent runs on BullMQ", () => {
  const connection = REDIS_URL ? new IORedis!(REDIS_URL, { maxRetriesPerRequest: null }) : undefined;
  const name = `agents-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const queues: BullQueue[] = [];
  const workers: BullWorker[] = [];
  const store = () => {
    const queue = new bull!.Queue(name, { connection });
    const worker = new bull!.Worker(name, null, { connection, autorun: false });
    queues.push(queue);
    workers.push(worker);
    return { queue, store: bullmqJobStore(queue, worker) };
  };
  after(async () => {
    for (const w of workers) await w.close();
    await queues[0]?.obliterate({ force: true }).catch(() => {});
    for (const q of queues) await q.close();
    await connection?.quit();
  });

  test("steps are stored in the job's data, so another instance reads the run", async () => {
    ran.lookup = ran.save = 0;
    saveFailures = 0;
    const before = appWith(scripted(), { store: store().store });
    const { id } = await before.agents.start(support, { question: "Where?", orderId: "BQ1" });
    assert.deepEqual(await before.jobs.runDue(), { done: 1, retried: 0, failed: 0 });
    const after = appWith(scripted(), { store: store().store });
    const run = (await after.agents.get(id))!;
    assert.equal(run.status, "done");
    assert.equal(run.steps.length, 3);
    assert.equal(run.output, 'Done: {"orderId":"BQ1","status":"shipped"} | {"saved":"asked about order"}');
    assert.deepEqual(ran, { lookup: 1, save: 1 });
  });

  test("waiting runs are delayed jobs that only resume moves on, listed per tenant and resumed on another instance", async () => {
    refunds = 0;
    const first = store();
    const before = refundApp(refundModel(), first.store);
    const a = await before.agents.start(refunder, { orderId: "BQ2" }, { tenantId: "org-a" });
    const b = await before.agents.start(refunder, { orderId: "BQ3" }, { tenantId: "org-b" });
    await before.jobs.runDue();
    assert.equal(await (await first.queue.getJob(a.id))!.getState(), "delayed");
    const after = refundApp(refundModel(), store().store);
    const waiting = await after.agents.waiting();
    assert.deepEqual(waiting.map((r) => r.id), [a.id, b.id]);
    assert.deepEqual(waiting.map((r) => [r.status, r.tenantId, r.approval?.name]), [["waiting", "org-a", "refund"], ["waiting", "org-b", "refund"]]);
    assert.deepEqual((await after.agents.waiting({ limit: 1 })).map((r) => r.id), [a.id]);
    assert.equal((await after.agents.get(a.id))!.status, "waiting");

    // A waiting run that comes due before anyone decided is delayed again without running.
    await (await first.queue.getJob(a.id))!.promote();
    assert.deepEqual(await after.jobs.runDue(), { done: 0, retried: 0, failed: 0 });
    assert.equal((await after.agents.get(a.id))!.status, "waiting");
    assert.equal(refunds, 0);

    await after.agents.resume(a.id, { approve: true });
    await after.agents.resume(b.id, { approve: false });
    assert.deepEqual(await after.agents.waiting(), []);
    await after.jobs.runDue();
    assert.equal((await after.agents.get(a.id))!.output, 'Result: {"orderId":"BQ2","status":"shipped"} | {"refunded":"BQ2"}');
    assert.match((await after.agents.get(b.id))!.output!, /not_approved/);
    assert.equal(refunds, 1);
  });

  test("pause() in a tool waits as a delayed job and continues on resume", async () => {
    transfers.length = 0;
    const app = transferApp(transferModel(), store().store);
    const { id } = await app.agents.start(treasurer, { amount: 7000 });
    await app.jobs.runDue();
    assert.equal((await app.agents.waiting())[0]!.approval!.reason, "Transfer of 7000 needs a second person.");
    await app.agents.resume(id, { approve: true });
    await app.jobs.runDue();
    assert.equal((await app.agents.get(id))!.status, "done");
    assert.deepEqual(transfers.at(-1), { amount: 7000, decision: { approve: true } });
  });
});

describe("the run's context in agent tools", () => {
  const Ticket = model("agent_tool_tickets", { title: t.string() }, { tenant: true });
  type TicketDb = { agent_tool_tickets: { insert(v: { title: string }): Promise<{ id: string; tenantId: string }>; count(): Promise<number> } };
  const followUps: { title: string; tenantId: string | null }[] = [];
  const followUp = job("agent-tool-follow-up", { input: t.object({ title: t.string() }), retries: 0 }).handle(({ input, tenantId }) => {
    followUps.push({ title: input.title, tenantId });
  });
  const seenRuns: Record<string, unknown>[] = [];
  const openTicket = tool("openTicket", { description: "Open a ticket", input: t.object({ title: t.string() }) }).handle(async ({ input, run }) => {
    if (!run) throw new Error("openTicket ran outside a durable agent");
    seenRuns.push({ id: run.id, agent: run.agent, for: run.for, tenantId: run.tenantId, attempt: run.attempt });
    const ticket = await (run.db as unknown as TicketDb).agent_tool_tickets.insert(input);
    await run.jobs.enqueue(followUp, { title: input.title });
    await run.cache.set(`ticket:${ticket.id}`, input.title, { ttlMs: 60_000 });
    return { id: ticket.id, tenantId: ticket.tenantId, visible: await (run.db as unknown as TicketDb).agent_tool_tickets.count() };
  });
  const helpdesk = agent("helpdesk", { model: "smart", tools: [openTicket], input: t.object({ title: t.string() }) });
  const helpdeskModel = () =>
    mockProvider({
      respond: (r) => {
        const results = r.messages.filter((m) => m.role === "tool");
        if (results.length) return results[0]!.content;
        const { title } = JSON.parse(r.messages.find((m) => m.role === "user")!.content) as { title: string };
        return { toolCalls: [{ name: "openTicket", input: { title } }] };
      },
    });

  test("tools get the run: its id, agent, for, tenant, and ctx.db, jobs and cache scoped to the run's tenant", async () => {
    followUps.length = 0;
    seenRuns.length = 0;
    const app = createApp({ ai: { providers: { mock: helpdeskModel() }, models: { smart: "mock:m" } }, models: [Ticket], agents: [helpdesk], jobs: [followUp], logger: quiet });
    const a = await app.agents.start(helpdesk, { title: "Printer jam" }, { tenantId: "org-a", for: "user-a" });
    const b = await app.agents.start(helpdesk, { title: "No wifi" }, { tenantId: "org-b" });
    await app.jobs.runDue();
    await app.jobs.runDue();
    const runA = (await app.agents.get(a.id))!;
    const runB = (await app.agents.get(b.id))!;
    assert.equal(runA.status, "done");
    assert.equal(runB.status, "done");
    const outA = JSON.parse(runA.output!) as { id: string; tenantId: string; visible: number };
    const outB = JSON.parse(runB.output!) as { id: string; tenantId: string; visible: number };
    // Each tool call wrote through the run tenant's ctx.db and saw only its own tenant's rows.
    assert.equal(outA.tenantId, "org-a");
    assert.equal(outB.tenantId, "org-b");
    assert.equal(outA.visible, 1);
    assert.equal(outB.visible, 1);
    assert.equal(await app.cache.get(`ticket:${outA.id}`), "Printer jam");
    assert.deepEqual(
      seenRuns.sort((x, y) => String(x.tenantId).localeCompare(String(y.tenantId))),
      [
        { id: a.id, agent: "helpdesk", for: "user-a", tenantId: "org-a", attempt: 1 },
        { id: b.id, agent: "helpdesk", for: undefined, tenantId: "org-b", attempt: 1 },
      ],
    );
    // Jobs queued from a tool keep the run's tenant.
    assert.deepEqual(followUps.sort((x, y) => x.title.localeCompare(y.title)), [
      { title: "No wifi", tenantId: "org-b" },
      { title: "Printer jam", tenantId: "org-a" },
    ]);
  });

  test("function tools in ai.generate get no run", async () => {
    let seen: unknown = "unset";
    const probe = tool("probe", { description: "Probe", input: t.object({}) }).handle(({ run }) => {
      seen = run;
      return "ok";
    });
    const provider = mockProvider({ respond: (r) => (r.messages.some((m) => m.role === "tool") ? "done" : { toolCalls: [{ name: "probe", input: {} }] }) });
    const app = createApp({ ai: { providers: { mock: provider }, models: { smart: "mock:m" } }, logger: quiet });
    await app.ai.generate({ model: "smart", prompt: "go", tools: [probe] });
    assert.equal(seen, undefined);
  });

  test("the run type is exported for tool helpers", () => {
    assertType<Equal<NonNullable<Parameters<(typeof openTicket)["handler"]>[0]["run"]>, AgentToolRun>>();
  });
});
