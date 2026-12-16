/**
 * A batch's document: what one device had not yet sent at one sync, as text
 * (specs/sync.md § The document).
 *
 * Everything here takes values and returns values. Sealing a document and
 * filing its entries are effects, and are the engine's and the store's.
 */
import type { Entry } from "../contracts/index.js";
/** This document's shape. */
export declare const FORMAT = 1;
/**
 * The most a batch's document holds before it is gzipped, in characters.
 * JSON seals to about a third of its size, and the server refuses a sealed
 * batch over a million characters. A reader holds a document to
 * `DOCUMENT_BYTES`, which this stays under whatever the characters are.
 */
export declare const PIECE = 1000000;
/** The types an app keeps, each with the highest schema version it knows. */
export type Types = Readonly<Record<string, number>>;
/** One batch's worth of what is owed: its document as text, and what it carries. */
export interface Piece {
    /** The document, written compactly: what is sealed. */
    text: string;
    entries: Entry[];
}
/**
 * The first piece of what is owed, or nothing where nothing is. A piece
 * takes entries until the next would carry it past the limit, and always
 * takes one: an entry larger than the limit still has to go.
 */
export declare function firstPiece(owed: readonly Entry[], limit?: number): Piece | null;
/**
 * Whether this build knows every one of some entries: its type, at a whole
 * version from one up to the one it knows.
 */
export declare function knows(types: Types, entries: readonly Entry[]): boolean;
/** A document as it was read. */
export type Read = {
    kind: "read";
    entries: Entry[];
}
/**
 * Written by a newer app than this one: a format, a type or a version it
 * does not know. Not read, and not to be skipped.
 */
 | {
    kind: "newer";
}
/** Not a batch's document at all. */
 | {
    kind: "unreadable";
};
/**
 * Read a batch's document, opened.
 *
 * A document is read whole or not at all. One entry this build has never
 * heard of is one it would file wrongly or drop, and the batch after it may
 * build on it, so the device stops there until the app is updated.
 */
export declare function readDocument(text: string, types: Types): Read;
