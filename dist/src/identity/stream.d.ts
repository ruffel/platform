/**
 * A stream, opened by an app's key: what is derived for it, and how a batch
 * is sealed and opened (specs/key.md § What is derived, specs/sync.md § A
 * batch).
 *
 * WebCrypto and the platform's gzip, with nothing imported, so it runs the
 * same in a browser, a Worker and Node. The labels are a closed list here:
 * a caller names a stream and nothing else.
 */
/** What opening a sealed batch came to. */
export type Opened = {
    kind: "opened";
    document: string;
}
/** Sealed in a form this build does not know: a newer app wrote it. */
 | {
    kind: "newer";
}
/** Not this stream's, or changed on the way, or no sealed batch at all. */
 | {
    kind: "will-not-open";
};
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
export declare function openStream(key: Uint8Array, name: string, random?: (length: number) => Uint8Array): Promise<Stream>;
