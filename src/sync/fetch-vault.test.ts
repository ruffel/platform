/**
 * The vault over HTTP, where the server does not answer. What it makes of
 * each status is held by the server's own tests, which reach the server
 * through it (server/rules/streams.test.ts).
 */

import { describe, expect, it } from "vitest";
import { SPEAKS } from "../contracts/index.js";
import { fetchVault } from "./fetch-vault.js";

describe("the vault over HTTP", () => {
  it("counts a request that is never answered as the server out of reach", async () => {
    let ended = 0;
    const vault = fetchVault(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            ended += 1;
            reject(init.signal?.reason);
          });
        }),
      "/sync/v2",
      20,
    );
    expect(await vault.make("stream", "write", "read")).toBe("unreachable");
    expect(await vault.after("stream", "read", 0)).toEqual({ kind: "unreachable" });
    expect(await vault.add("stream", "write", 0, "body")).toEqual({
      kind: "unreachable",
    });
    expect(await vault.remove("stream", "write")).toBe("unreachable");
    // Each request was ended, not left open behind the answer.
    expect(ended).toBe(4);
  });

  /** A vault whose server answers every request with this. */
  const answering = (status: number, body: unknown) =>
    fetchVault(
      async () =>
        new Response(JSON.stringify(body), { status, headers: { [SPEAKS]: "1" } }),
    );

  it("takes no page whose head or numbers are no place in a log", async () => {
    const batch = { seq: 1, at: 0, body: "body" };
    for (const page of [
      { head: -1, batches: [], more: false },
      { head: 1.5, batches: [], more: false },
      { head: 2 ** 60, batches: [], more: false },
      { head: 1, batches: [{ ...batch, seq: 0 }], more: false },
      { head: 1, batches: [{ ...batch, seq: 0.5 }], more: false },
    ]) {
      expect(await answering(200, page).after("stream", "read", 0)).toEqual({
        kind: "unreachable",
      });
      expect(await answering(409, page).add("stream", "write", 0, "body")).toEqual({
        kind: "unreachable",
      });
    }
    const good = { head: 1, batches: [batch], more: false };
    expect(await answering(200, good).after("stream", "read", 0)).toEqual({
      kind: "page",
      page: good,
    });
  });

  it("takes a batch as added only at the number after the place it named", async () => {
    for (const seq of [-1, 0, 4, 6, 5.5, "5"]) {
      expect(await answering(200, { seq }).add("stream", "write", 4, "body")).toEqual({
        kind: "unreachable",
      });
    }
    expect(await answering(200, { seq: 5 }).add("stream", "write", 4, "body")).toEqual({
      kind: "added",
      seq: 5,
    });
  });

  it("counts an answer whose body never ends as the server out of reach", async () => {
    const vault = fetchVault(
      async () =>
        new Response(new ReadableStream({}), { status: 200, headers: { [SPEAKS]: "1" } }),
      "/sync/v2",
      20,
    );
    expect(await vault.after("stream", "read", 0)).toEqual({ kind: "unreachable" });
  });
});
