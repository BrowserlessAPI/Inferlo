# Durable agents

An agent is a model that calls tools in a loop until it has an answer. `ai.generate({ tools })` does that inside one request; `agent()` does it as a background job whose every step is stored as it happens, so a run that stops (a deploy, a crash, a provider outage) continues from its last stored step without calling the model or a finished tool again. Use it for work that takes longer than a request or must not be lost.

```ts
// src/agents.ts
import { agent, t } from "@browserlessapi/inferlo";
import { getOrder, refundOrder } from "./tools.ts"; // tool(name, { description, input }).handle(fn)

export const support = agent("support", {
  model: "smart",
  system: "You answer order questions. Look the order up before you answer.",
  tools: [getOrder, refundOrder],
  maxSteps: 10,
  input: t.object({ question: t.string().max(4000), orderId: t.uuid() }),
});
```

```ts
// src/app.ts
import * as agents from "./agents.ts";

export const app = createApp({ models, routes, ai, agents: [agents], jobQueue: { store: "database" } });

// a route handler: start a run and answer at once
export const ask = route.post("/support", { body: t.object({ question: t.string(), orderId: t.uuid() }) }).handle(async ({ body, agents, user, status }) => {
  const run = await agents.start(support, body, { for: user.id });
  status(202);
  return { id: run.id };
});

// another route: read the run (app.agents.get(id) anywhere else)
export const status = route.get("/support/:id", { params: t.object({ id: t.uuid() }) }).handle(async ({ params, agents, user }) => {
  const run = await agents.get(params.id); // { status, steps, usage, output, error, ... } or null
  if (!run || run.for !== user.id) throw notFound("No such run.");
  return { status: run.status, output: run.output };
});
```

- **Definition.** `agent(name, { input, model, system, tools, maxSteps, retries, summary })` is a plain value, registered with `createApp({ agents })` (agents, arrays or modules). The name is lowercase letters, digits and dashes. `input` is checked when a run starts and given to the model as the first user message: JSON, or the string itself for `t.string()`. Invalid definitions raise IL5045; two agents with one name, or starting one that is not registered, IL5046.
- **Tools** are function tools made with `tool(name, { description, input }).handle(fn)` (see [Tools](ai.md#tools-let-the-model-call-your-functions)). Routes cannot be agent tools: a background run has no signed-in user for them to run as. Failed tool results (`httpError`, unknown tools, invalid arguments) go back to the model, as with `ai.generate`. Tools get the run's `db`, `jobs`, `events` and `cache` in `run` (see [The run's context in tools](#the-runs-context-in-tools)).
- **Starting runs.** `ctx.agents.start(agent, input, { for, runAt, tenantId })` in a route handler (or `app.agents.start` anywhere) queues the run and returns it with status `"pending"`. `for` is who the usage is recorded for, and budgets apply to every model call of the run. A run started in a request with a tenant keeps that tenant, like `ctx.jobs.enqueue`.
- **Where runs happen.** A run is a job: it runs wherever jobs run (`inferlo worker`, `app.jobs.start()`, `app.jobs.runDue()` in tests). Agent jobs are not in `app.jobs.list`; `app.agents.list` and `inferlo describe` (`agents`) list the agents.
- **Stored steps.** After every model call and every tool result, the run's steps are stored with its job. When an attempt fails (a provider error, a tool that throws something other than `httpError`), the run is retried with the job backoff (`retries`, default 3) and continues where it stopped: the model is not asked again for a step it already answered, and a tool whose result was stored does not run again. A tool that was running when the process stopped has no stored result, so it runs again: make tools that change things safe to repeat (an idempotency key, a check that the work is already done).
- **Tenants.** In a request with a tenant, `ctx.agents` sees only that tenant's runs: `get` returns null for others, `resume` raises IL5049 and `waiting` leaves them out. `app.agents` sees every run.
- **Reading a run.** `ctx.agents.get(id)` (or `app.agents.get(id)`) returns `{ id, agent, status, input, for, steps, usage, output, error, attempts, tenantId, createdAt, updatedAt }`, or null for an unknown id. `status` is `"pending"` (queued, or waiting for a retry, with `error`), `"running"`, `"done"` (with `output`, the final answer) or `"failed"` (with `error`). Each step has the model's `text`, its finished `toolCalls` (`name`, `input`, `status`, `output`, `isError`) and its `usage`; `usage` has the totals and the cost.
- **Step limit.** `maxSteps` (default 10, at most 100) is the most model calls of a run. A run whose model is still calling tools at the limit fails at once with IL5010, without retries.
- **Stores.** Steps are kept by the job store: the default memory store (development and tests), `jobQueue: { store: "database" }` on Postgres or MySQL (column `state` of `inferlo_jobs`, `jsonb` on Postgres and `JSON` on MySQL, added to existing tables on first use), `jobQueue: { store: "redis" }` (field `state` of the run's hash; waiting runs never expire, finished runs expire like other finished jobs) and [`bullmqJobStore(queue, worker)`](jobs.md#bullmq) (the job's data; a waiting run is a delayed job that only `resume` moves on). Other job stores raise IL5047 when the app has agents.

## The run's context in tools

A tool of a durable agent gets `run`: the run's `id`, its `agent` name, `for` (who the run was started for) and `tenantId`, and the same clients a job gets: `db` scoped to the run's tenant, `jobs`, `events`, `cache`, `storage`, `mail`, `sockets`, `audit`, `ai` and `attempt`. Tools read and change app data through it, so they need no module-level database client and cannot see another tenant's rows.

```ts
// src/tools.ts
import { httpError, t, tool } from "@browserlessapi/inferlo";
import { ticketOpened } from "./events.ts";

export const openTicket = tool("openTicket", {
  description: "Open a support ticket for the user the run works for",
  input: t.object({ title: t.string().max(200) }),
}).handle(async ({ input, run }) => {
  if (!run?.for) throw httpError(400, "openTicket needs a run started with { for: user.id }.");
  const ticket = await run.db.tickets.insert({ title: input.title, requestedBy: run.for }); // stamped with the run's tenant
  await run.events.publish(ticketOpened, { ticketId: ticket.id }); // subscribed jobs run in the run's tenant
  return { id: ticket.id };
});
```

- `run` is set only when an agent run calls the tool. In `ai.generate` and the framework integrations it is undefined, so a tool shared between both checks it (`if (!run) ...`) or uses the route's own `ctx` there.
- `run.db` is scoped like a job's `ctx.db`: a run started in a request with a tenant (or with `tenantId`) reads and writes only that tenant's rows of tenant-scoped models; a run without a tenant raises IL4027 for them. Jobs queued and events published through `run` keep the run's tenant.
- `run.id` is the run's id (`app.agents.get(run.id)`), and `run.attempt` the attempt that is running: a tool that was running when the process stopped runs again on the next attempt, so use `run.id` with the tool call's input as an idempotency key for work that must happen once.
- The type is `AgentToolRun` (exported), for helpers that tools call.

## Human approval

List the tools that may only run after a person agrees in `approval` (they must also be in `tools`). When the model calls one, the run stops with status `"waiting"` and the call stored, and nothing else happens until someone decides:

```ts
export const support = agent("support", {
  model: "smart",
  tools: [getOrder, refundOrder],
  approval: [refundOrder],
  input: t.object({ question: t.string(), orderId: t.uuid() }),
});

// admin routes: list what waits, then decide
export const pending = route.get("/admin/approvals", { auth: "admin" }).handle(({ agents }) => agents.waiting());
export const decide = route
  .post("/admin/approvals/:id", { auth: "admin", params: t.object({ id: t.uuid() }), body: t.object({ approve: t.boolean(), note: t.string().max(2000).optional() }) })
  .handle(({ params, body, agents }) => agents.resume(params.id, body));
```

- `run.approval` is `{ toolCallId, name, input }` while a run waits: the call and the arguments the model chose. Tool calls before it in the same step have already run.
- `app.agents.resume(id, { approve: true })` runs the call; `{ approve: false, note }` sends the model a failed tool result instead (status 403, `{ error: "not_approved", message, note }`), so it can answer without it. Either way the run is queued to continue (status `"pending"`) and the next worker poll, on any instance, picks it up. Each approval call is decided once: resuming a run that is not waiting raises IL5050 (409), an unknown id IL5049 (404), and a decision that is not `{ approve: boolean, note? }` (a note of at most 2000 characters) IL5048 (400).
- `app.agents.waiting({ limit })` lists the waiting runs, longest waiting first (default 100, at most 1000).
- Waiting runs are stored like every other step, so they survive restarts and deploys, and they are never claimed by a worker until resumed. In `app.jobs.runDue()`, an attempt that stops to wait counts as `done`. `inferlo describe` lists each agent's `approval` tools.

## Pausing from a tool

When only some calls of a tool need a person (a transfer above a limit, a refund for a customer flagged for fraud), the tool decides: `pause(reason)` stops the run as `"waiting"` with the reason stored, and after `app.agents.resume(id, { approve, note })` the tool runs again with the same input and the decision in `decision`:

```ts
import { pause, t, tool } from "@browserlessapi/inferlo";

export const transfer = tool("transfer", { description: "Move money between accounts", input: t.object({ amount: t.number(), to: t.string() }) }).handle(
  async ({ input, decision }) => {
    if (input.amount > 1000 && !decision) pause(`Transfer of ${input.amount} EUR to ${input.to} needs a second person.`);
    if (decision && !decision.approve) return { transferred: false, reason: decision.note ?? "Refused." };
    return moveMoney(input);
  },
);
```

- `run.approval` is `{ toolCallId, name, input, reason }` while the run waits, and `app.agents.waiting()` lists it with the runs that wait for `approval` tools. Resuming works the same way (IL5048, IL5049 and IL5050 included).
- `decision` is `{ approve, note }`, the person's decision. It is undefined on a call's first run, so a tool that does not pause runs once as usual. Unlike an `approval` tool, a refused pause is not answered for the tool: the tool runs again and returns what the model should get. A tool may pause again on that run (a second check); each pause is decided once.
- An `approval` tool gets its approval as `decision` too, and a refusal of a pause it makes goes to the tool, not to the model as `not_approved`.
- Call `pause()` before the tool changes anything: the tool's next run starts from the beginning. `pause()` works only in tools of a durable agent; in `ai.generate` and the framework integrations it raises IL5051 (the call fails), and a reason that is empty or longer than 2000 characters raises IL5052.

## When a run finishes

Every run that ends publishes the [event](jobs.md#events) `agent.finished`. Subscribe jobs to it to tell someone, store the answer or start the next step:

```ts
// src/jobs.ts
import { agentFinished, job, on } from "@browserlessapi/inferlo";

export const tellCustomer = job("tell-customer", { input: agentFinished.payload }).handle(async ({ input, db, mail }) => {
  if (input.agent !== "support" || input.status !== "done" || !input.for) return;
  const user = await db.users.find(input.for); // runs were started with { for: user.id }
  if (user) await mail.send({ to: user.email, subject: "Your question was answered", text: input.output ?? "" });
});

export const subscriptions = [on(agentFinished, tellCustomer)];
```

- The payload (type `AgentFinished`) is `{ id, agent, status, output, error, for, usage }`: `status` is `"done"` (with `output`, the final answer) or `"failed"` (with `error`, `output` is null), `id` is the run id for `app.agents.get(id)`, and `usage` has the run's token totals and cost.
- It is published once per run, when the run is done or its last attempt failed (an attempt that is retried, or a run that waits for a person, publishes nothing). The event id is the run id, so a run that is retried after publishing it queues the subscribed jobs only once. The subscribed jobs run in the run's tenant.
- A run whose worker process stopped during its last attempt is marked failed by the next claim without running again, so it publishes no event; `app.agents.get(id)` shows it as `"failed"`.
- One event covers every agent: check `input.agent` in the job. With an [events transport](jobs.md#between-services), every subscribed service gets it.

## Testing agents

In tests, run agents with `app.jobs.runDue()` and a `mockProvider` that answers from the conversation:

```ts
const app = createApp({ ai: { providers: { mock: mockProvider({ respond: (r) => (r.messages.some((m) => m.role === "tool") ? "Refunded." : { toolCalls: [{ name: "refundOrder", input: { orderId } }] }) }) }, models: { smart: "mock:m" } }, agents: [support] });
const { id } = await app.agents.start(support, { question: "Refund it", orderId });
await app.jobs.runDue();
assert.equal((await app.agents.get(id))!.output, "Refunded.");
```
