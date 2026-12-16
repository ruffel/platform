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
  /**
   * Make a stream, only where none stands at the id and the database holds
   * fewer than `most`. False where it was not made, with nothing changed:
   * two made at once cannot both take the last place.
   */
  make(
    id: string,
    readHash: string,
    writeHash: string,
    at: number,
    most: number,
  ): Promise<boolean>;
  /**
   * The batches after a place, in order and from the first: no more than
   * `limit` of them, and none once those before it hold more than `chars`,
   * save that the first two always come. So a page and the one batch that
   * says there is more are read, and never the rest of a long log.
   */
  after(id: string, seq: number, limit: number, chars: number): Promise<Sealed[]>;
  /**
   * Add a batch as the one after `head`, and move the head and the count,
   * only while the stream's head is still `head`, the batch fits under the
   * stream's `quota`, and every stream together stays under `stored`. False
   * where it was not added, with nothing changed: two devices sending at
   * once cannot take one number, nor two streams the last of the room.
   */
  add(
    id: string,
    head: number,
    at: number,
    body: string,
    quota: number,
    stored: number,
  ): Promise<boolean>;
  /** Remove a stream and its log. False where none stood. */
  remove(id: string): Promise<boolean>;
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

/** A sealed batch, as the library sends one: base64url text and nothing else. */
const SEALED = /^[A-Za-z0-9_-]+$/;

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
    const made = await db.make(
      ask.stream,
      await sha256(read),
      await sha256(ask.bearer),
      options.now(),
      limits.streams,
    );
    if (made) return { status: 201 };
    // Not made: one was made at the id meanwhile, or there is no room.
    return { status: (await db.stream(ask.stream)) ? 409 : 507 };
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
      await db.after(ask.stream, after, limits.pageBatches + 1, limits.pageChars),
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
  // A sealed batch is base64url text, so a character of it is a byte kept,
  // and the limits count what the database holds.
  if (
    !sent ||
    !isPlace(sent.after) ||
    typeof sent.body !== "string" ||
    !SEALED.test(sent.body)
  ) {
    return { status: 400 };
  }
  if (sent.body.length > limits.body) return { status: 413 };
  // A batch is added only by a device that has seen all the others.
  if (sent.after !== row.head) {
    return { status: 409, body: await page(sent.after, row.head) };
  }
  if (row.chars + sent.body.length > limits.quota) return { status: 413 };

  const added = await db.add(
    ask.stream,
    row.head,
    options.now(),
    sent.body,
    limits.quota,
    limits.stored,
  );
  if (added) return { status: 200, body: { seq: row.head + 1 } };
  // Not added. Why is read from the stream as it stands now.
  const now = await db.stream(ask.stream);
  if (!now) return { status: 404 };
  // Another device's batch landed between the read and the write. The head
  // has moved, so this one is behind after all.
  if (now.head !== row.head) {
    return { status: 409, body: await page(sent.after, now.head) };
  }
  if (now.chars + sent.body.length > limits.quota) return { status: 413 };
  // The database's whole share, which every stream draws on, is used up.
  return { status: 507 };
}
