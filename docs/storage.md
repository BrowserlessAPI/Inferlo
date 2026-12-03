# File storage

`ctx.storage` keeps files, such as uploads from [`t.file()`](routes.md#file-uploads), in the store chosen in `createApp({ storage })`. It works the same in routes, WebSocket handlers and jobs, and as `app.storage` everywhere else.

```ts
import { createApp, diskStorage, env, route, t } from "@browserlessapi/inferlo";

export const uploadAvatar = route
  .post("/me/avatar", { body: t.object({ avatar: t.file({ maxBytes: 2_000_000, types: ["image/png", "image/jpeg"] }) }) })
  .handle(async ({ body, user, storage, db }) => {
    const saved = await storage.put(`avatars/${user.id}`, body.avatar); // { key, size, type }
    await db.users.update(user.id, { avatarKey: saved.key });
    return saved;
  });

export const app = createApp({
  routes,
  storage: diskStorage({ dir: env("UPLOADS_DIR", { default: "./uploads" }) }),
});
```

## Stores

| Store | Use it for |
|---|---|
| `memoryStorage()` | Tests and single-process development. Files are lost on restart. |
| `diskStorage({ dir })` | A local disk, or a volume every instance mounts (NFS, EFS, a Kubernetes persistent volume). Node.js, Bun and Deno. The directory is created on first write. |
| `s3Storage({ bucket, region, accessKeyId, secretAccessKey })` | An S3-compatible object store shared by every instance: AWS S3, Cloudflare R2, MinIO and others. Needs only `fetch` and Web Crypto. Gives [signed download URLs](#signed-download-urls). See [S3, R2 and MinIO](#s3-r2-and-minio). |
| Your own `StorageStore` | Any other store: an object with `name`, `put(key, bytes, type)`, `get(key)` (resolves to `{ bytes, type }` or `null`) and `delete(key)` (resolves to `true` when the key existed), and optionally `url(key, expiresIn)` for signed URLs and `putStream(key, body, size, type)` and `getStream(key)` (resolves to `{ body, size, type }` or `null`) for [streams](#large-files-and-streams). Without the stream methods, streams are read into memory and passed to `put`, and `stream()` reads the file with `get`. |

Without a `storage` option, `ctx.storage` throws IL6037 (a 500 in routes), so files are never kept somewhere you did not choose. An invalid option fails at startup with IL6038.

## The API

| Call | Result |
|---|---|
| `await storage.put(key, data, { type })` | Stores `data` (a `File` from `t.file()`, a `Blob`, a `Uint8Array`, an `ArrayBuffer` or a string) under `key`, replacing what was there. Resolves to `{ key, size, type }`. |
| `await storage.put(key, stream, { size, type })` | Stores a `ReadableStream` of bytes (a request or `fetch` body) of exactly `size` bytes without holding it in memory. See [Large files and streams](#large-files-and-streams). |
| `await storage.get(key)` | The file as a web `File` (`name` is the key's last segment, `type` the stored media type), or `null`. |
| `await storage.stream(key)` | The file as `{ key, size, type, body }` with `body` a `ReadableStream`, or `null`: for files too large to hold in memory. |
| `await storage.delete(key)` | Removes the file. Resolves to `true` when it existed, `false` otherwise. |
| `await storage.url(key, { expiresIn })` | A signed URL that downloads the file without credentials for `expiresIn` seconds (1 to 604800, seven days). Only stores that sign URLs have it (`s3Storage`); memory and disk stores throw IL6050. See [Signed download URLs](#signed-download-urls). |
| `storage.store` | The store's name (`"memory"`, `"disk"`, `"s3"` or your store's `name`), or `null` without a storage option. `inferlo describe` shows it as `storage`. |

- The media type is `{ type }` when given, else the `File`'s or `Blob`'s type without parameters, else `application/octet-stream`. It must be a plain media type such as `image/png` (lower-cased when stored); anything else is IL6039.
- Keys are segments of letters, digits, `.`, `_` and `-`, separated by `/`, up to 1024 characters: `avatars/42.png`, `tenants/acme/reports/2026-11.pdf`. A segment cannot start with `.` and cannot be empty, so `..`, `/etc/passwd`, `a//b` and hidden files are refused with IL6039 before any store sees them.
- Never use a file name sent by the client as the key. Build keys from ids you control, and keep the key in a `t.string()` field of a model.
- Keys are the same for every user and tenant. In a [multi-tenant app](database.md#multi-tenancy), put the tenant in the key (`` `tenants/${user.tenantId}/...` ``) and check access in the route before reading a file.

## Serving files

Return a `Response` with the file. Send it as an attachment unless you know the type is safe to show, because an HTML or SVG file shown inline runs in your site's origin:

```ts
import { notFound, route, t } from "@browserlessapi/inferlo";

export const downloadReport = route.get("/reports/:id", { params: t.object({ id: t.uuid() }) }).handle(async ({ params, storage, db, user }) => {
  const report = await db.reports.findOne({ where: { id: params.id, ownerId: user.id } });
  if (!report) throw notFound("Report not found.");
  const file = await storage.get(report.fileKey);
  if (!file) throw notFound("Report file not found.");
  return new Response(file, {
    headers: { "content-type": file.type, "content-disposition": `attachment; filename="${report.id}.pdf"` },
  });
});
```

## Large files and streams

`storage.get(key)` and `storage.put(key, file)` hold the whole file in memory, which suits files up to a few megabytes, such as uploads from `t.file()` (the route's `maxBytes` limits them). For larger files, such as exports, backups and media, stream them: `storage.put(key, stream, { size })` stores a `ReadableStream` as it arrives, and `storage.stream(key)` reads a file as a stream.

```ts
import { httpError, notFound, route, t } from "@browserlessapi/inferlo";

const params = t.object({ name: t.string().regex(/^[a-z0-9-]{1,64}$/) });

// The raw request body goes to the store as it arrives (no body schema, so Inferlo does not read it).
export const uploadExport = route.put("/exports/:name", { params }).handle(async ({ params, user, storage, req }) => {
  const length = req.headers.get("content-length");
  if (length === null || !req.body) throw httpError(411, "Send the export with a Content-Length.");
  const type = (req.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim();
  return storage.put(`exports/${user.id}/${params.name}`, req.body, { size: Number(length), type });
});

export const downloadExport = route.get("/exports/:name", { params }).handle(async ({ params, user, storage }) => {
  const file = await storage.stream(`exports/${user.id}/${params.name}`);
  if (!file) throw notFound("No such export.");
  return new Response(file.body, {
    headers: { "content-type": file.type, "content-length": String(file.size), "content-disposition": "attachment" },
  });
});
```

- A stream needs its exact `size` in bytes, a whole number of 0 or more; without it `put` throws IL6039. For a `fetch` response, pass `Number(res.headers.get("content-length"))`; for data of unknown length, read it first (`await res.bytes()`).
- The size is checked as the stream is read: a stream that ends early, sends more than `size` bytes or fails stores nothing (the file that was there stays), and `put` throws IL6039 or the stream's own error.
- `diskStorage()` writes the stream to a temporary file and renames it into place, as for bytes, and `stream()` reads the file in 64 KiB chunks, opening it on the first read and closing it at the end or on cancel. `s3Storage()` sends and reads the stream in one request (see [S3, R2 and MinIO](#s3-r2-and-minio)). `memoryStorage()` keeps the bytes in memory, as always.
- Read the `body` of `stream()` once, or cancel it (`await file.body.cancel()`) when you do not need it.
- To let browsers download large files straight from S3 without passing through your app, use [signed download URLs](#signed-download-urls).

## S3, R2 and MinIO

`s3Storage()` keeps files in a bucket of any store that speaks the S3 API. Requests are signed with AWS Signature Version 4 on Web Crypto and sent with `fetch`, so there is no AWS SDK and no runtime dependency.

```ts
import { createApp, env, s3Storage } from "@browserlessapi/inferlo";

export const app = createApp({
  routes,
  storage: s3Storage({
    bucket: env("S3_BUCKET"),
    region: env("S3_REGION"),
    accessKeyId: env("S3_ACCESS_KEY_ID"),
    secretAccessKey: env("S3_SECRET_ACCESS_KEY"),
  }),
});
```

| Store | Options |
|---|---|
| AWS S3 | `bucket`, `region` (`"eu-central-1"`), the access key; leave `endpoint` out. The bucket is addressed by host name (`https://<bucket>.s3.<region>.amazonaws.com`). With temporary credentials (an IAM role, AWS STS), also pass `sessionToken`. |
| Cloudflare R2 | `endpoint: "https://<account id>.r2.cloudflarestorage.com"`, `region: "auto"`, and an R2 API token's access key id and secret. |
| MinIO and other S3-compatible stores | `endpoint` (`"https://minio.internal.example.com"`, or `"http://localhost:9000"` in development), the region the server is configured with (MinIO's default is `"us-east-1"`), and an access key. |

| Option | Meaning |
|---|---|
| `bucket` | The bucket name: 3 to 63 lowercase letters, digits, `.` and `-`. The bucket must exist; Inferlo does not create it. |
| `region` | The bucket's region, `"auto"` on R2. |
| `accessKeyId`, `secretAccessKey` | A key that may read, write and delete objects in the bucket (`s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`). Read them with `env()`; the secret is never logged, put in an error or in a URL. |
| `sessionToken` | Session token of temporary credentials. |
| `endpoint` | The store's origin for anything but AWS S3. https is required except on `localhost`. No path: the bucket goes in `bucket`. |
| `pathStyle` | `true` addresses the bucket in the path (`https://endpoint/bucket/key`). Default: `true` with an `endpoint`, `false` on AWS S3. Bucket names with dots need it on AWS S3. |
| `timeoutMs` | Time limit of each request to the store, 1000 to 300000 ms (default 30000). |

- Keys are object keys in the bucket as they are: `avatars/42.png` is `s3://<bucket>/avatars/42.png`. To share a bucket between apps, start the keys with the app's name.
- `storage.delete(key)` asks the store whether the key exists before deleting it, because S3 answers a delete the same either way.
- When the store refuses a request or cannot be reached, the call throws IL6049 (a 502 in routes) naming the operation, key, bucket and S3's error code (`AccessDenied`, `NoSuchBucket`, `SignatureDoesNotMatch`), never a credential. A missing key is `null`, but a missing bucket is IL6049.
- Invalid options (an http endpoint that is not localhost, an endpoint with a path, an unknown option) fail at startup with IL6048.
- Each file is sent and read in one request. Bytes from `put(key, data)` are sent with their SHA-256 hash; a stream from `put(key, stream, { size })` is sent as it is read, with its `Content-Length` and `UNSIGNED-PAYLOAD` (use an https endpoint, as required outside localhost), up to 5 GiB per object (larger is IL6039). On Deno, whose `fetch` cannot send a stream with a `Content-Length`, the stream is read into memory first.
- For streams, `timeoutMs` is the longest wait without any bytes moving, so large files are not cut off while they move; a download that stalls errors its stream with IL6049.
- Besides AWS's published signatures and AWS's own signer, `s3Storage()` is tested in CI against real S3-compatible servers on their oldest supported and latest versions: SeaweedFS 4.00 and latest, and RustFS 1.0.0 and latest, with every storage operation, streamed uploads and downloads of 24 MiB and signed download URLs. MinIO speaks the same API, but its server is no longer published on Docker Hub, so CI does not run it.

## Signed download URLs

`storage.url(key, { expiresIn })` returns a URL that downloads the file straight from the store, without credentials, for `expiresIn` seconds. Use it for large files, so they do not pass through your app: check access in the route, then redirect.

```ts
export const downloadReport = route.get("/reports/:id", { params: t.object({ id: t.uuid() }) }).handle(async ({ params, storage, db, user }) => {
  const report = await db.reports.findOne({ where: { id: params.id, ownerId: user.id } });
  if (!report) throw notFound("Report not found.");
  return Response.redirect(await storage.url(report.fileKey, { expiresIn: 300 }), 303);
});
```

- `expiresIn` is required, a whole number of seconds from 1 to 604800 (seven days, the S3 limit); anything else is IL6039. Keep it short: anyone who has the URL can download the file until it expires, and it cannot be revoked earlier except by deleting the file or the key that signed it.
- The URL allows `GET` of that one key only.
- The browser receives the file with the media type it was stored with. An HTML or SVG file opened from a signed URL runs in the store's origin, not yours, but still check what you let users upload.
- Stores without signed URLs (`memoryStorage()`, `diskStorage()`) throw IL6050: serve those files from a route as shown in [Serving files](#serving-files).

## How diskStorage writes

Each `put` writes to a temporary file in `dir/.inferlo-tmp/` and renames it into `dir/<key>`, so readers see the old file or the new one, never half of one, and concurrent writes to one key leave one whole file. The media type is kept in `dir/.inferlo-meta/<key>`; files copied into the directory by hand are read as `application/octet-stream`. Keys cannot reach either directory.

For several instances, mount the same volume at `dir` on each, or use [`s3Storage()`](#s3-r2-and-minio).

## Testing

Use `memoryStorage()` and read files back through `app.storage`:

```ts
const app = createApp({ routes, storage: memoryStorage() });
const form = new FormData();
form.append("avatar", new Blob([png], { type: "image/png" }), "me.png");
await app.request("/me/avatar", { method: "POST", body: form, as: user });
assert.equal((await app.storage.get(`avatars/${user.id}`))?.type, "image/png");
```
