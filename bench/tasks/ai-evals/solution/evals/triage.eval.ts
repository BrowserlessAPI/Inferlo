import { evalSuite, t } from "@browserlessapi/inferlo";

export default evalSuite("triage", {
  model: "fast",
  system: "Classify the support ticket.",
  threshold: 2 / 3,
  cases: [
    { prompt: "My card was charged twice", expect: { schema: t.object({ category: t.enum(["billing", "bug", "other"]) }) } },
    { prompt: "Reply with the word ok", expect: { exact: "ok" } },
    { prompt: "The app crashes when I log in", expect: { judge: "Says the ticket is about a bug." } },
  ],
});
