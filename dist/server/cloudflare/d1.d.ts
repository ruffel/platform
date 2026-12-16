/**
 * The rules' database over D1.
 *
 * The runtime's types are declared here, the few this file touches, so an
 * app's Worker hands in its own binding and the library needs no
 * Cloudflare package to be built.
 */
import type { StreamDb } from "../rules/streams.js";
interface D1Result<Row = unknown> {
    results: Row[];
    meta: {
        changes: number;
    };
}
interface D1PreparedStatement {
    bind(...values: unknown[]): D1PreparedStatement;
    first<Row = unknown>(): Promise<Row | null>;
    all<Row = unknown>(): Promise<D1Result<Row>>;
    run(): Promise<D1Result>;
}
/** The slice of a D1 database this adapter uses. */
export interface D1Database {
    prepare(query: string): D1PreparedStatement;
    /** The statements as one transaction: all of them land, or none does. */
    batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}
/**
 * The port over D1.
 *
 * `add` is the one that matters. Its two statements carry one condition,
 * that the stream's head is still the head the device saw and the batch
 * fits under the stream's quota and the database's, and D1 runs a batch of
 * statements as a transaction:
 * so the batch is inserted and the head moved together, or neither is, and
 * two devices sending at once cannot both be the next. The insert goes
 * first because it reads the head the update is about to move.
 */
export declare function d1(db: D1Database): StreamDb;
export {};
