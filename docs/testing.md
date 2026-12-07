# Testing

Tests call the app in-process with `app.request`, so there is no server or port.

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, memory, mockProvider } from "@browserlessapi/inferlo";
import { readJson } from "@browserlessapi/inferlo/testing";
import { models } from "../src/models.ts";
import * as notes from "../src/routes/notes.ts";

test("creates a note", async () => {
  const app = createApp({ models, routes: [notes], db: memory(), auth: { resolve: () => null } });
  const owner = await app.db.users.insert({ email: "a@example.com", name: "A" });
  const user = { id: owner.id, email: owner.email, name: owner.name, roles: [] };

  const res = await app.request("/notes", { method: "POST", json: { title: "Hi" }, as: user });
  const note = await readJson(res, 201);
  assert.equal(note.title, "Hi");
});
```

- `as: user` runs the request as that user and skips `auth.resolve`. It only works through `app.request`, never over HTTP.
- `readJson(res, status)` checks the status and includes the body in the failure message.
- `memory()` gives every test a fresh database.
- `mockProvider({ respond })` makes AI calls deterministic.
- `readEvents(res)` parses streaming (SSE) responses.
- `createApp({ validateResponses: "error" })` makes an answer that does not match the route's `response` schema fail with 500 IL2016, so tests catch it (outside production the default only logs it; see [Response validation](routes.md#response-validation)).

To check that a file exports what it should, each kind of definition has a type guard: `isRoute`, `isModule`, `isJob`, `isCron`, `isEvent`, `isPermissions`, `isTool`, `isAgent` and `isEvalSuite`. They are true only for values made with `route`, `module`, `job`, `cron`, `event`, `permissions`, `tool(...).handle(...)`, `agent` and `evalSuite`.

```ts
import { isAgent, isEvalSuite } from "@browserlessapi/inferlo";
import * as agents from "../src/agents.ts";
import * as evals from "../evals/support.eval.ts";

assert.ok(isAgent(agents.support), "support is made with agent(...)");
const suites = Object.values(evals).filter(isEvalSuite);
```

Run with `node --test` or `bun test`.
