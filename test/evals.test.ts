import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import { agent, agentFinished, createAI, createApp, evalSuite, InferloError, isEvalSuite, job, mockProvider, model, on, pause, runEvals, t, tool, type EvalCaseResult } from "../src/index.ts";

/** A model that answers from the prompt, and a judge that passes answers containing "sorry". */
const provider = () =>
  mockProvider({
    respond: (r) => {
      const prompt = r.messages.filter((m) => m.role === "user").at(-1)!.content as string;
      if (r.messages.some((m) => m.role === "system" && String(m.content).startsWith("You grade"))) {
        const pass = /Answer:\n[^\n]*sorry/i.test(prompt);
        return JSON.stringify({ pass, reason: pass ? "Apologises." : "Does not apologise." });
      }
      if (prompt.startsWith("Classify")) return prompt.includes("money") ? '{"intent":"refund"}' : '{"intent":"unknown"}';
      if (prompt.startsWith("Echo:")) return prompt.slice(5).trim();
      return `Model ${r.model} answers: ${prompt}`;
    },
  });
const ai = () => createAI({ providers: { mock: provider() }, models: { fast: "mock:small", smart: "mock:big" }, pricing: { "mock:small": { input: 1, output: 2 }, "mock:big": { input: 10, output: 20 } } });

const intent = t.object({ intent: t.enum(["refund", "other"]) });

const support = evalSuite("support", {
  model: "fast",
  judge: "smart",
  threshold: 0.5,
  cases: [
    { name: "echo", prompt: "Echo: yes", expect: { exact: "yes" } },
    { name: "order", prompt: "Where is order 123?", expect: { contains: ["123", "order"] } },
    { name: "refund", prompt: "Classify: I want my money back", expect: { schema: intent } },
    { name: "apology", prompt: "Echo: We are sorry about the delay.", expect: { judge: "Apologises for the delay." } },
    { name: "rude", prompt: "Echo: Deal with it.", expect: { judge: "Apologises for the delay." } },
    { name: "unknown", prompt: "Classify: hello", expect: { schema: intent } },
  ],
});

describe("evalSuite()", () => {
  test("a suite is a plain value", () => {
    assert.ok(isEvalSuite(support));
    assert.equal(support.name, "support");
  });

  test("invalid suites raise IL5053 naming each problem", () => {
    const invalid = (fn: () => unknown, pattern: RegExp) => assert.throws(fn, (e: unknown) => e instanceof InferloError && e.code === "IL5053" && pattern.test(e.message));
    invalid(() => evalSuite("Bad Name", { cases: [{ prompt: "x", expect: { exact: "x" } }] }), /lowercase/);
    invalid(() => evalSuite("empty", { cases: [] }), /cases must be an array of 1 to 1000/);
    invalid(() => evalSuite("no-checks", { cases: [{ prompt: "x", expect: {} }] }), /case #1: expect needs at least one of exact, contains, schema or judge/);
    invalid(() => evalSuite("dupes", { cases: [{ name: "a", prompt: "x", expect: { exact: "x" } }, { name: "a", prompt: "y", expect: { exact: "y" } }] }), /two cases are named "a"/);
    invalid(() => evalSuite("threshold", { threshold: 1.5, cases: [{ prompt: "x", expect: { exact: "x" } }] }), /threshold must be a number from 0 to 1/);
    invalid(() => evalSuite("contains", { cases: [{ prompt: "x", expect: { contains: [] } }] }), /expect.contains must be a text or an array of texts/);
    invalid(() => evalSuite("schema", { cases: [{ prompt: "x", expect: { schema: {} as never } }] }), /expect.schema must be/);
  });
});

describe("runEvals()", () => {
  test("runs every check and reports pass rate, tokens and cost per case and suite", async () => {
    const seen: string[] = [];
    const report = await runEvals(ai(), [support], { onCase: (suite, c: EvalCaseResult) => seen.push(`${suite}/${c.name}:${c.passed}`) });
    const byName = Object.fromEntries(report.suites[0]!.cases.map((c) => [c.name, c]));
    assert.deepEqual(seen, ["support/echo:true", "support/order:true", "support/refund:true", "support/apology:true", "support/rude:false", "support/unknown:false"]);
    assert.equal(byName.refund!.answer, '{"intent":"refund"}');
    assert.deepEqual(byName.rude!.failures, ["judge: Does not apologise."]);
    assert.match(byName.unknown!.failures[0]!, /^does not match the schema: /);
    const suite = report.suites[0]!;
    assert.equal(suite.model, "fast");
    assert.equal(suite.passed, 4);
    assert.equal(suite.total, 6);
    assert.ok(suite.ok, "4 of 6 is above the threshold 0.5");
    assert.ok(report.ok);
    assert.equal(report.rate, 4 / 6);
    // Judge calls run on the judge model and count towards the case's usage and cost.
    assert.ok(byName.apology!.usage.inputTokens > byName.echo!.usage.inputTokens);
    assert.ok(byName.apology!.usage.cost > byName.echo!.usage.cost * 5, "the judge runs on the pricier smart model");
    const sum = suite.cases.reduce((n, c) => n + c.usage.cost, 0);
    assert.ok(Math.abs(suite.usage.cost - sum) < 1e-12);
    assert.deepEqual(report.usage, suite.usage);
  });

  test("a suite below its threshold makes the report fail; exact and contains failures say why", async () => {
    const strict = evalSuite("strict", {
      model: "fast",
      cases: [
        { prompt: "Echo: no", expect: { exact: "yes" } },
        { prompt: "Echo: abc", expect: { contains: ["abc", "xyz"] } },
        { prompt: "Echo: ok", expect: { exact: "ok" } },
      ],
    });
    const report = await runEvals(ai(), [strict]);
    assert.equal(report.ok, false);
    assert.equal(report.suites[0]!.threshold, 1);
    assert.deepEqual(report.suites[0]!.cases.map((c) => c.failures), [['is not exactly "yes"'], ['does not contain "xyz"'], []]);
    assert.equal(report.suites[0]!.cases[0]!.name, "#1");
  });

  test("a threshold of 0.9 passes 9 of 10 cases", async () => {
    const cases = Array.from({ length: 10 }, (_, i) => ({ prompt: `Echo: ${i}`, expect: { exact: i === 0 ? "wrong" : String(i) } }));
    const report = await runEvals(ai(), [evalSuite("ninety", { threshold: 0.9, cases })]);
    assert.equal(report.suites[0]!.passed, 9);
    assert.ok(report.ok);
  });

  test("the model option runs every suite on another model; a failed model call fails only its case", async () => {
    const suite = evalSuite("models", { model: "fast", cases: [{ prompt: "Hi", expect: { contains: "big" } }] });
    const report = await runEvals(ai(), [suite], { model: "smart" });
    assert.equal(report.suites[0]!.model, "smart");
    assert.ok(report.ok, report.suites[0]!.cases[0]!.failures.join());
    const broken = createAI({ providers: { mock: mockProvider({ respond: () => { throw new Error("provider down"); } }) }, models: { fast: "mock:small" } });
    const failed = await runEvals(broken, [suite]);
    assert.equal(failed.ok, false);
    assert.match(failed.suites[0]!.cases[0]!.failures[0]!, /^the model call failed: /);
  });

  test("invalid arguments raise IL5053", async () => {
    await assert.rejects(runEvals(ai(), [{} as never]), (e: unknown) => e instanceof InferloError && e.code === "IL5053");
    await assert.rejects(runEvals(ai(), [support, evalSuite("support", { cases: [{ prompt: "x", expect: { exact: "x" } }] })]), /Two eval suites are named "support"/);
    await assert.rejects(runEvals(undefined as never, [support]), (e: unknown) => e instanceof InferloError && e.code === "IL5053");
  });
});

describe("agent cases", () => {
  const lookups: string[] = [];
  const lookupOrder = tool("lookupOrder", { description: "Find an order", input: t.object({ orderId: t.string() }) }).handle(async ({ input, run }) => {
    lookups.push(input.orderId);
    // Tools get the app's clients in an eval run, like in a real run.
    const cached = await run!.cache.getOrSet(`order:${input.orderId}`, { ttlMs: 60_000 }, async () => ({ orderId: input.orderId, status: "shipped" }));
    return cached;
  });
  const refundOrder = tool("refundOrder", { description: "Refund an order", input: t.object({ orderId: t.string() }) }).handle(({ input }) => ({ refunded: input.orderId }));
  const escalate = tool("escalate", { description: "Hand over to a person", input: t.object({ reason: t.string() }) }).handle(({ input, decision }) => {
    if (!decision) pause(input.reason);
    return { escalated: true };
  });
  const support = agent("support", {
    model: "fast",
    system: "Answer order questions.",
    tools: [lookupOrder, refundOrder, escalate],
    approval: [refundOrder],
    input: t.object({ question: t.string(), orderId: t.string() }),
  });

  /** Looks the order up first; then refunds, escalates or answers, depending on the question. */
  const provider = () =>
    mockProvider({
      respond: (r) => {
        const last = r.messages.at(-1)!;
        const first = String(r.messages.find((m) => m.role === "user")!.content);
        if (r.messages.some((m) => m.role === "system" && String(m.content).startsWith("You grade"))) {
          const pass = /shipped/.test(first);
          return JSON.stringify({ pass, reason: pass ? "Gives the status." : "No status." });
        }
        if (!first.startsWith("{")) return `You said: ${first}`;
        const { question, orderId } = JSON.parse(first) as { question: string; orderId: string };
        if (last.role === "user") return { toolCalls: [{ name: "lookupOrder", input: { orderId } }] };
        if (question.includes("refund")) return { toolCalls: [{ name: "refundOrder", input: { orderId } }] };
        if (question.includes("angry")) return { toolCalls: [{ name: "escalate", input: { reason: "Angry customer" } }] };
        if (question.includes("loop")) return { toolCalls: [{ name: "lookupOrder", input: { orderId } }] };
        return `Order ${orderId} is shipped (${r.model}).`;
      },
    });
  const finishedRuns: string[] = [];
  const notify = job("notify", { input: agentFinished.payload }).handle(({ input }) => {
    finishedRuns.push(input.id);
  });
  const makeApp = () =>
    createApp({
      ai: { providers: { mock: provider() }, models: { fast: "mock:small", smart: "mock:big" }, pricing: { "mock:small": { input: 1, output: 1 } } },
      agents: [support],
      jobs: [notify, on(agentFinished, notify)],
    });

  const suite = evalSuite("support-agent", {
    threshold: 0,
    cases: [
      { name: "status", agent: support, input: { question: "Where is it?", orderId: "A1" }, expect: { tools: ["lookupOrder"], notTools: ["refundOrder"], maxSteps: 2, contains: "shipped" } },
      { name: "refund waits", agent: support, input: { question: "I want a refund", orderId: "A2" }, expect: { tools: ["lookupOrder"], approval: "refundOrder" } },
      { name: "pause waits", agent: support, input: { question: "I am angry", orderId: "A3" }, expect: { approval: "escalate" } },
      { name: "judged", agent: support, input: { question: "Where is it?", orderId: "A4" }, expect: { judge: "Gives the order status." } },
      { name: "wrong tools", agent: support, input: { question: "I want a refund", orderId: "A5" }, expect: { notTools: ["refundOrder"], maxSteps: 1 } },
      { name: "never stops", agent: support, input: { question: "loop", orderId: "A6" }, expect: { tools: ["lookupOrder"] } },
      { name: "prompt next to agents", prompt: "Hello", expect: { contains: "Order" } },
    ],
  });

  test("runs the agent to its end in memory and checks its output, tools, steps and approvals", async () => {
    const app = makeApp();
    const report = await runEvals(app, [suite]);
    const byName = Object.fromEntries(report.suites[0]!.cases.map((c) => [c.name, c]));
    assert.deepEqual(byName.status!.failures, []);
    assert.equal(byName.status!.answer, "Order A1 is shipped (small).");
    assert.deepEqual(byName.status!.run, { status: "done", steps: 2, tools: ["lookupOrder"] });
    assert.ok(byName.status!.usage.cost > 0);
    assert.deepEqual(byName["refund waits"]!.failures, []);
    assert.deepEqual(byName["refund waits"]!.run, { status: "waiting", steps: 2, tools: ["lookupOrder", "refundOrder"], approval: "refundOrder" });
    assert.deepEqual(byName["pause waits"]!.failures, []);
    assert.deepEqual(byName.judged!.failures, []);
    assert.deepEqual(byName["wrong tools"]!.failures, ['stopped waiting for approval of "refundOrder"', "called refundOrder", "took 2 steps, more than 1"]);
    assert.match(byName["never stops"]!.failures[0]!, /^the run failed: .*after 10 steps/);
    assert.equal(byName["never stops"]!.run!.status, "failed");
    assert.match(byName["prompt next to agents"]!.failures[0]!, /does not contain "Order"/);
    assert.ok(lookups.includes("A1"));
    // Nothing is queued or stored: no agent runs, and agent.finished is not published.
    assert.equal((await app.jobs.runDue()).done, 0);
    assert.deepEqual(finishedRuns, []);
    assert.deepEqual(await app.agents.waiting(), []);
  });

  test("tenantId scopes the tools' db to a tenant", async () => {
    const Note = model("notes", { text: t.string() }, { tenant: true });
    const saveNote = tool("saveNote", { description: "Save a note", input: t.object({ text: t.string() }) }).handle(({ input, run }) => (run!.db as any).notes.insert(input));
    const notes = agent("notes", { model: "mock:m", input: t.string(), tools: [saveNote] });
    const scripted = mockProvider({ respond: (r) => (r.messages.at(-1)!.role === "user" ? { toolCalls: [{ name: "saveNote", input: { text: "hi" } }] } : "saved") });
    const app = createApp({ ai: { providers: { mock: scripted }, models: {} }, models: [Note], agents: [notes] });
    const report = await runEvals(app, [evalSuite("tenant", { cases: [{ agent: notes, input: "save hi", tenantId: "org-a", expect: { tools: ["saveNote"], exact: "saved" } }] })]);
    assert.ok(report.ok, report.suites[0]!.cases[0]!.failures.join());
    const rows = (await (app.db as any).$allTenants().notes.findMany()) as { tenantId: string }[];
    assert.deepEqual(rows.map((r) => r.tenantId), ["org-a"]);
  });

  test("the model option runs agent cases on another model", async () => {
    const report = await runEvals(makeApp(), [evalSuite("other", { cases: [{ agent: support, input: { question: "Where?", orderId: "B1" }, expect: { contains: "(big)" } }] })], { model: "smart" });
    assert.ok(report.ok, report.suites[0]!.cases[0]!.failures.join());
  });

  test("invalid agent cases raise IL5053, and agent cases need the app", async () => {
    const invalid = (cases: unknown[], pattern: RegExp) =>
      assert.throws(() => evalSuite("bad", { cases: cases as never }), (e: unknown) => e instanceof InferloError && e.code === "IL5053" && pattern.test(e.message));
    invalid([{ agent: support, input: { question: 1 }, expect: { tools: ["lookupOrder"] } }], /input does not match agent "support" \(question: /);
    invalid([{ agent: support, input: { question: "q", orderId: "x" }, expect: {} }], /expect needs at least one of tools, notTools, maxSteps, approval/);
    invalid([{ agent: support, input: { question: "q", orderId: "x" }, expect: { tools: ["nope"] } }], /expect.tools names "nope", which is not a tool of agent "support"/);
    invalid([{ agent: support, input: { question: "q", orderId: "x" }, expect: { approval: "refundOrder", contains: "x" } }], /cannot be combined with exact, contains or judge/);
    invalid([{ agent: support, input: { question: "q", orderId: "x" }, expect: { schema: t.object({}) } }], /expect.schema is for prompt cases/);
    invalid([{ agent: support, input: { question: "q", orderId: "x" }, prompt: "hi", expect: { maxSteps: 2 } }], /has input instead of prompt/);
    invalid([{ agent: {}, input: {}, expect: { maxSteps: 2 } }], /agent must be made with agent\(name, options\)/);
    invalid([{ agent: support, input: { question: "q", orderId: "x" }, expect: { maxSteps: 0 } }], /maxSteps must be a whole number/);
    await assert.rejects(runEvals(ai(), [suite]), /has agent cases, which run with the app's clients/);
  });
});

describe("inferlo test --evals", () => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const index = pathToFileURL(path.join(repo, "src", "index.ts")).href;
  const root = mkdtempSync(path.join(os.tmpdir(), "inferlo-evals-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  const cli = (...args: string[]) => spawnSync("node", [path.join(repo, "src", "cli", "main.ts"), "test", "--evals", ...args], { cwd: root, encoding: "utf8" });
  mkdirSync(path.join(root, "src"));
  writeFileSync(
    path.join(root, "src", "app.ts"),
    `import { createApp, mockProvider } from ${JSON.stringify(index)};
export const app = createApp({
  ai: {
    providers: { mock: mockProvider({ respond: (r) => "Answer from " + r.model }) },
    models: { fast: "mock:small", smart: "mock:big" },
    pricing: { "mock:small": { input: 1, output: 1 } },
  },
});
`,
  );

  test("with no eval files it fails with IL8011", () => {
    const r = cli("--json");
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout).error.code, "IL8011");
  });

  test("runs evals/*.eval.ts against the app's models, prints the report and exits 1 below a threshold", () => {
    mkdirSync(path.join(root, "evals"), { recursive: true });
    writeFileSync(
      path.join(root, "evals", "answers.eval.ts"),
      `import { evalSuite } from ${JSON.stringify(index)};
export default evalSuite("answers", { model: "fast", cases: [{ name: "model", prompt: "Hi", expect: { contains: "small" } }] });
`,
    );
    const ok = cli("--json");
    assert.equal(ok.status, 0, ok.stderr);
    const report = JSON.parse(ok.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.suites[0].name, "answers");
    assert.ok(report.usage.cost > 0);

    const text = cli();
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /pass {2}answers model/);
    assert.match(text.stdout, /1\/1 cases passed \(100%\), \d+ input \+ \d+ output tokens, \$0\.\d{4}\./);

    const other = cli("--model", "smart", "--json");
    assert.equal(other.status, 1, "the answer names big, so the case fails");
    assert.equal(JSON.parse(other.stdout).suites[0].model, "smart");
  });

  test("--suite runs one suite; an unknown name fails with IL8011", () => {
    writeFileSync(
      path.join(root, "evals", "more.eval.ts"),
      `import { evalSuite } from ${JSON.stringify(index)};
export const failing = evalSuite("failing", { cases: [{ prompt: "Hi", expect: { exact: "nope" } }] });
`,
    );
    const all = cli("--json");
    assert.equal(all.status, 1, "the failing suite fails the run");
    const one = cli("--suite", "answers", "--json");
    assert.equal(one.status, 0, one.stderr);
    assert.deepEqual(JSON.parse(one.stdout).suites.map((s: { name: string }) => s.name), ["answers"]);
    const unknown = cli("--suite", "nope", "--json");
    assert.equal(unknown.status, 1);
    const error = JSON.parse(unknown.stdout).error;
    assert.equal(error.code, "IL8011");
    assert.match(error.fix, /one of: answers, failing/);
    rmSync(path.join(root, "evals", "more.eval.ts"));
  });

  test("a file without a suite fails with IL8011", () => {
    writeFileSync(path.join(root, "evals", "empty.eval.ts"), "export const nothing = 1;\n");
    const r = cli("--json");
    assert.equal(r.status, 1);
    assert.match(JSON.parse(r.stdout).error.message, /evals\/empty\.eval\.ts exports no eval suite/);
  });
});
