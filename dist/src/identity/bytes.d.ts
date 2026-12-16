/** Bytes and text, by the platform's own means, with nothing imported. */
/** WebCrypto wants views over an `ArrayBuffer`, never a shared one. */
export type Bytes = Uint8Array<ArrayBuffer>;
export declare const utf8: (text: string) => Bytes;
/** Bytes from the platform's random source. */
export declare function randomBytes(length: number): Uint8Array;
export declare function sha256(bytes: Uint8Array): Promise<Bytes>;
/** The platform's gzip: in browsers, Workers and Node alike. */
export declare function gzip(bytes: Bytes): Promise<Bytes>;
/**
 * Unzipped, or nothing once it runs past `most` bytes. It is read a piece
 * at a time and no further than that, so a few kilobytes that inflate to
 * gigabytes are never held.
 */
export declare function gunzip(bytes: Bytes, most: number): Promise<Bytes | null>;
export declare function base64url(bytes: Uint8Array): string;
/**
 * Bytes from base64url without padding, or nothing where the text is not
 * that. Strict, because `atob` is not: a character outside the alphabet, or
 * padding, is refused and never skipped.
 */
export declare function fromBase64url(text: string): Bytes | null;
