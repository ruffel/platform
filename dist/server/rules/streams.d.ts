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
import { type Limits, type Sealed } from "../../src/contracts/index.js";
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
    make(id: string, readHash: string, writeHash: string, at: number, most: number): Promise<boolean>;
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
    add(id: string, head: number, at: number, body: string, quota: number, stored: number): Promise<boolean>;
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
/** Answer one request by the log's rules. */
export declare function answer(db: StreamDb, ask: Ask, options: RulesOptions): Promise<Answer>;
