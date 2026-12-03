import { route, t } from "@browserlessapi/inferlo";

// ctx.agents only sees the runs of the signed-in user's organisation (tenant).
export const listApprovals = route
  .get("/approvals", { auth: "admin", summary: "Agent runs of my organisation that wait for a decision" })
  .handle(async ({ agents }) => (await agents.waiting()).map((run) => run.id));

export const decideApproval = route
  .post("/approvals/:id", {
    auth: "admin",
    params: t.object({ id: t.uuid() }),
    body: t.object({ approve: t.boolean(), note: t.string().max(2000).optional() }),
    summary: "Approve or refuse what an agent run waits for",
  })
  .handle(async ({ params, body, agents }) => {
    const run = await agents.resume(params.id, body);
    return { id: run.id, status: run.status };
  });
