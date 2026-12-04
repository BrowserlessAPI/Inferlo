/**
 * Evals: prompt test cases run against real models, with a pass rate, tokens and cost, for CI.
 *
 *   // evals/summarize.eval.ts
 *   import { evalSuite, t } from "@browserlessapi/inferlo";
 *
 *   export default evalSuite("summarize", {
 *     model: "fast",
 *     system: "Summarize support tickets in one sentence.",
 *     threshold: 0.9,
 *     cases: [
 *       { prompt: "Ticket: my parcel never arrived, order 123", expect: { contains: ["123"] } },
 *       { prompt: "Classify: I want my money back", expect: { schema: t.object({ intent: t.enum(["refund", "other"]) }) } },
 *       { prompt: "Ticket: the app crashes on login", expect: { judge: "Mentions the login crash and nothing else." } },
 *     ],
 *   });
 *
 * Run them with inferlo test --evals (the app's AI configuration from src/app.ts), or runEvals(ai, suites) in code.
 */
import type { AI } from "./ai/index.ts";
import { isStandardSchema, type StandardSchema } from "./ai/standard-schema.ts";
import { InferloError } from "./errors.ts";
import { t, type AnySchema } from "./schema.ts";

/** What a case's answer must satisfy. Every check given must pass; give at least one. */
export interface EvalExpect {
  /** The answer, trimmed, equals this text exactly. */
  exact?: string;
  /** The answer contains each of these texts (case-sensitive). */
  contains?: string | readonly string[];
  /** The case asks for structured output with this schema (a t.* or Standard Schema); it passes when the model's answer matches it. */
  schema?: AnySchema | StandardSchema;
  /** Criteria a judge model checks the answer against, in plain words: "Apologises and offers a refund." */
  judge?: string;
}

export interface EvalCase {
  /** Shown in the report. Default: the case's position, "#1". */
  name?: string;
  /** The user message. */
  prompt: string;
  /** System message for this case. Default: the suite's system. */
  system?: string;
  expect: EvalExpect;
}

export interface EvalSuiteOptions {
  /** Alias ("fast") or "provider:model" the cases run on. Default: the AI's default model. inferlo test --evals --model <alias> overrides it. */
  model?: string;
  /** Alias or "provider:model" for judge checks. Default: model. */
  judge?: string;
  /** System message for every case without its own. */
  system?: string;
  /** Lowest pass rate (0 to 1) the suite may have; below it inferlo test --evals exits with code 1. Default 1: every case must pass. */
  threshold?: number;
  /** Temperature for the cases (judge calls use 0). Default: the provider's. */
  temperature?: number;
  cases: readonly EvalCase[];
}

/** An eval suite made with evalSuite(name, options). */
export interface EvalSuite {
  readonly kind: "inferlo.evalSuite";
  readonly name: string;
  readonly options: EvalSuiteOptions;
}

export interface EvalUsage {
  inputTokens: number;
  outputTokens: number;
  /** USD, when pricing is configured for the models. Otherwise 0. */
  cost: number;
}

export interface EvalCaseResult {
  name: string;
  passed: boolean;
  /** The model's answer (the JSON text for schema cases), or "" when the call failed. */
  answer: string;
  /** Why it failed, one entry per failed check: "does not contain \"123\"", "judge: does not mention the crash". */
  failures: string[];
  /** The case's model call and its judge call. */
  usage: EvalUsage;
  durationMs: number;
}

export interface EvalSuiteResult {
  name: string;
  /** The model the cases asked for (alias or "provider:model"). */
  model: string;
  passed: number;
  total: number;
  /** passed / total. */
  rate: number;
  threshold: number;
  /** rate >= threshold. */
  ok: boolean;
  usage: EvalUsage;
  cases: EvalCaseResult[];
}

export interface EvalReport {
  /** Every suite reached its threshold. */
  ok: boolean;
  passed: number;
  total: number;
  rate: number;
  usage: EvalUsage;
  suites: EvalSuiteResult[];
}

export interface RunEvalsOptions {
  /** Run every suite on this model instead of its own (to compare models). */
  model?: string;
  /** Called after each case, for progress output. */
  onCase?: (suite: string, result: EvalCaseResult) => void;
  signal?: AbortSignal;
}

const SUITE_NAME = /^[a-z][a-z0-9-]{0,62}$/;
const MAX_CASES = 1000;

/** Define an eval suite: evalSuite("summarize", { model: "fast", cases: [{ prompt, expect: { contains: "..." } }] }). */
export function evalSuite(name: string, options: EvalSuiteOptions): EvalSuite {
  const o = options as EvalSuiteOptions | undefined;
  const problems: string[] = [];
  if (typeof name !== "string" || !SUITE_NAME.test(name)) problems.push("the name must be lowercase letters, digits and dashes, starting with a letter");
  if (!o || typeof o !== "object") problems.push("options must be an object with cases");
  else {
    for (const key of ["model", "judge", "system"] as const) {
      if (o[key] !== undefined && (typeof o[key] !== "string" || !o[key])) problems.push(`${key} must be a non-empty string`);
    }
    if (o.threshold !== undefined && (typeof o.threshold !== "number" || !(o.threshold >= 0 && o.threshold <= 1))) problems.push("threshold must be a number from 0 to 1");
    if (o.temperature !== undefined && (typeof o.temperature !== "number" || !Number.isFinite(o.temperature))) problems.push("temperature must be a number");
    if (!Array.isArray(o.cases) || !o.cases.length || o.cases.length > MAX_CASES) problems.push(`cases must be an array of 1 to ${MAX_CASES} cases`);
    else {
      const names = new Set<string>();
      o.cases.forEach((c: EvalCase, i: number) => {
        const where = `case ${c && typeof c.name === "string" ? `"${c.name}"` : `#${i + 1}`}`;
        if (!c || typeof c !== "object") return problems.push(`${where} must be an object with prompt and expect`);
        if (c.name !== undefined) {
          if (typeof c.name !== "string" || !c.name) problems.push(`${where}: name must be a non-empty string`);
          else if (names.has(c.name)) problems.push(`two cases are named "${c.name}"`);
          else names.add(c.name);
        }
        if (typeof c.prompt !== "string" || !c.prompt) problems.push(`${where}: prompt must be a non-empty string`);
        if (c.system !== undefined && typeof c.system !== "string") problems.push(`${where}: system must be a string`);
        const e = c.expect as EvalExpect | undefined;
        if (!e || typeof e !== "object") return problems.push(`${where}: expect must be an object with exact, contains, schema or judge`);
        const given = (["exact", "contains", "schema", "judge"] as const).filter((k) => e[k] !== undefined);
        if (!given.length) problems.push(`${where}: expect needs at least one of exact, contains, schema or judge`);
        if (e.exact !== undefined && typeof e.exact !== "string") problems.push(`${where}: expect.exact must be a string`);
        if (e.contains !== undefined) {
          const list = typeof e.contains === "string" ? [e.contains] : e.contains;
          if (!Array.isArray(list) || !list.length || !list.every((s) => typeof s === "string" && s)) problems.push(`${where}: expect.contains must be a text or an array of texts`);
        }
        if (e.schema !== undefined && !isStandardSchema(e.schema) && typeof (e.schema as AnySchema).safeParse !== "function") problems.push(`${where}: expect.schema must be a t.* schema or a Standard Schema (z.object(...))`);
        if (e.judge !== undefined && (typeof e.judge !== "string" || !e.judge.trim())) problems.push(`${where}: expect.judge must say what a good answer does`);
      });
    }
  }
  if (problems.length) {
    throw new InferloError("IL5053", `Invalid eval suite "${String(name)}": ${problems.join(", ")}.`, {
      fix: 'Use evalSuite("summarize", { model: "fast", cases: [{ prompt: "...", expect: { contains: "refund" } }] }); each case needs a prompt and at least one check in expect (exact, contains, schema or judge).',
    });
  }
  return { kind: "inferlo.evalSuite", name, options: o as EvalSuiteOptions };
}

export function isEvalSuite(value: unknown): value is EvalSuite {
  return typeof value === "object" && value !== null && (value as EvalSuite).kind === "inferlo.evalSuite";
}

const verdict = t.object({ pass: t.boolean(), reason: t.string() });

const JUDGE_SYSTEM =
  "You grade an AI assistant's answer against criteria. Reply with JSON only: {\"pass\": true or false, \"reason\": \"one short sentence\"}. " +
  "pass is true only when the answer meets every criterion. Judge only the answer, not the question.";

const zero = (): EvalUsage => ({ inputTokens: 0, outputTokens: 0, cost: 0 });
const add = (sum: EvalUsage, u: { inputTokens: number; outputTokens: number; cost: number }) => {
  sum.inputTokens += u.inputTokens;
  sum.outputTokens += u.outputTokens;
  sum.cost += u.cost;
};
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function runCase(ai: AI, suite: EvalSuite, c: EvalCase, index: number, model: string | undefined, signal: AbortSignal | undefined): Promise<EvalCaseResult> {
  const o = suite.options;
  const started = Date.now();
  const result: EvalCaseResult = { name: c.name ?? `#${index + 1}`, passed: false, answer: "", failures: [], usage: zero(), durationMs: 0 };
  const system = c.system ?? o.system;
  try {
    const answer = await ai.generate({
      ...(model ? { model } : {}),
      ...(system ? { system } : {}),
      prompt: c.prompt,
      ...(c.expect.schema ? { output: c.expect.schema } : {}),
      ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
      ...(signal ? { signal } : {}),
    } as Parameters<AI["generate"]>[0]);
    add(result.usage, answer.usage);
    result.answer = c.expect.schema ? JSON.stringify(answer.object) : answer.text;
  } catch (error) {
    // A schema case whose answer never matched its schema fails that check; any other error fails the case.
    result.failures.push(c.expect.schema && error instanceof InferloError && error.code === "IL5002" ? `does not match the schema: ${message(error)}` : `the model call failed: ${message(error)}`);
    result.durationMs = Date.now() - started;
    return result;
  }
  const e = c.expect;
  const text = result.answer;
  if (e.exact !== undefined && text.trim() !== e.exact) result.failures.push(`is not exactly ${JSON.stringify(e.exact)}`);
  for (const part of e.contains === undefined ? [] : typeof e.contains === "string" ? [e.contains] : e.contains) {
    if (!text.includes(part)) result.failures.push(`does not contain ${JSON.stringify(part)}`);
  }
  if (e.judge !== undefined) {
    try {
      const judged = await ai.generate({
        ...(o.judge ?? model ? { model: o.judge ?? model } : {}),
        system: JUDGE_SYSTEM,
        prompt: `Question:\n${c.prompt}\n\nAnswer:\n${text}\n\nCriteria:\n${e.judge}`,
        output: verdict,
        temperature: 0,
        ...(signal ? { signal } : {}),
      });
      add(result.usage, judged.usage);
      if (!judged.object.pass) result.failures.push(`judge: ${judged.object.reason}`);
    } catch (error) {
      result.failures.push(`the judge call failed: ${message(error)}`);
    }
  }
  result.passed = !result.failures.length;
  result.durationMs = Date.now() - started;
  return result;
}

/**
 * Run eval suites with an AI (createAI, or app.ai with the app's aliases and pricing). Cases run one after another;
 * a failed model call fails its case and the run goes on. Returns the report; report.ok is false when a suite is below
 * its threshold.
 */
export async function runEvals(ai: AI, suites: readonly EvalSuite[], options: RunEvalsOptions = {}): Promise<EvalReport> {
  if (!ai || typeof ai.generate !== "function") {
    throw new InferloError("IL5053", "runEvals(ai, suites) needs an AI: createAI({ ... }) or app.ai.", { fix: "Pass app.ai from your app, or an AI made with createAI({ providers, models })." });
  }
  const names = new Set<string>();
  for (const suite of suites) {
    if (!isEvalSuite(suite)) throw new InferloError("IL5053", "runEvals(ai, suites) takes suites made with evalSuite(name, options).", { fix: 'Export suites with export default evalSuite("summarize", { cases: [...] }).' });
    if (names.has(suite.name)) throw new InferloError("IL5053", `Two eval suites are named "${suite.name}".`, { fix: "Give each eval suite a unique name." });
    names.add(suite.name);
  }
  const report: EvalReport = { ok: true, passed: 0, total: 0, rate: 0, usage: zero(), suites: [] };
  for (const suite of suites) {
    const model = options.model ?? suite.options.model;
    const threshold = suite.options.threshold ?? 1;
    const result: EvalSuiteResult = { name: suite.name, model: model ?? "default", passed: 0, total: suite.options.cases.length, rate: 0, threshold, ok: false, usage: zero(), cases: [] };
    for (const [i, c] of suite.options.cases.entries()) {
      options.signal?.throwIfAborted();
      const outcome = await runCase(ai, suite, c, i, model, options.signal);
      result.cases.push(outcome);
      add(result.usage, outcome.usage);
      if (outcome.passed) result.passed++;
      options.onCase?.(suite.name, outcome);
    }
    result.rate = result.passed / result.total;
    // Compared in whole cases, so 0.9 with 9 of 10 passing is not lost to floating point.
    result.ok = result.passed >= Math.ceil(threshold * result.total - 1e-9);
    report.suites.push(result);
    report.passed += result.passed;
    report.total += result.total;
    add(report.usage, result.usage);
    if (!result.ok) report.ok = false;
  }
  report.rate = report.total ? report.passed / report.total : 0;
  return report;
}
