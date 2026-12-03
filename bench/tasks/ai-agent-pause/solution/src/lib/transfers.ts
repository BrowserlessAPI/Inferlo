import { agent, pause, t, tool, type AppAgents } from "@browserlessapi/inferlo";

export const transfer = tool("transfer", {
  description: "Transfer an amount of money",
  input: t.object({ amount: t.number() }),
}).handle(({ input, decision }) => {
  if (input.amount > 1000 && !decision) pause(`A transfer of ${input.amount} needs approval.`);
  if (decision && !decision.approve) return { transferred: 0, note: decision.note ?? null };
  return { transferred: input.amount };
});

export const payouts = agent("payouts", {
  model: "smart",
  tools: [transfer],
  input: t.object({ amount: t.number() }),
});

export async function approve(app: { agents: AppAgents }, runId: string) {
  return app.agents.resume(runId, { approve: true });
}
