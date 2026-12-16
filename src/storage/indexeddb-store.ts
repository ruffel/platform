/**
 * The store over IndexedDB (specs/sync.md § On the device): an app's
 * entries and where the device stands with its stream, in one database, so
 * a step that files a batch and moves the place is one transaction.
 *
 * Every method is one transaction. Nothing is awaited inside one but the
 * transaction's own requests, since a transaction left idle for a turn of
 * the event loop commits itself.
 */

import {
  type Entry,
  isJson,
  type Row,
  type Stand,
  type Store,
} from "../contracts/index.js";

const ROWS = "rows";
const STAND = "stand";
/** The one record in the stand's store. */
const HERE = "here";
const BY_TYPE = "type";
/** Rows carry `unsent` only while unsent, so this index holds exactly what is owed. */
const UNSENT = "unsent";

/** A row as it is kept. */
interface Kept extends Entry {
  unsent?: 1;
}

function kept(entry: Entry, sent: boolean): Kept {
  const { type, id, v, data } = entry;
  return {
    type,
    id,
    v,
    ...(data === undefined ? {} : { data }),
    ...(sent ? {} : { unsent: 1 as const }),
  };
}

function row(held: Kept): Row {
  const { unsent, ...entry } = held;
  return { ...entry, sent: unsent === undefined };
}

function entry(held: Kept): Entry {
  const { unsent: _unsent, ...rest } = held;
  return rest;
}

/** A request's result, once it has one. */
function got<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** A transaction's end: resolved once all of it is kept, rejected if none of it is. */
function settled(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException("Aborted", "AbortError"));
  });
}

/**
 * The store an app keeps its entries in.
 *
 * @param name the database's name, the app's own.
 * @param factory the browser's `indexedDB`, handed in so a test can hand in
 * another.
 */
export function indexedDbStore(name: string, factory: IDBFactory): Store {
  let opened: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const rows = db.createObjectStore(ROWS, { keyPath: ["type", "id"] });
        rows.createIndex(BY_TYPE, "type");
        rows.createIndex(UNSENT, "unsent");
        db.createObjectStore(STAND);
      };
      request.onsuccess = () => {
        const db = request.result;
        // A later version of the app, in another tab, is waiting to
        // upgrade: let it, and open again when next asked.
        db.onversionchange = () => {
          db.close();
          opened = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new DOMException("Blocked", "AbortError"));
    }).catch((error) => {
      opened = null;
      throw error;
    });
    return opened;
  }

  /**
   * One transaction: `work` makes its requests and says what the answer
   * is; the answer is given only once everything is kept.
   */
  async function within<T>(
    mode: IDBTransactionMode,
    work: (rows: IDBObjectStore, stand: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    const db = await open();
    const transaction = db.transaction([ROWS, STAND], mode);
    const end = settled(transaction);
    // Heard below, whichever of the two fails first.
    end.catch(() => {});
    let answer: T;
    try {
      answer = await work(transaction.objectStore(ROWS), transaction.objectStore(STAND));
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // It had already aborted, which is what was wanted.
      }
      await end.catch(() => {});
      throw error;
    }
    await end;
    return answer;
  }

  /** Every row unsent, and the place at nothing under a key. */
  async function begin(
    rows: IDBObjectStore,
    stand: IDBObjectStore,
    key: string,
  ): Promise<void> {
    const held: Kept[] = await got(rows.getAll());
    for (const each of held) {
      if (each.unsent === undefined) rows.put({ ...each, unsent: 1 });
    }
    stand.put({ key, place: 0 } satisfies Stand, HERE);
  }

  return {
    list(type) {
      return within("readonly", async (rows) => {
        const held: Kept[] = await got(rows.index(BY_TYPE).getAll(type));
        return held.filter((each) => each.data !== undefined).map(entry);
      });
    },

    async put(given) {
      if (given.data !== undefined && !isJson(given.data)) {
        throw new TypeError("An entry's data must be what JSON carries.");
      }
      return within("readwrite", async (rows) => {
        rows.put(kept(given, false));
      });
    },

    remove(type, id) {
      return within("readwrite", async (rows) => {
        const held: Kept | undefined = await got(rows.get([type, id]));
        if (!held || held.data === undefined) return;
        rows.put(kept({ type, id, v: held.v }, false));
      });
    },

    stand() {
      return within("readonly", async (_rows, stand) => {
        const here: Stand | undefined = await got(stand.get(HERE));
        return here ?? null;
      });
    },

    turnOn(key) {
      return within("readwrite", (rows, stand) => begin(rows, stand, key));
    },

    restart(key) {
      return within("readwrite", async (rows, stand) => {
        const here: Stand | undefined = await got(stand.get(HERE));
        if (here?.key !== key) return false;
        await begin(rows, stand, key);
        return true;
      });
    },

    turnOff(key) {
      return within("readwrite", async (_rows, stand) => {
        const here: Stand | undefined = await got(stand.get(HERE));
        if (here?.key !== key) return false;
        stand.delete(HERE);
        return true;
      });
    },

    owed() {
      return within("readonly", async (rows) => {
        const held: Kept[] = await got(rows.index(UNSENT).getAll());
        return held.map(row);
      });
    },

    step(key, place, entries, change) {
      return within("readwrite", async (rows, stand) => {
        const [here, ...held] = await Promise.all([
          got<Stand | undefined>(stand.get(HERE)),
          ...entries.map((each) => got<Kept | undefined>(rows.get([each.type, each.id]))),
        ]);
        if (here?.key !== key) return false;
        const changed = change(held.map((each) => (each ? row(each) : undefined)));
        for (const each of changed) rows.put(kept(each, each.sent));
        stand.put({ key, place } satisfies Stand, HERE);
        return true;
      });
    },
  };
}
