import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, memory } from "@browserlessapi/inferlo";
import { readJson } from "@browserlessapi/inferlo/testing";
import { models } from "../src/models.ts";
import * as notes from "../src/routes/notes.ts";

// Written by inferlo add test notes, then renamed: the checks every route needs. Add tests of what each route does, signed in
// with { as: member } (create the rows it reads with app.db first), and for AI calls pass ai: { providers: { mock:
// mockProvider({ respond: () => "..." }) }, models: { fast: "mock:test" } } to createApp.
function makeApp() {
  return createApp({ models, routes: [notes], db: memory(), auth: { resolve: () => null }, validateResponses: "error" });
}

const member = { id: "00000000-0000-4000-8000-0000000000aa", email: "member@example.com", name: "Member", roles: [] as string[] };

test("createNote needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await app.request("/notes", { method: "POST" })).status, 401);
});

test("createNote refuses a body without its required fields", async () => {
  const app = makeApp();
  const res = await app.request("/notes", { method: "POST", json: {}, as: member });
  assert.equal(res.status, 422);
  assert.equal((await readJson(res, 422)).error.code, "IL1001");
});

test("deleteNote needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await app.request("/notes/00000000-0000-4000-8000-000000000000", { method: "DELETE" })).status, 401);
});

test("getNote needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await app.request("/notes/00000000-0000-4000-8000-000000000000", { method: "GET" })).status, 401);
});

test("listNotes needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await app.request("/notes", { method: "GET" })).status, 401);
});

test("summarizeNote needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await app.request("/notes/00000000-0000-4000-8000-000000000000/summary", { method: "POST" })).status, 401);
});

test("updateNote needs a signed-in user", async () => {
  const app = makeApp();
  assert.equal((await app.request("/notes/00000000-0000-4000-8000-000000000000", { method: "PATCH" })).status, 401);
});
