# Evals

Tests check your code; evals check how well a model does your prompts. An eval suite is a list of prompts with what a good answer looks like. `inferlo test --evals` runs every suite against the app's real models and reports the pass rate, tokens and cost, and exits with code 1 when a suite is below its threshold, so CI catches a prompt change or a model upgrade that makes answers worse.

```ts
// evals/support.eval.ts
import { evalSuite, t } from "@browserlessapi/inferlo";

export default evalSuite("support", {
  model: "fast", // an alias from src/app.ts
  judge: "smart", // the model that grades judge checks (default: model)
  system: "You answer customer support tickets in one or two sentences.",
  threshold: 0.9, // at least 90% of the cases must pass (default 1: all of them)
  cases: [
    { name: "order number", prompt: "Where is my parcel? Order 4417.", expect: { contains: "4417" } },
    { name: "yes or no", prompt: "Can I pay by invoice? Answer yes or no.", system: "Answer with one lowercase word.", expect: { exact: "yes" } },
    { name: "intent", prompt: "Classify: I want my money back.", expect: { schema: t.object({ intent: t.enum(["refund", "delivery", "other"]) }) } },
    { name: "tone", prompt: "Your app deleted my notes!", expect: { judge: "Apologises, and does not promise to restore the notes." } },
  ],
});
```

```bash
npx inferlo test --evals                # every evals/*.eval.ts, on each suite's model
npx inferlo test --evals --model smart  # the same suites on another model, to compare
npx inferlo test --evals --json         # the report as JSON, for CI dashboards
```

```
pass  support order number
pass  support yes or no
pass  support intent
FAIL  support tone: judge: Promises to restore the notes.

FAIL  support (fast): 3/4 passed (75%, threshold 90%), 812 input + 164 output tokens, $0.0009

3/4 cases passed (75%), 812 input + 164 output tokens, $0.0009.
Eval suites below their threshold: support.
```

- **Suites.** `evalSuite(name, { cases, model, judge, system, threshold, temperature })` is a plain value; export it from a file in `evals/` named `*.eval.ts` (default or named exports, several per file). The name is lowercase letters, digits and dashes, unique across the files. Invalid suites raise IL5053, naming each problem.
- **Cases** have a `prompt`, an optional `name` (default `#1`, `#2`, ...) and `system`, and `expect` with at least one check. Every check given must pass:
  - `exact`: the answer, trimmed, is exactly this text.
  - `contains`: the answer contains this text, or each text of an array (case-sensitive).
  - `schema`: the case asks for structured output with this schema (`t.*`, or Zod, ArkType or Valibot as in `ai.generate({ output })`); it passes when the model's answer matches. The answer in the report is the object as JSON, which `exact` and `contains` then check.
  - `judge`: criteria in plain words. The judge model reads the question, the answer and the criteria and answers pass or fail with a reason, which the report shows. Judge calls run at temperature 0 and their tokens and cost are counted with the case.
- **Models.** Cases run through the app's AI (`ai` in `src/app.ts`): aliases, fallback, guardrails and pricing apply, and `.env` is read first for provider keys. `--model <alias>` runs every suite on that model instead of its own; judge calls keep the suite's `judge`.
- **Threshold.** `threshold` (0 to 1, default 1) is the lowest pass rate a suite may have; it is counted in whole cases, so 0.9 with 9 of 10 passing passes. The command exits with code 1 when any suite is below it.
- **Failures** never stop the run: a model call that fails (a provider error, an answer that never matched its schema) fails its case with the reason, and the next case runs. Cases run one after another, so provider rate limits are not hit in bursts.
- **Cost.** Evals call real models and cost money. Keep suites small (tens of cases), run them in CI when prompts, aliases or models change rather than on every commit, and configure `pricing` so the report shows the cost.
- **No eval files**, or a file in `evals/` that exports no suite, is IL8011.

## In code

`runEvals(ai, suites, { model, onCase, signal })` runs suites with any AI (`app.ai`, or `createAI()` from `@browserlessapi/inferlo/ai` outside an app) and returns the report the CLI prints with `--json`:

```ts
import { runEvals } from "@browserlessapi/inferlo";
import support from "../evals/support.eval.ts";

const report = await runEvals(app.ai, [support]);
// { ok, passed, total, rate, usage: { inputTokens, outputTokens, cost },
//   suites: [{ name, model, passed, total, rate, threshold, ok, usage, cases: [{ name, passed, answer, failures, usage, durationMs }] }] }
```

In unit tests, run evals against `mockProvider()` to test the suites themselves; real models belong in `inferlo test --evals`.
