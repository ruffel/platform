/**
 * The store over IndexedDB (specs/sync.md § On the device): an app's
 * entries and where the device stands with its stream, in one database, so
 * a step that files a batch and moves the place is one transaction.
 *
 * Every method is one transaction. Nothing is awaited inside one but the
 * transaction's own requests, since a transaction left idle for a turn of
 * the event loop commits itself.
 */
import { type Store } from "../contracts/index.js";
/**
 * The store an app keeps its entries in.
 *
 * @param name the database's name, the app's own.
 * @param factory the browser's `indexedDB`, handed in so a test can hand in
 * another.
 */
export declare function indexedDbStore(name: string, factory: IDBFactory): Store;
