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
