/**
 * An app's key and its string (specs/key.md § The key, § Its string form).
 *
 * The key is 256 random bits. Its string is `RUFFEL1-` and 54 characters of
 * Crockford base32 in nine groups of six, carrying the key and then a check
 * of 14 bits, the first 14 of the key's SHA-256, so a typing mistake is
 * caught before anything is sent.
 */
/** A new key, from the platform's random source where none is handed in. */
export declare function newKey(random?: (length: number) => Uint8Array): Uint8Array;
/** A key as it is shown to its person. */
export declare function keyString(key: Uint8Array): Promise<string>;
/**
 * A key read back from its string, or nothing where the string is not a
 * key. Lenient about what a person does to one: case, spaces and dashes are
 * ignored, I and L are taken for 1 and O for 0, and the prefix may be left
 * off. Strict about the rest: a character outside the alphabet, a wrong
 * length, or a check that does not match is not a key, and is never rounded
 * to the nearest one.
 */
export declare function readKey(text: string): Promise<Uint8Array | null>;
