import assert from "node:assert/strict";
import { test } from "node:test";
import { isAgent } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/support-app.ts";

test("the app keeps agent runs in its MySQL database", () => {
  assert.ok(isAgent(lib.summarize), "summarize is made with agent(...)");
  assert.equal(lib.summarize.name, "summarize");
  // Nothing listens on this port; creating the app does not connect.
  const app = lib.createSupportApp("mysql://inferlo:none@127.0.0.1:9/none");
  assert.equal(app.name, "support");
  const map = app.describe();
  assert.equal(map.database, "mysql", "the app uses Inferlo's MySQL adapter");
  assert.equal(app.jobs.queue, "database", "agent runs are kept in the database job queue (table inferlo_jobs)");
  assert.deepEqual(map.agents.map((a) => [a.name, a.model, a.tools]), [["summarize", "fast", []]]);
});
