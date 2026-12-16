import { describe, expect, it } from "vitest";
import type { Entry, Row } from "../contracts/index.js";
import { firstPiece, readDocument } from "./document.js";
import { arriving, canonical, file, markSent, same } from "./merge.js";

const set = (id: string, kg: number): Entry => ({ type: "set", id, v: 1, data: { kg } });
const gone = (id: string): Entry => ({ type: "set", id, v: 1 });
const held = (entry: Entry, sent: boolean): Row => ({ ...entry, sent });
const TYPES = { set: 1 };

describe("a batch's document", () => {
  it("is the entries and the format, and nothing of the device's", () => {
    const piece = firstPiece([held(set("a", 100), false), held(gone("b"), false)]);
    expect(JSON.parse(piece?.text ?? "")).toEqual({
      format: 1,
      entries: [set("a", 100), gone("b")],
    });
    expect(piece?.entries).toEqual([set("a", 100), gone("b")]);
  });

  it("is nothing where nothing is owed", () => {
    expect(firstPiece([])).toBeNull();
  });

  it("takes entries up to its limit, and always one", () => {
    const owed = [set("a", 1), set("b", 2), set("c", 3)];
    const one = JSON.stringify(set("a", 1)).length + 1;
    expect(firstPiece(owed, one * 2)?.entries).toHaveLength(2);
    expect(firstPiece(owed, 1)?.entries).toHaveLength(1);
  });

  it("reads back what it wrote", () => {
    const piece = firstPiece([set("a", 100), gone("b")]);
    expect(readDocument(piece?.text ?? "", TYPES)).toEqual({
      kind: "read",
      entries: [set("a", 100), gone("b")],
    });
  });

  it("keeps fields of an entry's data it knows nothing of", () => {
    const entry: Entry = { type: "set", id: "a", v: 1, data: { kg: 1, later: [1, 2] } };
    const text = JSON.stringify({ format: 1, entries: [entry] });
    expect(readDocument(text, TYPES)).toEqual({ kind: "read", entries: [entry] });
  });

  it.each([
    ["a later format", { format: 2, entries: [] }],
    [
      "a type it does not know",
      { format: 1, entries: [{ type: "meal", id: "a", v: 1 }] },
    ],
    [
      "a later version of a type",
      { format: 1, entries: [{ type: "set", id: "a", v: 2 }] },
    ],
    [
      "a type named as something every object has",
      { format: 1, entries: [{ type: "toString", id: "a", v: 1 }] },
    ],
  ])("does not read %s, and says a newer app wrote it", (_, document) => {
    expect(readDocument(JSON.stringify(document), TYPES)).toEqual({ kind: "newer" });
  });

  it.each([
    ["text that is not JSON", "{"],
    ["no object", "[]"],
    ["no format", '{"entries":[]}'],
    ["a format before the first", '{"format":0,"entries":[]}'],
    ["no entries", '{"format":1}'],
    ["an entry with no id", '{"format":1,"entries":[{"type":"set","v":1}]}'],
    ["an entry with no version", '{"format":1,"entries":[{"type":"set","id":"a"}]}'],
    [
      "a version that is no whole number",
      '{"format":1,"entries":[{"type":"set","id":"a","v":1.5}]}',
    ],
    [
      "data that is no object",
      '{"format":1,"entries":[{"type":"set","id":"a","v":1,"data":[1]}]}',
    ],
  ])("says %s is unreadable", (_, text) => {
    expect(readDocument(text, TYPES)).toEqual({ kind: "unreadable" });
  });
});

describe("how an arriving entry is filed", () => {
  it("is the same whatever order its fields were written in", () => {
    expect(canonical({ b: 1, a: { d: [1, { f: 2, e: 3 }], c: undefined } })).toBe(
      canonical({ a: { d: [1, { e: 3, f: 2 }] }, b: 1 }),
    );
    expect(same(set("a", 1), { v: 1, id: "a", data: { kg: 1 }, type: "set" })).toBe(true);
    expect(same(set("a", 1), set("a", 2))).toBe(false);
    expect(same(set("a", 1), gone("a"))).toBe(false);
  });

  it("follows the table", () => {
    expect(arriving(undefined, set("a", 1))).toBe("kept");
    expect(arriving(held(set("a", 1), true), set("a", 2))).toBe("replaces");
    expect(arriving(held(set("a", 1), false), set("a", 1))).toBe("confirms");
    expect(arriving(held(set("a", 1), false), set("a", 2))).toBe("passed");
  });

  it("keeps what is new, replaces what was sent, and passes over what is unsent", () => {
    const arrived = [set("new", 1), set("sent", 2), set("mine", 3), set("same", 4)];
    const filing = file(
      [
        undefined,
        held(set("sent", 20), true),
        held(set("mine", 30), false),
        held(set("same", 4), false),
      ],
      arrived,
    );
    expect(filing.rows).toEqual([
      held(set("new", 1), true),
      held(set("sent", 2), true),
      held(set("same", 4), true),
    ]);
    expect(filing.changed).toBe(true);
  });

  it("says nothing changed where it only learned its own were sent", () => {
    const filing = file(
      [held(set("a", 1), false), held(set("b", 2), true)],
      [set("a", 1), set("b", 2)],
    );
    expect(filing.changed).toBe(false);
    expect(filing.rows.every((row) => row.sent)).toBe(true);
  });

  it("files a removal as it files any entry", () => {
    expect(file([held(set("a", 1), true)], [gone("a")])).toEqual({
      rows: [held(gone("a"), true)],
      changed: true,
    });
    // Changed here and not yet sent: this device's stands over the removal.
    expect(file([held(set("a", 2), false)], [gone("a")]).rows).toEqual([]);
  });

  it("lets the later of two entries under one id in a batch stand", () => {
    const filing = file([undefined, undefined], [set("a", 1), set("a", 2)]);
    expect(filing.rows).toEqual([held(set("a", 2), true)]);
  });

  it("marks sent only what is still what was sealed", () => {
    const sealed = [set("a", 1), set("b", 2), set("c", 3), set("d", 4)];
    expect(
      markSent(
        [
          held(set("a", 1), false),
          // Changed while its batch was on the way.
          held(set("b", 20), false),
          undefined,
          held(set("d", 4), true),
        ],
        sealed,
      ),
    ).toEqual([held(set("a", 1), true)]);
  });
});
