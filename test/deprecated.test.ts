// Deprecated exports keep working until they are removed before 1.0, and log one warning per process naming the replacement.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as inferlo from "../src/index.ts";
import * as ai from "../src/ai/public.ts";
import { extractJson as extractJsonImpl } from "../src/ai/index.ts";
import { docsUrl as docsUrlImpl } from "../src/errors.ts";
import { retryDelayMs as retryDelayMsImpl } from "../src/jobs.ts";
import { columnName as columnNameImpl } from "../src/model.ts";

function captureWarnings(fn: () => void): string[] {
  const original = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
  try {
    fn();
  } finally {
    console.warn = original;
  }
  return warnings;
}

describe("deprecated exports", () => {
  test("return what the internal helpers return, and warn once each naming the replacement", () => {
    const warnings = captureWarnings(() => {
      assert.equal(inferlo.columnName("createdBy"), columnNameImpl("createdBy"));
      assert.equal(inferlo.columnName("createdBy"), "created_by");
      assert.equal(inferlo.docsUrl("IL1001"), docsUrlImpl("IL1001"));
      assert.equal(inferlo.docsUrl("IL1001"), new inferlo.InferloError("IL1001", "x").docs);
      assert.deepEqual([1, 2, 20].map(inferlo.retryDelayMs), [1, 2, 20].map(retryDelayMsImpl));
      assert.deepEqual(inferlo.extractJson('Here:\n```json\n{"a":1}\n```'), extractJsonImpl('Here:\n```json\n{"a":1}\n```'));
      assert.deepEqual(ai.extractJson('{"a":1}'), { a: 1 });
    });
    assert.deepEqual(warnings, [
      "Inferlo: columnName is deprecated and will be removed before Inferlo 1.0. Use the column of each field in app.describe().models.",
      "Inferlo: docsUrl is deprecated and will be removed before Inferlo 1.0. Use error.docs on an InferloError.",
      "Inferlo: retryDelayMs is deprecated and will be removed before Inferlo 1.0. Read a job's runAt from app.jobs.get(id) to see when its retry runs.",
      "Inferlo: extractJson is deprecated and will be removed before Inferlo 1.0. Use ai.generate({ output }) for structured output, or JSON.parse.",
    ]);
  });

  test("the main and AI entry points export the same extractJson", () => {
    assert.equal(inferlo.extractJson, ai.extractJson);
  });

  test("warnDeprecated logs each name once", async () => {
    const { warnDeprecated } = await import("../src/warn-deprecated.ts");
    const warnings = captureWarnings(() => {
      warnDeprecated("testOnlyHelper", "Use the other one.");
      warnDeprecated("testOnlyHelper", "Use the other one.");
      warnDeprecated("testOnlyOther", "Use x.");
    });
    assert.deepEqual(warnings, [
      "Inferlo: testOnlyHelper is deprecated and will be removed before Inferlo 1.0. Use the other one.",
      "Inferlo: testOnlyOther is deprecated and will be removed before Inferlo 1.0. Use x.",
    ]);
  });
});
