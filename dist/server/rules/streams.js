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
import { LIMITS, pageAfter, } from "../../src/contracts/index.js";
/** SHA-256 of some text, in hex: what the server keeps of a token. */
async function sha256(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}
const isPlace = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
/**
 * What an id or a token may be: base64url text, and no longer than any the
 * library derives is twice over. An id is kept as it is given, so it is
 * held to a length before it is.
 */
const NAMED = /^[A-Za-z0-9_-]{1,96}$/;
/** A sealed batch, as the library sends one: base64url text and nothing else. */
const SEALED = /^[A-Za-z0-9_-]+$/;
/** Answer one request by the log's rules. */
export async function answer(db, ask, options) {
    const limits = { ...LIMITS, ...options.limits };
    if (!NAMED.test(ask.stream))
        return { status: 400 };
    if (ask.method === "PUT") {
        // Making a stream needs no proof of anything: the first to an id binds
        // its tokens to it, and an id cannot be guessed. So anyone can, and what
        // stands between the server and a flood is a cap on how many it holds
        // here and a limit on requests an address in the adapter.
        const read = ask.body?.read;
        if (typeof read !== "string" || !NAMED.test(read) || !NAMED.test(ask.bearer)) {
            return { status: 400 };
        }
        if (await db.stream(ask.stream))
            return { status: 409 };
        const made = await db.make(ask.stream, await sha256(read), await sha256(ask.bearer), options.now(), limits.streams);
        if (made)
            return { status: 201 };
        // Not made: one was made at the id meanwhile, or there is no room.
        return { status: (await db.stream(ask.stream)) ? 409 : 507 };
    }
    if (ask.method !== "GET" && ask.method !== "POST" && ask.method !== "DELETE") {
        return { status: 405 };
    }
    // Whether the stream stands is said before whether the token is its own:
    // an id is 128 random bits, so knowing one stands is knowing its secret.
    const row = await db.stream(ask.stream);
    if (!row)
        return { status: 404 };
    // Reading takes the read token and changing takes the write token, and
    // neither does the other's work.
    const needed = ask.method === "GET" ? row.readHash : row.writeHash;
    if ((await sha256(ask.bearer)) !== needed)
        return { status: 401 };
    /** A page after a place: one batch more than a page is asked for, to know there is more. */
    const page = async (after, head) => pageAfter(await db.after(ask.stream, after, limits.pageBatches + 1, limits.pageChars), head, after, limits);
    if (ask.method === "GET") {
        if (ask.after === null)
            return { status: 400 };
        return { status: 200, body: await page(ask.after, row.head) };
    }
    if (ask.method === "DELETE") {
        return { status: (await db.remove(ask.stream)) ? 204 : 404 };
    }
    const sent = ask.body;
    // A sealed batch is base64url text, so a character of it is a byte kept,
    // and the limits count what the database holds.
    if (!sent ||
        !isPlace(sent.after) ||
        typeof sent.body !== "string" ||
        !SEALED.test(sent.body)) {
        return { status: 400 };
    }
    if (sent.body.length > limits.body)
        return { status: 413 };
    // A batch is added only by a device that has seen all the others.
    if (sent.after !== row.head) {
        return { status: 409, body: await page(sent.after, row.head) };
    }
    if (row.chars + sent.body.length > limits.quota)
        return { status: 413 };
    const added = await db.add(ask.stream, row.head, options.now(), sent.body, limits.quota, limits.stored);
    if (added)
        return { status: 200, body: { seq: row.head + 1 } };
    // Not added. Why is read from the stream as it stands now.
    const now = await db.stream(ask.stream);
    if (!now)
        return { status: 404 };
    // Another device's batch landed between the read and the write. The head
    // has moved, so this one is behind after all.
    if (now.head !== row.head) {
        return { status: 409, body: await page(sent.after, now.head) };
    }
    if (now.chars + sent.body.length > limits.quota)
        return { status: 413 };
    // The database's whole share, which every stream draws on, is used up.
    return { status: 507 };
}
//# sourceMappingURL=streams.js.map