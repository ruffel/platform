#!/usr/bin/env python3
"""
Writes vectors/*.json from specs/key.md and specs/sync.md, by a second
implementation that shares no code with the library: Python and the
`cryptography` package. The library's tests read the same files, so a vector
cannot simply record a bug in our own code.

    python3 tools/vectors.py           # write the files
    python3 tools/vectors.py --check   # fail if the files differ

Vectors are append-only. A released vector is never edited: add a case,
never change one.
"""

import base64
import gzip
import hashlib
import json
import re
import sys
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

OUT = Path(__file__).resolve().parent.parent / "vectors"
CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
PREFIX = "RUFFEL1-"


def hkdf(secret: bytes, label: str, bits: int) -> bytes:
    return HKDF(
        algorithm=hashes.SHA256(), length=bits // 8, salt=b"", info=label.encode()
    ).derive(secret)


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64url(text: str) -> bytes:
    """Strict: Python's own decoder skips characters outside the alphabet."""
    if not re.fullmatch(r"[A-Za-z0-9_-]*", text) or len(text) % 4 == 1:
        raise ValueError("not base64url without padding")
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


# ── The key's string form (specs/key.md § Its string form) ──────────────────


def key_string(key: bytes) -> str:
    check = int.from_bytes(hashlib.sha256(key).digest()[:2], "big") >> 2
    value = (int.from_bytes(key, "big") << 14) | check
    chars = "".join(CROCKFORD[(value >> (5 * i)) & 31] for i in reversed(range(54)))
    return PREFIX + "-".join(chars[i : i + 6] for i in range(0, 54, 6))


def read_key(text: str) -> bytes | None:
    """None where specs/key.md says the string is not a key."""
    t = text.upper().replace(" ", "").replace("-", "")
    for prefix in ("RUFFEL1", "RUFFELI", "RUFFELL"):
        if t.startswith(prefix):
            t = t[len(prefix) :]
            break
    t = t.replace("I", "1").replace("L", "1").replace("O", "0")
    if len(t) != 54 or any(c not in CROCKFORD for c in t):
        return None
    value = 0
    for c in t:
        value = (value << 5) | CROCKFORD.index(c)
    key = (value >> 14).to_bytes(32, "big")
    return key if key_string(key) == PREFIX + "-".join(
        t[i : i + 6] for i in range(0, 54, 6)
    ) else None


# ── What is derived (specs/key.md § What is derived) ────────────────────────


def stream(root: bytes, name: str) -> dict:
    secret = hkdf(root, f"ruffel/1/stream/{name}", 256)
    return {
        "secret": secret,
        "id": b64url(hkdf(secret, "ruffel/1/id", 128)),
        "read": b64url(hkdf(secret, "ruffel/1/read", 256)),
        "seal": hkdf(secret, "ruffel/1/seal", 256),
        "commit": hkdf(secret, "ruffel/1/commit", 128),
        "write": b64url(hkdf(root, f"ruffel/1/write/{name}", 256)),
    }


# ── A batch (specs/sync.md § A batch) ───────────────────────────────────────


def seal(s: dict, gzipped: bytes, nonce: bytes, commit: bytes | None = None) -> str:
    header = bytes([1]) + (s["commit"] if commit is None else commit)
    aad = header + s["id"].encode()
    return b64url(header + nonce + AESGCM(s["seal"]).encrypt(nonce, gzipped, aad))


def open_batch(s: dict, body: str) -> str:
    """The document, or 'newer' or 'will-not-open', as specs/sync.md says."""
    try:
        whole = unb64url(body)
    except Exception:
        return "will-not-open"
    if len(whole) == 0:
        return "will-not-open"
    # The version first: a later one need not be laid out as this one is.
    if whole[0] != 1:
        return "newer"
    if len(whole) < 1 + 16 + 12 + 16:
        return "will-not-open"
    header, nonce, sealed = whole[:17], whole[17:29], whole[29:]
    if header[1:] != s["commit"]:
        return "will-not-open"
    try:
        plain = AESGCM(s["seal"]).decrypt(nonce, sealed, header + s["id"].encode())
        return gzip.decompress(plain).decode()
    except Exception:
        return "will-not-open"


# ── The cases ───────────────────────────────────────────────────────────────

ROOTS = [
    bytes(range(32)),
    bytes(32),
    bytes([0xFF] * 32),
    hashlib.sha256(b"ruffel platform vector 4").digest(),
]


def key_cases() -> dict:
    shown = [{"key": r.hex(), "string": key_string(r)} for r in ROOTS]
    s = key_string(ROOTS[0])
    body = s[len(PREFIX) :]
    flipped = body[:-1] + ("0" if body[-1] != "0" else "1")
    reads = [
        {"input": s.lower(), "key": ROOTS[0].hex(), "why": "case is ignored"},
        {"input": s.replace("-", " "), "key": ROOTS[0].hex(), "why": "spaces for dashes"},
        {"input": body.replace("-", ""), "key": ROOTS[0].hex(), "why": "no prefix, no dashes"},
        {"input": "RUFFELI-" + body, "key": ROOTS[0].hex(), "why": "I typed for the prefix's 1"},
        {
            "input": PREFIX + body.replace("1", "l").replace("0", "o"),
            "key": ROOTS[0].hex(),
            "why": "l for 1 and o for 0",
        },
        {"input": PREFIX + flipped, "key": None, "why": "the check does not match"},
        {"input": s[:-1], "key": None, "why": "a character short"},
        {"input": s + "0", "key": None, "why": "a character over"},
        {"input": PREFIX + "U" + body[1:], "key": None, "why": "U is not Crockford base32"},
        {"input": "", "key": None, "why": "empty"},
    ]
    for case in reads:
        got = read_key(case["input"])
        assert (got.hex() if got else None) == case["key"], case
    return {
        "about": "specs/key.md § Its string form. Written by tools/vectors.py.",
        "shown": shown,
        "read": reads,
    }


def derive_cases() -> dict:
    cases = []
    for root in ROOTS[:2]:
        for name in ("log", "body"):
            s = stream(root, name)
            cases.append(
                {
                    "root": root.hex(),
                    "stream": name,
                    "secret": s["secret"].hex(),
                    "id": s["id"],
                    "read": s["read"],
                    "readHash": hashlib.sha256(s["read"].encode()).hexdigest(),
                    "write": s["write"],
                    "writeHash": hashlib.sha256(s["write"].encode()).hexdigest(),
                    "seal": s["seal"].hex(),
                    "commit": s["commit"].hex(),
                }
            )
    return {
        "about": "specs/key.md § What is derived. Written by tools/vectors.py.",
        "cases": cases,
    }


def envelope_cases() -> dict:
    root = ROOTS[0]
    log, other = stream(root, "log"), stream(root, "body")
    doc = json.dumps(
        {
            "format": 1,
            "entries": [
                {"type": "set", "id": "s-1", "v": 1, "data": {"kg": 100, "reps": 5}},
                {"type": "set", "id": "s-2", "v": 1},
            ],
        },
        separators=(",", ":"),
    )
    nonce = bytes(range(12))
    # Gzip's bytes differ between zlib builds, so the gzipped document is
    # taken from the file once it exists and the bodies never move.
    gzipped = gzip.compress(doc.encode(), mtime=0)
    path = OUT / "envelope.json"
    if path.exists():
        kept = json.loads(path.read_text())["sealed"]
        if kept["document"] == doc and open_batch(log, kept["body"]) == doc:
            sealed = unb64url(kept["body"])[29:]
            gzipped = AESGCM(log["seal"]).decrypt(
                nonce, sealed, bytes([1]) + log["commit"] + log["id"].encode()
            )
    good = seal(log, gzipped, nonce)
    raw = bytearray(unb64url(good))
    # Sealed by the right key under a commitment that is not its own, so the
    # seal opens and only the commitment check refuses it.
    wrong = bytes([log["commit"][0] ^ 1]) + log["commit"][1:]
    wrong_commit = seal(log, gzipped, nonce, commit=wrong)

    newer = bytearray(raw)
    newer[0] = 2
    bad_commit = bytearray(raw)
    bad_commit[1] ^= 1
    bad_tag = bytearray(raw)
    bad_tag[-1] ^= 1

    opens = [
        {"stream": "log", "body": good, "result": doc, "why": "opens in its own stream"},
        {"stream": "body", "body": good, "result": "will-not-open", "why": "another stream"},
        {"stream": "log", "body": b64url(bytes(newer)), "result": "newer", "why": "an unknown version byte"},
        {"stream": "log", "body": b64url(bytes(bad_commit)), "result": "will-not-open", "why": "the commitment is not this key's"},
        {"stream": "log", "body": wrong_commit, "result": "will-not-open", "why": "the commitment is not this key's, though the seal opens"},
        {"stream": "log", "body": b64url(bytes([2])), "result": "newer", "why": "an unknown version byte and nothing after it"},
        {"stream": "log", "body": good + "!!!!", "result": "will-not-open", "why": "characters outside base64url after a good batch"},
        {"stream": "log", "body": good + "=", "result": "will-not-open", "why": "padded"},
        {"stream": "log", "body": "", "result": "will-not-open", "why": "empty"},
        {"stream": "log", "body": b64url(bytes(bad_tag)), "result": "will-not-open", "why": "changed on the way"},
        {"stream": "log", "body": good[:20], "result": "will-not-open", "why": "too short"},
        {"stream": "log", "body": "not base64url!", "result": "will-not-open", "why": "not base64url"},
    ]
    streams = {"log": log, "body": other}
    for case in opens:
        assert open_batch(streams[case["stream"]], case["body"]) == case["result"], case
    # The wrong-commitment case is refused by the commitment alone.
    w = unb64url(wrong_commit)
    AESGCM(log["seal"]).decrypt(w[17:29], w[29:], w[:17] + log["id"].encode())
    return {
        "about": (
            "specs/sync.md § A batch. Written by tools/vectors.py. The sealed "
            "bytes depend on the gzip used, so a reader checks that each body "
            "opens to its result, and that its own sealing of `document` with "
            "`nonce` opens to `document`."
        ),
        "root": root.hex(),
        "sealed": {"stream": "log", "nonce": nonce.hex(), "document": doc, "body": good},
        "open": opens,
    }


def main() -> int:
    files = {
        "key-string.json": key_cases(),
        "derive.json": derive_cases(),
        "envelope.json": envelope_cases(),
    }
    check = "--check" in sys.argv
    stale = []
    for name, data in files.items():
        text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
        path = OUT / name
        if check:
            if not path.exists() or path.read_text() != text:
                stale.append(name)
        else:
            path.write_text(text)
    if stale:
        print("vectors differ from tools/vectors.py:", ", ".join(stale))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
