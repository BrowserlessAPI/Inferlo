import { evalSuite } from "@browserlessapi/inferlo";
import { reviewNote } from "../src/agents.ts";

// Run with: npm run evals (calls the real models in src/app.ts, so it needs provider keys and costs a little).
// Each case is a prompt (or a durable agent and its input) and what a good answer looks like; the run fails when
// fewer than threshold of them pass.
export default evalSuite("review-note", {
  model: "smart",
  system: "You review a short note. Suggest up to three concrete improvements, in plain text.",
  threshold: 0.8,
  cases: [
    {
      name: "mentions the missing date",
      prompt: JSON.stringify({ title: "Team meeting", body: "We meet to plan the release." }),
      expect: { judge: "Points out that the note does not say when the meeting is." },
    },
    {
      name: "at most three suggestions",
      prompt: JSON.stringify({ title: "Groceries", body: "milk eggs bread" }),
      expect: { judge: "Gives no more than three suggestions, in plain text without headings." },
    },
    {
      name: "the agent answers in one step",
      agent: reviewNote,
      input: { title: "Launch", body: "Ship it." },
      expect: { maxSteps: 1, judge: "Suggests saying what is launched and when." },
    },
  ],
});
