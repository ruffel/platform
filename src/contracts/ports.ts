/**
 * The interfaces every effect comes in through: the vault a device talks to
 * and the store it keeps its entries in. They live here, not with the
 * engine, so an adapter can keep a port's promises without importing the
 * engine that uses it.
 */

import { ENTRY_BYTES, type Page } from "./wire.js";

// ── An entry ────────────────────────────────────────────────────────────────

/**
 * What an entry's data may hold: what JSON carries and hands back the same.
 * A `Date` would arrive as text and a `bigint` not be sent at all.
 */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/**
 * Whether a value is one JSON hands back as it was given. A number that is
 * not finite is not: it would be sent as `null` and still held as itself.
 */
export function isJson(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJson);
  if (typeof value !== "object") return false;
  const made = Object.getPrototypeOf(value);
  return (
    (made === Object.prototype || made === null) && Object.values(value).every(isJson)
  );
}

/**
 * Hold an entry to what can be kept and sent, at the write: its data what
 * JSON carries, and the whole of it no larger than fits a batch. It throws
 * where the entry is neither, since that is the app's mistake and the write
 * is where it can be seen.
 */
export function checkEntry(entry: Entry): void {
  const fields = entry.data;
  if (
    fields !== undefined &&
    (fields === null ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      !isJson(fields))
  ) {
    throw new TypeError("An entry's data must be an object of what JSON carries.");
  }
  const { type, id, v, data } = entry;
  const text = JSON.stringify({ type, id, v, data });
  // A character is at most three bytes, so most entries need no measuring.
  if (text.length * 3 <= ENTRY_BYTES) return;
  if (new TextEncoder().encode(text).length > ENTRY_BYTES) {
    throw new RangeError(`An entry is at most ${ENTRY_BYTES} bytes as JSON.`);
  }
}

/** One thing an app keeps, as it travels (specs/sync.md § The document). */
export interface Entry {
  /** The app's name for a kind of thing. */
  type: string;
  /** Unique within its type, and made at random by the app. */
  id: string;
  /** The app's schema version for that type. */
  v: number;
  /** The app's own. An entry with none is removed. */
  data?: { [key: string]: Json };
}

/** An entry as a device holds it: with whether its stream holds it too. */
export interface Row extends Entry {
  /** False until the stream holds this entry as this device does. */
  sent: boolean;
}

// ── The vault ───────────────────────────────────────────────────────────────

/** What making a stream came to. */
export type Made =
  | "made"
  /** A stream already stands at that id. */
  | "exists"
  /** The server holds as many streams as it will. */
  | "full"
  | "unreachable";

/** What asking a stream for what came after a place came to. */
export type Asked =
  | { kind: "page"; page: Page }
  /** The token is not this stream's. */
  | { kind: "refused" }
  /** No stream stands at that id. */
  | { kind: "gone" }
  /** Too many requests, too fast: wait and ask again. */
  | { kind: "busy" }
  | { kind: "unreachable" };

/** What adding a batch came to. */
export type Added =
  | { kind: "added"; seq: number }
  /** The device has not seen every batch: here is what it lacks, and nothing was added. */
  | { kind: "behind"; page: Page }
  /** The batch is too large, or the stream is full, or the server is. */
  | { kind: "full" }
  | { kind: "refused" }
  | { kind: "gone" }
  | { kind: "busy" }
  | { kind: "unreachable" };

/** What removing a stream came to. */
export type Removed = "removed" | "refused" | "gone" | "unreachable";

/**
 * Everything a device needs of a server. It moves sealed batches and
 * nothing else. A stream is read with its read token and changed with its
 * write token (specs/key.md § What is derived).
 */
export interface Vault {
  /**
   * Make a stream at an id, read and written from then on by these tokens.
   * It needs no proof of anything: the first to an id binds its tokens to
   * it, and an id cannot be guessed.
   */
  make(stream: string, write: string, read: string): Promise<Made>;
  /** The batches after a place, a page of them. */
  after(stream: string, read: string, seq: number): Promise<Asked>;
  /**
   * Add a batch, saying the last number this device holds. It becomes the
   * next only if that number is the stream's head: a batch is added only by
   * a device that has seen all the others.
   */
  add(stream: string, write: string, after: number, body: string): Promise<Added>;
  /** Remove a stream and its log. */
  remove(stream: string, write: string): Promise<Removed>;
}

// ── The store ───────────────────────────────────────────────────────────────

/** Where a device stands with its stream, while sync is on. */
export interface Stand {
  /** The key, as its string. */
  key: string;
  /** The number of the last batch this device has filed or sent. */
  place: number;
}

/**
 * Where a device keeps an app's entries, and where it stands with its
 * stream. It decides nothing: what an arriving entry does to a held one is
 * the engine's, handed to {@link Store.step} to be done in one step.
 */
export interface Store {
  /** Every entry of a type that is held and not removed. */
  list(type: string): Promise<Entry[]>;
  /**
   * Keep an entry, in place of any held under its type and id. It is unsent.
   * An entry that could not be sent as it is, is refused, and nothing is
   * kept: see {@link checkEntry}.
   */
  put(entry: Entry): Promise<void>;
  /** Remove an entry. What is kept is that it was removed, unsent. Nothing where none is held. */
  remove(type: string, id: string): Promise<void>;

  /** Where this device stands, or nothing while sync is off on it. */
  stand(): Promise<Stand | null>;
  /**
   * Turn sync on with a key, a new one or another device's. It begins with
   * every row unsent and the place at nothing: sent says a row is in one
   * stream, and means nothing of another.
   */
  turnOn(key: string): Promise<void>;
  /**
   * Begin again under the key the device has: every row unsent and the
   * place at nothing, as when the stream turns out not to be the one this
   * device knew. Under a key that is no longer the device's, nothing is
   * done, and it answers false.
   */
  restart(key: string): Promise<boolean>;
  /**
   * Forget the key and the place. The entries are untouched. Only the key
   * named is forgotten: where another tab has put another in its place,
   * nothing is done, and it answers false.
   */
  turnOff(key: string): Promise<boolean>;
  /** Every row not yet sent, removed ones among them. */
  owed(): Promise<Row[]>;
  /**
   * One step, all of it or none: read the rows held under these entries'
   * types and ids, hand them to `change` in the same order, keep the rows
   * it gives back, and move this device's place.
   *
   * Under a key that is no longer the device's, as when another tab turned
   * sync off or on again meanwhile, nothing is done, and it answers false.
   */
  step(
    key: string,
    place: number,
    entries: readonly Entry[],
    change: (held: readonly (Row | undefined)[]) => readonly Row[],
  ): Promise<boolean>;
}
