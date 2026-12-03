// s3Storage() against a real S3-compatible server (SeaweedFS and RustFS in CI, on their oldest supported and latest
// versions), when INFERLO_TEST_S3_ENDPOINT, INFERLO_TEST_S3_ACCESS_KEY and INFERLO_TEST_S3_SECRET_KEY are set:
// the whole storage contract (also streamed uploads and downloads), a file larger than the default memory limits,
// signed download URLs and wrong credentials.
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { InferloError, s3Storage, type S3StorageOptions } from "../src/index.ts";
import { amzDate, signV4 } from "../src/s3-storage.ts";
import { createStorage } from "../src/storage.ts";
import { storageContract, streamOf } from "./storage-contract.ts";

const ENDPOINT = process.env.INFERLO_TEST_S3_ENDPOINT;
const ACCESS_KEY = process.env.INFERLO_TEST_S3_ACCESS_KEY ?? "";
const SECRET_KEY = process.env.INFERLO_TEST_S3_SECRET_KEY ?? "";
const REGION = process.env.INFERLO_TEST_S3_REGION ?? "us-east-1";
const bucket = `inferlo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const options = (extra: Partial<S3StorageOptions> = {}): S3StorageOptions => ({ bucket, region: REGION, endpoint: ENDPOINT!, accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY, ...extra });

/** Create the test bucket with a signed PUT Bucket request (s3Storage itself never creates buckets). */
async function createBucket(): Promise<void> {
  const url = new URL(`${ENDPOINT!.replace(/\/$/, "")}/${bucket}`);
  const date = new Date();
  const payloadHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const headers: Record<string, string> = { "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate(date).stamp };
  const signed = await signV4({ method: "PUT", url, headers, payloadHash, date, region: REGION, accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY });
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${signed.credential}, SignedHeaders=${signed.signedHeaders}, Signature=${signed.signature}`;
  // A server that is still starting answers with an error or not at all: try for up to 30 seconds.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: "PUT", headers }).catch(() => null);
    if (res?.ok) return;
    if (attempt >= 30) throw new Error(`Could not create bucket ${bucket} at ${ENDPOINT}: ${res ? `${res.status} ${await res.text()}` : "no answer"}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// describe.skip, because Bun 1.3.0 ignores { skip } on describe.
(ENDPOINT ? describe : describe.skip)(`s3Storage on a real S3-compatible server (${ENDPOINT ?? "set INFERLO_TEST_S3_ENDPOINT"})`, () => {
  before(async () => {
    await createBucket();
    // Some servers (SeaweedFS) set up the storage of a new bucket on its first write, and refuse writes until then.
    const storage = createStorage(s3Storage(options()));
    for (let attempt = 0; ; attempt++) {
      try {
        await storage.put("warm-up.txt", "ok");
        break;
      } catch (error) {
        if (attempt >= 60) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }, { timeout: 120_000 });

  storageContract("real S3", async () => s3Storage(options()));

  test("streams a 24 MiB file up and down without holding it in memory as one piece", async () => {
    const storage = createStorage(s3Storage(options()));
    const chunk = new Uint8Array(1024 * 1024);
    for (let i = 0; i < chunk.length; i++) chunk[i] = i % 251;
    const chunks = Array.from({ length: 24 }, () => chunk);
    const size = chunk.length * chunks.length;
    assert.deepEqual(await storage.put("big/video.bin", streamOf(chunks), { size, type: "video/mp4" }), { key: "big/video.bin", size, type: "video/mp4" });
    const read = (await storage.stream("big/video.bin"))!;
    assert.deepEqual([read.size, read.type], [size, "video/mp4"]);
    let total = 0;
    let wrong = 0;
    const reader = read.body.getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      for (let i = 0; i < r.value.length; i++) if (r.value[i] !== (total + i) % (1024 * 1024) % 251) wrong++;
      total += r.value.length;
    }
    assert.equal(total, size);
    assert.equal(wrong, 0, "every byte comes back as it was sent");
    assert.equal(await storage.delete("big/video.bin"), true);
  });

  test("signed download URLs work for anyone until they expire, and nested keys round-trip", async () => {
    const storage = createStorage(s3Storage(options()));
    const key = "reports/2026/q4_report-v1.0.txt";
    await storage.put(key, "quarterly", { type: "text/plain" });
    assert.equal(await (await storage.get(key))!.text(), "quarterly");
    const url = await storage.url(key, { expiresIn: 60 });
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "quarterly");
    const tampered = await fetch(url.replace(/X-Amz-Signature=[0-9a-f]{4}/, "X-Amz-Signature=0000"));
    assert.equal(tampered.status, 403);
    await tampered.body?.cancel();
  });

  test("wrong credentials are refused with IL6049 that names the operation and never the secret", async () => {
    const storage = createStorage(s3Storage(options({ secretAccessKey: "wrong-secret-for-the-test" })));
    await assert.rejects(storage.put("x.txt", "x"), (e: unknown) => {
      assert.ok(e instanceof InferloError);
      assert.equal(e.code, "IL6049");
      assert.ok(!e.message.includes("wrong-secret-for-the-test"));
      return true;
    });
  });
});
