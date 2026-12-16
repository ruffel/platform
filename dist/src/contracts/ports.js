/**
 * The interfaces every effect comes in through: the vault a device talks to
 * and the store it keeps its entries in. They live here, not with the
 * engine, so an adapter can keep a port's promises without importing the
 * engine that uses it.
 */
import { ENTRY_BYTES } from "./wire.js";
/**
 * Whether a value is one JSON hands back as it was given. A number that is
 * not finite is not: it would be sent as `null` and still held as itself.
 */
export function isJson(value) {
    if (value === null || typeof value === "string" || typeof value === "boolean") {
        return true;
    }
    if (typeof value === "number")
        return Number.isFinite(value);
    if (Array.isArray(value))
        return value.every(isJson);
    if (typeof value !== "object")
        return false;
    const made = Object.getPrototypeOf(value);
    return ((made === Object.prototype || made === null) && Object.values(value).every(isJson));
}
/**
 * Hold an entry to what can be kept and sent, at the write: its data what
 * JSON carries, and the whole of it no larger than fits a batch. It throws
 * where the entry is neither, since that is the app's mistake and the write
 * is where it can be seen.
 */
export function checkEntry(entry) {
    const fields = entry.data;
    if (fields !== undefined &&
        (fields === null ||
            typeof fields !== "object" ||
            Array.isArray(fields) ||
            !isJson(fields))) {
        throw new TypeError("An entry's data must be an object of what JSON carries.");
    }
    const { type, id, v, data } = entry;
    const text = JSON.stringify({ type, id, v, data });
    // A character is at most three bytes, so most entries need no measuring.
    if (text.length * 3 <= ENTRY_BYTES)
        return;
    if (new TextEncoder().encode(text).length > ENTRY_BYTES) {
        throw new RangeError(`An entry is at most ${ENTRY_BYTES} bytes as JSON.`);
    }
}
//# sourceMappingURL=ports.js.map