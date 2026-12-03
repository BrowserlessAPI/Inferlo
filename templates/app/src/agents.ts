import { agent, t } from "@browserlessapi/inferlo";

// A durable agent: each run is a background job whose steps are stored, so it continues after a restart or deploy.
// Start runs with ctx.agents.start(reviewNote, input, { for: user.id }) and read them with ctx.agents.get(id).
export const reviewNote = agent("review-note", {
  model: "smart",
  system: "You review a short note. Suggest up to three concrete improvements, in plain text.",
  input: t.object({ title: t.string(), body: t.string() }),
  maxSteps: 5,
  summary: "Suggests improvements to a note",
});
