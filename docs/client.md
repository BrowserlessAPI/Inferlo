# Typed client

`inferlo client` writes a typed fetch client for the app's HTTP routes: one TypeScript file with no imports and no dependencies, for front ends (React, Vue, Svelte, mobile apps built with TypeScript), scripts and services that cannot import the app's route files. Between Inferlo services in one repository, call the routes with [`serviceClient`](services.md) instead: it reads the types from the route definitions and needs nothing generated.

```bash
npx inferlo client --out ../web/src/api.ts          # write (or update) the client
npx inferlo client --out ../web/src/api.ts --check  # in CI: fail with IL8012 when it is out of date
npx inferlo client                                  # print it
```

```ts
import { ApiError, createClient, type Routes } from "./api.ts";

const api = createClient({ baseUrl: "https://api.example.com", token: () => auth.accessToken });

const notes = await api.listNotes({ query: { limit: 50 } });
const note = await api.createNote({ body: { title: "Ship 1.0", body: "" } });
await api.updateNote({ params: { id: note.id }, body: { title: "Ship 1.0 in January" } });

type Note = Routes["getNote"]["output"];
```

## Methods

The client has one method per HTTP route, named after the route's export (`export const listNotes = route.get(...)` becomes `api.listNotes`). Routes without an export name get a name from their method and path (`GET /notes/:id` becomes `getNotesId`), and routes of [API versions](routes.md#api-versions) get the version prefix that `apiVersion()` gives their names (`v1ListNotes`, `v2ListNotes`). Two routes that end up with the same name stop the command with IL8013: export them under different names.

Each method takes the route's own shape, like the handler's `ctx` and `serviceClient`:

- `params`: the path parameters (`{ id }` for `/notes/:id`; `{ "*": "a/b.txt" }` for a wildcard route `/files/*`). Required when the path has parameters.
- `query`: the query string. Arrays are sent as repeated keys (`?tag=a&tag=b`) and dates as ISO 8601 text. Required when a query field has neither `.optional()` nor `.default()`.
- `body`: the request body, sent as JSON, or as `multipart/form-data` when the body schema has `t.file()` fields (pass a `File` or `Blob` for those).
- `signal` cancels the call, and `headers` adds headers to it, such as `{ "Idempotency-Key": crypto.randomUUID() }` for routes with `idempotency: true`.

The method's JSDoc has the route's `summary`, `description`, method and path, and `@deprecated` for [deprecated routes](routes.md#deprecating-routes), so editors and AI coding tools see them.

## Types

Types come from the route's `t.*` schemas:

- **Input** (`Routes["createNote"]["input"]`) is what the route accepts: fields with `.default()` or `.optional()` may be left out, `t.date()` takes a `Date` or ISO text, `t.file()` a `Blob`, and fields Inferlo fills in (`id`, `createdAt`, `updatedAt`, `tenantId`) are left out.
- **Output** (`Routes["getNote"]["output"]`) is the answer as JSON sends it, from the route's `response` schema: `t.date()` fields are ISO 8601 strings. A route without a `response` schema answers `unknown`, so give routes that clients use a `response` (`response: Note.row`, `response: t.array(Note.row)`, or a `t.object({ ... })` of the fields you return).
- `t.describe("...")` texts become JSDoc on the fields.

WebSocket routes (`route.ws`) and incoming webhook routes (route option `webhook`, called by other services that sign their requests) are not in the client.

## Answers and errors

- A JSON answer is returned parsed; a `204 No Content` answer is `undefined`.
- An answer that is not JSON (a stream, a file, `ai.speak(...).toResponse()`) is returned as the `Response` itself.
- An answer with status 400 or more throws `ApiError`, with `status`, `code` (the Inferlo error code, such as `IL1001` for failed validation or `IL3001` when sign-in is required), `message`, `fix`, `details` and `requestId` (the `X-Request-Id` to find the request in the server's logs).

```ts
try {
  await api.createNote({ body: { title: "" } });
} catch (error) {
  if (error instanceof ApiError && error.code === "IL1001") showErrors(error.details);
  else throw error;
}
```

## Options

```ts
createClient({
  baseUrl: "https://api.example.com", // with any path prefix the app is mounted under
  token: "...",                        // or a function called before every request, for tokens that are refreshed
  headers: { "x-client": "web" },      // sent on every request
  cookies: true,                       // browsers signed in with sessions()
  fetch: app.fetch,                    // tests: call an app in the same process
});
```

- `token` is sent as `Authorization: Bearer <token>` (API keys from `bearer()`, or access tokens checked with `jwt()`).
- `cookies: true` is for browser apps signed in with [`sessions()`](auth.md#cookie-sessions): requests send the session cookie (`credentials: "include"`), and POST, PUT, PATCH and DELETE requests send the CSRF token from the `inferlo_session_csrf` cookie in `X-CSRF-Token`. A front end on another origin also needs `createApp({ cors: { origin: "https://app.example.com", credentials: true } })`.
- `fetch` replaces `globalThis.fetch`: pass `app.fetch` to test the client against an app in the same process.

## Keep it up to date

The file starts with the command that wrote it; run that command again after changing routes and commit the result. In CI, `inferlo client --out <file> --check` changes nothing and fails with IL8012 when the file does not match the app's routes. With `--json`, the command prints `{ ok, file, written, routes }`.
