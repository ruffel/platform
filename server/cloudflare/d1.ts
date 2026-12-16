/**
 * The rules' database over D1.
 *
 * The runtime's types are declared here, the few this file touches, so an
 * app's Worker hands in its own binding and the library needs no
 * Cloudflare package to be built.
 */

import type { Sealed } from "../../src/contracts/index.js";
import type { StreamDb, StreamRow } from "../rules/streams.js";

interface D1Result<Row = unknown> {
  results: Row[];
  meta: { changes: number };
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
 * fits under the quota, and D1 runs a batch of statements as a transaction:
 * so the batch is inserted and the head moved together, or neither is, and
 * two devices sending at once cannot both be the next. The insert goes
 * first because it reads the head the update is about to move.
 */
export function d1(db: D1Database): StreamDb {
  return {
    stream(id) {
      return db
        .prepare(
          "SELECT read_hash AS readHash, write_hash AS writeHash, head, bytes AS chars " +
            "FROM stream WHERE id = ?1",
        )
        .bind(id)
        .first<StreamRow>();
    },

    async make(id, readHash, writeHash, at) {
      const made = await db
        .prepare(
          "INSERT INTO stream (id, read_hash, write_hash, head, bytes, made_at) " +
            "VALUES (?1, ?2, ?3, 0, 0, ?4) ON CONFLICT (id) DO NOTHING",
        )
        .bind(id, readHash, writeHash, at)
        .run();
      return made.meta.changes > 0;
    },

    async after(id, seq, limit) {
      const rows = await db
        .prepare(
          "SELECT seq, at, body FROM batch WHERE stream = ?1 AND seq > ?2 " +
            "ORDER BY seq LIMIT ?3",
        )
        .bind(id, seq, limit)
        .all<Sealed>();
      return rows.results;
    },

    async add(id, head, at, body, quota) {
      const while_ = "id = ?1 AND head = ?2 AND bytes + ?5 <= ?6";
      const [, moved] = await db.batch([
        db
          .prepare(
            "INSERT INTO batch (stream, seq, at, body) " +
              `SELECT ?1, ?2 + 1, ?3, ?4 FROM stream WHERE ${while_}`,
          )
          .bind(id, head, at, body, body.length, quota),
        db
          .prepare(
            `UPDATE stream SET head = head + 1, bytes = bytes + ?5 WHERE ${while_}`,
          )
          .bind(id, head, at, body, body.length, quota),
      ]);
      return (moved?.meta.changes ?? 0) > 0;
    },

    async remove(id) {
      const [, removed] = await db.batch([
        db.prepare("DELETE FROM batch WHERE stream = ?1").bind(id),
        db.prepare("DELETE FROM stream WHERE id = ?1").bind(id),
      ]);
      return (removed?.meta.changes ?? 0) > 0;
    },

    async held() {
      const row = await db
        .prepare(
          "SELECT COUNT(*) AS streams, COALESCE(SUM(bytes), 0) AS chars FROM stream",
        )
        .first<{ streams: number; chars: number }>();
      return row ?? { streams: 0, chars: 0 };
    },
  };
}
