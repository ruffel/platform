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
import { type D1Database } from "./d1.js";
/** Cloudflare's rate limiter, as a binding: counted per key, per location. */
export interface RateLimiter {
    limit(options: {
        key: string;
    }): Promise<{
        success: boolean;
    }>;
}
/** The bindings the sync server needs, by whatever names the app gave them. */
export interface SyncBindings {
    /** The app's sync database, with `migrations/` applied. */
    db: D1Database;
    /** Every request for the log, counted an address: 120 a minute. */
    requests: RateLimiter;
    /** Streams made, counted an address: 5 a minute. */
    makes: RateLimiter;
}
/**
 * Answer a request under `/sync/`, or nothing where the path is the app's
 * own.
 */
export declare function answerSync(request: Request, bindings: SyncBindings): Promise<Response | null>;
