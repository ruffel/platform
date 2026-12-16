/**
 * The key and the seal, against the vectors (specs/key.md, specs/sync.md
 * § A batch). The vectors are written by tools/vectors.py, which shares no
 * code with this library, so agreeing with them is agreeing with a second
 * implementation.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DOCUMENT_BYTES } from "../contracts/index.js";
import { keyString, newKey, openStream, readKey } from "./index.js";

const vectors = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "..", "vectors", name), "utf8"),
  );
const bytes = (hex: string) =>
  new Uint8Array((hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)));
const hex = (value: Uint8Array) =>
  [...value].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const unb64url = (text: string) =>
  new Uint8Array(Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
const sha256Hex = async (text: string) =>
  hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  );

describe("a key's string", () => {
  const { shown, read } = vectors("key-string.json") as {
    shown: { key: string; string: string }[];
    read: { input: string; key: string | null; why: string }[];
  };

  it.each(shown)("shows $key as its vector says", async ({ key, string }) => {
    expect(await keyString(bytes(key))).toBe(string);
    expect(hex((await readKey(string)) ?? new Uint8Array())).toBe(key);
  });

  it.each(read)("reads or refuses: $why", async ({ input, key }) => {
    const got = await readKey(input);
    expect(got ? hex(got) : null).toBe(key);
  });

  it("makes a key of 32 bytes that reads back from its string", async () => {
    const key = newKey();
    expect(key.length).toBe(32);
    expect(hex((await readKey(await keyString(key))) ?? new Uint8Array())).toBe(hex(key));
  });

  it("refuses any one character changed", async () => {
    // A change of one character changes at least one of the 270 bits, and
    // the check holds 14 of them: the string stays a key only if the change
    // lands where reading is lenient.
    const string = shown[3]?.string ?? "";
    const body = string.slice("RUFFEL1-".length);
    for (let at = 0; at < body.length; at += 1) {
      if (body[at] === "-") continue;
      const other = body[at] === "7" ? "8" : "7";
      const changed = `RUFFEL1-${body.slice(0, at)}${other}${body.slice(at + 1)}`;
      expect(await readKey(changed), `character ${at}`).toBeNull();
    }
  });
});

describe("what a key derives", () => {
  const { cases } = vectors("derive.json") as {
    cases: {
      root: string;
      stream: string;
      id: string;
      read: string;
      readHash: string;
      write: string;
      writeHash: string;
      commit: string;
    }[];
  };

  it.each(cases)("derives stream $stream of $root", async (expected) => {
    const stream = await openStream(bytes(expected.root), expected.stream);
    expect(stream.id).toBe(expected.id);
    expect(stream.read).toBe(expected.read);
    expect(stream.write).toBe(expected.write);
    expect(await sha256Hex(stream.read)).toBe(expected.readHash);
    expect(await sha256Hex(stream.write)).toBe(expected.writeHash);
    // The commitment is the 16 bytes after the version in anything sealed.
    const sealed = unb64url(await stream.seal("{}"));
    expect(sealed[0]).toBe(1);
    expect(hex(sealed.subarray(1, 17))).toBe(expected.commit);
  });

  it("refuses a name that is not a stream's", async () => {
    const key = newKey();
    for (const name of ["", "Log", "a/b", "x".repeat(33)]) {
      await expect(openStream(key, name)).rejects.toThrow(RangeError);
    }
  });
});

describe("a sealed batch", () => {
  const envelope = vectors("envelope.json") as {
    root: string;
    sealed: { stream: string; nonce: string; document: string; body: string };
    open: { stream: string; body: string; result: string; why: string }[];
  };

  it.each(envelope.open)("opens or refuses: $why", async ({ stream, body, result }) => {
    const opened = await (await openStream(bytes(envelope.root), stream)).open(body);
    expect(opened.kind === "opened" ? opened.document : opened.kind).toBe(result);
  });

  it("seals what the vector's reader opens, under the nonce it is given", async () => {
    const { stream: name, nonce, document, body } = envelope.sealed;
    const stream = await openStream(bytes(envelope.root), name, () => bytes(nonce));
    const sealed = await stream.seal(document);
    // The header and nonce are the vector's to the byte. What follows
    // depends on the gzip that made it, so it is opened, not compared.
    expect(hex(unb64url(sealed).subarray(0, 29))).toBe(
      hex(unb64url(body).subarray(0, 29)),
    );
    expect(await stream.open(sealed)).toEqual({ kind: "opened", document });
  });

  it("uses a new nonce a batch", async () => {
    const stream = await openStream(newKey(), "log");
    const [one, other] = await Promise.all([stream.seal("{}"), stream.seal("{}")]);
    expect(one).not.toBe(other);
  });

  it("opens a document of the most it may be, and nothing that unzips past it", async () => {
    const stream = await openStream(newKey(), "log");
    const most = "a".repeat(DOCUMENT_BYTES);
    expect(await stream.open(await stream.seal(most))).toEqual({
      kind: "opened",
      document: most,
    });
    expect(await stream.open(await stream.seal(`${most}a`))).toEqual({
      kind: "will-not-open",
    });
    // A few kilobytes, sealed properly, that unzip to far more.
    const bomb = await stream.seal("a".repeat(DOCUMENT_BYTES * 16));
    expect(bomb.length).toBeLessThan(200_000);
    expect(await stream.open(bomb)).toEqual({ kind: "will-not-open" });
  });

  it("does not open another key's batch", async () => {
    const mine = await openStream(newKey(), "log");
    const theirs = await openStream(newKey(), "log");
    expect(await mine.open(await theirs.seal("{}"))).toEqual({ kind: "will-not-open" });
  });
});
