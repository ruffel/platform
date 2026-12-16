/**
 * What the library and the sync server both read: the words on the wire,
 * the limits, and the interfaces every effect comes in through.
 *
 * It imports nothing, so the wire format can be read and tested on its own,
 * and it is the only part of the library the server may import.
 */
export { checkEntry, isJson, } from "./ports.js";
export { DOCUMENT_BYTES, ENTRY_BYTES, HEALTH_ROUTE, isPage, LIMITS, pageAfter, SPEAKS, SYNC_ROUTE, } from "./wire.js";
//# sourceMappingURL=index.js.map