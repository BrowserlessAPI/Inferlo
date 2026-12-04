import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createApp, memory, mockProvider, type SpeakRequest } from "@browserlessapi/inferlo";
import { models } from "../src/models.ts";
import * as noteAudio from "../src/routes/note-audio.ts";

test("the owner hears the note; others get 404", async () => {
  assert.match(readFileSync(new URL("../src/app.ts", import.meta.url), "utf8"), /routes:\s*\[[^\]]*(noteAudio|audio)/i, "registers the note audio routes");
  const usage: { for?: string; kind: string }[] = [];
  const requests: SpeakRequest[] = [];
  const app = createApp({
    models,
    routes: [noteAudio],
    db: memory(),
    auth: { resolve: () => null },
    ai: {
      providers: { mock: mockProvider({ respond: () => "", speak: (r) => (requests.push(r), `audio of: ${r.text}`) }) },
      models: { speech: "mock:tts" },
      onUsage: (u) => void usage.push(u),
    },
  });
  const a = await app.db.users.insert({ email: "a@x.io", name: "A" });
  const b = await app.db.users.insert({ email: "b@x.io", name: "B" });
  const note = await app.db.notes.insert({ title: "Plan", body: "Ship on Friday", ownerId: a.id });
  const asA = { id: a.id, email: a.email, name: a.name, roles: [] };
  const asB = { id: b.id, email: b.email, name: b.name, roles: [] };
  assert.equal((await app.request(`/notes/${note.id}/audio`)).status, 401);
  assert.equal((await app.request(`/notes/${note.id}/audio`, { as: asB })).status, 404);
  const response = await app.request(`/notes/${note.id}/audio`, { as: asA });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.equal(await response.text(), "audio of: Ship on Friday");
  assert.equal(requests[0]!.voice, "coral");
  assert.equal(requests[0]!.format, "mp3");
  assert.equal(requests[0]!.model, "tts");
  assert.deepEqual(usage.map((u) => [u.kind, u.for]), [["speak", a.id]]);
});
