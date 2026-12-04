import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { anthropic, createAI, createApp, InferloError, memoryStorage, mockProvider, openai, openaiCompatible, route, t, type Usage } from "../src/index.ts";
import { createAI as createAIFromEntry } from "../src/ai/public.ts";

// Text to speech: ai.speak posts the text to an OpenAI-style /audio/speech endpoint and streams the audio back, with
// aliases, fallback, usage and budgets like the other AI calls.

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function recorder(reply: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = async (url: unknown, init?: RequestInit) => {
    const call = { url: String(url), headers: Object.fromEntries(new Headers(init!.headers).entries()), body: JSON.parse(String(init!.body)) };
    calls.push(call);
    return reply(call);
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

/** An audio answer that arrives in two chunks. */
const audio = () =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    }),
    { headers: { "content-type": "audio/mpeg" } },
  );

describe("ai.speak()", () => {
  test("posts the text to OpenAI and streams the audio back", async () => {
    const { calls, fetch } = recorder(audio);
    const usages: Usage[] = [];
    const ai = createAI({ providers: { openai: openai({ apiKey: "sk-test", fetch }) }, models: { speech: "openai:gpt-4o-mini-tts" }, onUsage: (u) => void usages.push(u) });
    const speech = await ai.speak({ text: "Your order has shipped.", voice: "coral", instructions: "Friendly and calm.", speed: 1.1, for: "user-1" });
    assert.equal(calls[0]!.url, "https://api.openai.com/v1/audio/speech");
    assert.equal(calls[0]!.headers.authorization, "Bearer sk-test");
    assert.deepEqual(calls[0]!.body, { model: "gpt-4o-mini-tts", input: "Your order has shipped.", voice: "coral", response_format: "mp3", instructions: "Friendly and calm.", speed: 1.1 });
    assert.equal(speech.mediaType, "audio/mpeg");
    assert.deepEqual(new Uint8Array(await (await speech.blob()).arrayBuffer()), new Uint8Array([1, 2, 3, 4, 5]));
    assert.equal(speech.usage.kind, "speak");
    assert.equal(speech.usage.requested, "speech");
    assert.equal(speech.usage.model, "openai:gpt-4o-mini-tts");
    assert.equal(speech.usage.for, "user-1");
    assert.deepEqual(usages.map((u) => u.kind), ["speak"]);
  });

  test("defaults: voice alloy and mp3; formats set the media type; toResponse streams with the content type", async () => {
    const { calls, fetch } = recorder(audio);
    const ai = createAI({ providers: { openai: openai({ apiKey: "k", fetch }) }, models: { speech: "openai:tts-1" } });
    await ai.speak({ text: "Hi" });
    assert.deepEqual(calls[0]!.body, { model: "tts-1", input: "Hi", voice: "alloy", response_format: "mp3" });
    const wav = await ai.speak({ text: "Hi", format: "wav" });
    assert.equal(wav.mediaType, "audio/wav");
    const response = wav.toResponse({ headers: { "content-disposition": 'attachment; filename="hi.wav"' } });
    assert.equal(response.headers.get("content-type"), "audio/wav");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="hi.wav"');
    assert.equal((await response.arrayBuffer()).byteLength, 5);
    assert.equal((await ai.speak({ text: "Hi", format: "opus" })).mediaType, "audio/ogg");
  });

  test("falls back to the next model on a provider outage; a bad key fails with IL5006", async () => {
    const down = recorder(() => new Response("overloaded", { status: 503 }));
    const local = recorder(audio);
    const ai = createAI({
      providers: { openai: openai({ apiKey: "k", fetch: down.fetch }), kokoro: openaiCompatible({ name: "kokoro", baseURL: "http://localhost:8880/v1", fetch: local.fetch }) },
      models: { speech: ["openai:gpt-4o-mini-tts", "kokoro:kokoro"] },
    });
    const speech = await ai.speak({ text: "Hello" });
    assert.equal(speech.usage.model, "kokoro:kokoro");
    assert.equal(local.calls[0]!.url, "http://localhost:8880/v1/audio/speech");
    const failing = createAI({ providers: { openai: openai({ apiKey: "k", fetch: recorder(() => new Response("bad key", { status: 401 })).fetch }) }, models: { speech: "openai:tts-1" } });
    await assert.rejects(failing.speak({ text: "Hi" }), (e: unknown) => e instanceof InferloError && e.code === "IL5006");
  });

  test("a provider without text to speech raises IL5005", async () => {
    const ai = createAI({ providers: { anthropic: anthropic({ apiKey: "k" }) }, models: { speech: "anthropic:claude-haiku-4-5" } });
    await assert.rejects(ai.speak({ text: "Hi" }), (e: unknown) => e instanceof InferloError && e.code === "IL5005" && /does not support text to speech/.test(e.message));
  });

  test("invalid options raise IL5055 before any provider call", async () => {
    const mock = mockProvider({ respond: () => "" });
    const ai = createAI({ providers: { mock }, models: { speech: "mock:tts" } });
    const invalid = (options: unknown, pattern: RegExp) =>
      assert.rejects(ai.speak(options as never), (e: unknown) => e instanceof InferloError && e.code === "IL5055" && e.status === 400 && pattern.test(e.message));
    await invalid({}, /text must be a non-empty string/);
    await invalid({ text: "  " }, /text must be a non-empty string/);
    await invalid({ text: "x".repeat(4097) }, /more than 4096/);
    await invalid({ text: "Hi", format: "mp4" }, /format must be one of mp3, wav, opus, aac, flac, pcm/);
    await invalid({ text: "Hi", speed: 5 }, /speed must be a number from 0.25 to 4/);
    await invalid({ text: "Hi", voice: "a voice" }, /voice must be a voice name/);
  });

  test("mockProvider returns the text's bytes as the audio, or its speak option's answer", async () => {
    const ai = createAI({ providers: { mock: mockProvider({ respond: () => "" }) }, models: { speech: "mock:tts" } });
    assert.equal(await (await (await ai.speak({ text: "Hello there" })).blob()).text(), "Hello there");
    const custom = createAIFromEntry({ providers: { mock: mockProvider({ respond: () => "", speak: (r) => `${r.voice}/${r.format}` }) }, models: { speech: "mock:tts" } });
    assert.equal(await (await (await custom.speak({ text: "x", voice: "verse", format: "flac" })).blob()).text(), "verse/flac");
  });

  test("in a route: the audio streams to the client, or is stored", async () => {
    const storage = memoryStorage();
    const app = createApp({
      ai: { providers: { mock: mockProvider({ respond: () => "" }) }, models: { speech: "mock:tts" } },
      storage,
      routes: [
        route.post("/read-aloud", { auth: "public", body: t.object({ text: t.string().max(4096) }) }).handle(async ({ body, ai }) => (await ai.speak({ text: body.text })).toResponse()),
        route.post("/greetings", { auth: "public", body: t.object({ text: t.string().max(4096) }) }).handle(async ({ body, ai, storage }) => {
          const speech = await ai.speak({ text: body.text, format: "wav" });
          await storage.put("greeting.wav", await speech.blob());
          return { stored: true };
        }),
      ],
    });
    const response = await app.request("/read-aloud", { method: "POST", json: { text: "Welcome back" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "Welcome back");
    assert.equal((await app.request("/greetings", { method: "POST", json: { text: "Hi" } })).status, 200);
    const stored = await app.storage.get("greeting.wav");
    assert.equal(stored?.type, "audio/wav");
  });
});
