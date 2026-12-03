import { agentFinished, job, on } from "@browserlessapi/inferlo";

export const finishedRuns: { id: string; agent: string; status: "done" | "failed"; output: string | null }[] = [];

export const recordFinishedRun = job("record-finished-run", { input: agentFinished.payload }).handle(({ input }) => {
  finishedRuns.push({ id: input.id, agent: input.agent, status: input.status, output: input.output });
});

export const subscriptions = [on(agentFinished, recordFinishedRun)];
