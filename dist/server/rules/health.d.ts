/**
 * The sync server's rules, pure over the interfaces in `src/contracts`.
 * Nothing here imports Cloudflare, so the rules run in Node as they run
 * deployed.
 */
import type { Health } from "../../src/contracts/index.js";
/** What the server says of itself. */
export declare function health(): Health;
