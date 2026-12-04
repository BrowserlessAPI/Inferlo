import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createApp, memory, mockProvider, type TranscribeRequest } from "@browserlessapi/inferlo";
import { readJson } from "@browserlessapi/inferlo/testing";
import { models } from "../src/models.ts";
import * as voiceNotes from "../src/routes/voice-notes.ts";

function upload(file: Blob, name: string) {
  const form = new FormData();
  form.append("recording", file, name);
  return form;
}

test("voice notes are transcribed and stored for the user", async () => {
  assert.match(readFileSync(new URL("../src/app.ts", import.meta.url), "utf8"), /routes:\s*\[[^\]]*voiceNotes|routes:\s*\[[^\]]*voice/, "registers the voice notes routes");
  const usage: { for?: string; kind: string }[] = [];
  const requests: TranscribeRequest[] = [];
  const app = createApp({
    models,
    routes: [voiceNotes],
    db: memory(),
    auth: { resolve: () => null },
    ai: {
      providers: { mock: mockProvider({ respond: () => "", transcribe: (r) => (requests.push(r), "Call the plumber on Monday") }) },
      models: { transcribe: "mock:speech" },
      onUsage: (u) => void usage.push(u),
    },
  });
  const a = await app.db.users.insert({ email: "a@x.io", name: "A" });
  const asA = { id: a.id, email: a.email, name: a.name, roles: [] };
  const audio = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/ogg" });
  assert.equal((await app.request("/voice-notes", { method: "POST", body: upload(audio, "note.ogg") })).status, 401);
  const note = await readJson(await app.request("/voice-notes", { method: "POST", body: upload(audio, "note.ogg"), as: asA }), 201);
  assert.equal(note.title, "Voice note");
  assert.equal(note.body, "Call the plumber on Monday");
  assert.equal(note.ownerId, a.id);
  assert.equal(requests[0]!.language, "en");
  assert.equal(requests[0]!.model, "speech");
  assert.deepEqual(usage.map((u) => [u.kind, u.for]), [["transcribe", a.id]]);
  assert.equal(await app.db.notes.count(), 1);
  assert.equal((await app.request("/voice-notes", { method: "POST", body: upload(new Blob(["hello"], { type: "text/plain" }), "a.txt"), as: asA })).status, 422);
  assert.ok([413, 422].includes((await app.request("/voice-notes", { method: "POST", body: upload(new Blob([new Uint8Array(5_000_001)], { type: "audio/ogg" }), "big.ogg"), as: asA })).status));
  assert.equal(requests.length, 1, "invalid files never reach the model");
});
