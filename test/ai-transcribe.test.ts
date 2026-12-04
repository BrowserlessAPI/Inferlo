import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { anthropic, createAI, createApp, InferloError, mockProvider, openai, openaiCompatible, route, t, type Usage } from "../src/index.ts";
import { createAI as createAIFromEntry } from "../src/ai/public.ts";
import { readJson } from "../src/testing.ts";

// Speech to text: ai.transcribe sends a recording to an OpenAI-style /audio/transcriptions endpoint as multipart form
// data, with aliases, fallback, usage, cost and budgets like the other AI calls.

interface Call {
  url: string;
  headers: Record<string, string>;
  form: FormData;
}

function recorder(reply: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  const fetch = async (url: unknown, init?: RequestInit) => {
    const call = { url: String(url), headers: Object.fromEntries(new Headers(init!.headers).entries()), form: init!.body as FormData };
    calls.push(call);
    return reply(call, calls.length - 1);
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

const speech = (text: string, type = "audio/mpeg") => new Blob([new TextEncoder().encode(text)], { type });

describe("ai.transcribe()", () => {
  test("sends the recording to OpenAI as multipart form data and returns the text, tokens and cost", async () => {
    const { calls, fetch } = recorder(() => Response.json({ text: "Hello from the recording.", usage: { type: "tokens", input_tokens: 120, output_tokens: 8 } }));
    const usages: Usage[] = [];
    const ai = createAI({
      providers: { openai: openai({ apiKey: "sk-test", fetch }) },
      models: { transcribe: "openai:gpt-4o-mini-transcribe" },
      pricing: { "openai:gpt-4o-mini-transcribe": { input: 1.25, output: 5 } },
      onUsage: (u) => void usages.push(u),
    });
    const result = await ai.transcribe({ audio: new File([speech("abc")], "meeting.m4a", { type: "audio/mp4" }), language: "en", prompt: "Inferlo, PostgreSQL", for: "user-1" });
    assert.equal(result.text, "Hello from the recording.");
    assert.equal(calls[0]!.url, "https://api.openai.com/v1/audio/transcriptions");
    assert.equal(calls[0]!.headers.authorization, "Bearer sk-test");
    assert.equal(calls[0]!.headers["content-type"], undefined, "fetch sets the multipart boundary itself");
    const form = calls[0]!.form;
    assert.ok(form instanceof FormData);
    assert.equal(form.get("model"), "gpt-4o-mini-transcribe");
    assert.equal(form.get("language"), "en");
    assert.equal(form.get("prompt"), "Inferlo, PostgreSQL");
    assert.equal(form.get("response_format"), "json");
    const file = form.get("file") as File;
    assert.equal(file.name, "meeting.m4a");
    assert.equal(await file.text(), "abc");
    assert.equal(result.usage.kind, "transcribe");
    assert.equal(result.usage.requested, "transcribe");
    assert.equal(result.usage.model, "openai:gpt-4o-mini-transcribe");
    assert.equal(result.usage.inputTokens, 120);
    assert.equal(result.usage.outputTokens, 8);
    assert.ok(Math.abs(result.usage.cost - (120 * 1.25 + 8 * 5) / 1e6) < 1e-12);
    assert.equal(result.usage.for, "user-1");
    assert.deepEqual(usages.map((u) => u.kind), ["transcribe"]);
  });

  test("bytes need a mediaType, which names the file; whisper-1 reports seconds instead of tokens", async () => {
    const { calls, fetch } = recorder(() => Response.json({ text: "hi", usage: { type: "duration", seconds: 3 } }));
    const ai = createAI({ providers: { openai: openai({ apiKey: "k", fetch }) }, models: { transcribe: "openai:whisper-1" } });
    const result = await ai.transcribe({ audio: new TextEncoder().encode("bytes"), mediaType: "audio/wav" });
    assert.equal((calls[0]!.form.get("file") as File).name, "audio.wav");
    assert.equal(result.durationSeconds, 3);
    assert.equal(result.usage.inputTokens, 0);
    await ai.transcribe({ audio: speech("x", "audio/webm;codecs=opus") });
    assert.equal((calls[1]!.form.get("file") as File).name, "audio.webm");
  });

  test("falls back to the next model on a provider outage, on OpenAI-compatible servers too", async () => {
    const down = recorder(() => new Response("overloaded", { status: 503 }));
    const groq = recorder(() => Response.json({ text: "from groq" }));
    const ai = createAI({
      providers: { openai: openai({ apiKey: "k", fetch: down.fetch }), groq: openaiCompatible({ name: "groq", baseURL: "https://api.groq.com/openai/v1/", apiKey: "g", fetch: groq.fetch }) },
      models: { speech: ["openai:gpt-4o-transcribe", "groq:whisper-large-v3-turbo"] },
    });
    const result = await ai.transcribe({ model: "speech", audio: speech("x") });
    assert.equal(result.text, "from groq");
    assert.equal(result.usage.model, "groq:whisper-large-v3-turbo");
    assert.equal(groq.calls[0]!.url, "https://api.groq.com/openai/v1/audio/transcriptions");
    const failing = createAI({ providers: { openai: openai({ apiKey: "k", fetch: recorder(() => new Response("bad key", { status: 401 })).fetch }) }, models: { transcribe: "openai:whisper-1" } });
    await assert.rejects(failing.transcribe({ audio: speech("x") }), (e: unknown) => e instanceof InferloError && e.code === "IL5006" && /Check the API key/.test(e.fix ?? ""));
  });

  test("a provider without speech to text raises IL5005", async () => {
    const ai = createAI({ providers: { anthropic: anthropic({ apiKey: "k" }) }, models: { transcribe: "anthropic:claude-haiku-4-5" } });
    await assert.rejects(ai.transcribe({ audio: speech("x") }), (e: unknown) => e instanceof InferloError && e.code === "IL5005" && /does not support speech to text/.test(e.message));
  });

  test("invalid options raise IL5054 before any provider call", async () => {
    const mock = mockProvider({ respond: () => "" });
    const ai = createAI({ providers: { mock }, models: { transcribe: "mock:speech" } });
    const invalid = (options: unknown, pattern: RegExp) =>
      assert.rejects(ai.transcribe(options as never), (e: unknown) => e instanceof InferloError && e.code === "IL5054" && e.status === 400 && pattern.test(e.message));
    await invalid({}, /audio must be a File, a Blob/);
    await invalid({ audio: "speech.mp3" }, /audio must be a File, a Blob/);
    await invalid({ audio: new Uint8Array([1]) }, /needs mediaType/);
    await invalid({ audio: new Blob([]) }, /audio is empty/);
    await invalid({ audio: new Blob([new Uint8Array(25 * 1024 * 1024 + 1)], { type: "audio/mpeg" }) }, /more than 25 MiB/);
    await invalid({ audio: new Blob(["x"]) }, /the audio format is unknown/);
    await invalid({ audio: new Blob(["x"], { type: "text/plain" }) }, /the audio format is unknown \(text\/plain\)/);
    await invalid({ audio: speech("x"), language: "English" }, /ISO 639-1/);
    await invalid({ audio: speech("x"), prompt: "x".repeat(4001) }, /at most 4000/);
  });

  test("mockProvider reads the audio bytes as the transcript, or answers with its transcribe option", async () => {
    const ai = createAI({ providers: { mock: mockProvider({ respond: () => "" }) }, models: { transcribe: "mock:speech" } });
    assert.equal((await ai.transcribe({ audio: speech("Order 42 please") })).text, "Order 42 please");
    const custom = createAIFromEntry({ providers: { mock: mockProvider({ respond: () => "", transcribe: (r) => `${r.model} heard ${r.filename}` }) }, models: { transcribe: "mock:speech" } });
    assert.equal((await custom.transcribe({ audio: speech("x") })).text, "speech heard audio.mp3");
  });

  test("in a route: an uploaded recording is transcribed with ctx.ai, and usage is recorded for the user", async () => {
    const usages: Usage[] = [];
    const app = createApp({
      ai: { providers: { mock: mockProvider({ respond: () => "" }) }, models: { transcribe: "mock:speech" }, onUsage: (u) => void usages.push(u) },
      routes: [
        route
          .post("/voice-notes", { auth: "public", body: t.object({ recording: t.file({ maxBytes: 1_000_000, types: ["audio/*"] }) }) })
          .handle(async ({ body, ai }) => {
            const { text } = await ai.transcribe({ audio: body.recording, for: "user-9" });
            return { text };
          }),
      ],
    });
    const form = new FormData();
    form.append("recording", new File(["Call the plumber"], "note.ogg", { type: "audio/ogg" }));
    const data = await readJson<{ text: string }>(await app.request("/voice-notes", { method: "POST", body: form }), 200);
    assert.equal(data.text, "Call the plumber");
    assert.equal(usages[0]!.for, "user-9");
  });
});
