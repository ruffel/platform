/**
 * The sync server, as an app's Worker imports it. The app owns the Worker,
 * its Wrangler config and its database; this is the code that answers.
 */

export type { D1Database } from "./cloudflare/d1.js";
export { answerSync, type RateLimiter, type SyncBindings } from "./cloudflare/sync.js";
