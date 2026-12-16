/**
 * Sync, on two devices over one vault (specs/sync.md § A sync, § How an
 * arriving entry is filed, § On the device).
 *
 * Every case is a thing that happens to a person with a phone and a desk:
 * both logged offline, an answer was lost, an entry was changed on one and
 * removed on the other, the synced copy was deleted. Each device is a store
 * in memory and a sync over it, and the vault between them is the one in
 * memory, or that vault misbehaving in one named way.
 */

import { describe, expect, it } from "vitest";
import {
  ENTRY_BYTES,
  type Entry,
  type Limits,
  type Store,
  type Vault,
} from "../contracts/index.js";
import { openStream, readKey } from "../identity/index.js";
import { MemoryStore, MemoryVault } from "../testing/index.js";
import {
  BUSY_MS,
  createSync,
  SETTLE_MS,
  type SyncAdapters,
  VISIBLE_MS,
  webLock,
} from "./sync.js";

const STREAM = "log";
const TYPES = { set: 1 };
const set = (id: string, kg = 100): Entry => ({
  type: "set",
  id,
  v: 1,
  data: { kg, reps: 5 },
});

/** A device: a store, a sync over it, and what the sync asked of the app around it. */
function device(vault: Vault, options: Partial<SyncAdapters> = {}) {
  const store = new MemoryStore();
  const seen = { filed: 0 };
  const timers: { ms: number; work: () => void; off: boolean }[] = [];
  let clock = 100_000;
  const sync = createSync({
    store,
    vault,
    stream: STREAM,
    types: TYPES,
    filed: () => {
      seen.filed += 1;
    },
    now: () => clock,
    after: (ms, work) => {
      const timer = { ms, work, off: false };
      timers.push(timer);
      return () => {
        timer.off = true;
      };
    },
    ...options,
  });
  return {
    store,
    sync,
    seen,
    timers,
    /** Let time pass. */
    wait(ms: number) {
      clock += ms;
    },
    ids: async () => (await store.list("set")).map((entry) => entry.id).sort(),
  };
}

/** Let everything already under way run to where it next waits. */
const turn = () => new Promise<void>((done) => setTimeout(done));

/** Let whatever a call started run to its end, without asking for a sync. */
async function idle(sync: { state: { busy: boolean } }): Promise<void> {
  await turn();
  while (sync.state.busy) await turn();
}

/** A vault that does as it is told, apart from what is given here. */
function but(vault: Vault, apart: Partial<Vault>): Vault {
  return {
    make: (...args) => vault.make(...args),
    after: (...args) => vault.after(...args),
    add: (...args) => vault.add(...args),
    remove: (...args) => vault.remove(...args),
    ...apart,
  };
}

/** Two devices on one stream, the second joined with the first's key, both in step. */
async function paired(limits?: Partial<Limits>) {
  const vault = new MemoryVault(limits);
  const desk = device(vault);
  const phone = device(vault);
  expect(await desk.sync.turnOn()).toBe("on");
  expect(await phone.sync.join(desk.sync.state.key ?? "")).toBe("joined");
  return { vault, desk, phone };
}

async function opened(key: string | null) {
  const read = await readKey(key ?? "");
  if (!read) throw new Error("not a key");
  return openStream(read, STREAM);
}

/** How many batches a stream holds, asked as one of its devices. */
async function batches(vault: Vault, key: string | null): Promise<number> {
  const stream = await opened(key);
  const asked = await vault.after(stream.id, stream.read, 0);
  if (asked.kind !== "page") throw new Error(asked.kind);
  return asked.page.head;
}

describe("turning sync on", () => {
  it("makes a stream, keeps the key, and sends what the device holds", async () => {
    const vault = new MemoryVault();
    const desk = device(vault);
    await desk.store.put(set("a"));
    await desk.store.put(set("b"));

    expect(desk.sync.state.on).toBe(false);
    expect(await desk.sync.turnOn()).toBe("on");

    expect(desk.sync.state).toMatchObject({
      on: true,
      stopped: null,
      unsent: 0,
      lastAt: 100_000,
      busy: false,
    });
    expect(desk.sync.state.key).toMatch(/^RUFFEL1-/);
    expect(await desk.store.owed()).toEqual([]);
    expect(await batches(vault, desk.sync.state.key)).toBe(1);
  });

  it("keeps no key where the server holds as many streams as it will", async () => {
    const desk = device(new MemoryVault({ streams: 0 }));
    expect(await desk.sync.turnOn()).toBe("full");
    expect(desk.sync.state.on).toBe(false);
    expect(await desk.store.stand()).toBeNull();
  });

  it("keeps no key where the server is out of reach", async () => {
    const offline = but(new MemoryVault(), { make: async () => "unreachable" });
    const desk = device(offline);
    expect(await desk.sync.turnOn()).toBe("unreachable");
    expect(await desk.store.stand()).toBeNull();
  });

  it("sends a long history in pieces, each marked as it lands", async () => {
    const vault = new MemoryVault();
    const each = JSON.stringify(set("a")).length + 1;
    const desk = device(vault, { piece: each * 2 });
    for (const id of ["a", "b", "c", "d", "e"]) await desk.store.put(set(id));

    await desk.sync.turnOn();

    expect(await batches(vault, desk.sync.state.key)).toBe(3);
    expect(desk.sync.state.unsent).toBe(0);
    // And a second device reads all five back out of the three.
    const phone = device(vault);
    await phone.sync.join(desk.sync.state.key ?? "");
    expect(await phone.ids()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("puts less in a batch whose sealed text would pass the server's limit", async () => {
    // Random text does not shrink when it is gzipped, so well under a
    // megabyte of it seals to more than the million characters a batch may
    // be. Each note here is 230,000 characters, just under the most an
    // entry may be, and seals to about 550,000.
    const noise = (seed: number) => {
      let state = seed;
      let out = "";
      while (out.length < 230_000) {
        // xorshift32: random enough that gzip finds nothing to fold.
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        out += String.fromCharCode(0x4e00 + ((state >>> 0) % 20_000));
      }
      return out;
    };
    const vault = new MemoryVault();
    const desk = device(vault);
    for (let at = 1; at <= 3; at += 1) {
      await desk.store.put({
        type: "set",
        id: `n${at}`,
        v: 1,
        data: { note: noise(at) },
      });
    }

    await desk.sync.turnOn();

    expect(desk.sync.state.stopped).toBeNull();
    expect(desk.sync.state.unsent).toBe(0);
    expect(await batches(vault, desk.sync.state.key)).toBe(3);
  });

  it("sends by itself the largest entry a store keeps, however little gzip saves", async () => {
    // Random printable characters: about the worst text there is for gzip.
    let state = 7;
    let note = "";
    while (note.length < ENTRY_BYTES - 100) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      // From "#" to "~", leaving out the backslash: one byte each, as JSON too.
      const code = 35 + ((state >>> 0) % 92);
      note += String.fromCharCode(code === 92 ? 35 : code);
    }
    const largest = { type: "set", id: "big", v: 1, data: { note } };
    expect(new TextEncoder().encode(JSON.stringify(largest)).length).toBeGreaterThan(
      ENTRY_BYTES - 100,
    );
    const { vault, desk, phone } = await paired();
    const before = await batches(vault, desk.sync.state.key);

    await desk.store.put(largest);
    await desk.store.put(set("after"));
    await desk.sync.sync();
    expect(desk.sync.state).toMatchObject({ stopped: null, unsent: 0 });
    expect(await batches(vault, desk.sync.state.key)).toBe(before + 1);

    await phone.sync.sync();
    expect(phone.sync.state.stopped).toBeNull();
    expect(await phone.store.list("set")).toHaveLength(2);
  });

  it("puts no more in a document than a device will read back, whatever it is told", async () => {
    const vault = new MemoryVault();
    // Told a piece may be ten times what a document may hold.
    const desk = device(vault, { piece: 10_000_000 });
    for (let at = 1; at <= 7; at += 1) {
      await desk.store.put({
        type: "set",
        id: `n${at}`,
        v: 1,
        data: { note: "x".repeat(650_000) },
      });
    }
    await desk.sync.turnOn();
    expect(await batches(vault, desk.sync.state.key)).toBe(7);

    const phone = device(vault);
    expect(await phone.sync.join(desk.sync.state.key ?? "")).toBe("joined");
    expect(phone.sync.state.stopped).toBeNull();
    expect(await phone.store.list("set")).toHaveLength(7);
  });

  it("stops, rather than going round for ever, where the server says there is more and hands nothing", async () => {
    const inner = new MemoryVault();
    let asks = 0;
    const endless = but(inner, {
      after: async (...args) => {
        asks += 1;
        // Out of the loop, so the run without the guard ends to be counted.
        if (asks > 10) return { kind: "unreachable" };
        const asked = await inner.after(...args);
        return asked.kind === "page"
          ? { kind: "page", page: { ...asked.page, more: true } }
          : asked;
      },
    });
    const desk = device(endless);
    expect(await desk.sync.turnOn()).toBe("on");
    asks = 0;
    await desk.sync.sync();
    expect(asks).toBe(3);
    expect(desk.sync.state.stopped).toBe("unreachable");
  });

  it("carries on where a sync was cut short", async () => {
    const inner = new MemoryVault();
    const each = JSON.stringify(set("a")).length + 1;
    let adds = 0;
    const cut = but(inner, {
      // The connection goes after the first piece lands.
      add: async (...args) => {
        adds += 1;
        return adds === 2 ? { kind: "unreachable" } : inner.add(...args);
      },
    });
    const desk = device(cut, { piece: each });
    for (const id of ["a", "b", "c"]) await desk.store.put(set(id));

    await desk.sync.turnOn();
    expect(desk.sync.state.stopped).toBe("unreachable");
    expect(desk.sync.state.unsent).toBe(2);

    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBeNull();
    expect(desk.sync.state.unsent).toBe(0);
    expect(await batches(inner, desk.sync.state.key)).toBe(3);
  });
});

describe("joining with a key", () => {
  it("refuses a string that is not a key", async () => {
    const desk = device(new MemoryVault());
    expect(await desk.sync.join("RUFFEL1-not-a-key")).toBe("not-a-key");
    expect(desk.sync.state.on).toBe(false);
  });

  it("refuses a key with no stream, and makes none", async () => {
    const vault = new MemoryVault();
    const desk = device(vault);
    await desk.sync.turnOn();
    const key = desk.sync.state.key;
    await desk.sync.deleteCopy();

    const phone = device(vault);
    expect(await phone.sync.join(key ?? "")).toBe("no-stream");
    expect(phone.sync.state.on).toBe(false);
    const stream = await opened(key);
    expect(await vault.after(stream.id, stream.read, 0)).toEqual({ kind: "gone" });
  });

  it("makes one history of what each device held", async () => {
    const vault = new MemoryVault();
    const desk = device(vault);
    const phone = device(vault);
    await desk.store.put(set("desk"));
    await phone.store.put(set("phone"));
    await desk.sync.turnOn();

    expect(await phone.sync.join(desk.sync.state.key ?? "")).toBe("joined");
    await desk.sync.sync();

    expect(await desk.ids()).toEqual(["desk", "phone"]);
    expect(await phone.ids()).toEqual(["desk", "phone"]);
  });

  it("sends nothing twice where both devices already hold an entry", async () => {
    const vault = new MemoryVault();
    const desk = device(vault);
    const phone = device(vault);
    await desk.store.put(set("both"));
    await phone.store.put(set("both"));
    await desk.sync.turnOn();

    await phone.sync.join(desk.sync.state.key ?? "");

    expect(await batches(vault, desk.sync.state.key)).toBe(1);
    expect(phone.sync.state.unsent).toBe(0);
  });

  it("sends everything to the stream joined, whatever another stream held", async () => {
    // Sent says an entry is in one stream. A device that leaves that stream
    // and joins another owes the new one everything.
    const vault = new MemoryVault();
    const phone = device(vault);
    await phone.store.put(set("old"));
    await phone.sync.turnOn();
    expect(phone.sync.state.unsent).toBe(0);
    await phone.sync.turnOff();

    const desk = device(vault);
    await desk.sync.turnOn();
    await phone.sync.join(desk.sync.state.key ?? "");
    await desk.sync.sync();

    expect(await desk.ids()).toEqual(["old"]);
  });
});

describe("two devices", () => {
  it("each log offline, then hold what both logged", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("desk"));
    await phone.store.put(set("phone"));

    await desk.sync.sync();
    await phone.sync.sync();
    await desk.sync.sync();

    expect(await desk.ids()).toEqual(["desk", "phone"]);
    expect(await phone.ids()).toEqual(["desk", "phone"]);
  });

  it("send at once, and one is told it is behind and goes again", async () => {
    const { vault, desk, phone } = await paired();
    const before = await batches(vault, desk.sync.state.key);
    await desk.store.put(set("desk"));
    await phone.store.put(set("phone"));

    await Promise.all([desk.sync.sync(), phone.sync.sync()]);
    await desk.sync.sync();
    await phone.sync.sync();

    expect(await batches(vault, desk.sync.state.key)).toBe(before + 2);
    expect(await desk.ids()).toEqual(["desk", "phone"]);
    expect(await phone.ids()).toEqual(["desk", "phone"]);
  });

  it("agree on an entry changed on one: the later in the log stands", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a", 100));
    await desk.sync.sync();
    await phone.sync.sync();

    await phone.store.put(set("a", 105));
    await phone.sync.sync();
    await desk.sync.sync();

    expect(await desk.store.list("set")).toEqual([set("a", 105)]);
  });

  it("agree an entry is removed once one of them removes it", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();
    await phone.sync.sync();
    expect(await phone.ids()).toEqual(["a"]);

    await phone.store.remove("set", "a");
    await phone.sync.sync();
    await desk.sync.sync();

    expect(await desk.ids()).toEqual([]);
    expect(desk.sync.state.unsent).toBe(0);
  });

  it("agree where both changed one entry apart: the one sent last stands", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a", 100));
    await desk.sync.sync();
    await phone.sync.sync();

    await desk.store.put(set("a", 110));
    await phone.store.remove("set", "a");
    await desk.sync.sync();
    // The phone's removal is unsent and different: it is passed over what
    // arrives, and goes next.
    await phone.sync.sync();
    await desk.sync.sync();

    expect(await desk.ids()).toEqual([]);
    expect(await phone.ids()).toEqual([]);
  });

  it("tell the app only when something it shows was filed", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();
    // Sending is not filing.
    expect(desk.seen.filed).toBe(0);

    await phone.sync.sync();
    expect(phone.seen.filed).toBe(1);
    await phone.sync.sync();
    expect(phone.seen.filed).toBe(1);
  });
});

describe("what goes wrong on the way", () => {
  it("loses nothing and sends nothing twice when an answer is lost", async () => {
    const inner = new MemoryVault();
    let lose = false;
    const lossy = but(inner, {
      add: async (...args) => {
        const added = await inner.add(...args);
        // The batch landed, and the answer never came back.
        return lose && added.kind === "added" ? { kind: "unreachable" } : added;
      },
    });
    const desk = device(lossy);
    await desk.sync.turnOn();
    await desk.store.put(set("a"));

    lose = true;
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("unreachable");
    expect(desk.sync.state.unsent).toBe(1);

    lose = false;
    await desk.sync.sync();
    // Told it was behind, it was handed its own batch, and found nothing to send.
    expect(desk.sync.state.stopped).toBeNull();
    expect(desk.sync.state.unsent).toBe(0);
    expect(await batches(inner, desk.sync.state.key)).toBe(1);
    expect(await desk.ids()).toEqual(["a"]);
    // Its own batch coming back changed nothing the app shows.
    expect(desk.seen.filed).toBe(0);
  });

  it("sends an entry again that was changed while its batch was on the way", async () => {
    const inner = new MemoryVault();
    let during: (() => Promise<void>) | null = null;
    const slow = but(inner, {
      add: async (...args) => {
        const added = await inner.add(...args);
        await during?.();
        return added;
      },
    });
    const desk = device(slow);
    const phone = device(inner);
    await desk.sync.turnOn();
    await phone.sync.join(desk.sync.state.key ?? "");
    await desk.store.put(set("a", 100));

    during = async () => {
      during = null;
      await desk.store.put(set("a", 105));
    };
    await desk.sync.sync();
    expect(desk.sync.state.unsent).toBe(0);

    await phone.sync.sync();
    expect(await phone.store.list("set")).toEqual([set("a", 105)]);
  });

  it("takes no page that begins past the batch after its place", async () => {
    const { vault, desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();
    await desk.store.put(set("b"));
    await desk.sync.sync();
    const place = (await phone.store.stand())?.place ?? 0;

    // A server that hands back the log from one batch too far on.
    const skipping = device(
      but(vault, {
        after: async (stream, read, seq) => {
          const asked = await vault.after(stream, read, seq);
          if (asked.kind !== "page") return asked;
          return {
            kind: "page",
            page: { ...asked.page, batches: asked.page.batches.slice(1) },
          };
        },
      }),
    );
    await skipping.store.turnOn(desk.sync.state.key ?? "");
    await skipping.sync.load();

    expect(skipping.sync.state.stopped).toBe("unreachable");
    expect(await skipping.ids()).toEqual([]);
    expect((await skipping.store.stand())?.place).toBe(0);
    // The device the server answers honestly is untouched by any of it.
    await phone.sync.sync();
    expect((await phone.store.stand())?.place).toBeGreaterThan(place);
  });

  it("stops at a batch a newer app wrote, and keeps its place", async () => {
    const { vault, desk, phone } = await paired();
    const stream = await opened(desk.sync.state.key);
    const place = (await desk.store.stand())?.place ?? 0;
    await vault.add(
      stream.id,
      stream.write,
      place,
      await stream.seal(
        JSON.stringify({ format: 1, entries: [{ type: "meal", id: "m", v: 1 }] }),
      ),
    );
    await phone.store.put(set("after"));
    await phone.sync.sync();
    expect(phone.sync.state.stopped).toBe("newer");

    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("newer");
    expect((await desk.store.stand())?.place).toBe(place);
    // And nothing after it was filed: a batch is never skipped.
    expect(await desk.ids()).toEqual([]);
  });

  it("stops at a batch sealed in a form it does not know", async () => {
    const { vault, desk } = await paired();
    const stream = await opened(desk.sync.state.key);
    // A version byte of 2, and whatever a later form puts after it.
    await vault.add(stream.id, stream.write, 0, "Ag");
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("newer");
  });

  it("stops at a batch that does not open, and says so", async () => {
    const { vault, desk } = await paired();
    const stream = await opened(desk.sync.state.key);
    const other = await openStream(new Uint8Array(32), STREAM);
    await vault.add(stream.id, stream.write, 0, await other.seal("{}"));

    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("unreadable");
    expect((await desk.store.stand())?.place).toBe(0);
  });

  it("says the key no longer opens the synced copy, and keeps its entries", async () => {
    const inner = new MemoryVault();
    let refuse = false;
    const desk = device(
      but(inner, {
        after: async (...args) => (refuse ? { kind: "refused" } : inner.after(...args)),
        add: async (...args) => (refuse ? { kind: "refused" } : inner.add(...args)),
      }),
    );
    await desk.store.put(set("a"));
    await desk.sync.turnOn();

    refuse = true;
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("refused");
    expect(desk.sync.state.on).toBe(true);
    expect(await desk.ids()).toEqual(["a"]);
  });

  it("is out of reach, and in step again at the next sync", async () => {
    const inner = new MemoryVault();
    let offline = false;
    const desk = device(
      but(inner, {
        after: async (...args) =>
          offline ? { kind: "unreachable" } : inner.after(...args),
        add: async (...args) => (offline ? { kind: "unreachable" } : inner.add(...args)),
      }),
    );
    await desk.sync.turnOn();

    offline = true;
    await desk.store.put(set("a"));
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("unreachable");

    offline = false;
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBeNull();
    expect(desk.sync.state.unsent).toBe(0);
  });

  it("waits when told it asks too fast, a little longer each time, and carries on", async () => {
    const inner = new MemoryVault();
    let busy = 0;
    const waited: number[] = [];
    const desk = device(
      but(inner, {
        add: async (...args) => {
          if (busy > 0) {
            busy -= 1;
            return { kind: "busy" };
          }
          return inner.add(...args);
        },
      }),
      {
        after: (ms, work) => {
          waited.push(ms);
          queueMicrotask(work);
          return () => {};
        },
      },
    );
    await desk.sync.turnOn();
    await desk.store.put(set("a"));

    busy = 3;
    await desk.sync.sync();
    expect(waited).toEqual([BUSY_MS, BUSY_MS * 2, BUSY_MS * 4]);
    expect(desk.sync.state.stopped).toBeNull();
    expect(desk.sync.state.unsent).toBe(0);

    // A server that never stops saying so is left for the next occasion.
    await desk.store.put(set("b"));
    busy = Number.POSITIVE_INFINITY;
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("unreachable");
    expect(desk.sync.state.unsent).toBe(1);
  });

  it("stops sending to a full stream, and still files what arrives", async () => {
    const { vault, desk, phone } = await paired();
    await phone.store.put(set("phone"));
    await phone.sync.sync();

    const full = device(but(vault, { add: async () => ({ kind: "full" }) }));
    await full.sync.join(desk.sync.state.key ?? "");
    await full.store.put(set("mine"));
    await phone.store.put(set("later"));
    await phone.sync.sync();
    await full.sync.sync();

    expect(full.sync.state.stopped).toBe("full");
    expect(full.sync.state.unsent).toBe(1);
    expect(await full.ids()).toEqual(["later", "mine", "phone"]);
  });

  it("sends everything again to a log shorter than its place in it", async () => {
    // A stream made again at its id: not the log this device knew.
    const vault = new MemoryVault();
    const desk = device(vault);
    await desk.store.put(set("a"));
    await desk.sync.turnOn();
    const stream = await opened(desk.sync.state.key);
    await vault.remove(stream.id, stream.write);
    await vault.make(stream.id, stream.write, stream.read);

    await desk.sync.sync();

    expect(desk.sync.state.stopped).toBeNull();
    expect(await batches(vault, desk.sync.state.key)).toBe(1);
    expect((await desk.store.stand())?.place).toBe(1);
  });

  it("ends quietly where another tab turned sync off while it ran", async () => {
    const inner = new MemoryVault();
    let during: (() => Promise<void>) | null = null;
    const desk = device(
      but(inner, {
        add: async (...args) => {
          const added = await inner.add(...args);
          await during?.();
          return added;
        },
      }),
    );
    await desk.sync.turnOn();
    await desk.store.put(set("a"));
    during = async () => {
      during = null;
      await desk.store.turnOff(desk.sync.state.key ?? "");
    };

    await desk.sync.sync();
    expect(desk.sync.state.on).toBe(false);
    expect(await desk.store.stand()).toBeNull();
  });
});

describe("an entry this build does not know, in its own store", () => {
  it("is not sent, since every device would stop at it for good", async () => {
    const { vault, desk, phone } = await paired();
    const before = await batches(vault, desk.sync.state.key);

    // Kept by a newer build of the app, in another tab of this browser.
    await desk.store.put({ type: "plan", id: "p", v: 1, data: { name: "next" } });
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("newer");
    expect(await batches(vault, desk.sync.state.key)).toBe(before);

    // And the other device was never stopped by it.
    await phone.sync.sync();
    expect(phone.sync.state.stopped).toBeNull();
  });
});

describe("an entry at a version this build does not know, in its own store", () => {
  // One later than it knows, and two that are no version at all.
  for (const v of [2, 0, 0.5]) {
    it(`is not sent at version ${v}`, async () => {
      const { vault, desk } = await paired();
      const before = await batches(vault, desk.sync.state.key);
      await desk.store.put({ ...set("a"), v });
      await desk.sync.sync();
      expect(desk.sync.state.stopped).toBe("newer");
      expect(await batches(vault, desk.sync.state.key)).toBe(before);
    });
  }
});

describe("another tab changes the key while a sync runs", () => {
  /** Another stream's key, as another tab would join with. */
  async function anotherKey(vault: Vault): Promise<string> {
    const elsewhere = device(vault);
    await elsewhere.sync.turnOn();
    return elsewhere.sync.state.key ?? "";
  }

  it("sends nothing to the old stream after waiting to be let in", async () => {
    const inner = new MemoryVault();
    let busy = false;
    let meanwhile: (() => Promise<void>) | null = null;
    const desk = device(
      but(inner, {
        add: async (...args) => (busy ? { kind: "busy" } : inner.add(...args)),
      }),
      {
        after: (_ms, work) => {
          void (async () => {
            await meanwhile?.();
            work();
          })();
          return () => {};
        },
      },
    );
    await desk.sync.turnOn();
    const first = desk.sync.state.key ?? "";
    const second = await anotherKey(inner);
    const before = await batches(inner, first);

    await desk.store.put(set("a"));
    busy = true;
    meanwhile = async () => {
      meanwhile = null;
      busy = false;
      // The other tab: off, on again with another key, and a new entry.
      await desk.store.turnOff(first);
      await desk.store.turnOn(second);
      await desk.store.put(set("only for the second"));
    };
    await desk.sync.sync();

    expect(await batches(inner, first)).toBe(before);
    expect(await desk.store.stand()).toMatchObject({ key: second });
  });

  it("does not begin the old stream again over the new key", async () => {
    const inner = new MemoryVault();
    let meanwhile: (() => Promise<void>) | null = null;
    const desk = device(
      but(inner, {
        after: async () => {
          await meanwhile?.();
          // A log shorter than this device's place in it.
          return { kind: "page", page: { head: 0, batches: [], more: false } };
        },
      }),
    );
    await desk.sync.turnOn();
    const first = desk.sync.state.key ?? "";
    await desk.store.put(set("a"));
    await desk.sync.sync();
    const second = await anotherKey(inner);

    meanwhile = async () => {
      meanwhile = null;
      await desk.store.turnOff(first);
      await desk.store.turnOn(second);
    };
    await desk.sync.sync();

    expect(await desk.store.stand()).toMatchObject({ key: second });
  });

  it("does not turn the new stream off because the old one is gone", async () => {
    const inner = new MemoryVault();
    let meanwhile: (() => Promise<void>) | null = null;
    const desk = device(
      but(inner, {
        after: async (...args) => {
          await meanwhile?.();
          return inner.after(...args);
        },
      }),
    );
    await desk.sync.turnOn();
    const first = desk.sync.state.key ?? "";
    const second = await anotherKey(inner);
    const old = await opened(first);

    meanwhile = async () => {
      meanwhile = null;
      // The old stream is deleted elsewhere, and the other tab has moved on.
      await inner.remove(old.id, old.write);
      await desk.store.turnOff(first);
      await desk.store.turnOn(second);
    };
    await desk.sync.sync();

    expect(await desk.store.stand()).toMatchObject({ key: second });
    expect(desk.sync.state).toMatchObject({ on: true, gone: false, key: second });
  });
});

describe("turning sync off", () => {
  it("forgets the key on this device, and touches nothing else", async () => {
    const { vault, desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();
    const key = desk.sync.state.key;

    await desk.sync.turnOff();

    expect(desk.sync.state).toMatchObject({ on: false, key: null, gone: false });
    expect(await desk.ids()).toEqual(["a"]);
    expect(await batches(vault, key)).toBeGreaterThan(0);
    await phone.sync.sync();
    expect(await phone.ids()).toEqual(["a"]);
  });

  it("deletes the synced copy, and every device keeps its entries", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();
    await phone.sync.sync();

    expect(await desk.sync.deleteCopy()).toBe("deleted");
    expect(desk.sync.state.on).toBe(false);

    // The other device learns at its next sync, turns off, and says why.
    await phone.sync.sync();
    expect(phone.sync.state).toMatchObject({ on: false, gone: true, stopped: null });
    expect(await phone.ids()).toEqual(["a"]);
    expect(await desk.ids()).toEqual(["a"]);
  });

  it("keeps sync on where the synced copy could not be reached to delete", async () => {
    const inner = new MemoryVault();
    const desk = device(but(inner, { remove: async () => "unreachable" }));
    await desk.sync.turnOn();
    expect(await desk.sync.deleteCopy()).toBe("unreachable");
    expect(desk.sync.state.on).toBe(true);
  });
});

describe("when a device syncs", () => {
  it("syncs as it loads, where sync is on", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();

    const again = createSync({
      store: phone.store,
      vault: new MemoryVault(),
      stream: STREAM,
      types: TYPES,
      now: () => 0,
      after: () => () => {},
    });
    await again.load();
    // Loaded over a server that holds no such stream: it found that out.
    expect(again.state.gone).toBe(true);
  });

  it("does nothing as it loads where sync is off", async () => {
    let asked = 0;
    const counting = but(new MemoryVault(), {
      after: async () => {
        asked += 1;
        return { kind: "unreachable" };
      },
    });
    const desk = device(counting);
    await desk.sync.load();
    desk.sync.nudge();
    desk.sync.visible();
    expect(asked).toBe(0);
    expect(desk.timers).toEqual([]);
  });

  it("waits for the store to settle, so a workout goes as one batch", async () => {
    const { vault, desk } = await paired();
    const before = await batches(vault, desk.sync.state.key);

    for (const id of ["a", "b", "c"]) {
      await desk.store.put(set(id));
      desk.sync.nudge();
    }
    await turn();

    // Each entry put the last one's timer off and set its own.
    expect(desk.timers.map((timer) => timer.off)).toEqual([true, true, false]);
    expect(desk.timers.at(-1)?.ms).toBe(SETTLE_MS);
    expect(await batches(vault, desk.sync.state.key)).toBe(before);

    desk.timers.at(-1)?.work();
    await desk.sync.sync();
    expect(await batches(vault, desk.sync.state.key)).toBe(before + 1);
    expect(desk.sync.state.unsent).toBe(0);
  });

  it("syncs when the tab comes back, unless it only just did", async () => {
    const { desk, phone } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();

    phone.wait(VISIBLE_MS - 1);
    phone.sync.visible();
    await idle(phone.sync);
    expect(await phone.ids()).toEqual([]);

    phone.wait(2);
    phone.sync.visible();
    await idle(phone.sync);
    expect(await phone.ids()).toEqual(["a"]);
  });

  it("runs one sync at a time, and once more for what was asked meanwhile", async () => {
    const inner = new MemoryVault();
    let asks = 0;
    const desk = device(
      but(inner, {
        after: async (...args) => {
          asks += 1;
          return inner.after(...args);
        },
      }),
    );
    await desk.sync.turnOn();
    asks = 0;

    const first = desk.sync.sync();
    const second = desk.sync.sync();
    const third = desk.sync.sync();
    expect(second).toBe(first);
    expect(third).toBe(first);
    await first;

    // The one under way, and one more for the two asked for while it ran.
    expect(asks).toBe(2);
  });

  it("waits its turn for the lock, and then sends what the other tab's sync missed", async () => {
    // One lock for both tabs, as the browser keeps one: whoever asks waits
    // for whoever holds it.
    let held: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (_name: string, work: () => Promise<void>) => {
        const run = held.then(work);
        held = run.catch(() => {});
        return run;
      },
    } as unknown as Pick<LockManager, "request">;

    const vault = new MemoryVault();
    const store = new MemoryStore();
    // The first tab's store stops it just after it has read that nothing
    // more is owed: the moment another tab's entry is too late for it.
    let armed = false;
    let reached = () => {};
    let release = () => {};
    const stopping: Store = {
      list: (type) => store.list(type),
      put: (entry) => store.put(entry),
      remove: (type, id) => store.remove(type, id),
      stand: () => store.stand(),
      turnOn: (key) => store.turnOn(key),
      restart: (key) => store.restart(key),
      turnOff: (key) => store.turnOff(key),
      step: (...args) => store.step(...args),
      owed: async () => {
        const rows = await store.owed();
        if (armed && rows.length === 0) {
          armed = false;
          reached();
          await new Promise<void>((done) => {
            release = done;
          });
        }
        return rows;
      },
    };
    const tab = (over: Store) =>
      createSync({
        store: over,
        vault,
        stream: STREAM,
        types: TYPES,
        now: () => 0,
        after: () => () => {},
        lock: webLock(locks, "sync"),
      });
    const one = tab(stopping);
    const other = tab(store);
    await one.turnOn();
    await other.load();

    await store.put(set("a"));
    armed = true;
    const first = one.sync();
    await new Promise<void>((done) => {
      reached = done;
    });
    // Kept in the second tab, which asks for a sync while the first holds the lock.
    await store.put(set("b"));
    const second = other.sync();
    await turn();
    release();
    await Promise.all([first, second]);

    expect(await store.owed()).toEqual([]);
    expect(await batches(vault, one.state.key)).toBe(2);
  });

  it("syncs at once when the connection returns after a sync found no server", async () => {
    const inner = new MemoryVault();
    let offline = false;
    const desk = device(
      but(inner, {
        add: async (...args) => (offline ? { kind: "unreachable" } : inner.add(...args)),
      }),
    );
    await desk.sync.turnOn();
    await desk.store.put(set("a"));
    offline = true;
    await desk.sync.sync();
    expect(desk.sync.state.stopped).toBe("unreachable");

    // Back a moment later: far sooner than a tab coming into view would sync.
    offline = false;
    desk.wait(1_000);
    desk.sync.visible();
    await idle(desk.sync);
    expect(desk.sync.state).toMatchObject({ stopped: null, unsent: 0 });
  });

  it("syncs when the tab comes back after another tab turned sync on", async () => {
    const { vault, desk } = await paired();
    await desk.store.put(set("a"));
    await desk.sync.sync();
    // A tab that loaded with sync off, over a store another tab then joined with.
    const late = device(vault);
    await late.sync.load();
    await late.store.turnOn(desk.sync.state.key ?? "");
    expect(late.sync.state.on).toBe(false);

    // Nothing but the tab coming back: no write here, and no sync asked for.
    late.sync.visible();
    await idle(late.sync);

    expect(late.sync.state.on).toBe(true);
    expect(await late.ids()).toEqual(["a"]);
  });

  it("settles and syncs an entry kept after another tab turned sync on", async () => {
    const vault = new MemoryVault();
    const desk = device(vault);
    await desk.sync.load();
    expect(desk.sync.state.on).toBe(false);
    // Another tab turns sync on: this tab has not heard.
    const other = createSync({
      store: desk.store,
      vault,
      stream: STREAM,
      types: TYPES,
      now: () => 0,
      after: () => () => {},
    });
    await other.turnOn();
    expect(desk.sync.state.on).toBe(false);

    await desk.store.put(set("a"));
    desk.sync.nudge();
    await turn();

    expect(desk.timers.map((timer) => timer.ms)).toEqual([SETTLE_MS]);
    desk.timers.at(-1)?.work();
    await desk.sync.sync();
    expect(await desk.store.owed()).toEqual([]);
  });

  it("tells whoever listens when its state moves, and stops when asked", async () => {
    const desk = device(new MemoryVault());
    let told = 0;
    const deaf = desk.sync.subscribe(() => {
      told += 1;
    });
    await desk.sync.turnOn();
    expect(told).toBeGreaterThan(0);

    deaf();
    const before = told;
    await desk.sync.turnOff();
    expect(told).toBe(before);
  });
});
