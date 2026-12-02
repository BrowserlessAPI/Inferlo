import assert from "node:assert/strict";
import { test } from "node:test";
import { isAgent, type RedisClient } from "@browserlessapi/inferlo";
import * as lib from "../src/lib/support-app.ts";

test("the app keeps agent runs in Redis", async () => {
  assert.ok(isAgent(lib.summarize), "summarize is made with agent(...)");
  assert.equal(lib.summarize.name, "summarize");
  const commands: string[][] = [];
  const redis: RedisClient = {
    sendCommand: async (args) => {
      commands.push(args.map(String));
      return null;
    },
  };
  const app = lib.createSupportApp(redis);
  assert.equal(app.name, "support");
  assert.equal(app.jobs.queue, "redis", "agent runs are kept in the Redis job queue");
  assert.deepEqual(app.describe().agents.map((a) => [a.name, a.model, a.tools]), [["summarize", "fast", []]]);
  // Starting a run writes it to Redis under the app's keys.
  await app.agents.start(lib.summarize, { text: "hello" });
  assert.ok(commands.some((c) => c[0] === "EVAL" && c.some((part) => part.startsWith("inferlo:support:jobs:job:"))), "the run is stored in Redis");
});
