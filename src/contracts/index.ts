/**
 * What the library and the sync server both read: the words on the wire,
 * the limits, and the interfaces every effect comes in through.
 *
 * It imports nothing, so the wire format can be read and tested on its own,
 * and it is the only part of the library the server may import.
 */

export {
  type Added,
  type Asked,
  checkEntry,
  type Entry,
  isJson,
  type Json,
  type Made,
  type Removed,
  type Row,
  type Stand,
  type Store,
  type Vault,
} from "./ports.js";
export {
  DOCUMENT_BYTES,
  ENTRY_BYTES,
  HEALTH_ROUTE,
  type Health,
  isPage,
  LIMITS,
  type Limits,
  type Page,
  pageAfter,
  type Sealed,
  SPEAKS,
  SYNC_ROUTE,
} from "./wire.js";
