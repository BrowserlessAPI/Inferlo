import { agent, model, t, tool } from "@browserlessapi/inferlo";

export const Ticket = model("tickets", { title: t.string(), requestedBy: t.string() }, { tenant: true });

export const openTicket = tool("openTicket", { description: "Open a support ticket", input: t.object({ title: t.string() }) }).handle(async ({ input, run }) => {
  if (!run) throw new Error("openTicket is a tool of the helpdesk agent.");
  if (!run.for) throw new Error("Start helpdesk runs with { for: user.id }.");
  return (run.db as any).tickets.insert({ title: input.title, requestedBy: run.for });
});

export const helpdesk = agent("helpdesk", {
  model: "smart",
  system: "Open a ticket for the user's problem, then confirm it.",
  tools: [openTicket],
  input: t.object({ title: t.string() }),
});
