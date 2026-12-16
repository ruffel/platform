import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import type { Entry } from "../contracts/index.js";
import { describeStoreContract } from "../testing/store.contract.js";
import { indexedDbStore } from "./indexeddb-store.js";

describeStoreContract("the store over IndexedDB", () =>
  indexedDbStore("app", new IDBFactory()),
);

const set = (id: string, kg: number): Entry => ({
  type: "set",
  id,
  v: 1,
  data: { kg, reps: 5 },
});

describe("the store over IndexedDB: one database, several tabs", () => {
  it("keeps what it held when the app is opened again", async () => {
    const browser = new IDBFactory();
    const before = indexedDbStore("app", browser);
    await before.put(set("a", 100));
    await before.remove("set", "a");
    await before.put(set("b", 60));
    await before.turnOn("key");
    await before.step("key", 3, [set("b", 0)], (held) =>
      held.flatMap((row) => (row ? [{ ...row, sent: true }] : [])),
    );

    const after = indexedDbStore("app", browser);
    expect(await after.list("set")).toEqual([set("b", 60)]);
    expect(await after.owed()).toEqual([{ type: "set", id: "a", v: 1, sent: false }]);
    expect(await after.stand()).toEqual({ key: "key", place: 3 });
  });

  it("does nothing in a tab whose key another tab has replaced", async () => {
    const browser = new IDBFactory();
    const one = indexedDbStore("app", browser);
    const other = indexedDbStore("app", browser);
    await one.put(set("a", 100));
    await one.turnOn("first key");
    await other.turnOn("second key");

    const done = await one.step("first key", 5, [set("a", 0)], (held) =>
      held.flatMap((row) => (row ? [{ ...row, sent: true }] : [])),
    );
    expect(done).toBe(false);
    expect(await other.stand()).toEqual({ key: "second key", place: 0 });
    expect(await other.owed()).toHaveLength(1);
  });

  it("keeps two apps' databases apart", async () => {
    const browser = new IDBFactory();
    const one = indexedDbStore("one", browser);
    const other = indexedDbStore("other", browser);
    await one.put(set("a", 100));
    expect(await other.list("set")).toEqual([]);
  });

  it("lists a type's entries among many of other types", async () => {
    const store = indexedDbStore("app", new IDBFactory());
    for (let n = 0; n < 40; n++) await store.put(set(`s${n}`, n));
    await store.put({ type: "body", id: "today", v: 1, data: { kg: 80 } });
    expect(await store.list("set")).toHaveLength(40);
    expect(await store.list("body")).toHaveLength(1);
    expect(await store.list("settings")).toEqual([]);
  });
});
