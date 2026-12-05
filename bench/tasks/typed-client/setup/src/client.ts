// Typed client for proj 0.1.0, written by `inferlo client --out src/client.ts`. Do not edit: run the command again after changing routes.

export interface ClientOptions {
  /** Where the API is reached, with any path prefix it is mounted under: "https://api.example.com". */
  baseUrl: string;
  /** Sent as Authorization: Bearer <token>. A function is called before every request (for tokens that are refreshed). */
  token?: string | (() => string | undefined | null | Promise<string | undefined | null>);
  /** Headers sent on every request. */
  headers?: Record<string, string>;
  /**
   * Browser apps signed in with sessions(): sends the session cookie (credentials: "include") and, on POST, PUT, PATCH
   * and DELETE, the CSRF token from the inferlo_session_csrf cookie in the X-CSRF-Token header.
   */
  cookies?: boolean;
  /** The fetch to use. Default globalThis.fetch; pass app.fetch to call an app in the same process (tests). */
  fetch?: (request: Request) => Promise<Response>;
}

/** Options of one call, next to its params, query and body. */
export interface CallOptions {
  /** Cancels the call. */
  signal?: AbortSignal;
  /** Headers for this call, such as { "Idempotency-Key": crypto.randomUUID() }. */
  headers?: Record<string, string>;
}

/** An error answer from the API (status 400 or more), with the Inferlo error code, message and fix. */
export class ApiError extends Error {
  /** The HTTP status. */
  readonly status: number;
  /** The Inferlo error code, such as "IL1001" (validation failed) or "IL3001" (sign in required). */
  readonly code: string;
  readonly fix: string | undefined;
  readonly details: unknown;
  /** The X-Request-Id of the answer, to find the request in the server's logs. */
  readonly requestId: string | undefined;
  constructor(status: number, code: string, message: string, fix: string | undefined, details: unknown, requestId: string | undefined) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fix = fix;
    this.details = details;
    this.requestId = requestId;
  }
}

type Input = { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown } & CallOptions;

function text(value: unknown): string {
  return value instanceof Date ? value.toISOString() : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
}

function csrfToken(): string | undefined {
  const cookie = (globalThis as { document?: { cookie?: string } }).document?.cookie ?? "";
  const match = /(?:^|;\s*)inferlo_session_csrf=([^;]*)/.exec(cookie);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

async function call(options: ClientOptions, method: string, path: string, multipart: boolean, input: Input = {}): Promise<unknown> {
  const filled = path.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => {
    const value = input.params?.[name];
    if (value === undefined || value === null || value === "") throw new TypeError(`${method} ${path} needs params.${name}.`);
    return encodeURIComponent(text(value));
  }).replace(/\/\*$/, () => {
    // A wildcard route (/files/*): params["*"] is the rest of the path, each segment encoded.
    const rest = input.params?.["*"];
    if (rest === undefined || rest === null) throw new TypeError(`${method} ${path} needs params["*"].`);
    return "/" + text(rest).split("/").map(encodeURIComponent).join("/");
  });
  const url = new URL(options.baseUrl.replace(/\/+$/, "") + filled);
  for (const [name, value] of Object.entries(input.query ?? {})) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(name, text(item));
  }
  const headers: Record<string, string> = { accept: "application/json", ...options.headers, ...input.headers };
  const token = typeof options.token === "function" ? await options.token() : options.token;
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.cookies && method !== "GET") {
    const csrf = csrfToken();
    if (csrf) headers["x-csrf-token"] = csrf;
  }
  let body: BodyInit | undefined;
  if (input.body !== undefined && method !== "GET") {
    if (multipart) {
      const form = new FormData();
      for (const [name, value] of Object.entries(input.body as Record<string, unknown>)) {
        if (value === undefined) continue;
        for (const item of Array.isArray(value) && value.some((v) => v instanceof Blob) ? value : [value]) {
          form.append(name, item instanceof Blob ? item : text(item));
        }
      }
      body = form;
    } else {
      headers["content-type"] = "application/json";
      body = JSON.stringify(input.body);
    }
  }
  const init: RequestInit = { method, headers, body: body ?? null, signal: input.signal ?? null };
  if (options.cookies) init.credentials = "include";
  const request = new Request(url, init);
  const response = await (options.fetch ?? ((r: Request) => globalThis.fetch(r)))(request);
  const json = (response.headers.get("content-type") ?? "").includes("json");
  if (!response.ok) {
    const answer = json ? ((await response.json().catch(() => undefined)) as { error?: { code?: string; message?: string; fix?: string; details?: unknown } } | undefined) : undefined;
    const error = answer?.error;
    throw new ApiError(response.status, error?.code ?? `HTTP_${response.status}`, error?.message ?? `${method} ${path} answered ${response.status}.`, error?.fix, error?.details, response.headers.get("x-request-id") ?? undefined);
  }
  if (response.status === 204 || response.status === 205) return undefined;
  if (json) return response.json();
  // Streams, files and other answers that are not JSON: the Response itself.
  return response;
}

/** Each route's input ({ params, query, body }) and output (the JSON answer). */
export interface Routes {
  /** POST /notes */
  createNote: {
    input: {
      body: {
        title: string;
        body?: string;
      };
    };
    output: {
      id: string;
      createdAt: string;
      updatedAt: string;
      title: string;
      body: string;
      ownerId: string;
    };
  };
  /** DELETE /notes/:id */
  deleteNote: {
    input: {
      params: {
        id: string;
      };
    };
    output: unknown;
  };
  /** GET /notes/:id */
  getNote: {
    input: {
      params: {
        id: string;
      };
    };
    output: {
      id: string;
      createdAt: string;
      updatedAt: string;
      title: string;
      body: string;
      ownerId: string;
    };
  };
  /** GET /notes */
  listNotes: {
    input: {
      query?: {
        limit?: number;
        offset?: number;
      };
    };
    output: Array<{
      id: string;
      createdAt: string;
      updatedAt: string;
      title: string;
      body: string;
      ownerId: string;
    }>;
  };
  /** POST /notes/:id/summary */
  summarizeNote: {
    input: {
      params: {
        id: string;
      };
    };
    output: {
      /** One or two sentences */
      summary: string;
    };
  };
  /** PATCH /notes/:id */
  updateNote: {
    input: {
      params: {
        id: string;
      };
      body: {
        title?: string;
        body?: string;
      };
    };
    output: {
      id: string;
      createdAt: string;
      updatedAt: string;
      title: string;
      body: string;
      ownerId: string;
    };
  };
  /** GET /reviews/:id */
  getReview: {
    input: {
      params: {
        id: string;
      };
    };
    output: {
      id: string;
      status: "pending" | "running" | "waiting" | "done" | "failed";
      output: string | null;
    };
  };
  /** POST /notes/:id/review */
  startReview: {
    input: {
      params: {
        id: string;
      };
    };
    output: {
      id: string;
      status: "pending" | "running" | "waiting" | "done" | "failed";
      output: string | null;
    };
  };
}

export interface Client {
  /** Create a note (POST /notes) */
  createNote(input: Routes["createNote"]["input"] & CallOptions): Promise<Routes["createNote"]["output"]>;
  /** Delete a note (DELETE /notes/:id) */
  deleteNote(input: Routes["deleteNote"]["input"] & CallOptions): Promise<Routes["deleteNote"]["output"]>;
  /** Get one note (GET /notes/:id) */
  getNote(input: Routes["getNote"]["input"] & CallOptions): Promise<Routes["getNote"]["output"]>;
  /** List my notes (GET /notes) */
  listNotes(input?: Routes["listNotes"]["input"] & CallOptions): Promise<Routes["listNotes"]["output"]>;
  /** Summarize a note with AI (POST /notes/:id/summary) */
  summarizeNote(input: Routes["summarizeNote"]["input"] & CallOptions): Promise<Routes["summarizeNote"]["output"]>;
  /** Update a note (PATCH /notes/:id) */
  updateNote(input: Routes["updateNote"]["input"] & CallOptions): Promise<Routes["updateNote"]["output"]>;
  /** Get the status and result of a note review (GET /reviews/:id) */
  getReview(input: Routes["getReview"]["input"] & CallOptions): Promise<Routes["getReview"]["output"]>;
  /** Start an AI review of a note (runs in the background) (POST /notes/:id/review) */
  startReview(input: Routes["startReview"]["input"] & CallOptions): Promise<Routes["startReview"]["output"]>;
}

const routes: Record<string, readonly [method: string, path: string, multipart: boolean]> = {
  createNote: ["POST", "/notes", false],
  deleteNote: ["DELETE", "/notes/:id", false],
  getNote: ["GET", "/notes/:id", false],
  listNotes: ["GET", "/notes", false],
  summarizeNote: ["POST", "/notes/:id/summary", false],
  updateNote: ["PATCH", "/notes/:id", false],
  getReview: ["GET", "/reviews/:id", false],
  startReview: ["POST", "/notes/:id/review", false],
};

/** A typed client for the API: one method per route. */
export function createClient(options: ClientOptions): Client {
  const client: Record<string, (input?: Input) => Promise<unknown>> = {};
  for (const [name, [method, path, multipart]] of Object.entries(routes)) client[name] = (input?: Input) => call(options, method, path, multipart, input);
  return client as unknown as Client;
}
