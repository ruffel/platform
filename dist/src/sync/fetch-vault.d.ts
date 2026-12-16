/**
 * The vault over HTTP: the server's route, asked with the `fetch` an app
 * hands in (specs/sync.md § The server).
 *
 * Every failure to hear the server itself is `unreachable`, whatever it
 * was: no connection, no answer in time, an answer from something else, or
 * a body that is not what the status promised. None of them says anything about the stream, so
 * none of them changes what the device believes of it.
 */
import { type Vault } from "../contracts/index.js";
/**
 * How long a request and the reading of its answer may take. Past it the
 * server is out of reach: a connection that stalls must not leave a sync
 * under way, and holding the lock, for as long as it cares to.
 */
export declare const DEADLINE_MS = 60000;
export declare function fetchVault(ask: typeof fetch, route?: string, deadline?: number): Vault;
