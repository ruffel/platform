/**
 * What an arriving entry does to the one a device holds, and what sending
 * one does (specs/sync.md § How an arriving entry is filed). Pure: the
 * store does what these decide, in one step.
 */
import type { Entry, Row } from "../contracts/index.js";
/** A value as text that is the same whatever order its fields were written in. */
export declare function canonical(value: unknown): string;
/** Whether two entries are the same as kept: everything but whether they are sent. */
export declare function same(a: Entry, b: Entry): boolean;
/** What an arriving entry does to the row this device holds under its type and id. */
export type Arrival = 
/** Not held: it is kept, as sent. */
"kept"
/** Held and sent: it takes that row's place, the later in the log standing. */
 | "replaces"
/** Held, unsent and the same: this device's is marked sent. */
 | "confirms"
/** Held, unsent and different: passed over, this device's being the later. */
 | "passed";
/**
 * The third case is what makes a lost answer harmless: a device that sent a
 * batch and never heard is told it is behind, is handed its own batch, and
 * finds it has nothing left to send.
 */
export declare function arriving(held: Row | undefined, entry: Entry): Arrival;
/**
 * File a batch's entries over the rows held for them, in the batch's order:
 * the rows to keep, and whether anything an app shows was changed. Marking
 * a row sent changes nothing it shows.
 */
export declare function file(held: readonly (Row | undefined)[], entries: readonly Entry[]): {
    rows: Row[];
    changed: boolean;
};
/**
 * Mark what was sealed as sent: only the rows that are still what was
 * sealed. One changed while its batch was on the way stays unsent.
 */
export declare function markSent(held: readonly (Row | undefined)[], sealed: readonly Entry[]): Row[];
