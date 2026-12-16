/**
 * A batch's document: what one device had not yet sent at one sync, as text
 * (specs/sync.md § The document).
 *
 * Everything here takes values and returns values. Sealing a document and
 * filing its entries are effects, and are the engine's and the store's.
 */
/** This document's shape. */
export const FORMAT = 1;
/**
 * The most a batch's document holds before it is gzipped, in characters.
 * JSON seals to about a third of its size, and the server refuses a sealed
 * batch over a million characters. A reader holds a document to
 * `DOCUMENT_BYTES`, which this stays under whatever the characters are.
 */
export const PIECE = 1_000_000;
/** An entry as a document carries it: nothing of the device's beside it. */
function bare(entry) {
    const { type, id, v, data } = entry;
    return data === undefined ? { type, id, v } : { type, id, v, data };
}
/**
 * The first piece of what is owed, or nothing where nothing is. A piece
 * takes entries until the next would carry it past the limit, and always
 * takes one: an entry larger than the limit still has to go.
 */
export function firstPiece(owed, limit = PIECE) {
    if (owed.length === 0)
        return null;
    const entries = [];
    let size = 0;
    for (const each of owed) {
        const entry = bare(each);
        const length = JSON.stringify(entry).length + 1;
        if (entries.length > 0 && size + length > limit)
            break;
        entries.push(entry);
        size += length;
    }
    return { text: JSON.stringify({ format: FORMAT, entries }), entries };
}
/**
 * Whether this build knows every one of some entries: its type, at a whole
 * version from one up to the one it knows.
 */
export function knows(types, entries) {
    return entries.every((entry) => {
        const known = Object.hasOwn(types, entry.type) ? types[entry.type] : undefined;
        return (known !== undefined && Number.isInteger(entry.v) && entry.v >= 1 && entry.v <= known);
    });
}
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/**
 * Read a batch's document, opened.
 *
 * A document is read whole or not at all. One entry this build has never
 * heard of is one it would file wrongly or drop, and the batch after it may
 * build on it, so the device stops there until the app is updated.
 */
export function readDocument(text, types) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return { kind: "unreadable" };
    }
    if (!isObject(parsed) || !Number.isInteger(parsed.format))
        return { kind: "unreadable" };
    if (parsed.format > FORMAT)
        return { kind: "newer" };
    if (parsed.format !== FORMAT || !Array.isArray(parsed.entries)) {
        return { kind: "unreadable" };
    }
    const entries = [];
    let newer = false;
    for (const value of parsed.entries) {
        if (!isObject(value) ||
            typeof value.type !== "string" ||
            typeof value.id !== "string" ||
            typeof value.v !== "number" ||
            !Number.isInteger(value.v) ||
            value.v < 1 ||
            (value.data !== undefined && !isObject(value.data))) {
            return { kind: "unreadable" };
        }
        const entry = bare(value);
        if (!knows(types, [entry]))
            newer = true;
        entries.push(entry);
    }
    return newer ? { kind: "newer" } : { kind: "read", entries };
}
//# sourceMappingURL=document.js.map