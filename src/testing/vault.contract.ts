/**
 * The contract every {@link Vault} must satisfy (specs/sync.md § The
 * server).
 *
 * Shared, so the vault in memory, the server's rules and the server's rules
 * over D1 are held to exactly the same answers. A device is written against
 * the first and talks to the last, and a difference between them would
 * otherwise show only on a second device.
 *
 * Not a `.test.ts`: importing one of those would execute its suites.
 */

import { describe, expect, it } from "vitest";
import type { Limits, Vault } from "../contracts/index.js";

const STREAM = "stream-a";
const READ = "read-a";
const WRITE = "write-a";

/**
 * @param make a new, empty vault, holding itself to the limits given where
 * they are, and to its own otherwise.
 */
export function describeVaultContract(
  name: string,
  make: (limits?: Partial<Limits>) => Vault | Promise<Vault>,
): void {
  /** A vault with one stream made in it. */
  async function made(limits?: Partial<Limits>): Promise<Vault> {
    const vault = await make(limits);
    expect(await vault.make(STREAM, WRITE, READ)).toBe("made");
    return vault;
  }

  describe(`${name}: making a stream`, () => {
    it("makes one for whoever asks, and only one at an id", async () => {
      const vault = await made();
      expect(await vault.make(STREAM, "another-write", "another-read")).toBe("exists");
      // The first tokens are still the stream's.
      expect((await vault.after(STREAM, READ, 0)).kind).toBe("page");
      expect((await vault.after(STREAM, "another-read", 0)).kind).toBe("refused");
    });

    it("makes no more than it will hold, and says it is full", async () => {
      // Making a stream needs no proof of anything, so a cap on how many
      // there are is what a flood of them runs into.
      const vault = await made({ streams: 2 });
      expect(await vault.make("stream-b", "write-b", "read-b")).toBe("made");
      expect(await vault.make("stream-c", "write-c", "read-c")).toBe("full");
      expect(await vault.after("stream-c", "read-c", 0)).toEqual({ kind: "gone" });
      // One that stands is still said to stand, full or not.
      expect(await vault.make(STREAM, "another-write", "another-read")).toBe("exists");
      // And removing one makes room.
      await vault.remove("stream-b", "write-b");
      expect(await vault.make("stream-c", "write-c", "read-c")).toBe("made");
    });

    it("begins empty, its head at nought", async () => {
      const vault = await made();
      expect(await vault.after(STREAM, READ, 0)).toEqual({
        kind: "page",
        page: { head: 0, batches: [], more: false },
      });
    });
  });

  describe(`${name}: the log`, () => {
    it("numbers batches from one, in the order they arrive, and hands them back", async () => {
      const vault = await made();
      expect(await vault.add(STREAM, WRITE, 0, "first")).toEqual({
        kind: "added",
        seq: 1,
      });
      expect(await vault.add(STREAM, WRITE, 1, "second")).toEqual({
        kind: "added",
        seq: 2,
      });

      const asked = await vault.after(STREAM, READ, 0);
      expect(asked.kind).toBe("page");
      if (asked.kind !== "page") return;
      expect(asked.page.head).toBe(2);
      expect(asked.page.more).toBe(false);
      expect(asked.page.batches.map(({ seq, body }) => ({ seq, body }))).toEqual([
        { seq: 1, body: "first" },
        { seq: 2, body: "second" },
      ]);
      expect(asked.page.batches.every((batch) => batch.at > 0)).toBe(true);
    });

    it("hands back a copy: changing it changes nothing kept", async () => {
      const vault = await made();
      await vault.add(STREAM, WRITE, 0, "first");
      const asked = await vault.after(STREAM, READ, 0);
      if (asked.kind !== "page") throw new Error(asked.kind);
      const [batch] = asked.page.batches;
      if (batch) {
        batch.body = "changed";
        batch.seq = 7;
      }
      const again = await vault.after(STREAM, READ, 0);
      expect(again.kind === "page" && again.page.batches).toMatchObject([
        { seq: 1, body: "first" },
      ]);
    });

    it("gives only what came after the place asked from", async () => {
      const vault = await made();
      await vault.add(STREAM, WRITE, 0, "first");
      await vault.add(STREAM, WRITE, 1, "second");

      const asked = await vault.after(STREAM, READ, 1);
      expect(asked.kind === "page" && asked.page.batches.map((b) => b.body)).toEqual([
        "second",
      ]);
      expect(await vault.after(STREAM, READ, 2)).toEqual({
        kind: "page",
        page: { head: 2, batches: [], more: false },
      });
    });

    it("adds nothing from a device that is behind, and says what it lacks", async () => {
      const vault = await made();
      await vault.add(STREAM, WRITE, 0, "another-devices");

      const added = await vault.add(STREAM, WRITE, 0, "this-devices");
      expect(added.kind).toBe("behind");
      if (added.kind !== "behind") return;
      expect(added.page.head).toBe(1);
      expect(added.page.batches.map((batch) => batch.body)).toEqual(["another-devices"]);
      // Nothing was added: the head is where it was.
      const asked = await vault.after(STREAM, READ, 0);
      expect(asked.kind === "page" && asked.page.head).toBe(1);

      // Having filed what it lacked, it is added as the next.
      expect(await vault.add(STREAM, WRITE, 1, "this-devices")).toEqual({
        kind: "added",
        seq: 2,
      });
    });

    it("adds nothing from a place past its head either", async () => {
      const vault = await made();
      expect((await vault.add(STREAM, WRITE, 5, "from-nowhere")).kind).toBe("behind");
      const asked = await vault.after(STREAM, READ, 0);
      expect(asked.kind === "page" && asked.page.head).toBe(0);
    });

    it("keeps two streams apart", async () => {
      const vault = await made();
      expect(await vault.make("stream-b", "write-b", "read-b")).toBe("made");
      await vault.add(STREAM, WRITE, 0, "of-a");

      expect(await vault.add("stream-b", "write-b", 0, "of-b")).toEqual({
        kind: "added",
        seq: 1,
      });
      const asked = await vault.after("stream-b", "read-b", 0);
      expect(asked.kind === "page" && asked.page.batches.map((b) => b.body)).toEqual([
        "of-b",
      ]);
    });
  });

  describe(`${name}: who may`, () => {
    it("refuses a token that is not the stream's, and adds nothing for it", async () => {
      const vault = await made();
      expect(await vault.after(STREAM, "a-guess", 0)).toEqual({ kind: "refused" });
      expect(await vault.add(STREAM, "a-guess", 0, "junk")).toEqual({ kind: "refused" });
      expect(await vault.remove(STREAM, "a-guess")).toBe("refused");

      const asked = await vault.after(STREAM, READ, 0);
      expect(asked.kind === "page" && asked.page.head).toBe(0);
    });

    it("reads with the read token only, and changes with the write token only", async () => {
      const vault = await made();
      // What a read-only share holds: it reads, and can neither add nor remove.
      expect(await vault.add(STREAM, READ, 0, "from-a-reader")).toEqual({
        kind: "refused",
      });
      expect(await vault.remove(STREAM, READ)).toBe("refused");
      expect((await vault.after(STREAM, READ, 0)).kind).toBe("page");
      // And the write token is not a second way to read.
      expect(await vault.after(STREAM, WRITE, 0)).toEqual({ kind: "refused" });
      expect((await vault.add(STREAM, WRITE, 0, "from-a-writer")).kind).toBe("added");
    });

    it("says a stream that was never made is gone", async () => {
      const vault = await make();
      expect(await vault.after("no-such", READ, 0)).toEqual({ kind: "gone" });
      expect(await vault.add("no-such", WRITE, 0, "junk")).toEqual({ kind: "gone" });
      expect(await vault.remove("no-such", WRITE)).toBe("gone");
    });
  });

  describe(`${name}: its limits`, () => {
    it("refuses a batch over the most one may be", async () => {
      const vault = await made({ body: 10 });
      expect(await vault.add(STREAM, WRITE, 0, "x".repeat(11))).toEqual({
        kind: "full",
      });
      expect(await vault.add(STREAM, WRITE, 0, "x".repeat(10))).toEqual({
        kind: "added",
        seq: 1,
      });
    });

    it("is full when every stream together holds what the server will keep", async () => {
      const vault = await made({ stored: 10 });
      await vault.make("stream-b", "write-b", "read-b");
      expect((await vault.add(STREAM, WRITE, 0, "123456")).kind).toBe("added");
      // Another stream's batch is refused for what the first one holds.
      expect(await vault.add("stream-b", "write-b", 0, "12345")).toEqual({
        kind: "full",
      });
      expect((await vault.add("stream-b", "write-b", 0, "1234")).kind).toBe("added");
    });

    it("is full at its quota, and still hands back what it holds", async () => {
      const vault = await made({ quota: 10 });
      expect((await vault.add(STREAM, WRITE, 0, "123456")).kind).toBe("added");
      expect(await vault.add(STREAM, WRITE, 1, "12345")).toEqual({ kind: "full" });
      // What fits is still taken, to the last character.
      expect((await vault.add(STREAM, WRITE, 1, "1234")).kind).toBe("added");

      const asked = await vault.after(STREAM, READ, 0);
      expect(asked.kind === "page" && asked.page.batches.length).toBe(2);
    });

    it("hands back a page at a time, by how many batches", async () => {
      const vault = await made({ pageBatches: 2 });
      for (let at = 0; at < 5; at += 1)
        await vault.add(STREAM, WRITE, at, `batch-${at + 1}`);

      const bodies: string[] = [];
      let place = 0;
      let pages = 0;
      for (;;) {
        const asked = await vault.after(STREAM, READ, place);
        if (asked.kind !== "page") throw new Error(asked.kind);
        expect(asked.page.head).toBe(5);
        expect(asked.page.batches.length).toBeLessThanOrEqual(2);
        bodies.push(...asked.page.batches.map((batch) => batch.body));
        place = asked.page.batches.at(-1)?.seq ?? place;
        pages += 1;
        if (!asked.page.more) break;
      }
      expect(pages).toBe(3);
      expect(bodies).toEqual(["batch-1", "batch-2", "batch-3", "batch-4", "batch-5"]);
    });

    it("hands back a page at a time, by how much they hold, and always one", async () => {
      const vault = await made({ pageChars: 10 });
      await vault.add(STREAM, WRITE, 0, "123456");
      await vault.add(STREAM, WRITE, 1, "123456");
      await vault.add(STREAM, WRITE, 2, "x".repeat(40));

      const first = await vault.after(STREAM, READ, 0);
      expect(first.kind === "page" && first.page.batches.length).toBe(1);
      expect(first.kind === "page" && first.page.more).toBe(true);
      // One larger than a page still comes, on its own.
      const last = await vault.after(STREAM, READ, 2);
      expect(last.kind === "page" && last.page.batches.map((b) => b.seq)).toEqual([3]);
      expect(last.kind === "page" && last.page.more).toBe(false);
    });

    it("says there is more after one larger than a page", async () => {
      const vault = await made({ pageChars: 10 });
      await vault.add(STREAM, WRITE, 0, "x".repeat(40));
      await vault.add(STREAM, WRITE, 1, "123");
      await vault.add(STREAM, WRITE, 2, "456");

      const first = await vault.after(STREAM, READ, 0);
      expect(first.kind === "page" && first.page.batches.map((b) => b.seq)).toEqual([1]);
      expect(first.kind === "page" && first.page.more).toBe(true);
      const rest = await vault.after(STREAM, READ, 1);
      expect(rest.kind === "page" && rest.page.batches.map((b) => b.seq)).toEqual([2, 3]);
      expect(rest.kind === "page" && rest.page.more).toBe(false);
    });

    it("says a behind device's page has more where it has", async () => {
      const vault = await made({ pageBatches: 1 });
      await vault.add(STREAM, WRITE, 0, "one");
      await vault.add(STREAM, WRITE, 1, "two");
      const added = await vault.add(STREAM, WRITE, 0, "late");
      expect(added.kind === "behind" && added.page.more).toBe(true);
      expect(added.kind === "behind" && added.page.batches.length).toBe(1);
    });
  });

  describe(`${name}: removing a stream`, () => {
    it("removes it and its log, and leaves the others", async () => {
      const vault = await made();
      await vault.make("stream-b", "write-b", "read-b");
      await vault.add(STREAM, WRITE, 0, "of-a");
      await vault.add("stream-b", "write-b", 0, "of-b");

      expect(await vault.remove(STREAM, WRITE)).toBe("removed");
      expect(await vault.after(STREAM, READ, 0)).toEqual({ kind: "gone" });
      expect(await vault.remove(STREAM, WRITE)).toBe("gone");

      const other = await vault.after("stream-b", "read-b", 0);
      expect(other.kind === "page" && other.page.head).toBe(1);
    });

    it("leaves nothing of its log for a stream made again at its id", async () => {
      const vault = await made();
      await vault.add(STREAM, WRITE, 0, "before");
      await vault.remove(STREAM, WRITE);

      expect(await vault.make(STREAM, WRITE, READ)).toBe("made");
      expect(await vault.after(STREAM, READ, 0)).toEqual({
        kind: "page",
        page: { head: 0, batches: [], more: false },
      });
    });
  });
}
