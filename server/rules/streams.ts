/**
 * The log's rules, as the server holds them (specs/sync.md § The server).
 *
 * Pure, over a small port: a request that has been read goes in, an answer
 * to be written comes out, and the database is whatever keeps the port's
 * promises. So the rules run in Node against a database in memory and
 * against D1 alike, held to the one contract every vault is
 * (src/testing/vault.contract.ts).
 *
 * The server never opens a batch, and nothing here could: it holds hashes
 * of two tokens, sealed text, and two counters.
 */

import {
  LIMITS,
  type Limits,
  pageAfter,
  type Sealed,
} from "../../src/contracts/index.js";

/** A stream's row: everything the server keeps of it but its batches. */
export interface StreamRow {
  /** SHA-256 of the read token, in hex. A token itself is never kept. */
  readHash: string;
  /** SHA-256 of the write token, in hex. */
  writeHash: string;
  /** The last number given out. */
  head: number;
  /** The characters of sealed batches kept so far, against the quota. */
  chars: number;
}

/**
 * What the rules need of a database. Each method is one atomic step: an
 * adapter that splits one across two round trips has broken the rule the
 * method is named for.
 */
export interface StreamDb {
  stream(id: string): Promise<StreamRow | null>;
  /** Make a stream where none stands. False where one does, which is left as it was. */
  make(id: string, readHash: string, writeHash: string, at: number): Promise<boolean>;
  /** The batches after a place, in order, no more than `limit` of them. */
  after(id: string, seq: number, limit: number): Promise<Sealed[]>;
  /**
   * Add a batch as the one after `head`, and move the head and the count,
   * only while the stream's head is still `head` and the batch fits under
   * `quota`. False where it was not added, with nothing changed: two devices
   * sending at once cannot take one number.
   */
  add(
    id: string,
    head: number,
    at: number,
    body: string,
    quota: number,
  ): Promise<boolean>;
  /** Remove a stream and its log. False where none stood. */
  remove(id: string): Promise<boolean>;
  /** How many streams the database holds, and the characters kept across them all. */
  held(): Promise<{ streams: number; chars: number }>;
}

/** A request, read: what the rules decide on. */
export interface Ask {
  method: string;
  /** The stream's id, from the path. */
  stream: string;
  /** The token, from `Authorization`; empty where there was none. */
  bearer: string;
  /** `?after=`, for a GET; null where it is absent or no whole number from nought. */
  after: number | null;
  /** The body, parsed, for a PUT or a POST; null where it was absent or not JSON. */
  body: unknown;
}

/** An answer, to be written: a status, and a body where there is one. */
export interface Answer {
  status: number;
  body?: unknown;
}

export interface RulesOptions {
  limits?: Partial<Limits>;
  now: () => number;
}

/** SHA-256 of some text, in hex: what the server keeps of a token. */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const isPlace = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * What an id or a token may be: base64url text, and no longer than any the
 * library derives is twice over. An id is kept as it is given, so it is
 * held to a length before it is.
 */
const NAMED = /^[A-Za-z0-9_-]{1,96}$/;

/** Answer one request by the log's rules. */
export async function answer(
  db: StreamDb,
  ask: Ask,
  options: RulesOptions,
): Promise<Answer> {
  const limits = { ...LIMITS, ...options.limits };

  if (!NAMED.test(ask.stream)) return { status: 400 };

  if (ask.method === "PUT") {
    // Making a stream needs no proof of anything: the first to an id binds
    // its tokens to it, and an id cannot be guessed. So anyone can, and what
    // stands between the server and a flood is a cap on how many it holds
    // here and a limit on requests an address in the adapter.
    const read = (ask.body as { read?: unknown } | null)?.read;
    if (typeof read !== "string" || !NAMED.test(read) || !NAMED.test(ask.bearer)) {
      return { status: 400 };
    }
    if (await db.stream(ask.stream)) return { status: 409 };
    if ((await db.held()).streams >= limits.streams) return { status: 507 };
    const made = await db.make(
      ask.stream,
      await sha256(read),
      await sha256(ask.bearer),
      options.now(),
    );
    return { status: made ? 201 : 409 };
  }

  if (ask.method !== "GET" && ask.method !== "POST" && ask.method !== "DELETE") {
    return { status: 405 };
  }

  // Whether the stream stands is said before whether the token is its own:
  // an id is 128 random bits, so knowing one stands is knowing its secret.
  const row = await db.stream(ask.stream);
  if (!row) return { status: 404 };
  // Reading takes the read token and changing takes the write token, and
  // neither does the other's work.
  const needed = ask.method === "GET" ? row.readHash : row.writeHash;
  if ((await sha256(ask.bearer)) !== needed) return { status: 401 };

  /** A page after a place: one batch more than a page is asked for, to know there is more. */
  const page = async (after: number, head: number) =>
    pageAfter(
      await db.after(ask.stream, after, limits.pageBatches + 1),
      head,
      after,
      limits,
    );

  if (ask.method === "GET") {
    if (ask.after === null) return { status: 400 };
    return { status: 200, body: await page(ask.after, row.head) };
  }

  if (ask.method === "DELETE") {
    return { status: (await db.remove(ask.stream)) ? 204 : 404 };
  }

  const sent = ask.body as { after?: unknown; body?: unknown } | null;
  if (
    !sent ||
    !isPlace(sent.after) ||
    typeof sent.body !== "string" ||
    sent.body === ""
  ) {
    return { status: 400 };
  }
  if (sent.body.length > limits.body) return { status: 413 };
  // A batch is added only by a device that has seen all the others.
  if (sent.after !== row.head) {
    return { status: 409, body: await page(sent.after, row.head) };
  }
  if (row.chars + sent.body.length > limits.quota) return { status: 413 };
  // The database's whole share, which every stream draws on.
  if ((await db.held()).chars + sent.body.length > limits.stored) {
    return { status: 507 };
  }

  const added = await db.add(
    ask.stream,
    row.head,
    options.now(),
    sent.body,
    limits.quota,
  );
  if (added) return { status: 200, body: { seq: row.head + 1 } };
  // Another device's batch landed between the read and the write. The head
  // has moved, so this one is behind after all.
  const moved = await db.stream(ask.stream);
  if (!moved) return { status: 404 };
  return { status: 409, body: await page(sent.after, moved.head) };
}
