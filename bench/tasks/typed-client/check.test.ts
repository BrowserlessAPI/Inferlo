import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bearer, createApp, memory } from "@browserlessapi/inferlo";
import { models } from "../src/models.ts";
import * as notes from "../src/routes/notes.ts";
import { noteTitles } from "../src/note-titles.ts";

let aId = "";

test("lists titles through the typed client, empty when signed out", async () => {
  const source = readFileSync(new URL("../src/note-titles.ts", import.meta.url), "utf8");
  assert.match(source, /createClient\(/, "uses createClient from src/client.ts");
  assert.doesNotMatch(source, /\bfetch\(/, "does not call fetch by hand");
  const app = createApp({
    models,
    routes: [notes],
    db: memory(),
    auth: bearer((token) => (token === "t-a" ? { id: aId, email: "a@x.io", name: "A", roles: [] } : null)),
  });
  const a = await app.db.users.insert({ email: "a@x.io", name: "A" });
  aId = a.id;
  const b = await app.db.users.insert({ email: "b@x.io", name: "B" });
  for (const title of ["one", "two", "three"]) await app.db.notes.insert({ title, body: "", ownerId: a.id });
  await app.db.notes.insert({ title: "not mine", body: "", ownerId: b.id });
  const seen: string[] = [];
  const fetch = (r: Request) => (seen.push(r.url), app.fetch(r));
  const titles = await noteTitles({ baseUrl: "http://api.test", token: "t-a", fetch }, 2);
  assert.equal(titles.length, 2);
  assert.ok(titles.every((t) => ["one", "two", "three"].includes(t)));
  assert.match(seen[0]!, /limit=2/);
  assert.deepEqual(await noteTitles({ baseUrl: "http://api.test", fetch }, 5), []);
  await assert.rejects(noteTitles({ baseUrl: "http://api.test", token: "t-a", fetch }, 500), (e: Error & { status?: number }) => e.status === 422);
});
