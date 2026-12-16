/**
 * The sync engine: the document, the merge and the sync cycle. Every effect
 * is handed in: the vault, the store, the clock, the timer, the lock, and
 * the `fetch` the vault asks with.
 */
export { FORMAT, firstPiece, PIECE, readDocument, } from "./document.js";
export { DEADLINE_MS, fetchVault } from "./fetch-vault.js";
export { arriving, canonical, file, markSent, same } from "./merge.js";
export { BUSY_MS, BUSY_WAITS, createSync, SETTLE_MS, VISIBLE_MS, webLock, } from "./sync.js";
//# sourceMappingURL=index.js.map