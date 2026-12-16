/**
 * The vault contract, against the server over D1 as wrangler runs it
 * locally, and what an app's Worker mounts.
 *
 * The SQL is run by the engine that will run it, from the migration as it
 * is committed.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { Limits, Vault } from "../../src/contracts/index.js";
import { openStream, readKey } from "../../src/identity/index.js";
import { indexedDbStore } from "../../src/storage/index.js";
import { createSync, fetchVault } from "../../src/sync/index.js";
import { describeVaultContract } from "../../src/testing/vault.contract.js";
import { respond } from "../rules/http.js";
import type { StreamDb } from "../rules/streams.js";
import { type D1Database, d1 } from "./d1.js";
import { answerSync, type RateLimiter } from "./sync.js";

const ORIGIN = "http://app.test";
const here = import.meta.dirname;

let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;

beforeAll(async () => {
  // wrangler's own local D1, kept nowhere: every run begins with no
  // database at all.
  proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(here, "test", "wrangler.jsonc"),
    persist: false,
  });
  // The migrations as they are committed, in order, a statement at a time.
  const folder = join(here, "migrations");
  for (const name of readdirSync(folder).sort()) {
    const statements = readFileSync(join(folder, name), "utf8")
      .replace(/^\s*--.*$/gm, "")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    for (const statement of statements) await proxy.env.DB.prepare(statement).run();
  }
}, 60_000);

afterAll(async () => {
  await proxy?.dispose();
});

async function empty(): Promise<D1Database> {
  await proxy.env.DB.batch([
    proxy.env.DB.prepare("DELETE FROM batch"),
    proxy.env.DB.prepare("DELETE FROM stream"),
  ]);
  return proxy.env.DB;
}

/** An empty database, reached as a device reaches one. */
async function emptied(limits?: Partial<Limits>): Promise<Vault> {
  return through(d1(await empty()), limits);
}

/** A database, reached as a device reaches one. */
function through(db: StreamDb, limits?: Partial<Limits>): Vault {
  let clock = 1_000;
  return fetchVault(async (url, init) => {
    const answered = await respond(new Request(String(url), init), db, {
      ...(limits ? { limits } : {}),
      now: () => clock++,
    });
    return answered ?? new Response(null, { status: 404 });
  }, `${ORIGIN}/sync/v2`);
}

describeVaultContract("the server over D1", emptied);

describe("the server over D1", () => {
  it("gives one number to one of two devices sending at once", async () => {
    const vault = await emptied();
    await vault.make("stream", "write", "read");
    const [one, other] = await Promise.all([
      vault.add("stream", "write", 0, "one-devices"),
      vault.add("stream", "write", 0, "the-others"),
    ]);
    expect([one.kind, other.kind].sort()).toEqual(["added", "behind"]);
    const asked = await vault.after("stream", "read", 0);
    expect(asked.kind === "page" && asked.page.head).toBe(1);
  });

  it("adds nothing once the head has moved, whatever the rules read before", async () => {
    await emptied();
    const db = d1(proxy.env.DB);
    await db.make("stream", "r", "w", 1, 10);
    expect(await db.add("stream", 0, 2, "first", 100, 100)).toBe(true);
    expect(await db.add("stream", 0, 3, "late", 100, 100)).toBe(false);
    expect(await db.after("stream", 0, 10, 100)).toEqual([
      { seq: 1, at: 2, body: "first" },
    ]);
  });

  it("keeps the count the quota is held to, and adds nothing past it", async () => {
    const vault = await emptied();
    await vault.make("stream", "write", "read");
    await vault.add("stream", "write", 0, "12345");
    await vault.add("stream", "write", 1, "678");
    const db = d1(proxy.env.DB);
    expect(await db.stream("stream")).toMatchObject({ head: 2, chars: 8 });
    // Each batch's own length is kept beside it, to page by.
    const lengths = await proxy.env.DB.prepare(
      "SELECT bytes, LENGTH(body) AS length FROM batch ORDER BY seq",
    ).all();
    expect(lengths.results).toEqual([
      { bytes: 5, length: 5 },
      { bytes: 3, length: 3 },
    ]);
    expect(await db.add("stream", 2, 9, "123", 10, 100)).toBe(false);
    expect(await db.stream("stream")).toMatchObject({ head: 2, chars: 8 });
  });

  it("gives the last place to one of two streams made at once", async () => {
    await emptied();
    const db = d1(proxy.env.DB);
    await db.make("first", "r", "w", 1, 2);
    const made = await Promise.all([
      db.make("one", "r", "w", 2, 2),
      db.make("other", "r", "w", 2, 2),
    ]);
    expect(made.sort()).toEqual([false, true]);
    // And says which of the two it was, through the rules.
    const vault = await through(db, { streams: 2 });
    expect(await vault.make("third", "write", "read")).toBe("full");
    expect(await vault.make("first", "write", "read")).toBe("exists");
  });

  it("gives the last of the room to one of two streams adding at once", async () => {
    const vault = await emptied({ stored: 10 });
    const db = d1(proxy.env.DB);
    await vault.make("one", "write", "read");
    await vault.make("other", "write", "read");
    await db.add("one", 0, 2, "12345678", 100, 10);
    const added = await Promise.all([
      db.add("one", 1, 3, "ab", 100, 10),
      db.add("other", 0, 3, "cd", 100, 10),
    ]);
    expect(added.sort()).toEqual([false, true]);
    const kept = await proxy.env.DB.prepare(
      "SELECT SUM(bytes) AS kept FROM stream",
    ).first();
    expect(kept).toEqual({ kept: 10 });
    // Whoever asks next is told the server is full, not that it is behind.
    expect(
      await vault.add("one", "write", (await db.stream("one"))?.head ?? 0, "ef"),
    ).toEqual({ kind: "full" });
    expect(
      await vault.add("other", "write", (await db.stream("other"))?.head ?? 0, "gh"),
    ).toEqual({ kind: "full" });
  });

  it("reads no more of a long log than a page and the batch after it", async () => {
    await emptied();
    const db = d1(proxy.env.DB);
    await db.make("stream", "r", "w", 1, 10);
    for (let at = 0; at < 8; at += 1) {
      await db.add("stream", at, at, "x".repeat(10), 1_000, 1_000);
    }
    // Of eight batches of ten, a page of 25 takes two; the third says there is more.
    expect((await db.after("stream", 0, 51, 25)).map((batch) => batch.seq)).toEqual([
      1, 2, 3,
    ]);
    // No more than it is asked for, whatever they hold.
    expect((await db.after("stream", 0, 2, 1_000)).map((batch) => batch.seq)).toEqual([
      1, 2,
    ]);
    // And two where the first alone is past a page.
    expect((await db.after("stream", 6, 51, 5)).map((batch) => batch.seq)).toEqual([
      7, 8,
    ]);
  });
});

describe("what an app's Worker mounts", () => {
  const open: RateLimiter = { limit: async () => ({ success: true }) };

  /** A limiter that lets this many through for a key, and says which keys it saw. */
  function allowing(count: number): RateLimiter & { keys: string[] } {
    const keys: string[] = [];
    return {
      keys,
      async limit({ key }) {
        keys.push(key);
        return { success: keys.filter((seen) => seen === key).length <= count };
      },
    };
  }

  const put = (address: string, id = "stream") =>
    new Request(`${ORIGIN}/sync/v2/${id}`, {
      method: "PUT",
      headers: { Authorization: "Bearer write", "CF-Connecting-IP": address },
      body: JSON.stringify({ read: "read" }),
    });

  it("leaves every path outside /sync/ to the app", async () => {
    const bindings = { db: await empty(), requests: open, makes: open };
    for (const path of ["/", "/health", "/syncing", "/assets/app.js"]) {
      expect(await answerSync(new Request(`${ORIGIN}${path}`), bindings)).toBeNull();
    }
  });

  it("answers the log and its health over the app's database", async () => {
    const bindings = { db: await empty(), requests: open, makes: open };
    const up = await answerSync(new Request(`${ORIGIN}/sync/health`), bindings);
    expect(await up?.json()).toEqual({ ok: true, service: "sync" });
    expect((await answerSync(put("10.0.0.1"), bindings))?.status).toBe(201);
    expect((await answerSync(put("10.0.0.1"), bindings))?.status).toBe(409);
  });

  it("answers an unknown path under /sync/ as a server out of reach", async () => {
    const bindings = { db: await empty(), requests: open, makes: open };
    const answered = await answerSync(new Request(`${ORIGIN}/sync/v3/stream`), bindings);
    expect(answered?.status).toBe(404);
    expect(answered?.headers.has("X-Ruffel-Sync")).toBe(false);
  });

  it("tells an address that asks too fast to wait, by the address", async () => {
    const requests = allowing(2);
    const bindings = { db: await empty(), requests, makes: open };
    const get = (address: string) =>
      new Request(`${ORIGIN}/sync/v2/none?after=0`, {
        headers: { Authorization: "Bearer read", "CF-Connecting-IP": address },
      });
    expect((await answerSync(get("10.0.0.1"), bindings))?.status).toBe(404);
    expect((await answerSync(get("10.0.0.1"), bindings))?.status).toBe(404);
    const third = await answerSync(get("10.0.0.1"), bindings);
    expect(third?.status).toBe(429);
    expect(third?.headers.get("X-Ruffel-Sync")).toBe("1");
    expect((await answerSync(get("10.0.0.2"), bindings))?.status).toBe(404);
    expect(new Set(requests.keys)).toEqual(new Set(["10.0.0.1", "10.0.0.2"]));
  });

  it("counts streams made more tightly, and nothing else against that count", async () => {
    const makes = allowing(1);
    const bindings = { db: await empty(), requests: open, makes };
    expect((await answerSync(put("10.0.0.1", "one"), bindings))?.status).toBe(201);
    expect((await answerSync(put("10.0.0.1", "two"), bindings))?.status).toBe(429);
    const read = new Request(`${ORIGIN}/sync/v2/one?after=0`, {
      headers: { Authorization: "Bearer read", "CF-Connecting-IP": "10.0.0.1" },
    });
    expect((await answerSync(read, bindings))?.status).toBe(200);
    expect(makes.keys).toHaveLength(2);
  });
});

describe("an app, end to end", () => {
  it("carries an entry from one device to another, and the database cannot read it", async () => {
    const bindings = {
      db: await empty(),
      requests: { limit: async () => ({ success: true }) },
      makes: { limit: async () => ({ success: true }) },
    };
    /** A browser of its own: its own IndexedDB, asking the app's own address. */
    const device = () => {
      const store = indexedDbStore("app", new IDBFactory());
      const sync = createSync({
        store,
        vault: fetchVault(async (url, init) => {
          const request = new Request(new URL(String(url), ORIGIN), init);
          return (await answerSync(request, bindings)) ?? new Response("the app's page");
        }),
        stream: "body",
        types: { bodyweight: 1 },
        now: Date.now,
        after: () => () => {},
      });
      return { store, sync };
    };
    const desk = device();
    const phone = device();
    const weighed = {
      type: "bodyweight",
      id: "b1",
      v: 1,
      data: { date: "2026-12-15", kg: 81.4, note: "after the morning run" },
    };

    await desk.store.put(weighed);
    expect(await desk.sync.turnOn()).toBe("on");
    expect(await phone.sync.join(desk.sync.state.key ?? "")).toBe("joined");
    expect(await phone.store.list("bodyweight")).toEqual([weighed]);

    // And back: the phone changes it, and the desk has the change.
    await phone.store.put({ ...weighed, data: { ...weighed.data, kg: 81.2 } });
    await phone.sync.sync();
    await desk.sync.sync();
    expect((await desk.store.list("bodyweight"))[0]?.data?.kg).toBe(81.2);
    expect(desk.sync.state).toMatchObject({ stopped: null, unsent: 0 });
    expect(phone.sync.state).toMatchObject({ stopped: null, unsent: 0 });

    // What the database holds says nothing of it.
    const kept = JSON.stringify([
      (await proxy.env.DB.prepare("SELECT * FROM stream").all()).results,
      (await proxy.env.DB.prepare("SELECT * FROM batch").all()).results,
    ]);
    expect(kept).not.toContain("morning");
    expect(kept).not.toContain("bodyweight");
    expect(kept).not.toContain(desk.sync.state.key ?? "none");
    const stream = await openStream(
      (await readKey(desk.sync.state.key ?? "")) ?? new Uint8Array(),
      "body",
    );
    expect(kept).toContain(stream.id);
    expect(kept).not.toContain(stream.read);
    expect(kept).not.toContain(stream.write);
  });
});
