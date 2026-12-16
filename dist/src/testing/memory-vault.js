/**
 * A vault in memory: the reference the {@link Vault} interface is defined
 * against, and what an app's tests run on in place of a server. The server's
 * rules are held to the same contract (`vault.contract.ts`).
 */
import { LIMITS, pageAfter, } from "../contracts/index.js";
/** A page of copies: what is handed back is not the log itself. */
const copied = (page) => ({
    ...page,
    batches: page.batches.map((batch) => ({ ...batch })),
});
export class MemoryVault {
    #streams = new Map();
    #limits;
    #now;
    constructor(limits = {}, now = Date.now) {
        this.#limits = { ...LIMITS, ...limits };
        this.#now = now;
    }
    async make(stream, write, read) {
        if (this.#streams.has(stream))
            return "exists";
        if (this.#streams.size >= this.#limits.streams)
            return "full";
        this.#streams.set(stream, { read, write, batches: [], chars: 0 });
        return "made";
    }
    async after(stream, read, seq) {
        const held = this.#streams.get(stream);
        if (!held)
            return { kind: "gone" };
        if (read !== held.read)
            return { kind: "refused" };
        return {
            kind: "page",
            page: copied(pageAfter(held.batches, held.batches.length, seq, this.#limits)),
        };
    }
    async add(stream, write, after, body) {
        const held = this.#streams.get(stream);
        if (!held)
            return { kind: "gone" };
        if (write !== held.write)
            return { kind: "refused" };
        if (body.length > this.#limits.body)
            return { kind: "full" };
        const head = held.batches.length;
        if (after !== head) {
            return {
                kind: "behind",
                page: copied(pageAfter(held.batches, head, after, this.#limits)),
            };
        }
        if (held.chars + body.length > this.#limits.quota)
            return { kind: "full" };
        let stored = 0;
        for (const each of this.#streams.values())
            stored += each.chars;
        if (stored + body.length > this.#limits.stored)
            return { kind: "full" };
        held.batches.push({ seq: head + 1, at: this.#now(), body });
        held.chars += body.length;
        return { kind: "added", seq: head + 1 };
    }
    async remove(stream, write) {
        const held = this.#streams.get(stream);
        if (!held)
            return "gone";
        if (write !== held.write)
            return "refused";
        this.#streams.delete(stream);
        return "removed";
    }
}
/**
 * No server at all: every answer is the server out of reach. What an app is
 * given where it is given none, so sync can be turned on nowhere and
 * nothing else needs to know there is no server.
 */
export const outOfReach = {
    make: async () => "unreachable",
    after: async () => ({ kind: "unreachable" }),
    add: async () => ({ kind: "unreachable" }),
    remove: async () => "unreachable",
};
//# sourceMappingURL=memory-vault.js.map