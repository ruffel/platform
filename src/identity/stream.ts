/**
 * A stream, opened by an app's key: what is derived for it, and how a batch
 * is sealed and opened (specs/key.md § What is derived, specs/sync.md § A
 * batch).
 *
 * WebCrypto and the platform's gzip, with nothing imported, so it runs the
 * same in a browser, a Worker and Node. The labels are a closed list here:
 * a caller names a stream and nothing else.
 */

import { DOCUMENT_BYTES } from "../contracts/index.js";
import {
  type Bytes,
  base64url,
  fromBase64url,
  gunzip,
  gzip,
  randomBytes,
  utf8,
} from "./bytes.js";

/** The scheme's name and number, so a later one can stand beside it. */
const LABEL = "ruffel/1";
/** What a sealed batch begins with, which says how the rest is laid out. */
const VERSION = 1;
const COMMIT = 16;
/** AES-GCM's nonce, in bytes. */
const NONCE = 12;
/** AES-GCM's tag, in bytes: the least a seal holds. */
const TAG = 16;
const HEADER = 1 + COMMIT;

/** What opening a sealed batch came to. */
export type Opened =
  | { kind: "opened"; document: string }
  /** Sealed in a form this build does not know: a newer app wrote it. */
  | { kind: "newer" }
  /** Not this stream's, or changed on the way, or no sealed batch at all. */
  | { kind: "will-not-open" };

/** A stream, opened: what is sent of it, and what it seals and opens. */
export interface Stream {
  /** The stream's address on the server. */
  readonly id: string;
  /** Shows a request may read the stream. */
  readonly read: string;
  /** Shows a request may add to the stream, or remove it. */
  readonly write: string;
  /** Seal a batch's document, as the text the server keeps. */
  seal(document: string): Promise<string>;
  /** Open what `seal` made, in this stream and no other. */
  open(body: string): Promise<Opened>;
}

async function derive(secret: Uint8Array, label: string, bits: number): Promise<Bytes> {
  const material = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(secret),
    "HKDF",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(0),
        info: utf8(`${LABEL}/${label}`),
      },
      material,
      bits,
    ),
  );
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, at) => byte === b[at]);

/**
 * Open a stream of an app's key.
 *
 * The sealing key is held as a `CryptoKey` that cannot be exported, so what
 * leaves this function can seal and open and cannot say what it seals with.
 *
 * @param name the stream's, fixed in the app's code: 1 to 32 of a-z, 0-9 and -.
 * @param random the nonce's source: a new one a batch, which is what keeps
 * two batches under one key from ever sharing a nonce.
 */
export async function openStream(
  key: Uint8Array,
  name: string,
  random: (length: number) => Uint8Array = randomBytes,
): Promise<Stream> {
  if (key.length !== 32) throw new RangeError("a key is 32 bytes");
  if (!/^[a-z0-9-]{1,32}$/.test(name)) {
    throw new RangeError("a stream's name is 1 to 32 of a-z, 0-9 and -");
  }
  // The stream's secret opens this stream for reading and nothing more. The
  // write token comes from the key itself, so nothing derived from the
  // secret can add to the stream.
  const [secret, write] = await Promise.all([
    derive(key, `stream/${name}`, 256),
    derive(key, `write/${name}`, 256),
  ]);
  const [idBytes, read, sealing, commit] = await Promise.all([
    derive(secret, "id", 128),
    derive(secret, "read", 256),
    derive(secret, "seal", 256),
    derive(secret, "commit", 128),
  ]);
  const id = base64url(idBytes);
  const aes = await crypto.subtle.importKey("raw", sealing, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const header = new Uint8Array(HEADER);
  header[0] = VERSION;
  header.set(commit, 1);
  // Authenticated beside every batch: its own header, then the stream's id.
  // So a batch opens in the stream it was sealed for, and its header cannot
  // be changed on the way.
  const beside = (head: Uint8Array): Bytes => new Uint8Array([...head, ...utf8(id)]);

  return {
    id,
    read: base64url(read),
    write: base64url(write),

    async seal(document) {
      const nonce = new Uint8Array(random(NONCE));
      const sealed = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv: nonce, additionalData: beside(header) },
          aes,
          await gzip(utf8(document)),
        ),
      );
      const whole = new Uint8Array(HEADER + NONCE + sealed.length);
      whole.set(header, 0);
      whole.set(nonce, HEADER);
      whole.set(sealed, HEADER + NONCE);
      return base64url(whole);
    },

    async open(body) {
      const whole = fromBase64url(body);
      if (!whole || whole.length === 0) return { kind: "will-not-open" };
      // The version first: a later one need not be laid out as this one is.
      if (whole[0] !== VERSION) return { kind: "newer" };
      if (whole.length < HEADER + NONCE + TAG) return { kind: "will-not-open" };
      // The commitment by itself, before the seal: AES-GCM alone does not
      // say which key sealed a batch.
      if (!same(whole.subarray(1, HEADER), commit)) return { kind: "will-not-open" };
      try {
        const opened = await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: whole.subarray(HEADER, HEADER + NONCE),
            additionalData: beside(whole.subarray(0, HEADER)),
          },
          aes,
          whole.subarray(HEADER + NONCE),
        );
        // Held to a document's size as it is unzipped: see DOCUMENT_BYTES.
        const unzipped = await gunzip(new Uint8Array(opened), DOCUMENT_BYTES);
        if (!unzipped) return { kind: "will-not-open" };
        const document = new TextDecoder("utf-8", { fatal: true }).decode(unzipped);
        return { kind: "opened", document };
      } catch {
        return { kind: "will-not-open" };
      }
    },
  };
}
