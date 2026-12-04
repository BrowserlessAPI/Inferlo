import assert from "node:assert/strict";
import { test } from "node:test";
import { createAI, isEvalSuite, mockProvider, runEvals } from "@browserlessapi/inferlo";
import * as file from "../evals/triage.eval.ts";

const suite = Object.values(file).find(isEvalSuite)!;
const aiFor = (answers: { billing: string; ok: string; judge: boolean }) =>
  createAI({
    providers: {
      mock: mockProvider({
        respond: (r) => {
          const prompt = String(r.messages.filter((m) => m.role === "user").at(-1)!.content);
          if (prompt.includes("Criteria:")) return JSON.stringify({ pass: answers.judge, reason: "graded" });
          if (prompt.includes("charged twice")) return answers.billing;
          if (prompt.includes("word ok")) return answers.ok;
          return "It is a bug.";
        },
      }),
    },
    models: { fast: "mock:fast" },
  });

test("the suite is exported and has the three checks", () => {
  assert.ok(suite, "evals/triage.eval.ts must export an eval suite");
  assert.equal(suite.name, "triage");
  assert.equal(suite.options.model, "fast");
  assert.equal(suite.options.system, "Classify the support ticket.");
  assert.equal(suite.options.cases.length, 3);
});

test("all good answers pass; one bad answer still passes; two fail the suite", async () => {
  assert.ok((await runEvals(aiFor({ billing: '{"category":"billing"}', ok: "ok", judge: true }), [suite])).ok);
  const one = await runEvals(aiFor({ billing: '{"category":"refund"}', ok: "ok", judge: true }), [suite]);
  assert.equal(one.suites[0]!.passed, 2, "an invalid category must fail the schema check");
  assert.ok(one.ok, "2 of 3 passing must be enough");
  const two = await runEvals(aiFor({ billing: '{"category":"billing"}', ok: "okay", judge: false }), [suite]);
  assert.equal(two.suites[0]!.passed, 1);
  assert.equal(two.ok, false);
});
