import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readJson } from "@browserlessapi/inferlo/testing";
import { app } from "../src/app.ts";

const ada = { id: "00000000-0000-4000-8000-000000000001", email: "a@x.io", name: "A", roles: ["member"] };
const bob = { id: "00000000-0000-4000-8000-000000000002", email: "b@x.io", name: "B", roles: ["member"] };

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++]!);
      else controller.close();
    },
  });
}

test("streamed exports", async () => {
  const source = readFileSync(new URL("../src/routes/exports.ts", import.meta.url), "utf8");
  assert.match(readFileSync(new URL("../src/app.ts", import.meta.url), "utf8"), /routes:\s*\[[^\]]*exports/, "registers the exports routes");
  assert.match(source, /storage\.stream\(/, "downloads with storage.stream()");
  assert.doesNotMatch(source, /\.arrayBuffer\(|\.bytes\(|\.blob\(|\.text\(/, "never reads the body into memory");
  const data = new Uint8Array(200_000).map((_, i) => i % 256);
  const put = (as: typeof ada | undefined, name: string, headers: Record<string, string> = {}) =>
    app.request(`/exports/${name}`, { method: "PUT", body: streamOf([data.subarray(0, 50_000), data.subarray(50_000)]), headers: { "content-length": String(data.byteLength), ...headers }, ...(as ? { as } : {}) });
  assert.equal((await put(undefined, "q4")).status, 401);
  assert.equal((await app.request("/exports/q4", { as: ada })).status, 404);
  assert.equal((await put(ada, "Bad_Name")).status, 422);
  const saved = await readJson(await put(ada, "q4", { "content-type": "text/csv" }), 200);
  assert.deepEqual(saved, { key: `exports/${ada.id}/q4`, size: data.byteLength, type: "text/csv" });
  const res = await app.request("/exports/q4", { as: ada });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/csv");
  assert.equal(res.headers.get("content-length"), String(data.byteLength));
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), data);
  assert.equal((await app.request("/exports/q4", { as: bob })).status, 404, "each user has their own exports");
  const plain = await readJson(await put(ada, "raw"), 200);
  assert.equal(plain.type, "application/octet-stream");
  const noLength = await app.request("/exports/x", { method: "PUT", body: streamOf([data]), as: ada });
  assert.equal(noLength.status, 411);
});
