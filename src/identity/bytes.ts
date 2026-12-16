/** Bytes and text, by the platform's own means, with nothing imported. */

/** WebCrypto wants views over an `ArrayBuffer`, never a shared one. */
export type Bytes = Uint8Array<ArrayBuffer>;

export const utf8 = (text: string): Bytes =>
  new Uint8Array(new TextEncoder().encode(text));

/** Bytes from the platform's random source. */
export function randomBytes(length: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export async function sha256(bytes: Uint8Array): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
}

/** The platform's gzip: in browsers, Workers and Node alike. */
export async function gzip(bytes: Bytes): Promise<Bytes> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Unzipped, or nothing once it runs past `most` bytes. It is read a piece
 * at a time and no further than that, so a few kilobytes that inflate to
 * gigabytes are never held.
 */
export async function gunzip(bytes: Bytes, most: number): Promise<Bytes | null> {
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > most) {
      await reader.cancel().catch(() => {});
      return null;
    }
    pieces.push(value);
  }
  const whole = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return whole;
}

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  // In pieces: a megabyte spread onto one argument list is past what a call takes.
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Bytes from base64url without padding, or nothing where the text is not
 * that. Strict, because `atob` is not: a character outside the alphabet, or
 * padding, is refused and never skipped.
 */
export function fromBase64url(text: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) out[at] = binary.charCodeAt(at);
  return out;
}
