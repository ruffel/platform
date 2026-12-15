# Threat model

What sync protects, from whom, and what it leaves to other guards. The
mechanisms are in [key.md](key.md) and [sync.md](sync.md).

## What is worth taking

- **The data**: workouts, bodyweight, food, practice. Personal, not secret
  in the way money is, but nobody else's to read.
- **An app's key**, which opens all of that app's data, for good. It opens
  no other app's.

## Who, and what they get

| Who                                         | What they get                                                              | What stops more                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Anyone who reads the database, or the host  | Stream ids, token hashes, how many batches, their sizes and when each came | Batches are sealed under keys the server never holds; tokens are kept as hashes |
| Someone on the network                      | That a device talks to the app's address                                   | HTTPS                                                                           |
| Someone who guesses or scans stream ids     | Nothing: an id is 128 random bits and every route needs a token            | Per-address limits, and the database's total limits                             |
| Someone who fills a database                | That one app refuses new streams and batches until it is cleaned up        | Limits a stream and in all. Data already held is never touched                  |
| A holder of a read-only share               | One stream, read, for as long as it exists                                 | No write token; HKDF does not run backwards to the key or another stream        |
| Someone who changes a batch in the database | A batch that will not open, and devices that stop at it and say so         | AES-GCM, with the stream id and header authenticated                            |
| Someone who replays an old batch            | Nothing new: batches only add, and filing one twice changes nothing        | The server's numbering; the later-wins table                                    |

## Left to other guards

- **A compromised device or browser profile.** It holds the key and the data
  in the clear. The browser's own protections and the person's are the guard.
- **A malicious release of an app, or of this library.** The app holds the
  key, so a bad release could send it anywhere. The guard is the release
  path: the owner merges every change, agents never deploy, releases go
  through staging and a tag only the owner makes, and dependencies are few
  and pinned.
- **The password manager.** It holds the key string. Its own sign-in and
  two-factor are the guard.
- **What the server sees of a request**: the address it came from, when,
  and how much. Sync hides contents, not that sync happens.
- **A share holder together with the server.** A share holds the sealing
  key, so with write access to the database it could slip in batches that
  open. Shares go only to people the owner trusts with that stream.
- **Losing the key.** Nobody can open the synced copy then, by design. The
  password manager is what makes this rare.
