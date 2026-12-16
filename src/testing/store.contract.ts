/**
 * The contract every {@link Store} must satisfy (specs/sync.md § On the
 * device). Shared, so the store in memory and the one over IndexedDB are
 * held to exactly the same answers.
 *
 * Not a `.test.ts`: importing one of those would execute its suites.
 */

import { describe, expect, it } from "vitest";
import { ENTRY_BYTES, type Entry, type Row, type Store } from "../contracts/index.js";

const set = (id: string, kg: number): Entry => ({
  type: "set",
  id,
  v: 1,
  data: { kg, reps: 5 },
});
const byId = (rows: readonly Entry[]) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** @param make a new, empty store. */
export function describeStoreContract(
  name: string,
  make: () => Store | Promise<Store>,
): void {
  describe(`${name}: an app's entries`, () => {
    it("begins with none", async () => {
      const store = await make();
      expect(await store.list("set")).toEqual([]);
      expect(await store.owed()).toEqual([]);
      expect(await store.stand()).toBeNull();
    });

    it("keeps an entry as it was given, unsent, by its type", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.put({ type: "body", id: "a", v: 1, data: { kg: 80 } });
      expect(await store.list("set")).toEqual([set("a", 100)]);
      expect(await store.list("body")).toEqual([
        { type: "body", id: "a", v: 1, data: { kg: 80 } },
      ]);
      expect(byId(await store.owed())).toHaveLength(2);
      expect((await store.owed()).every((row) => !row.sent)).toBe(true);
    });

    it("keeps the later of two entries under one type and id", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.put(set("a", 105));
      expect(await store.list("set")).toEqual([set("a", 105)]);
      expect(await store.owed()).toHaveLength(1);
    });

    it("keeps fields it knows nothing of", async () => {
      const store = await make();
      const entry: Entry = {
        type: "set",
        id: "a",
        v: 1,
        data: { kg: 100, later: { added: [1, 2, 3] } },
      };
      await store.put(entry);
      expect(await store.list("set")).toEqual([entry]);
    });

    it("refuses data that JSON would not hand back as it was given", async () => {
      const store = await make();
      await store.put(set("a", 100));
      const data = (value: unknown) =>
        ({ kg: value }) as unknown as NonNullable<Entry["data"]>;
      for (const value of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        new Date(0),
        undefined,
        10n,
        [1, Number.NaN],
        { deep: Number.NaN },
      ]) {
        await expect(
          store.put({ type: "set", id: "a", v: 1, data: data(value) }),
        ).rejects.toThrow(TypeError);
      }
      // And data that is no object at all, which no device would read back.
      for (const whole of [[1, 2], "text", null]) {
        const entry = { type: "set", id: "a", v: 1, data: whole } as unknown as Entry;
        await expect(store.put(entry)).rejects.toThrow(TypeError);
      }
      // What was held is held still, and what JSON carries is kept.
      expect(await store.list("set")).toEqual([set("a", 100)]);
      const fine = { kg: 0, note: null, tags: ["a", { b: [true, -1.5] }] };
      await store.put({ type: "set", id: "b", v: 1, data: fine });
      expect(byId(await store.list("set"))[1]?.data).toEqual(fine);
    });

    it("refuses an entry larger than fits a batch, and keeps the largest that does", async () => {
      const store = await make();
      const sized = (bytes: number, fill: string): Entry => {
        const empty: Entry = { type: "set", id: "big", v: 1, data: { note: "" } };
        const room = bytes - new TextEncoder().encode(JSON.stringify(empty)).length;
        const each = new TextEncoder().encode(fill).length;
        return { ...empty, data: { note: fill.repeat(room / each) } };
      };
      await expect(store.put(sized(ENTRY_BYTES + 1, "x"))).rejects.toThrow(RangeError);
      // Counted in bytes, not characters: these are three bytes each.
      await expect(store.put(sized(ENTRY_BYTES + 3, "漢"))).rejects.toThrow(RangeError);
      expect(await store.list("set")).toEqual([]);

      await store.put(sized(ENTRY_BYTES, "x"));
      await store.put({ ...sized(ENTRY_BYTES - 2, "漢"), id: "wide" });
      expect(await store.list("set")).toHaveLength(2);
    });

    it("removes an entry, and keeps that it was removed to say so", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.remove("set", "a");
      expect(await store.list("set")).toEqual([]);
      expect(await store.owed()).toEqual([{ type: "set", id: "a", v: 1, sent: false }]);
    });

    it("does nothing to remove what it does not hold", async () => {
      const store = await make();
      await store.remove("set", "never");
      expect(await store.owed()).toEqual([]);
    });
  });

  describe(`${name}: where a device stands`, () => {
    it("stands nowhere until sync is turned on, then at nothing", async () => {
      const store = await make();
      await store.turnOn("a key");
      expect(await store.stand()).toEqual({ key: "a key", place: 0 });
    });

    it("forgets the key and keeps the entries when sync is turned off", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("a key");
      expect(await store.turnOff("a key")).toBe(true);
      expect(await store.stand()).toBeNull();
      expect(await store.list("set")).toEqual([set("a", 100)]);
    });

    it("forgets only the key it is told to, not one put in its place", async () => {
      const store = await make();
      await store.turnOn("one key");
      await store.turnOn("another key");
      expect(await store.turnOff("one key")).toBe(false);
      expect(await store.stand()).toEqual({ key: "another key", place: 0 });
      expect(await store.turnOff("another key")).toBe(true);
      expect(await store.turnOff("another key")).toBe(false);
    });

    it("begins again under the same key, with everything unsent", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      await store.step("key", 4, [set("a", 100)], (held) =>
        held.flatMap((row) => (row ? [{ ...row, sent: true }] : [])),
      );
      expect(await store.restart("key")).toBe(true);
      expect(await store.stand()).toEqual({ key: "key", place: 0 });
      expect(await store.owed()).toEqual([{ ...set("a", 100), sent: false }]);
    });

    it("does not begin again under a key that is no longer the device's", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      await store.step("key", 4, [set("a", 100)], (held) =>
        held.flatMap((row) => (row ? [{ ...row, sent: true }] : [])),
      );
      expect(await store.restart("an older key")).toBe(false);
      expect(await store.stand()).toEqual({ key: "key", place: 4 });
      expect(await store.owed()).toEqual([]);
      await store.turnOff("key");
      expect(await store.restart("key")).toBe(false);
      expect(await store.stand()).toBeNull();
    });

    it("begins again with everything unsent under another key", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("one key");
      await store.step("one key", 4, [set("a", 100)], (held) =>
        held.flatMap((row) => (row ? [{ ...row, sent: true }] : [])),
      );
      expect(await store.owed()).toEqual([]);
      expect(await store.stand()).toEqual({ key: "one key", place: 4 });

      await store.turnOn("another key");
      expect(await store.stand()).toEqual({ key: "another key", place: 0 });
      expect(await store.owed()).toEqual([{ ...set("a", 100), sent: false }]);
    });
  });

  describe(`${name}: a step`, () => {
    it("hands over what is held, in the order asked, and keeps what comes back", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      let seen: readonly (Row | undefined)[] = [];
      const done = await store.step(
        "key",
        7,
        [set("missing", 0), set("a", 0)],
        (held) => {
          seen = held;
          return [
            { ...set("a", 110), sent: true },
            { ...set("b", 60), sent: true },
          ];
        },
      );
      expect(done).toBe(true);
      expect(seen).toEqual([undefined, { ...set("a", 100), sent: false }]);
      expect(byId(await store.list("set"))).toEqual([set("a", 110), set("b", 60)]);
      expect(await store.owed()).toEqual([]);
      expect(await store.stand()).toEqual({ key: "key", place: 7 });
    });

    it("moves the place though nothing is kept", async () => {
      const store = await make();
      await store.turnOn("key");
      expect(await store.step("key", 3, [], () => [])).toBe(true);
      expect(await store.stand()).toEqual({ key: "key", place: 3 });
    });

    it("does nothing under a key that is no longer the device's", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      let asked = false;
      const done = await store.step("an older key", 9, [set("a", 0)], () => {
        asked = true;
        return [{ ...set("a", 1), sent: true }];
      });
      expect(done).toBe(false);
      expect(asked).toBe(false);
      expect(await store.list("set")).toEqual([set("a", 100)]);
      expect(await store.stand()).toEqual({ key: "key", place: 0 });
    });

    it("does nothing while sync is off", async () => {
      const store = await make();
      expect(await store.step("key", 1, [], () => [])).toBe(false);
      expect(await store.stand()).toBeNull();
    });

    it("keeps nothing and stays where it was when the change fails", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      await expect(
        store.step("key", 5, [set("a", 0)], () => {
          throw new Error("no");
        }),
      ).rejects.toThrow("no");
      expect(await store.list("set")).toEqual([set("a", 100)]);
      expect(await store.stand()).toEqual({ key: "key", place: 0 });
    });

    it("keeps none of a step's rows when one of them cannot be kept", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      const unkeepable = { kg: () => 100 } as unknown as NonNullable<Entry["data"]>;
      await expect(
        store.step("key", 5, [set("a", 0)], () => [
          { ...set("a", 110), sent: true },
          { type: "set", id: "b", v: 1, data: unkeepable, sent: true },
        ]),
      ).rejects.toThrow();
      expect(await store.list("set")).toEqual([set("a", 100)]);
      expect(await store.stand()).toEqual({ key: "key", place: 0 });
    });

    it("keeps a removal that arrives", async () => {
      const store = await make();
      await store.put(set("a", 100));
      await store.turnOn("key");
      await store.step("key", 1, [set("a", 0)], () => [
        { type: "set", id: "a", v: 1, sent: true },
      ]);
      expect(await store.list("set")).toEqual([]);
      expect(await store.owed()).toEqual([]);
    });
  });
}
