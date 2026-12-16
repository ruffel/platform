/**
 * Several devices over one stream, driven by a seeded run of edits, syncs
 * and faults (specs/sync.md § A sync). The two-device cases in
 * `sync.test.ts` cover each rule once; this covers the interleavings nobody
 * thought to write down.
 *
 * After each run every device must hold the same entries, and those must be
 * what the log says read from its first batch to its last. A failing seed
 * replays exactly: run the one case by its name.
 */

import { describe, expect, it } from "vitest";
import type { Entry, Vault } from "../contracts/index.js";
import { openStream, readKey } from "../identity/index.js";
import { MemoryStore, MemoryVault } from "../testing/index.js";
import { readDocument } from "./document.js";
import { canonical } from "./merge.js";
import { createSync, type Sync } from "./sync.js";

const STREAM = "log";
const TYPES = { set: 1 };
const SEEDS = 150;
const STEPS = 80;
const DEVICES = 4;
const IDS = ["a", "b", "c", "d", "e", "f"];

/** mulberry32: a small seeded source, the same on every machine. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Device {
  store: MemoryStore;
  sync: Sync;
}

async function run(seed: number): Promise<void> {
  const random = seeded(seed);
  const pick = <Item>(items: readonly Item[]): Item =>
    items[Math.floor(random() * items.length)] as Item;
  const inner = new MemoryVault({ pageBatches: 3 });
  let faults = true;

  /** The vault as one device reaches it: answers lost, requests refused or sent twice. */
  const faulty: Vault = {
    make: (...args) => inner.make(...args),
    remove: (...args) => inner.remove(...args),
    async after(...args) {
      if (faults && random() < 0.15) return { kind: "unreachable" };
      return inner.after(...args);
    },
    async add(...args) {
      if (faults && random() < 0.1) return { kind: "unreachable" };
      const added = await inner.add(...args);
      // The same request arriving twice: the second finds the head moved.
      if (faults && random() < 0.1) await inner.add(...args);
      // The batch landed, and the answer never came back.
      if (faults && random() < 0.15) return { kind: "unreachable" };
      return added;
    },
  };

  const over = (store: MemoryStore): Sync =>
    createSync({
      store,
      vault: faulty,
      stream: STREAM,
      types: TYPES,
      now: () => 0,
      after: (_ms, work) => {
        queueMicrotask(work);
        return () => {};
      },
      // Small pieces, so a sync is often several batches and can be cut short.
      piece: 120,
    });

  const first: Device = { store: new MemoryStore(), sync: null as unknown as Sync };
  first.sync = over(first.store);
  expect(await first.sync.turnOn()).toBe("on");
  const key = first.sync.state.key ?? "";
  const devices: Device[] = [first];
  faults = false;
  for (let at = 1; at < DEVICES; at += 1) {
    const store = new MemoryStore();
    const device = { store, sync: over(store) };
    expect(await device.sync.join(key)).toBe("joined");
    devices.push(device);
  }
  faults = true;

  let made = 0;
  for (let step = 0; step < STEPS; step += 1) {
    const device = pick(devices);
    const what = random();
    if (what < 0.4) {
      made += 1;
      await device.store.put({
        type: "set",
        id: pick(IDS),
        v: 1,
        data: { kg: made, by: devices.indexOf(device) },
      });
    } else if (what < 0.5) {
      await device.store.remove("set", pick(IDS));
    } else if (what < 0.9) {
      await device.sync.sync();
    } else if (what < 0.95) {
      // The tab was closed and opened: a new engine over the same store.
      device.sync = over(device.store);
      await device.sync.load();
    } else {
      // The browser cleared its storage: what was unsent is gone, and the
      // device joins again with the key.
      device.store = new MemoryStore();
      device.sync = over(device.store);
      faults = false;
      expect(await device.sync.join(key)).toBe("joined");
      faults = true;
    }
  }

  // The faults stop, and every device syncs until none has anything to say.
  faults = false;
  for (let round = 0; round < 3; round += 1) {
    for (const device of devices) await device.sync.sync();
  }

  // What the log says, read from its first batch to its last.
  const stream = await openStream((await readKey(key)) as Uint8Array, STREAM);
  const said = new Map<string, Entry>();
  for (let place = 0; ; ) {
    const asked = await inner.after(stream.id, stream.read, place);
    if (asked.kind !== "page") throw new Error(asked.kind);
    for (const batch of asked.page.batches) {
      const opened = await stream.open(batch.body);
      if (opened.kind !== "opened") throw new Error(opened.kind);
      const read = readDocument(opened.document, TYPES);
      if (read.kind !== "read") throw new Error(read.kind);
      for (const entry of read.entries) said.set(entry.id, entry);
      place = batch.seq;
    }
    if (!asked.page.more) break;
  }
  const expected = [...said.values()]
    .filter((entry) => entry.data !== undefined)
    .map(canonical)
    .sort();

  for (const [index, device] of devices.entries()) {
    expect(device.sync.state, `device ${index}`).toMatchObject({
      on: true,
      stopped: null,
      unsent: 0,
    });
    const held = (await device.store.list("set")).map(canonical).sort();
    expect(held, `device ${index}`).toEqual(expected);
  }
}

describe("several devices, with faults", () => {
  it.each(Array.from({ length: SEEDS }, (_, seed) => seed + 1))(
    "agree with each other and with the log: seed %i",
    async (seed) => {
      await run(seed);
    },
  );
});
