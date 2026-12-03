import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, memory, mockProvider } from "@browserlessapi/inferlo";
import { readJson } from "@browserlessapi/inferlo/testing";
import * as agents from "../src/agents.ts";
import { models } from "../src/models.ts";
import * as reviews from "../src/routes/reviews.ts";

function makeApp() {
  return createApp({
    models,
    routes: [reviews],
    agents: [agents],
    db: memory(),
    auth: { resolve: () => null },
    validateResponses: "error",
    logger: { info: () => {}, error: () => {} },
    ai: { providers: { mock: mockProvider({ respond: () => "Add a date to the title." }) }, models: { smart: "mock:test" } },
  });
}

test("a review runs in the background and only its owner can read it", async () => {
  const app = makeApp();
  const a = await app.db.users.insert({ email: "a@example.com", name: "A" });
  const b = await app.db.users.insert({ email: "b@example.com", name: "B" });
  const owner = { id: a.id, email: a.email, name: a.name, roles: [] };
  const note = await app.db.notes.insert({ title: "Meeting", body: "Talk about the plan.", authorId: a.id });

  const started = await readJson(await app.request(`/notes/${note.id}/review`, { method: "POST", as: owner }), 202);
  assert.equal(started.status, "pending");

  // In tests, app.jobs.runDue() runs queued agent runs (a worker does this in production).
  await app.jobs.runDue();
  const review = await readJson(await app.request(`/reviews/${started.id}`, { as: owner }), 200);
  assert.deepEqual(review, { id: started.id, status: "done", output: "Add a date to the title." });

  const other = await app.request(`/reviews/${started.id}`, { as: { id: b.id, email: b.email, name: b.name, roles: [] } });
  assert.equal(other.status, 404);
});
