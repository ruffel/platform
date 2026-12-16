/**
 * Sync: one history on every device that holds an app's key
 * (specs/sync.md § A sync, § On the device).
 *
 * The device is the record and the server is a mirror of it. This is the
 * part that decides when a device syncs and what a sync does: it asks the
 * store what is owed, seals it, hands it to the vault, and files what the
 * vault hands back. What a document holds is `document.ts`, and what an
 * arriving entry does is `merge.ts`.
 *
 * Every effect is handed in, so the whole of it runs in Node on a store in
 * memory and a vault in memory, with several devices over one vault.
 */
import { type Store, type Vault } from "../contracts/index.js";
import { type Types } from "./document.js";
/** What stopped a sync, each of them leaving the device's entries as they were. */
export type Stopped = 
/** No answer from the server. It is tried again at the next occasion. */
"unreachable"
/** The key no longer opens the synced copy. */
 | "refused"
/** The synced copy is full: nothing more is sent, and what arrives is still filed. */
 | "full"
/**
 * A batch written by a newer app, or an entry of one in this device's own
 * store: this device stops at it until it is updated.
 */
 | "newer"
/** A batch that does not open under this key, or is no batch. */
 | "unreadable";
/** What turning sync on came to. */
export type TurnedOn = "on" | "full" | "unreachable";
/** What joining with a key came to. */
export type Joined = "joined" | "not-a-key" | "no-stream" | "refused" | "unreachable";
/** What deleting the synced copy came to. */
export type Deleted = "deleted" | "refused" | "unreachable";
export interface SyncAdapters {
    store: Store;
    vault: Vault;
    /** The stream's name, fixed in the app's code. */
    stream: string;
    /** The types the app keeps, each with the highest version it knows. */
    types: Types;
    now: () => number;
    /** Run something later, and hand back how to call it off. */
    after: (ms: number, work: () => void) => () => void;
    /**
     * One sync at a time on a device, however many tabs are open: runs the
     * work once no other tab is at it. Where absent, the work is simply run.
     */
    lock?: (work: () => Promise<void>) => Promise<void>;
    /** The random source a key and a nonce are made from; the platform's where absent. */
    random?: (length: number) => Uint8Array;
    /** The most a batch's document holds, where less than the megabyte it may. */
    piece?: number;
    /**
     * A sync filed something the app shows: it reads its store again, and
     * tells its other tabs.
     */
    filed?: () => void;
}
/** Where sync stands on this device. */
export interface SyncState {
    /** Whether sync is on, on this device. */
    readonly on: boolean;
    /** The key's string, while sync is on. */
    readonly key: string | null;
    /** When a sync last ran to its end with nothing stopping it, this sitting. */
    readonly lastAt: number | null;
    /** Whether a sync is under way. */
    readonly busy: boolean;
    /** What stopped the last sync; none where nothing did. */
    readonly stopped: Stopped | null;
    /**
     * That sync was turned off here because a sync found the synced copy
     * deleted, by another device or another tab; said until sync is turned on
     * again. Deleting it from this tab says so in what `deleteCopy` answers.
     */
    readonly gone: boolean;
    /** How many entries this device has yet to send. */
    readonly unsent: number;
}
export interface Sync {
    readonly state: SyncState;
    /** Be told whenever the state changes. Hands back how to stop. */
    subscribe(listener: () => void): () => void;
    /** Read where this device stands, and sync if sync is on. */
    load(): Promise<void>;
    /** Read where this device stands again: another tab may have moved it. */
    refresh(): Promise<void>;
    /**
     * Turn sync on: make a key and its stream. The key is kept, and so shown,
     * only when the stream was made.
     */
    turnOn(): Promise<TurnedOn>;
    /**
     * Join with another device's key. A key with no stream is refused and
     * nothing is made: a mistyped key must not become an empty stream
     * mistaken for the other device's.
     */
    join(key: string): Promise<Joined>;
    /** Forget the key on this device. The entries and the synced copy are untouched. */
    turnOff(): Promise<void>;
    /** Remove the synced copy, and turn sync off here. Every device keeps its entries. */
    deleteCopy(): Promise<Deleted>;
    /** Sync now. */
    sync(): Promise<void>;
    /** The store was written: sync once it has settled. */
    nudge(): void;
    /** The tab came back into view, or the connection returned. */
    visible(): void;
    /** Stop the timer. */
    dispose(): void;
}
/** How long after the store's last write a sync runs: a workout goes as one batch. */
export declare const SETTLE_MS = 3000;
/** A tab coming back into view syncs only if the last sync was longer ago than this. */
export declare const VISIBLE_MS = 45000;
/** How long a device waits when told it asks too fast, doubled each time. */
export declare const BUSY_MS = 2000;
/** How many times in a row it waits before leaving the rest to the next occasion. */
export declare const BUSY_WAITS = 5;
/**
 * One sync at a time across a browser's tabs, by the Web Locks API handed
 * in: the work waits for whichever tab holds the lock, then runs. It is not
 * left to that tab, which may have read what is owed before this tab kept
 * its entry. A sync with nothing to do is one request.
 */
export declare function webLock(locks: Pick<LockManager, "request">, name: string): NonNullable<SyncAdapters["lock"]>;
export declare function createSync(adapters: SyncAdapters): Sync;
