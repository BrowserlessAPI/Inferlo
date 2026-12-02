// The behaviour every StorageStore must have, shared by the memory, disk and S3 store tests.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { InferloError, type StorageStore } from "../src/index.ts";
import { createStorage } from "../src/storage.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

export function storageContract(name: string, makeStore: () => Promise<StorageStore>) {
  describe(`storage (${name} store)`, () => {
    test("put, get and delete; missing keys are null and false", async () => {
      const storage = createStorage(await makeStore());
      assert.equal(await storage.get("missing.txt"), null);
      const saved = await storage.put("avatars/42.png", new File([PNG], "me.png", { type: "image/png" }));
      assert.deepEqual(saved, { key: "avatars/42.png", size: PNG.byteLength, type: "image/png" });
      const file = await storage.get("avatars/42.png");
      assert.ok(file instanceof File);
      assert.equal(file.name, "42.png");
      assert.equal(file.type, "image/png");
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()), PNG);
      assert.equal(await storage.delete("avatars/42.png"), true);
      assert.equal(await storage.get("avatars/42.png"), null);
      assert.equal(await storage.delete("avatars/42.png"), false);
    });

    test("put replaces the file and its type; text, bytes and ArrayBuffers are accepted", async () => {
      const storage = createStorage(await makeStore());
      await storage.put("notes/a.txt", "first", { type: "text/plain" });
      assert.deepEqual(await storage.put("notes/a.txt", "{\"n\":1}", { type: "application/json" }), { key: "notes/a.txt", size: 7, type: "application/json" });
      const file = (await storage.get("notes/a.txt"))!;
      assert.equal(file.type.split(";")[0], "application/json", "Bun's File adds ;charset=utf-8 to JSON types");
      assert.equal(await file.text(), '{"n":1}');
      await storage.put("raw/bytes.bin", new Uint8Array([1, 2, 3]));
      assert.equal((await storage.get("raw/bytes.bin"))!.type, "application/octet-stream", "no type: application/octet-stream");
      await storage.put("raw/buffer.bin", new Uint8Array([4, 5]).buffer);
      assert.deepEqual(new Uint8Array(await (await storage.get("raw/buffer.bin"))!.arrayBuffer()), new Uint8Array([4, 5]));
    });

    test("the stored bytes do not change when the caller changes its copy", async () => {
      const storage = createStorage(await makeStore());
      const bytes = new Uint8Array([1, 2, 3]);
      await storage.put("copy.bin", bytes);
      bytes[0] = 9;
      const read = new Uint8Array(await (await storage.get("copy.bin"))!.arrayBuffer());
      assert.deepEqual(read, new Uint8Array([1, 2, 3]));
      read[1] = 9;
      assert.deepEqual(new Uint8Array(await (await storage.get("copy.bin"))!.arrayBuffer()), new Uint8Array([1, 2, 3]));
    });

    test("a prefix of other keys is not a file", async () => {
      const storage = createStorage(await makeStore());
      await storage.put("tenants/acme/a.txt", "a");
      assert.equal(await storage.get("tenants/acme"), null);
      assert.equal(await storage.delete("tenants/acme"), false);
      assert.equal(await (await storage.get("tenants/acme/a.txt"))!.text(), "a");
    });

    test("put takes a ReadableStream with its size, and stream() reads a file as a stream", async () => {
      const storage = createStorage(await makeStore());
      const chunks = [new Uint8Array(70_000).fill(1), new Uint8Array(3).fill(2), new Uint8Array(65_536).fill(3)];
      const total = chunks.reduce((n, c) => n + c.byteLength, 0);
      const saved = await storage.put("big/file.bin", streamOf(chunks), { size: total, type: "application/zip" });
      assert.deepEqual(saved, { key: "big/file.bin", size: total, type: "application/zip" });
      const read = await storage.stream("big/file.bin");
      assert.ok(read);
      assert.equal(read.key, "big/file.bin");
      assert.equal(read.size, total);
      assert.equal(read.type, "application/zip");
      assert.ok(read.body instanceof ReadableStream);
      const bytes = new Uint8Array(await new Response(read.body).arrayBuffer());
      assert.equal(bytes.byteLength, total);
      assert.deepEqual(bytes, concat(chunks));
      assert.deepEqual(new Uint8Array(await (await storage.get("big/file.bin"))!.arrayBuffer()), concat(chunks));
      assert.equal(await storage.stream("big/missing.bin"), null);
      // A stream of a file can be cancelled half-way without breaking the store.
      const partial = (await storage.stream("big/file.bin"))!;
      const reader = partial.body.getReader();
      await reader.read();
      await reader.cancel();
      assert.equal((await storage.stream("big/file.bin"))!.size, total);
    });

    test("stream() of a file stored from bytes, and of an empty file", async () => {
      const storage = createStorage(await makeStore());
      await storage.put("notes/s.txt", "streamed text", { type: "text/plain" });
      const read = (await storage.stream("notes/s.txt"))!;
      assert.deepEqual([read.size, read.type], [13, "text/plain"]);
      assert.equal(await new Response(read.body).text(), "streamed text");
      await storage.put("empty.bin", streamOf([]), { size: 0 });
      const empty = (await storage.stream("empty.bin"))!;
      assert.deepEqual([empty.size, empty.type], [0, "application/octet-stream"]);
      assert.equal((await new Response(empty.body).arrayBuffer()).byteLength, 0);
    });

    test("a stream that is shorter or longer than its size is IL6039 and stores nothing", async () => {
      const storage = createStorage(await makeStore());
      await storage.put("keep.bin", "old");
      const short = storage.put("keep.bin", streamOf([new Uint8Array(10)]), { size: 11 });
      await assert.rejects(short, (e: unknown) => e instanceof InferloError && e.code === "IL6039" && /ended after 10 of 11 bytes/.test(e.message));
      const long = storage.put("keep.bin", streamOf([new Uint8Array(10), new Uint8Array(5)]), { size: 12 });
      await assert.rejects(long, (e: unknown) => e instanceof InferloError && e.code === "IL6039" && /more than the 12 bytes/.test(e.message));
      assert.equal(await (await storage.get("keep.bin"))!.text(), "old");
      const failing = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error("client went away"));
        },
      });
      await assert.rejects(storage.put("keep.bin", failing, { size: 3 }));
      assert.equal(await (await storage.get("keep.bin"))!.text(), "old");
      assert.equal(await storage.get("never.bin"), null);
    });

    test("a stream needs its size (IL6039)", async () => {
      const storage = createStorage(await makeStore());
      for (const size of [undefined, -1, 1.5, Number.NaN, "3"]) {
        await assert.rejects(storage.put("x.bin", streamOf([new Uint8Array(3)]), { size } as never), (e: unknown) => e instanceof InferloError && e.code === "IL6039" && /size/.test(e.message));
      }
    });

    test("empty files are files", async () => {
      const storage = createStorage(await makeStore());
      assert.equal((await storage.put("empty.txt", "", { type: "text/plain" })).size, 0);
      const file = await storage.get("empty.txt");
      assert.ok(file);
      assert.equal(file.size, 0);
    });
  });
}


/** A ReadableStream that hands out the chunks one pull at a time, like a network body. */
export function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++]!.slice());
      else controller.close();
    },
  });
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
