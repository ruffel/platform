/**
 * What an app's Worker mounts: the sync server over the app's own D1
 * database (specs/sync.md § The server).
 *
 *   const answered = await answerSync(request, {
 *     db: env.SYNC_DB, requests: env.SYNC_REQUESTS, makes: env.SYNC_MAKES,
 *   });
 *   if (answered) return answered;
 *
 * It answers everything under `/sync/` and nothing else. The database's
 * tables are in `migrations/`, which the app applies to its database.
 */
import { respond, written } from "../rules/http.js";
import { d1 } from "./d1.js";
/**
 * Answer a request under `/sync/`, or nothing where the path is the app's
 * own.
 */
export async function answerSync(request, bindings) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/sync/"))
        return null;
    // Making a stream needs no account, so these are what stand between the
    // server and a flood: every request, and making a stream more tightly,
    // counted by the address it came from.
    const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const limiters = [
        bindings.requests,
        ...(request.method === "PUT" ? [bindings.makes] : []),
    ];
    for (const limiter of limiters) {
        if (!(await limiter.limit({ key: address })).success) {
            return written({ status: 429 });
        }
    }
    return ((await respond(request, d1(bindings.db))) ??
        // Under /sync/ and not a path this build knows: a later client asking
        // an earlier server. Said without the server's header, so it reads as
        // the server out of reach and not as a stream gone.
        new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } }));
}
//# sourceMappingURL=sync.js.map