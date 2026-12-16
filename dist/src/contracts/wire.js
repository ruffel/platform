/**
 * The log's words on the wire, and the limits it holds to
 * (specs/sync.md § The server).
 *
 * Types and numbers only, so the library and the server read one statement
 * of them.
 */
export const LIMITS = {
    body: 1_000_000,
    pageBatches: 50,
    pageChars: 1_500_000,
    quota: 50_000_000,
    streams: 1000,
    stored: 400_000_000,
};
/**
 * The most an entry may be, as JSON, in bytes of UTF-8. A sealed batch is at
 * most a million characters, which is 750,000 bytes of gzip; an entry this
 * size fits one by itself even where gzip saves nothing, with room for the
 * envelope around it. So no entry that can be kept can never be sent.
 */
export const ENTRY_BYTES = 700_000;
/**
 * The most a batch's document may be once unzipped, in bytes. A document is
 * at most a million characters, which is at most three million bytes; a
 * batch that inflates past this is no document a device wrote, and is read
 * no further.
 */
export const DOCUMENT_BYTES = 4_000_000;
/**
 * The page a stream of these batches gives for a place: those after it, in
 * order, until the next would be one too many or carry the page past its
 * characters. It always gives one where there is one, however large.
 */
export function pageAfter(batches, head, after, limits) {
    const later = batches.filter((batch) => batch.seq > after);
    const page = [];
    let chars = 0;
    for (const batch of later) {
        if (page.length >= limits.pageBatches)
            break;
        if (page.length > 0 && chars + batch.body.length > limits.pageChars)
            break;
        page.push(batch);
        chars += batch.body.length;
    }
    return { head, batches: page, more: page.length < later.length };
}
/** Where a server answers for the log; a stream is one segment under it. */
export const SYNC_ROUTE = "/sync/v2";
/**
 * The header every answer of the sync server carries, and nothing else's
 * does. A static host answers an unknown path with the app's own page and a
 * 200, so a status is the server's only with this beside it.
 */
export const SPEAKS = "X-Ruffel-Sync";
/** Where the server says it is up. */
export const HEALTH_ROUTE = "/sync/health";
/** Whether an answer's body is a page of the log. */
export function isPage(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const page = value;
    // A head or a number that is no place in a log is not the server's
    // answer, whatever sent it: a device would keep it as its place.
    return (Number.isSafeInteger(page.head) &&
        page.head >= 0 &&
        typeof page.more === "boolean" &&
        Array.isArray(page.batches) &&
        page.batches.every((batch) => typeof batch === "object" &&
            batch !== null &&
            Number.isSafeInteger(batch.seq) &&
            batch.seq >= 1 &&
            typeof batch.at === "number" &&
            typeof batch.body === "string"));
}
//# sourceMappingURL=wire.js.map