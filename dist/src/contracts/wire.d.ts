/**
 * The log's words on the wire, and the limits it holds to
 * (specs/sync.md § The server).
 *
 * Types and numbers only, so the library and the server read one statement
 * of them.
 */
/** A batch as a stream hands it back: sealed, with the number it was given. */
export interface Sealed {
    /** Its place in the log, from 1: the server's number, and the only order. */
    seq: number;
    /** When it arrived, in epoch milliseconds by the server's clock. */
    at: number;
    /** The sealed batch, as base64url text. */
    body: string;
}
/** Some of what came after a place in the log. */
export interface Page {
    /** The last number the stream has given out. */
    head: number;
    /** The batches after the place asked from, in order, as many as a page holds. */
    batches: Sealed[];
    /** Whether there are more after these. */
    more: boolean;
}
/** What a server holds itself to. */
export interface Limits {
    /** The most characters of one sealed batch: half of what a D1 row holds. */
    body: number;
    /** The most batches in a page. */
    pageBatches: number;
    /** The most characters of sealed batches in a page. */
    pageChars: number;
    /** The most characters a stream keeps. */
    quota: number;
    /** The most streams a database holds: making one needs no proof of anything. */
    streams: number;
    /** The most characters a database keeps across every stream. */
    stored: number;
}
export declare const LIMITS: Limits;
/**
 * The most an entry may be, as JSON, in bytes of UTF-8. A sealed batch is at
 * most a million characters, which is 750,000 bytes of gzip; an entry this
 * size fits one by itself even where gzip saves nothing, with room for the
 * envelope around it. So no entry that can be kept can never be sent.
 */
export declare const ENTRY_BYTES = 700000;
/**
 * The most a batch's document may be once unzipped, in bytes. A document is
 * at most a million characters, which is at most three million bytes; a
 * batch that inflates past this is no document a device wrote, and is read
 * no further.
 */
export declare const DOCUMENT_BYTES = 4000000;
/**
 * The page a stream of these batches gives for a place: those after it, in
 * order, until the next would be one too many or carry the page past its
 * characters. It always gives one where there is one, however large.
 */
export declare function pageAfter(batches: readonly Sealed[], head: number, after: number, limits: Pick<Limits, "pageBatches" | "pageChars">): Page;
/** Where a server answers for the log; a stream is one segment under it. */
export declare const SYNC_ROUTE = "/sync/v2";
/**
 * The header every answer of the sync server carries, and nothing else's
 * does. A static host answers an unknown path with the app's own page and a
 * 200, so a status is the server's only with this beside it.
 */
export declare const SPEAKS = "X-Ruffel-Sync";
/** Where the server says it is up. */
export declare const HEALTH_ROUTE = "/sync/health";
/** What the server answers at {@link HEALTH_ROUTE}. */
export interface Health {
    readonly ok: true;
    readonly service: "sync";
}
/** Whether an answer's body is a page of the log. */
export declare function isPage(value: unknown): value is Page;
