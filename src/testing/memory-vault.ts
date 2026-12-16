/**
 * A vault in memory: the reference the {@link Vault} interface is defined
 * against, and what an app's tests run on in place of a server. The server's
 * rules are held to the same contract (`vault.contract.ts`).
 */

import {
  type Added,
  type Asked,
  LIMITS,
  type Limits,
  type Made,
  type Page,
  pageAfter,
  type Removed,
  type Sealed,
  type Vault,
} from "../contracts/index.js";

interface Held {
  read: string;
  write: string;
  batches: Sealed[];
  chars: number;
}

/** A page of copies: what is handed back is not the log itself. */
const copied = (page: Page): Page => ({
  ...page,
  batches: page.batches.map((batch) => ({ ...batch })),
});

export class MemoryVault implements Vault {
  #streams = new Map<string, Held>();
  #limits: Limits;
  #now: () => number;

  constructor(limits: Partial<Limits> = {}, now: () => number = Date.now) {
    this.#limits = { ...LIMITS, ...limits };
    this.#now = now;
  }

  async make(stream: string, write: string, read: string): Promise<Made> {
    if (this.#streams.has(stream)) return "exists";
    if (this.#streams.size >= this.#limits.streams) return "full";
    this.#streams.set(stream, { read, write, batches: [], chars: 0 });
    return "made";
  }

  async after(stream: string, read: string, seq: number): Promise<Asked> {
    const held = this.#streams.get(stream);
    if (!held) return { kind: "gone" };
    if (read !== held.read) return { kind: "refused" };
    return {
      kind: "page",
      page: copied(pageAfter(held.batches, held.batches.length, seq, this.#limits)),
    };
  }

  async add(stream: string, write: string, after: number, body: string): Promise<Added> {
    const held = this.#streams.get(stream);
    if (!held) return { kind: "gone" };
    if (write !== held.write) return { kind: "refused" };
    if (body.length > this.#limits.body) return { kind: "full" };
    const head = held.batches.length;
    if (after !== head) {
      return {
        kind: "behind",
        page: copied(pageAfter(held.batches, head, after, this.#limits)),
      };
    }
    if (held.chars + body.length > this.#limits.quota) return { kind: "full" };
    let stored = 0;
    for (const each of this.#streams.values()) stored += each.chars;
    if (stored + body.length > this.#limits.stored) return { kind: "full" };
    held.batches.push({ seq: head + 1, at: this.#now(), body });
    held.chars += body.length;
    return { kind: "added", seq: head + 1 };
  }

  async remove(stream: string, write: string): Promise<Removed> {
    const held = this.#streams.get(stream);
    if (!held) return "gone";
    if (write !== held.write) return "refused";
    this.#streams.delete(stream);
    return "removed";
  }
}

/**
 * No server at all: every answer is the server out of reach. What an app is
 * given where it is given none, so sync can be turned on nowhere and
 * nothing else needs to know there is no server.
 */
export const outOfReach: Vault = {
  make: async () => "unreachable",
  after: async () => ({ kind: "unreachable" }),
  add: async () => ({ kind: "unreachable" }),
  remove: async () => "unreachable",
};
