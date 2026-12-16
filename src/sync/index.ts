/**
 * The sync engine: the document, the merge and the sync cycle. Every effect
 * is handed in: the vault, the store, the clock, the timer, the lock, and
 * the `fetch` the vault asks with.
 */

export {
  FORMAT,
  firstPiece,
  PIECE,
  type Piece,
  type Read,
  readDocument,
  type Types,
} from "./document.js";
export { DEADLINE_MS, fetchVault } from "./fetch-vault.js";
export { type Arrival, arriving, canonical, file, markSent, same } from "./merge.js";
export {
  BUSY_MS,
  BUSY_WAITS,
  createSync,
  type Deleted,
  type Joined,
  SETTLE_MS,
  type Stopped,
  type Sync,
  type SyncAdapters,
  type SyncState,
  type TurnedOn,
  VISIBLE_MS,
  webLock,
} from "./sync.js";
