# Specs

What the library and the sync server hold to. A spec outranks the code: when
the two disagree, the spec is right until a pull request changes it on
purpose.

A spec changes by pull request, like anything else. Until an app writes its
first real entry, any of it can change. After that, data already written
must stay readable, so a change to the bytes adds a new version beside the
old one ([sync.md](sync.md) § Versions) and never alters what an old version
means.

| Spec                               | Says                                                        |
| ---------------------------------- | ----------------------------------------------------------- |
| [key.md](key.md)                   | The key, its string form, and what is derived from it       |
| [sync.md](sync.md)                 | Batches, the server's routes, a sync, and read-only sharing |
| [threat-model.md](threat-model.md) | What is protected, from whom, and what is left to others    |

The vectors in `../vectors/` are the specs as data. `tools/vectors.py` writes
them from a second implementation in Python, and the library's tests read
them. A released vector is never edited; a new case is added beside it.
