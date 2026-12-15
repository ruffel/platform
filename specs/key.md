# The key

Each app has its own key, and that key is a person's whole identity in that
app. There is no account, email or password. Whoever holds an app's key can
read and add to everything in that app's synced copy, and nobody else can,
the server included. It opens nothing in any other app.

## The key

- 256 bits from the platform's random source, made on the device when
  sync is turned on in an app. Two apps never share one.
- It never leaves a device except as its string, shown to the person.
- It is random, so nothing stretches it. PBKDF2 and Argon2 harden what a
  person remembers, and nobody remembers this.

## Its string form

`RUFFEL1-` and 54 characters of Crockford base32 in nine groups of six:

```
RUFFEL1-000G40-R40M30-E20918-5GR38E-1W8124-GK2GAH-C5RR34-D1P70X-3RFP63
```

The 54 characters carry 270 bits, most significant first: the 256 bits of
the key, then a check of 14 bits, the first 14 bits of the key's SHA-256. A
typing mistake is caught by the check before anything is sent.

Reading a string back ignores case, spaces and dashes, takes I and L for 1
and O for 0, and accepts it with or without the prefix. Anything else wrong
(a character outside the alphabet, a wrong length, a check that does not
match) is refused as not a key. `vectors/key-string.json` holds both.

## Where it is kept

- **By the person, in their password manager.** When sync is turned on, the
  app offers the string as the password of a standard sign-up form, so
  iCloud Keychain, Google or 1Password saves it, syncs it and fills it in on
  the next device. Each app has its own address, so each app's key is saved
  as its own entry. Copying it somewhere safe is the fallback.
- **On the device**, in the app's store, so the app can show it again. The
  keys derived from it are held as WebCrypto keys that cannot be exported.
- **Nowhere else.** Not in an export, a log line, an error or a URL.

## What is derived

Everything is HKDF-SHA-256 with an empty salt and the label, as UTF-8, for
its info. The labels are a closed list in the library; an app names its
streams and nothing else.

| Derived       | From          | Label                    | Bits | Sent                                   |
| ------------- | ------------- | ------------------------ | ---- | -------------------------------------- |
| Stream secret | The key       | `ruffel/1/stream/{name}` | 256  | Never, except as a read-only share     |
| Stream id     | Stream secret | `ruffel/1/id`            | 128  | Yes: the stream's address              |
| Read token    | Stream secret | `ruffel/1/read`          | 256  | Yes; the server keeps its SHA-256 only |
| Sealing key   | Stream secret | `ruffel/1/seal`          | 256  | Never: AES-256-GCM over each batch     |
| Commitment    | Stream secret | `ruffel/1/commit`        | 128  | In each batch's header                 |
| Write token   | The key       | `ruffel/1/write/{name}`  | 256  | Yes; the server keeps its SHA-256 only |

- **A stream** is one log of an app's data ([sync.md](sync.md)). Its name is
  chosen by the app and fixed in its code: 1 to 32 of `a-z`, `0-9` and `-`,
  such as `log` or `body`. An app has one unless part of its data is to be
  shared apart from the rest.
- **Ids and tokens travel as base64url without padding.** What the server
  keeps of a token is the SHA-256 of that text, in hex.
- **Why the split.** The stream secret opens one stream for reading and
  nothing more, so it is what a read-only share hands over
  ([sync.md](sync.md) § Sharing). The write token comes from the key itself,
  so no share can add to a stream.

`vectors/derive.json` holds every value for two keys and two streams.

## Not here

- **One key for several apps, or a keyring that links their keys.** Later,
  if wanted: a keyring would be one more key that opens a sealed list of
  the apps' keys, and would change nothing written here.
- **Changing the key.** Turn sync off, delete the synced copy and turn it on
  again, which makes a new key.
- **Passkey unlock.** Later, before any app is advertised. A passkey would
  wrap this same key, with the string as the fallback, and change no format.
- **Wiping a key from memory.** JavaScript cannot do it reliably, so the
  library does not claim to.
