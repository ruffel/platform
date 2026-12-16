/**
 * The rules over HTTP: reads a request into an {@link Ask} and writes the
 * rules' {@link Answer} back (specs/sync.md § The server). It uses only what
 * every runtime with `fetch` has, so the contract runs through here in Node
 * over a database in memory and over D1.
 */
import { type Limits } from "../../src/contracts/index.js";
import { type Answer, type StreamDb } from "./streams.js";
/** An answer of the server's own, carrying the header that says so. */
export declare function written(result: Answer, more?: Record<string, string>): Response;
export interface RespondOptions {
    limits?: Partial<Limits>;
    now?: () => number;
}
/**
 * Answer a request for the log or for the server's health, or nothing
 * where the path is neither.
 */
export declare function respond(request: Request, db: StreamDb, options?: RespondOptions): Promise<Response | null>;
