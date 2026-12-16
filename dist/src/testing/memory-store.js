/**
 * A store in memory: the reference the {@link Store} interface is defined
 * against, and what an app's tests run on in place of IndexedDB. The
 * IndexedDB store is held to the same contract (`store.contract.ts`).
 */
import { checkEntry, } from "../contracts/index.js";
const at = (type, id) => `${type}\u0000${id}`;
function row(entry, sent) {
    const { type, id, v, data } = entry;
    return structuredClone(data === undefined ? { type, id, v, sent } : { type, id, v, data, sent });
}
function entry(held) {
    const { sent: _sent, ...rest } = held;
    return structuredClone(rest);
}
export class MemoryStore {
    #rows = new Map();
    #stand = null;
    async list(type) {
        return [...this.#rows.values()]
            .filter((held) => held.type === type && held.data !== undefined)
            .map(entry);
    }
    async put(kept) {
        checkEntry(kept);
        this.#rows.set(at(kept.type, kept.id), row(kept, false));
    }
    async remove(type, id) {
        const held = this.#rows.get(at(type, id));
        if (!held || held.data === undefined)
            return;
        this.#rows.set(at(type, id), { type, id, v: held.v, sent: false });
    }
    async stand() {
        return this.#stand ? { ...this.#stand } : null;
    }
    async turnOn(key) {
        for (const held of this.#rows.values())
            held.sent = false;
        this.#stand = { key, place: 0 };
    }
    async restart(key) {
        if (this.#stand?.key !== key)
            return false;
        await this.turnOn(key);
        return true;
    }
    async turnOff(key) {
        if (this.#stand?.key !== key)
            return false;
        this.#stand = null;
        return true;
    }
    async owed() {
        return [...this.#rows.values()]
            .filter((held) => !held.sent)
            .map((held) => structuredClone(held));
    }
    async step(key, place, entries, change) {
        if (this.#stand?.key !== key)
            return false;
        const held = entries.map((each) => {
            const mine = this.#rows.get(at(each.type, each.id));
            return mine ? structuredClone(mine) : undefined;
        });
        // Every row is copied before any is kept: one that cannot be leaves none.
        const changed = change(held).map((kept) => row(kept, kept.sent));
        for (const kept of changed)
            this.#rows.set(at(kept.type, kept.id), kept);
        this.#stand = { key, place };
        return true;
    }
}
//# sourceMappingURL=memory-store.js.map