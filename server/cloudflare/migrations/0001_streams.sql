-- 0001_streams.sql: the streams and their logs (specs/sync.md § The server).
--
-- One row a stream and one a batch. The server holds a hash of each token,
-- never a token or a key, and a batch's body is sealed text it cannot open.
-- `head` is the last number given out and `bytes` what is kept so far
-- against the limit; both move in the transaction that adds a batch. A
-- batch's own `bytes` is its body's length, kept beside it and before it,
-- so a page is chosen by size without reading a body.
--
-- An app applies these to its own database before its Worker is deployed:
--   wrangler d1 migrations apply <database> --remote
CREATE TABLE stream (
  id         TEXT    PRIMARY KEY,
  read_hash  TEXT    NOT NULL,
  write_hash TEXT    NOT NULL,
  head       INTEGER NOT NULL,
  bytes      INTEGER NOT NULL,
  made_at    INTEGER NOT NULL
) STRICT;

CREATE TABLE batch (
  stream TEXT    NOT NULL,
  seq    INTEGER NOT NULL,
  at     INTEGER NOT NULL,
  bytes  INTEGER NOT NULL,
  body   TEXT    NOT NULL,
  PRIMARY KEY (stream, seq)
) STRICT;
