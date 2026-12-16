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

import {
  LIMITS,
  type Page,
  type Stand,
  type Store,
  type Vault,
} from "../contracts/index.js";
import { keyString, newKey, openStream, readKey } from "../identity/index.js";
import { firstPiece, knows, PIECE, readDocument, type Types } from "./document.js";
import { file, markSent } from "./merge.js";

/** What stopped a sync, each of them leaving the device's entries as they were. */
export type Stopped =
  /** No answer from the server. It is tried again at the next occasion. */
  | "unreachable"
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
export const SETTLE_MS = 3_000;
/** A tab coming back into view syncs only if the last sync was longer ago than this. */
export const VISIBLE_MS = 45_000;
/** How long a device waits when told it asks too fast, doubled each time. */
export const BUSY_MS = 2_000;
/** How many times in a row it waits before leaving the rest to the next occasion. */
export const BUSY_WAITS = 5;

/**
 * One sync at a time across a browser's tabs, by the Web Locks API handed
 * in: the work waits for whichever tab holds the lock, then runs. It is not
 * left to that tab, which may have read what is owed before this tab kept
 * its entry. A sync with nothing to do is one request.
 */
export function webLock(
  locks: Pick<LockManager, "request">,
  name: string,
): NonNullable<SyncAdapters["lock"]> {
  return async (work) => {
    await locks.request(name, work);
  };
}

export function createSync(adapters: SyncAdapters): Sync {
  const { store, vault, now, after, types } = adapters;
  const lock = adapters.lock ?? ((work) => work());
  // Never more than a document may hold: a larger one would not be read back.
  const piece = Math.min(adapters.piece ?? PIECE, PIECE);
  const open = (key: Uint8Array) => openStream(key, adapters.stream, adapters.random);

  let state: SyncState = {
    on: false,
    key: null,
    lastAt: null,
    busy: false,
    stopped: null,
    gone: false,
    unsent: 0,
  };
  const listeners = new Set<() => void>();
  function set(change: Partial<SyncState>): void {
    const next = { ...state, ...change };
    const moved = (Object.keys(next) as (keyof SyncState)[]).some(
      (field) => next[field] !== state[field],
    );
    if (!moved) return;
    state = next;
    for (const listener of [...listeners]) listener();
  }

  /** When a sync last ran to its end, whatever it came to. */
  let tried = Number.NEGATIVE_INFINITY;
  let settle: (() => void) | null = null;
  let disposed = false;
  /** The sync under way, and whether another was asked for while it ran. */
  let syncing: Promise<void> | null = null;
  let again = false;

  const wait = (ms: number) => new Promise<void>((done) => after(ms, done));

  /** Read where the device stands from the store, which is where it is kept. */
  async function refresh(): Promise<void> {
    try {
      const stand = await store.stand();
      const unsent = stand ? (await store.owed()).length : 0;
      set({
        on: stand !== null,
        key: stand?.key ?? null,
        unsent,
        ...(stand ? {} : { lastAt: null, stopped: null }),
      });
    } catch {
      // A store that cannot be read is the app's to say; sync stays as it was.
    }
  }

  /**
   * One sync, to its end: what stopped it, or nothing.
   *
   * Each round either sends a piece of what is owed, saying the last number
   * this device holds, or asks for what came after that number. A piece is
   * added only if the device has seen every batch before it; told it is
   * behind, it files what it was handed and goes round again, by which time
   * what it owed may be less.
   */
  async function cycle(): Promise<Stopped | "gone" | null> {
    const stand = await store.stand();
    if (!stand) return null;
    const came = await rounds(stand);
    if (came !== "gone") return came;
    // The synced copy was deleted, from this device or another. Sync is off
    // here from now, and the entries stay. Only this stream's key is
    // forgotten: another tab may have joined another stream meanwhile, and
    // that one is not gone.
    return (await store.turnOff(stand.key)) ? "gone" : null;
  }

  async function rounds(stand: Stand): Promise<Stopped | "gone" | null> {
    const key = await readKey(stand.key);
    // The store holds only a key that read once, so this is a store changed
    // by something else: the key it holds opens nothing.
    if (!key) return "refused";
    const stream = await open(key);

    let place = stand.place;
    let filed = false;
    /** Nothing more is sent this sync: the stream is full, and still read. */
    let full = false;
    /** This device holds every batch up to the stream's head, as last heard. */
    let level = false;
    /** More of the log is waiting than one page held: read on before sending. */
    let more = false;
    /** Rounds in a row that were handed nothing new, whether sending or only reading. */
    let stalled = 0;
    /** Times in a row the server said to wait. */
    let waits = 0;
    /** The most a document holds; less once a sealed batch came out too large. */
    let limit = piece;

    /** Wait, a little longer each time. False once it has waited often enough. */
    const patient = async (): Promise<boolean> => {
      if (waits >= BUSY_WAITS) return false;
      await wait(BUSY_MS * 2 ** waits);
      waits += 1;
      return true;
    };

    try {
      for (;;) {
        const owed = full ? null : firstPiece(await store.owed(), limit);
        // The key is read after what is owed, every round. Another tab may
        // have turned sync off, or joined another stream, while this one
        // waited: what the store holds is then not this stream's to be sent.
        if ((await store.stand())?.key !== stand.key) return null;
        // What this build would refuse to read, it does not send: a batch in
        // the log is there for good, and every device would stop at it. The
        // store holds such an entry where a newer build of the app, in
        // another tab, kept it.
        if (owed && !knows(types, owed.entries)) return "newer";
        let page: Page;
        if (owed && !more) {
          const body = await stream.seal(owed.text);
          if (body.length > LIMITS.body && owed.entries.length > 1) {
            // A megabyte of document need not fit the server's limit once
            // sealed: put less in the batch.
            limit = Math.floor(owed.text.length / 2);
            continue;
          }
          // Sent on the strength of the last place heard. Usually it is the
          // head and this is the whole sync; where it is not, the answer is
          // what this device lacks.
          const added = await vault.add(stream.id, stream.write, place, body);
          if (added.kind === "added") {
            const mine = await store.step(stand.key, added.seq, owed.entries, (held) =>
              markSent(held, owed.entries),
            );
            // Another tab turned sync off or on again: this sync is over.
            if (!mine) return null;
            place = added.seq;
            level = true;
            waits = 0;
            continue;
          }
          if (added.kind === "full") {
            full = true;
            continue;
          }
          if (added.kind === "busy") {
            if (await patient()) continue;
            return "unreachable";
          }
          if (added.kind !== "behind") return added.kind;
          page = added.page;
        } else {
          // Nothing to send, and nothing unseen: in step.
          if (level) return full ? "full" : null;
          const asked = await vault.after(stream.id, stream.read, place);
          if (asked.kind === "busy") {
            if (await patient()) continue;
            return "unreachable";
          }
          if (asked.kind !== "page") return asked.kind;
          page = asked.page;
        }
        waits = 0;

        if (page.head < place) {
          // The log is shorter than this device's place in it: not the log
          // it knew. Everything is unsent to a stream that holds none of it.
          // Only under this key still: see above.
          if (!(await store.restart(stand.key))) return null;
          place = 0;
          level = false;
          more = false;
          continue;
        }
        // Handed nothing after its place, told it is behind or that there is
        // more: a server that answers so again and again is not one to go
        // round with for ever.
        const from = place;
        for (const batch of page.batches) {
          if (batch.seq <= place) continue;
          // The next batch is the one after this device's place. A page
          // that begins further on would have it pass over what lies
          // between, for good.
          if (batch.seq !== place + 1) return "unreachable";
          const opened = await stream.open(batch.body);
          if (opened.kind === "newer") return "newer";
          if (opened.kind !== "opened") return "unreadable";
          const read = readDocument(opened.document, types);
          if (read.kind !== "read") return read.kind;
          let changed = false;
          const mine = await store.step(stand.key, batch.seq, read.entries, (held) => {
            const filing = file(held, read.entries);
            changed = filing.changed;
            return filing.rows;
          });
          if (!mine) return null;
          if (changed) filed = true;
          place = batch.seq;
        }
        more = page.more;
        level = !page.more;
        stalled = place === from ? stalled + 1 : 0;
        if (stalled > 2) return "unreachable";
      }
    } finally {
      if (filed) adapters.filed?.();
    }
  }

  async function run(): Promise<void> {
    set({ busy: true });
    try {
      let came: Stopped | "gone" | null;
      try {
        came = await cycle();
      } catch {
        // A store that would not write: the entries are as they were, and
        // the next occasion tries again.
        came = "unreachable";
      }
      if (came === "gone") {
        set({ gone: true, stopped: null });
      } else {
        set({ stopped: came });
        if (came === null && (await store.stand())) set({ lastAt: now() });
      }
      tried = now();
      await refresh();
    } finally {
      set({ busy: false });
    }
  }

  /**
   * One sync at a time in this tab, and by the lock one on the device.
   * Asked for while one is under way, it is that one, run once more as it
   * ends: an entry kept in the middle of a sync is not left for the next
   * occasion.
   */
  function sync(): Promise<void> {
    if (syncing) {
      again = true;
      return syncing;
    }
    syncing = (async () => {
      do {
        again = false;
        await lock(run);
      } while (again);
    })().finally(() => {
      syncing = null;
    });
    return syncing;
  }

  function settled(): void {
    settle?.();
    settle = null;
  }

  return {
    get state() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async load() {
      await refresh();
      if (state.on) await sync();
    },

    async refresh() {
      if (!syncing) await refresh();
    },

    async turnOn() {
      const made = newKey(adapters.random);
      const stream = await open(made);
      const came = await vault.make(stream.id, stream.write, stream.read);
      // An id is 128 random bits: one that exists already is a server that
      // cannot be trusted with a new one, not a coincidence.
      if (came !== "made") return came === "full" ? "full" : "unreachable";
      await store.turnOn(await keyString(made));
      set({ gone: false, stopped: null });
      await refresh();
      await sync();
      return "on";
    },

    async join(text) {
      const key = await readKey(text);
      if (!key) return "not-a-key";
      const stream = await open(key);
      const asked = await vault.after(stream.id, stream.read, 0);
      if (asked.kind === "gone") return "no-stream";
      if (asked.kind === "refused") return "refused";
      if (asked.kind !== "page") return "unreachable";
      await store.turnOn(await keyString(key));
      set({ gone: false, stopped: null });
      await refresh();
      await sync();
      return "joined";
    },

    async turnOff() {
      settled();
      const stand = await store.stand();
      if (stand) await store.turnOff(stand.key);
      await refresh();
    },

    async deleteCopy() {
      const stand = await store.stand();
      if (!stand) return "deleted";
      const key = await readKey(stand.key);
      if (key) {
        const stream = await open(key);
        const came = await vault.remove(stream.id, stream.write);
        if (came === "refused" || came === "unreachable") return came;
      }
      // Removed, or gone already: either way there is no synced copy now.
      // Its key is forgotten, and no other that a tab put in its place.
      settled();
      await store.turnOff(stand.key);
      await refresh();
      return "deleted";
    },

    sync,

    nudge() {
      // Whether sync is on is read first: another tab may have turned it
      // on since this one last looked.
      void refresh().then(() => {
        if (!state.on || disposed) return;
        settled();
        settle = after(SETTLE_MS, () => {
          settle = null;
          void sync();
        });
      });
    },

    visible() {
      // Whether sync is on is read first, as for a nudge.
      void refresh().then(() => {
        if (!state.on || disposed) return;
        // A sync the server did not answer is tried again at once: the
        // connection coming back is what this was told of.
        if (state.stopped === "unreachable" || now() - tried > VISIBLE_MS) void sync();
      });
    },

    dispose() {
      disposed = true;
      settled();
      listeners.clear();
    },
  };
}
