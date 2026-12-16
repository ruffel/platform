/**
 * What an arriving entry does to the one a device holds, and what sending
 * one does (specs/sync.md § How an arriving entry is filed). Pure: the
 * store does what these decide, in one step.
 */

import type { Entry, Row } from "../contracts/index.js";

/** A value as text that is the same whatever order its fields were written in. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const fields = Object.entries(value as Record<string, unknown>)
    // An absent field and one set to `undefined` are the same question asked
    // twice, so neither reaches the text.
    .filter(([, each]) => each !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${fields.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(",")}}`;
}

/** Whether two entries are the same as kept: everything but whether they are sent. */
export function same(a: Entry, b: Entry): boolean {
  return (
    a.type === b.type &&
    a.id === b.id &&
    a.v === b.v &&
    canonical(a.data) === canonical(b.data)
  );
}

/** What an arriving entry does to the row this device holds under its type and id. */
export type Arrival =
  /** Not held: it is kept, as sent. */
  | "kept"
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
export function arriving(held: Row | undefined, entry: Entry): Arrival {
  if (!held) return "kept";
  if (held.sent) return "replaces";
  return same(held, entry) ? "confirms" : "passed";
}

const at = (entry: Entry): string => `${entry.type}\u0000${entry.id}`;

/**
 * File a batch's entries over the rows held for them, in the batch's order:
 * the rows to keep, and whether anything an app shows was changed. Marking
 * a row sent changes nothing it shows.
 */
export function file(
  held: readonly (Row | undefined)[],
  entries: readonly Entry[],
): { rows: Row[]; changed: boolean } {
  const now = new Map<string, Row | undefined>();
  entries.forEach((entry, index) => {
    if (!now.has(at(entry))) now.set(at(entry), held[index]);
  });
  const kept = new Map<string, Row>();
  let changed = false;
  for (const entry of entries) {
    const mine = now.get(at(entry));
    const what = arriving(mine, entry);
    if (what === "passed") continue;
    if (!mine || !same(mine, entry)) changed = true;
    const row: Row = { ...entry, sent: true };
    now.set(at(entry), row);
    kept.set(at(entry), row);
  }
  return { rows: [...kept.values()], changed };
}

/**
 * Mark what was sealed as sent: only the rows that are still what was
 * sealed. One changed while its batch was on the way stays unsent.
 */
export function markSent(
  held: readonly (Row | undefined)[],
  sealed: readonly Entry[],
): Row[] {
  const rows: Row[] = [];
  sealed.forEach((entry, index) => {
    const mine = held[index];
    if (mine && !mine.sent && same(mine, entry)) rows.push({ ...mine, sent: true });
  });
  return rows;
}
