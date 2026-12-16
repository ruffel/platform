/**
 * The vault contract, against the server's rules over a database in memory.
 *
 * It goes the whole way a device goes: `fetchVault` asks, `respond` reads
 * the request and writes the answer, and the rules decide between. So what
 * the library makes of a status and what the server means by it are held
 * together.
 */

import { describe, expect, it } from "vitest";
import type { Limits, Sealed } from "../../src/contracts/index.js";
import { fetchVault } from "../../src/sync/index.js";
import { describeVaultContract } from "../../src/testing/vault.contract.js";
import { respond } from "./http.js";
import type { StreamDb, StreamRow } from "./streams.js";

/** A database in memory that keeps the port's promises. */
function memoryDb(): StreamDb {
  const streams = new Map<string, StreamRow & { batches: Sealed[] }>();
  return {
    async stream(id) {
      const held = streams.get(id);
      if (!held) return null;
      const { readHash, writeHash, head, chars } = held;
      return { readHash, writeHash, head, chars };
    },
    async make(id, readHash, writeHash, _at, most) {
      if (streams.has(id) || streams.size >= most) return false;
      streams.set(id, { readHash, writeHash, head: 0, chars: 0, batches: [] });
      return true;
    },
    async after(id, seq, limit, chars) {
      const later = streams.get(id)?.batches.filter((batch) => batch.seq > seq) ?? [];
      let before = 0;
      const near: Sealed[] = [];
      for (const batch of later.slice(0, limit)) {
        if (near.length >= 2 && before > chars) break;
        near.push(batch);
        before += batch.body.length;
      }
      return near;
    },
    async add(id, head, at, body, quota, stored) {
      const held = streams.get(id);
      let kept = 0;
      for (const each of streams.values()) kept += each.chars;
      if (
        !held ||
        held.head !== head ||
        held.chars + body.length > quota ||
        kept + body.length > stored
      ) {
        return false;
      }
      held.batches.push({ seq: head + 1, at, body });
      held.head += 1;
      held.chars += body.length;
      return true;
    },
    async remove(id) {
      return streams.delete(id);
    },
  };
}

const ORIGIN = "http://app.test";

/** A vault as a device reaches one: over the route, through the server. */
function through(db: StreamDb, limits?: Partial<Limits>) {
  let clock = 1_000;
  return fetchVault(async (url, init) => {
    const answered = await respond(new Request(String(url), init), db, {
      ...(limits ? { limits } : {}),
      now: () => clock++,
    });
    return answered ?? new Response(null, { status: 404 });
  }, `${ORIGIN}/sync/v2`);
}

describeVaultContract("the server's rules", (limits) => through(memoryDb(), limits));

describe("the server", () => {
  it("answers nothing for a path that is not the log's", async () => {
    const db = memoryDb();
    for (const path of ["/", "/sync/v2", "/sync/v2/a/b", "/sync/v1/a", "/health"]) {
      expect(await respond(new Request(`${ORIGIN}${path}`), db)).toBeNull();
    }
  });

  it("says it is up, to a GET and nothing else", async () => {
    const up = await respond(new Request(`${ORIGIN}/sync/health`), memoryDb());
    expect(up?.status).toBe(200);
    expect(up?.headers.get("X-Ruffel-Sync")).toBe("1");
    expect(await up?.json()).toEqual({ ok: true, service: "sync" });
    const posted = await respond(
      new Request(`${ORIGIN}/sync/health`, { method: "POST" }),
      memoryDb(),
    );
    expect(posted?.status).toBe(405);
    expect(posted?.headers.get("Allow")).toBe("GET");
  });

  it("refuses what is not a batch, and a method the log has none of", async () => {
    const db = memoryDb();
    const vault = through(db);
    await vault.make("stream", "write", "read");
    const ask = async (token: string, init: RequestInit, query = "") => {
      const answered = await respond(
        new Request(`${ORIGIN}/sync/v2/stream${query}`, {
          ...init,
          headers: { Authorization: `Bearer ${token}` },
        }),
        db,
      );
      return answered?.status;
    };
    expect(await ask("write", { method: "POST", body: "not json" })).toBe(400);
    expect(await ask("write", { method: "POST", body: '{"after":0}' })).toBe(400);
    expect(await ask("write", { method: "POST", body: '{"after":-1,"body":"x"}' })).toBe(
      400,
    );
    expect(await ask("write", { method: "POST", body: '{"after":0.5,"body":"x"}' })).toBe(
      400,
    );
    expect(await ask("write", { method: "POST", body: '{"after":0,"body":""}' })).toBe(
      400,
    );
    expect(await ask("read", { method: "GET" })).toBe(400);
    expect(await ask("read", { method: "GET" }, "?after=one")).toBe(400);
    expect(await ask("read", { method: "GET" }, "?after=-1")).toBe(400);
    expect(await ask("write", { method: "PATCH" })).toBe(405);
    // Nothing of that was added.
    const asked = await vault.after("stream", "read", 0);
    expect(asked.kind === "page" && asked.page.head).toBe(0);
  });

  it("makes no stream without both tokens, or at an id that is not one", async () => {
    const db = memoryDb();
    const put = async (id: string, token: string | null, body: string) => {
      const answered = await respond(
        new Request(`${ORIGIN}/sync/v2/${id}`, {
          method: "PUT",
          headers: token === null ? {} : { Authorization: `Bearer ${token}` },
          body,
        }),
        db,
      );
      return answered?.status;
    };
    expect(await put("stream", null, '{"read":"read"}')).toBe(400);
    expect(await put("stream", "write", "{}")).toBe(400);
    expect(await put("stream", "write", '{"read":""}')).toBe(400);
    expect(await put("stream", "write", '{"read":7}')).toBe(400);
    expect(await put("stream", "write", "not json")).toBe(400);
    expect(await put("not%20an%20id", "write", '{"read":"read"}')).toBe(400);
    expect(await put("x".repeat(97), "write", '{"read":"read"}')).toBe(400);
    expect(await db.stream("stream")).toBeNull();
    expect(await put("stream", "write", '{"read":"read"}')).toBe(201);
  });

  it("keeps a hash of each token and neither token", async () => {
    const db = memoryDb();
    await through(db).make("stream", "the-write-token", "the-read-token");
    const row = await db.stream("stream");
    expect(row?.readHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.writeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.readHash).not.toBe(row?.writeHash);
    expect(JSON.stringify(row)).not.toContain("token");
  });

  it("refuses a body by its length, before reading it", async () => {
    const answered = await respond(
      new Request(`${ORIGIN}/sync/v2/stream`, {
        method: "POST",
        headers: { "Content-Length": "5000" },
        body: "x".repeat(5000),
      }),
      memoryDb(),
      { limits: { body: 100 } },
    );
    expect(answered?.status).toBe(413);
  });

  it("refuses a body that runs past the limit without saying its length", async () => {
    // Sent in pieces, with no Content-Length to refuse it by.
    let sent = 0;
    const pieces = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new TextEncoder().encode("x".repeat(1000)));
      },
    });
    const answered = await respond(
      new Request(`${ORIGIN}/sync/v2/stream`, {
        method: "POST",
        body: pieces,
        duplex: "half",
      } as RequestInit),
      memoryDb(),
      { limits: { body: 4000 } },
    );
    expect(answered?.status).toBe(413);
    // It stopped reading soon after the limit, not at the end of an endless body.
    expect(sent).toBeLessThan(10);
  });

  it("keeps only base64url text, so a character kept is a byte kept", async () => {
    const db = memoryDb();
    const vault = through(db);
    await vault.make("stream", "write", "read");
    const post = async (body: string) => {
      const answered = await respond(
        new Request(`${ORIGIN}/sync/v2/stream`, {
          method: "POST",
          headers: { Authorization: "Bearer write" },
          body: JSON.stringify({ after: 0, body }),
        }),
        db,
      );
      return answered?.status;
    };
    expect(await post("漢".repeat(100))).toBe(400);
    expect(await post("with spaces")).toBe(400);
    expect(await post("padded==")).toBe(400);
    expect((await db.stream("stream"))?.chars).toBe(0);
    expect(await post("AZaz09_-")).toBe(200);
  });

  it("refuses an id that is not a whole escape, rather than failing", async () => {
    const answered = await respond(
      new Request(`${ORIGIN}/sync/v2/%ZZ?after=0`),
      memoryDb(),
    );
    expect(answered?.status).toBe(400);
    expect(answered?.headers.get("X-Ruffel-Sync")).toBe("1");
  });

  it("says nothing may be cached, and that it is the server speaking", async () => {
    const answered = await respond(
      new Request(`${ORIGIN}/sync/v2/none?after=0`),
      memoryDb(),
    );
    expect(answered?.status).toBe(404);
    expect(answered?.headers.get("Cache-Control")).toBe("no-store");
    expect(answered?.headers.get("X-Ruffel-Sync")).toBe("1");
  });
});
