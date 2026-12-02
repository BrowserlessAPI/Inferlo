import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { agent, createApp, httpError, InferloError, isAgent, mockProvider, route, t, tool, type AgentInput, type JobStore } from "../src/index.ts";
import { postgres } from "../src/db/postgres.ts";
import { memoryJobStore } from "../src/jobs.ts";
import { readJson } from "../src/testing.ts";

const PG_URL = process.env.INFERLO_TEST_DATABASE_URL;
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
    assert.throws(() => createApp({ agents: [support], jobQueue: { store } }), (e: unknown) => e instanceof InferloError && e.code === "IL5047" && /"custom"/.test(e.message));
    assert.doesNotThrow(() => createApp({ jobQueue: { store } }));
  });

  test("describe lists agents with their model, tools and input, and app.jobs.list leaves their jobs out", () => {
    const app = appWith(scripted());
    const d = app.describe();
    assert.deepEqual(d.agents, [
      { name: "support", summary: "Answers order questions", model: "smart", tools: ["lookup", "save"], maxSteps: 10, retries: 3, input: support.options.input.toJSONSchema() },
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
});
