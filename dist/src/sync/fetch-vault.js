/**
 * The vault over HTTP: the server's route, asked with the `fetch` an app
 * hands in (specs/sync.md § The server).
 *
 * Every failure to hear the server itself is `unreachable`, whatever it
 * was: no connection, no answer in time, an answer from something else, or
 * a body that is not what the status promised. None of them says anything about the stream, so
 * none of them changes what the device believes of it.
 */
import { isPage, SPEAKS, SYNC_ROUTE } from "../contracts/index.js";
/**
 * How long a request and the reading of its answer may take. Past it the
 * server is out of reach: a connection that stalls must not leave a sync
 * under way, and holding the lock, for as long as it cares to.
 */
export const DEADLINE_MS = 60_000;
export function fetchVault(ask, route = SYNC_ROUTE, deadline = DEADLINE_MS) {
    const at = (stream) => `${route}/${encodeURIComponent(stream)}`;
    const as = (token) => ({ Authorization: `Bearer ${token}` });
    const json = { "Content-Type": "application/json" };
    /** An answer of the server's own, or nothing where it was not the server's. */
    async function heard(url, init) {
        // The signal ends the request; the race ends the wait, whatever was asked with.
        const signal = AbortSignal.timeout(deadline);
        const late = new Promise((resolve) => {
            signal.addEventListener("abort", () => resolve(null), { once: true });
        });
        const answer = (async () => {
            try {
                const response = await ask(url, { ...init, cache: "no-store", signal });
                if (!response.headers.has(SPEAKS))
                    return null;
                const text = await response.text();
                return { status: response.status, body: text === "" ? null : JSON.parse(text) };
            }
            catch {
                return null;
            }
        })();
        return Promise.race([answer, late]);
    }
    return {
        async make(stream, write, read) {
            const answer = await heard(at(stream), {
                method: "PUT",
                headers: { ...as(write), ...json },
                body: JSON.stringify({ read }),
            });
            if (answer?.status === 201)
                return "made";
            if (answer?.status === 409)
                return "exists";
            if (answer?.status === 507)
                return "full";
            return "unreachable";
        },
        async after(stream, read, seq) {
            const answer = await heard(`${at(stream)}?after=${seq}`, { headers: as(read) });
            if (answer?.status === 200 && isPage(answer.body)) {
                return { kind: "page", page: answer.body };
            }
            if (answer?.status === 401)
                return { kind: "refused" };
            if (answer?.status === 404)
                return { kind: "gone" };
            if (answer?.status === 429)
                return { kind: "busy" };
            return { kind: "unreachable" };
        },
        async add(stream, write, after, body) {
            const answer = await heard(at(stream), {
                method: "POST",
                headers: { ...as(write), ...json },
                body: JSON.stringify({ after, body }),
            });
            if (answer?.status === 200) {
                const seq = answer.body?.seq;
                // A batch added after a place is the next, and nothing else is an
                // answer to keep as this device's place.
                if (seq === after + 1)
                    return { kind: "added", seq };
                return { kind: "unreachable" };
            }
            if (answer?.status === 409 && isPage(answer.body)) {
                return { kind: "behind", page: answer.body };
            }
            if (answer?.status === 413 || answer?.status === 507)
                return { kind: "full" };
            if (answer?.status === 401)
                return { kind: "refused" };
            if (answer?.status === 404)
                return { kind: "gone" };
            if (answer?.status === 429)
                return { kind: "busy" };
            return { kind: "unreachable" };
        },
        async remove(stream, write) {
            const answer = await heard(at(stream), { method: "DELETE", headers: as(write) });
            if (answer?.status === 204)
                return "removed";
            if (answer?.status === 401)
                return "refused";
            if (answer?.status === 404)
                return "gone";
            return "unreachable";
        },
    };
}
//# sourceMappingURL=fetch-vault.js.map