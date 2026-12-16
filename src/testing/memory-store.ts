/**
 * A store in memory: the reference the {@link Store} interface is defined
 * against, and what an app's tests run on in place of IndexedDB. The
 * IndexedDB store is held to the same contract (`store.contract.ts`).
 */

import {
  type Entry,
  isJson,
  type Row,
  type Stand,
  type Store,
} from "../contracts/index.js";

const at = (type: string, id: string): string => `${type}\u0000${id}`;

function row(entry: Entry, sent: boolean): Row {
  const { type, id, v, data } = entry;
  return structuredClone(
    data === undefined ? { type, id, v, sent } : { type, id, v, data, sent },
  );
}

function entry(held: Row): Entry {
  const { sent: _sent, ...rest } = held;
  return structuredClone(rest);
}

export class MemoryStore implements Store {
  #rows = new Map<string, Row>();
  #stand: Stand | null = null;

  async list(type: string): Promise<Entry[]> {
    return [...this.#rows.values()]
      .filter((held) => held.type === type && held.data !== undefined)
      .map(entry);
  }

  async put(kept: Entry): Promise<void> {
    if (kept.data !== undefined && !isJson(kept.data)) {
      throw new TypeError("An entry's data must be what JSON carries.");
    }
    this.#rows.set(at(kept.type, kept.id), row(kept, false));
  }

  async remove(type: string, id: string): Promise<void> {
    const held = this.#rows.get(at(type, id));
    if (!held || held.data === undefined) return;
    this.#rows.set(at(type, id), { type, id, v: held.v, sent: false });
  }

  async stand(): Promise<Stand | null> {
    return this.#stand ? { ...this.#stand } : null;
  }

  async turnOn(key: string): Promise<void> {
    for (const held of this.#rows.values()) held.sent = false;
    this.#stand = { key, place: 0 };
  }

  async restart(key: string): Promise<boolean> {
    if (this.#stand?.key !== key) return false;
    await this.turnOn(key);
    return true;
  }

  async turnOff(key: string): Promise<boolean> {
    if (this.#stand?.key !== key) return false;
    this.#stand = null;
    return true;
  }

  async owed(): Promise<Row[]> {
    return [...this.#rows.values()]
      .filter((held) => !held.sent)
      .map((held) => structuredClone(held));
  }

  async step(
    key: string,
    place: number,
    entries: readonly Entry[],
    change: (held: readonly (Row | undefined)[]) => readonly Row[],
  ): Promise<boolean> {
    if (this.#stand?.key !== key) return false;
    const held = entries.map((each) => {
      const mine = this.#rows.get(at(each.type, each.id));
      return mine ? structuredClone(mine) : undefined;
    });
    // Every row is copied before any is kept: one that cannot be leaves none.
    const changed = change(held).map((kept) => row(kept, kept.sent));
    for (const kept of changed) this.#rows.set(at(kept.type, kept.id), kept);
    this.#stand = { key, place };
    return true;
  }
}
