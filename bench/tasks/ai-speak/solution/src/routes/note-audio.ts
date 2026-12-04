import { httpError, route, t } from "@browserlessapi/inferlo";

export const noteAudio = route
  .get("/notes/:id/audio", { params: t.object({ id: t.uuid() }), rateLimit: { max: 30, per: "hour", by: "user" } })
  .handle(async ({ params, ai, db, user }) => {
    const note = await db.notes.findOne({ id: params.id, ownerId: user.id });
    if (!note) throw httpError(404, "Note not found");
    const speech = await ai.speak({ model: "speech", text: note.body.slice(0, 4096), voice: "coral", format: "mp3", for: user.id });
    return speech.toResponse();
  });
