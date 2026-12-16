# Sync

**The device is the record, and the server is a mirror.** An app reads and
writes its own store and works with the server out of reach. Sync brings
another device up to date, and brings a history back after a browser clears
its storage. The server keeps what it is given, in the order it arrived,
and cannot read any of it.

**Each app stands alone.** It has its own key ([key.md](key.md)), its own
store on the device, and its own database behind its own Worker. This
library is the code they share, and no server or data is shared between
them.

- **A stream**: one synced pile of an app's data, kept on the server as a
  numbered list of sealed batches with an address and keys of its own. Most
  apps have one, and it is simply that app's synced copy. An app has a
  second only where part of its data is to be shared apart from the rest:
  knurl with workouts in `log` and bodyweight in `body` can let a calorie
  tracker read `body` and nothing else.
- **A batch**: what a device had not yet sent at one sync, sealed as one
  piece. A stream is a numbered list of batches and nothing else.
- **An entry**: one thing an app keeps, such as a set or a bodyweight, as it
  travels inside a batch.
- **A place**: the number of the last batch a device has filed.

## A batch

A batch is a JSON document, gzipped, then sealed with AES-256-GCM:

```
version (1 byte, 0x01) · commitment (16) · nonce (12) · ciphertext and tag
```

- The **commitment** is the stream's ([key.md](key.md) § What is derived).
  It ties the batch to one key, since AES-GCM alone does not.
- The **nonce** is 12 fresh random bytes a batch. Each stream has its own
  sealing key, so the batches under one key stay far below GCM's limit.
- The **authenticated data** is the first 17 bytes followed by the stream id
  as UTF-8, so a batch opens only in its own stream and its header cannot be
  changed.
- It travels and is stored as base64url without padding.

Opening it, in this order: text that is not base64url without padding, or
is empty, **will not open**; a version byte the reader does not know means
**newer**, whatever follows it; then a batch too short, a commitment that is
not this stream's, or a seal that does not open, **will not open**. The
commitment is checked by itself, before the seal. Last, a document that
unzips past 4,000,000 bytes **will not open**, and is unzipped no further
than that. Either way the device stops at that batch and keeps its place.
It never guesses and never skips. `vectors/envelope.json` holds each case
but the last.

| Limit                | Value                | Why                                                    |
| -------------------- | -------------------- | ------------------------------------------------------ |
| An entry, as JSON    | 700,000 bytes        | Fits a batch by itself even where gzip saves nothing   |
| A document's entries | 1,000,000 characters | With their wrapper, well under what a reader will take |
| A document, read     | 4,000,000 bytes      | Nothing a device wrote is larger                       |
| A sealed batch       | 1,000,000 characters | The server's limit                                     |

A store refuses an entry over its limit at the write, so nothing a device
keeps can never be sent. A device with more than a document's worth sends
several, and puts less in a batch whose sealed text comes out over.

## The document

```json
{ "format": 1, "entries": [
  { "type": "set", "id": "…", "v": 1, "data": { … } },
  { "type": "set", "id": "…", "v": 1 }
] }
```

- `format` is this document's shape, 1 here.
- `type` is the app's name for a kind of thing, and `id` is unique within its
  type. The app makes ids at random, so two devices never make the same one.
- `v` is the app's schema version for that type, and `data` is the app's.
  Unknown fields in `data` an entry is held with are kept and written back,
  so an older device that edits an entry never strips what a newer one
  added to it.
- An entry with no `data` is removed.

A device that meets a `format`, a `type` or a `v` it does not know stops at
that batch, keeps its place and says to update the app. An older `v` is
upgraded step by step by functions the app supplies.

## How an arriving entry is filed

Each type is merged one way, declared by the app. The first is **the later
wins**, which covers records and their removal:

| On this device                    | The arriving entry                                   |
| --------------------------------- | ---------------------------------------------------- |
| Not held                          | Is kept                                              |
| Held and sent                     | Replaces it: the later in the log stands             |
| Held, not yet sent, and the same  | Marks this one sent                                  |
| Held, not yet sent, and different | Is passed over: this device's is later and goes next |

"The same" is equal JSON once keys are sorted. The third row makes a lost
answer harmless: a device that sent a batch and never heard back is told it
is behind, is handed its own batch, and finds nothing left to send. It also
means two devices that make the same change have made one change.

The later wins of whole entries, not of fields. Where two devices change
one entry apart, one change stands and the other's is gone, in fields the
device knows and fields it does not alike.

Other ways to merge, such as facts that are only ever added, or counters,
are added here with their vectors when an app first needs one.

A batch is filed in one transaction with the device's new place, so a place
is never ahead of what was filed and a batch filed twice changes nothing.

## The server

Each app's own Worker answers `/sync/*` with the library's server rules
over that app's own D1 database, so the browser only ever talks to the
app's own address, and no app's outage or full database touches another.

```
PUT    /sync/v2/{stream}            make a stream          { "read": read token }
       Bearer: write token
       201 made · 409 it exists · 507 the server is full

GET    /sync/v2/{stream}?after={n}  what came after n
       Bearer: read token
       200 { head, batches: [ { seq, at, body } ], more }

POST   /sync/v2/{stream}            add a batch            { after, body }
       Bearer: write token
       200 { seq }
       409 { head, batches, more }  behind: file these and send again
       413 too large, or the stream is full · 507 the server is full

DELETE /sync/v2/{stream}            remove the stream and its log
       Bearer: write token
       204

Every route: 401 wrong token · 404 no such stream · 429 too many, too fast.
Every answer carries X-Ruffel-Sync and Cache-Control: no-store.
```

- **A batch is added only by a device that has seen all the others.** `POST`
  names the last number the device holds. If that is the stream's head the
  batch becomes the next; if not, nothing is added and the answer is what
  the device lacks. The insert and the head's move are one conditional
  transaction, so two devices sending at once cannot take one number. The
  log is one order every device agrees on, with no device's clock in it.
- **A status is the server's only with `X-Ruffel-Sync` beside it.** A static
  host answers an unknown path with a page and a 200; that is the server
  out of reach, not a stream answering.
- **Making a stream needs no proof.** The first to an id binds its tokens,
  and an id is 128 random bits.
- **The rules are pure, over a small port**, and D1 is an adapter under
  them. Migrations only add.

| Limit          | Value                                            |
| -------------- | ------------------------------------------------ |
| A sealed batch | 1,000,000 characters                             |
| A page         | 50 batches or 1,500,000 characters, at least one |
| A stream       | 50 MB                                            |
| A database     | 1,000 streams and 400 MB in all                  |
| One address    | 5 new streams and 120 requests a minute          |

```sql
CREATE TABLE stream (
  id         TEXT    PRIMARY KEY,
  read_hash  TEXT    NOT NULL,
  write_hash TEXT    NOT NULL,
  head       INTEGER NOT NULL,   -- the last number given out
  bytes      INTEGER NOT NULL,   -- kept so far, against the limit
  made_at    INTEGER NOT NULL
) STRICT;

CREATE TABLE batch (
  stream TEXT    NOT NULL,
  seq    INTEGER NOT NULL,
  at     INTEGER NOT NULL,       -- when it arrived, by the server's clock
  bytes  INTEGER NOT NULL,       -- its body's length, to page by without reading it
  body   TEXT    NOT NULL,       -- sealed
  PRIMARY KEY (stream, seq)
) STRICT;
```

## A sync

One at a time on a device, however many tabs are open, by the Web Locks API.

1. With nothing to send, ask for what came after the place, file each batch
   in order, and ask again while there is more.
2. With something to send, seal up to 1 MB of it and post it with the place.
3. On 200, mark what was sent as sent, if it is still what was sealed, and
   move the place to the batch's number.
4. On 409, file what came back, read on to the end of the log, and go round
   again. What there is to send may now be less.

It runs when the app loads, when the tab comes back into view, when the
connection returns, and a few seconds after the last write, so a workout
goes as one batch. Nothing polls.

| The server says         | The device                                                      |
| ----------------------- | --------------------------------------------------------------- |
| Nothing: out of reach   | Tries again at the next occasion                                |
| 401                     | Stops: the key no longer opens the synced copy                  |
| 404                     | Turns sync off here: the synced copy was deleted                |
| 413                     | Stops sending, and still files what arrives                     |
| 429                     | Waits, a little longer each time, and carries on from its place |
| A head behind its place | Takes it for another stream, and sends everything again         |
| A batch it cannot open  | Stops at it, keeps its place, and says why                      |

## On the device

The device keeps its place a stream and, for each entry, whether it is sent.
An entry is written unsent whenever the app changes it. Turning on and
joining both begin with everything unsent and the place at nothing: a sent
mark says an entry is in this stream, and means nothing of another.

- **Turn on.** Make a key, make the stream, and only then keep and show the
  key, so no key is shown that opens nothing. Everything held then goes up.
- **Join.** Read the key, and ask the stream for its first page. A key with
  no stream is refused and nothing is made, so a mistyped key never becomes
  an empty stream. What the device holds and what arrives become one history
  by the table above.
- **Turn off here.** Forget the key and the place. The history and the
  synced copy are untouched.
- **Delete the synced copy.** Delete each stream and turn off here. Every
  other device turns off at its next sync and says why.
- **Lost key.** Nobody can open the synced copy. A device still holding the
  history turns sync off and on again with a new key.

## Sharing

Designed now, built later. To let someone, or another app, read one stream,
such as an instructor reading a class's practice or a calorie tracker
reading knurl's bodyweight, the owner hands over that stream's secret as a
string in the key's form with the prefix `RUFFEL1S-`.

- The secret gives the stream's id, read token and sealing key, so its
  holder can read and open that stream.
- It cannot add to the stream or delete it, which needs the write token, and
  it opens no other stream. HKDF does not run backwards, so it never gives
  the key.
- It cannot be taken back. Ending a share means moving the data to a stream
  under a new name and deleting the old one; that move is designed when
  sharing is built, and so is how a reader in another app reaches the
  owner's app's server.
- Once shares exist, the server keeps a deleted stream's id and never gives
  it out again. A share holder knows the id and the read token, and could
  otherwise make the stream again with a write token of their own and feed
  batches to a device that had not yet heard of the delete.

## Versions

| What             | Its version              | A change                                                              |
| ---------------- | ------------------------ | --------------------------------------------------------------------- |
| The routes       | `/sync/v2`               | A new route beside the old, kept while any released app calls it      |
| A batch's bytes  | Its first byte           | A new byte beside the old; every reader opens every byte ever written |
| The derivation   | `ruffel/1` in each label | New labels beside the old                                             |
| The document     | `format`                 | Read first in one app release, written in the next                    |
| An app's entries | `v` on each entry        | The app's upgrade functions, step by step                             |

The bytes, labels and document freeze the day knurl writes its first real
entry, and their vectors with them.

## Not here

- Accounts, a password, an email. The key is the identity.
- Anything read or worked out on the server.
- Updates as they happen. A device learns at its next sync.
- Checkpoints. The log only grows until logs are large enough to need one.
- Changing the key in one step.
- A server or a key shared between apps.
- A chain from each batch to the last.
- Several people editing the same thing at once.
