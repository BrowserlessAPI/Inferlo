import { route, t } from "@browserlessapi/inferlo";

export const addVoiceNote = route
  .post("/voice-notes", {
    body: t.object({ recording: t.file({ maxBytes: 5_000_000, types: ["audio/*"] }) }),
    rateLimit: { max: 20, per: "hour", by: "user" },
  })
  .handle(async ({ body, ai, db, user, status }) => {
    const { text } = await ai.transcribe({ model: "transcribe", audio: body.recording, language: "en", for: user.id });
    status(201);
    return db.notes.insert({ title: "Voice note", body: text, ownerId: user.id });
  });
