/**
 * What an arriving entry does to the one a device holds, and what sending
 * one does (specs/sync.md § How an arriving entry is filed). Pure: the
 * store does what these decide, in one step.
 */
/** A value as text that is the same whatever order its fields were written in. */
export function canonical(value) {
    if (value === null || typeof value !== "object")
        return JSON.stringify(value) ?? "null";
    if (Array.isArray(value))
        return `[${value.map(canonical).join(",")}]`;
    const fields = Object.entries(value)
        // An absent field and one set to `undefined` are the same question asked
        // twice, so neither reaches the text.
        .filter(([, each]) => each !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${fields.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(",")}}`;
}
/** Whether two entries are the same as kept: everything but whether they are sent. */
export function same(a, b) {
    return (a.type === b.type &&
        a.id === b.id &&
        a.v === b.v &&
        canonical(a.data) === canonical(b.data));
}
/**
 * The third case is what makes a lost answer harmless: a device that sent a
 * batch and never heard is told it is behind, is handed its own batch, and
 * finds it has nothing left to send.
 */
export function arriving(held, entry) {
    if (!held)
        return "kept";
    if (held.sent)
        return "replaces";
    return same(held, entry) ? "confirms" : "passed";
}
const at = (entry) => `${entry.type}\u0000${entry.id}`;
/**
 * File a batch's entries over the rows held for them, in the batch's order:
 * the rows to keep, and whether anything an app shows was changed. Marking
 * a row sent changes nothing it shows.
 */
export function file(held, entries) {
    const now = new Map();
    entries.forEach((entry, index) => {
        if (!now.has(at(entry)))
            now.set(at(entry), held[index]);
    });
    const kept = new Map();
    let changed = false;
    for (const entry of entries) {
        const mine = now.get(at(entry));
        const what = arriving(mine, entry);
        if (what === "passed")
            continue;
        if (!mine || !same(mine, entry))
            changed = true;
        const row = { ...entry, sent: true };
        now.set(at(entry), row);
        kept.set(at(entry), row);
    }
    return { rows: [...kept.values()], changed };
}
/**
 * Mark what was sealed as sent: only the rows that are still what was
 * sealed. One changed while its batch was on the way stays unsent.
 */
export function markSent(held, sealed) {
    const rows = [];
    sealed.forEach((entry, index) => {
        const mine = held[index];
        if (mine && !mine.sent && same(mine, entry))
            rows.push({ ...mine, sent: true });
    });
    return rows;
}
//# sourceMappingURL=merge.js.map