/**
 * File storage: ctx.storage in routes, sockets and jobs, app.storage everywhere else.
 *
 *   const app = createApp({ routes, storage: diskStorage({ dir: "./uploads" }) });
 *
 *   const saved = await storage.put(`avatars/${user.id}.png`, body.avatar); // a File from t.file(), a Blob, bytes or text
 *   const file = await storage.get(`avatars/${user.id}.png`);               // a web File, or null
 *   await storage.put("exports/all.zip", res.body!, { size, type: "application/zip" }); // a stream with its size
 *   const read = await storage.stream("exports/all.zip");                   // { key, size, type, body }, or null
 *   await storage.delete(`avatars/${user.id}.png`);                         // true when it existed
 *
 *   const link = await storage.url(`reports/${id}.pdf`, { expiresIn: 300 });  // signed download URL (s3Storage only)
 *
 * The store is chosen once in createApp({ storage }): memoryStorage() (one process, tests), diskStorage({ dir })
 * (a local or mounted directory), s3Storage({ bucket, region, ... }) (AWS S3, Cloudflare R2, MinIO), or any object
 * that implements StorageStore.
 */
import { InferloError } from "./errors.ts";

/** What storage.put() stored. */
export interface StoredFile {
  key: string;
  /** Size in bytes. */
  size: number;
  /** Media type, for example "image/png". */
  type: string;
}

/** Where files are kept. Implement it to use another store; Inferlo checks keys and types before calling it. */
export interface StorageStore {
  /** Shown in describe() and as app.storage.store, for example "memory" or "disk". */
  readonly name: string;
  /** Store the bytes and their media type under the key, replacing what was there. */
  put(key: string, bytes: Uint8Array, type: string): Promise<void>;
  /** The bytes and media type stored under the key, or null. */
  get(key: string): Promise<{ bytes: Uint8Array; type: string } | null>;
  /** Remove the key. Resolves to true when it existed. */
  delete(key: string): Promise<boolean>;
  /**
   * Optional: a URL that downloads the key without credentials until it expires (expiresIn: seconds, 1 to 604800).
   * Stores without it (memory, disk) make storage.url() throw IL6050.
   */
  url?(key: string, expiresIn: number): Promise<string>;
  /**
   * Optional: store a stream of exactly `size` bytes without holding it in memory. Inferlo checks the size as the
   * stream is read and errors the stream when it ends early or runs over; the store must then keep what was there
   * before. Stores without it get the stream read into memory and passed to put().
   */
  putStream?(key: string, body: ReadableStream<Uint8Array>, size: number, type: string): Promise<void>;
  /**
   * Optional: the file under the key as a stream, with its size and media type, or null. Stores without it get
   * get()'s bytes as a stream.
   */
  getStream?(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number; type: string } | null>;
}

/** What storage.stream() reads: the file's bytes as a stream, read once. */
export interface StoredStream extends StoredFile {
  /** The file's bytes. Read it once, or cancel it; return it from a route as new Response(file.body, ...). */
  body: ReadableStream<Uint8Array>;
}

export interface StoragePutOptions {
  /** Media type to store. Default: the File's or Blob's type, or "application/octet-stream". */
  type?: string;
  /**
   * The exact size in bytes of a ReadableStream passed to put() (required for streams, ignored otherwise), for example
   * Number(res.headers.get("content-length")). A stream that ends early or runs over is IL6039 and stores nothing.
   */
  size?: number;
}

export interface Storage {
  /** The store's name ("memory", "disk", ...), or null when createApp has no storage option. */
  readonly store: string | null;
  /**
   * Store a file under a key such as "avatars/42.png" (segments of letters, digits, ".", "_" and "-", separated by "/"),
   * replacing what was there. Keys are the same for every user and tenant: put the tenant or user id in the key.
   */
  put(key: string, data: StorageData, options?: StoragePutOptions): Promise<StoredFile>;
  /** The file stored under the key as a web File (name: the key's last segment), or null when there is none. */
  get(key: string): Promise<File | null>;
  /**
   * The file stored under the key as a stream with its size and media type, or null: for files too large to hold in
   * memory. diskStorage and s3Storage read it as it is sent; other stores read the file first.
   */
  stream(key: string): Promise<StoredStream | null>;
  /** Remove the file. Resolves to true when it existed. */
  delete(key: string): Promise<boolean>;
  /**
   * A signed URL that downloads the file without credentials for `expiresIn` seconds (1 to 604800, seven days), for
   * example to let a browser fetch a large file straight from S3. Only stores that sign URLs (s3Storage) have it;
   * memory and disk stores throw IL6050. Anyone with the URL can download the file until it expires.
   */
  url(key: string, options: StorageUrlOptions): Promise<string>;
}

export interface StorageUrlOptions {
  /** Seconds the URL stays valid: 1 to 604800 (seven days, the S3 limit). Required, so links never live by accident. */
  expiresIn: number;
}

/** What storage.put() stores: a File or Blob, bytes, text, or a ReadableStream of bytes with { size }. */
export type StorageData = Blob | Uint8Array | ArrayBuffer | string | ReadableStream<Uint8Array>;

const MAX_URL_EXPIRY_SECONDS = 604_800;

const MAX_KEY_LENGTH = 1024;
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const DEFAULT_TYPE = "application/octet-stream";

function invalidKey(key: unknown, why: string): InferloError {
  return new InferloError("IL6039", `Invalid storage key ${JSON.stringify(key)}: ${why}.`, {
    fix: 'Use keys made of segments of letters, digits, ".", "_" and "-" (not starting with "."), separated by "/", for example `avatars/${user.id}.png`. Never use a file name sent by the client as the key.',
  });
}

/** Throws IL6039 unless the key is safe for every store (no "..", no leading "/", no hidden files). */
export function checkStorageKey(key: unknown): string {
  if (typeof key !== "string" || key.length === 0) throw invalidKey(key, "keys are non-empty strings");
  if (key.length > MAX_KEY_LENGTH) throw invalidKey(key.slice(0, 40) + "...", `keys are at most ${MAX_KEY_LENGTH} characters`);
  for (const segment of key.split("/")) {
    if (!SEGMENT.test(segment)) throw invalidKey(key, segment === "" ? 'empty segment (a leading, trailing or double "/")' : `segment "${segment}" is not allowed`);
  }
  return key;
}

function checkType(type: string): string {
  const lower = type.toLowerCase();
  if (!MEDIA_TYPE.test(lower)) {
    throw new InferloError("IL6039", `Invalid media type ${JSON.stringify(type)} for storage.put().`, {
      fix: 'Pass a plain media type without parameters, for example { type: "image/png" } or "application/pdf".',
    });
  }
  return lower;
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return typeof ReadableStream !== "undefined" && value instanceof ReadableStream;
}

/**
 * The stream checked against its declared size: it errors with IL6039 when the source ends early, runs over or sends
 * something other than bytes, so a store never keeps a cut-off file. onChunk is called for every chunk passed on.
 */
export function sizedStream(source: ReadableStream<Uint8Array>, key: string, size: number, onChunk?: () => void): { body: ReadableStream<Uint8Array>; failure(): InferloError | undefined } {
  const reader = source.getReader();
  let seen = 0;
  let failure: InferloError | undefined;
  const fail = (controller: ReadableStreamDefaultController<Uint8Array>, error: InferloError) => {
    failure = error;
    controller.error(error);
    reader.cancel(error).catch(() => {});
  };
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          if (seen === size) controller.close();
          else fail(controller, new InferloError("IL6039", `The stream for storage key "${key}" ended after ${seen} of ${size} bytes; nothing was stored.`, { fix: "Pass the stream's exact length as { size }, and make sure the source sends all of it (for a fetch response, its content-length)." }));
          return;
        }
        if (!(value instanceof Uint8Array)) return fail(controller, new InferloError("IL6039", `The stream for storage key "${key}" sent something other than bytes; nothing was stored.`, { fix: "Pass a ReadableStream of Uint8Array chunks, such as a fetch response body or a File's stream()." }));
        seen += value.byteLength;
        if (seen > size) return fail(controller, new InferloError("IL6039", `The stream for storage key "${key}" sent more than the ${size} bytes given as its size; nothing was stored.`, { fix: "Pass the stream's exact length as { size }." }));
        onChunk?.();
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return { body, failure: () => failure };
}

/** Reads a stream into one array (for stores without putStream). */
export async function readStream(stream: ReadableStream<Uint8Array>, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let at = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.set(value, at);
    at += value.byteLength;
  }
}

/** Bytes as a stream (for stores without getStream). */
export function bytesStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!sent && bytes.byteLength > 0) controller.enqueue(bytes);
      sent = true;
      controller.close();
    },
  });
}

async function toBytes(data: Blob | Uint8Array | ArrayBuffer | string): Promise<Uint8Array> {
  if (typeof data === "string") return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== "undefined" && data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  throw new InferloError("IL6039", "storage.put() takes a File, Blob, Uint8Array, ArrayBuffer, string or ReadableStream.", {
    fix: "Pass the File from a t.file() field directly: await storage.put(key, body.avatar).",
  });
}

function blobType(data: unknown): string {
  return typeof Blob !== "undefined" && data instanceof Blob && data.type ? data.type.split(";")[0]!.trim() : "";
}

/** Throws IL6038 unless the value implements StorageStore. */
export function checkStorageStore(value: unknown): StorageStore | undefined {
  if (value === undefined) return undefined;
  const store = value as Partial<StorageStore> | null;
  if (!store || typeof store !== "object" || typeof store.name !== "string" || !store.name || typeof store.put !== "function" || typeof store.get !== "function" || typeof store.delete !== "function" || (store.url !== undefined && typeof store.url !== "function") || (store.putStream !== undefined && typeof store.putStream !== "function") || (store.getStream !== undefined && typeof store.getStream !== "function")) {
    throw new InferloError("IL6038", "Invalid storage option in createApp.", {
      fix: 'Pass a store: createApp({ storage: diskStorage({ dir: "./uploads" }) }), memoryStorage() in tests, or an object with name, put(key, bytes, type), get(key) and delete(key).',
    });
  }
  return store as StorageStore;
}

/** The ctx.storage and app.storage API on top of a store (or one that throws IL6037 when there is none). */
export function createStorage(store: StorageStore | undefined): Storage {
  const need = (): StorageStore => {
    if (store) return store;
    throw new InferloError("IL6037", "ctx.storage was used, but createApp has no storage option.", {
      fix: 'Choose where files are kept: createApp({ storage: diskStorage({ dir: "./uploads" }) }), or memoryStorage() in tests.',
    });
  };
  return {
    store: store?.name ?? null,
    async put(key, data, options = {}) {
      const s = need();
      checkStorageKey(key);
      const type = checkType(options.type ?? (blobType(data) || DEFAULT_TYPE));
      if (isReadableStream(data)) {
        const size = (options as { size?: unknown }).size;
        if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
          throw new InferloError("IL6039", `storage.put() of a ReadableStream needs its exact size in bytes as { size }, got ${JSON.stringify(size) ?? "undefined"}.`, {
            fix: 'Pass the length with the stream: await storage.put(key, res.body!, { size: Number(res.headers.get("content-length")), type }). For data of unknown length, read it first (await res.bytes()).',
          });
        }
        const checked = sizedStream(data, key, size);
        try {
          if (typeof s.putStream === "function") await s.putStream(key, checked.body, size, type);
          else await s.put(key, await readStream(checked.body, size), type);
        } catch (error) {
          throw checked.failure() ?? error;
        }
        return { key, size, type };
      }
      const bytes = await toBytes(data);
      await s.put(key, bytes, type);
      return { key, size: bytes.byteLength, type };
    },
    async get(key) {
      const s = need();
      checkStorageKey(key);
      const found = await s.get(key);
      if (!found) return null;
      return new File([found.bytes as Uint8Array<ArrayBuffer>], key.slice(key.lastIndexOf("/") + 1), { type: found.type || DEFAULT_TYPE });
    },
    async stream(key) {
      const s = need();
      checkStorageKey(key);
      if (typeof s.getStream === "function") {
        const found = await s.getStream(key);
        return found ? { key, size: found.size, type: found.type || DEFAULT_TYPE, body: found.body } : null;
      }
      const found = await s.get(key);
      return found ? { key, size: found.bytes.byteLength, type: found.type || DEFAULT_TYPE, body: bytesStream(found.bytes) } : null;
    },
    async delete(key) {
      const s = need();
      checkStorageKey(key);
      return s.delete(key);
    },
    async url(key, options) {
      const s = need();
      checkStorageKey(key);
      const expiresIn = (options as Partial<StorageUrlOptions> | undefined)?.expiresIn;
      if (typeof expiresIn !== "number" || !Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_URL_EXPIRY_SECONDS) {
        throw new InferloError("IL6039", `Invalid expiresIn ${JSON.stringify(expiresIn)} for storage.url(): a whole number of seconds from 1 to ${MAX_URL_EXPIRY_SECONDS}.`, {
          fix: "Pass how long the link stays valid, in seconds: await storage.url(key, { expiresIn: 300 }).",
        });
      }
      if (typeof s.url !== "function") {
        throw new InferloError("IL6050", `storage.url() needs a store that signs URLs; the "${s.name}" store does not.`, {
          fix: "Serve the file from a route instead (return new Response(await storage.get(key))), or use s3Storage({ ... }), whose storage.url() gives signed download links.",
        });
      }
      return s.url(key, expiresIn);
    },
  };
}

/** Files kept in this process's memory: for tests and single-process development. Lost on restart. */
export function memoryStorage(): StorageStore {
  const files = new Map<string, { bytes: Uint8Array; type: string }>();
  return {
    name: "memory",
    async put(key, bytes, type) {
      files.set(key, { bytes: bytes.slice(), type });
    },
    async get(key) {
      const found = files.get(key);
      return found ? { bytes: found.bytes.slice(), type: found.type } : null;
    },
    async delete(key) {
      return files.delete(key);
    },
  };
}
