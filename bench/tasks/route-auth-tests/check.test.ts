import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("test/notes-auth.test.ts checks auth on every notes route and validation on createNote", () => {
  const source = readFileSync(path.join(root, "test", "notes-auth.test.ts"), "utf8");
  assert.match(source, /401/);
  assert.match(source, /422/);
  assert.match(source, /IL1001/);
  assert.doesNotMatch(source, /listen\(/, "uses app.request, not a server");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT"));
  const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "test/notes-auth.test.ts"], { cwd: root, encoding: "utf8", env });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const passed = Number(/^# pass (\d+)/m.exec(run.stdout)?.[1] ?? 0);
  assert.ok(passed >= 7, `at least 7 passing tests (6 routes and one validation test), got ${passed}`);
});
