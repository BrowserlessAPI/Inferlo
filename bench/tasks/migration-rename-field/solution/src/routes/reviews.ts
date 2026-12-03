import { notFound, route, t } from "@browserlessapi/inferlo";
import { reviewNote } from "../agents.ts";

const IdParams = t.object({ id: t.uuid() });
const Review = t.object({ id: t.string(), status: t.enum(["pending", "running", "waiting", "done", "failed"]), output: t.string().nullable() });

export const startReview = route
  .post("/notes/:id/review", { params: IdParams, response: Review, summary: "Start an AI review of a note (runs in the background)", rateLimit: { max: 20, per: "hour" } })
  .handle(async ({ params, user, db, agents, status }) => {
    const note = await db.notes.get(params.id);
    if (note.authorId !== user.id) throw notFound();
    const run = await agents.start(reviewNote, { title: note.title, body: note.body ?? "" }, { for: user.id });
    status(202);
    return { id: run.id, status: run.status, output: run.output };
  });

export const getReview = route
  .get("/reviews/:id", { params: IdParams, response: Review, summary: "Get the status and result of a note review" })
  .handle(async ({ params, user, agents }) => {
    const run = await agents.get(params.id);
    if (!run || run.for !== user.id) throw notFound();
    return { id: run.id, status: run.status, output: run.output };
  });
