/**
 * An app's key and its string (specs/key.md § The key, § Its string form).
 *
 * The key is 256 random bits. Its string is `RUFFEL1-` and 54 characters of
 * Crockford base32 in nine groups of six, carrying the key and then a check
 * of 14 bits, the first 14 of the key's SHA-256, so a typing mistake is
 * caught before anything is sent.
 */
import { randomBytes, sha256 } from "./bytes.js";
/** Crockford's base32: no I, L, O or U, so nothing read aloud is two things. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const PREFIX = "RUFFEL1-";
/** The characters after the prefix: 270 bits, the key's 256 and the check's 14. */
const CHARS = 54;
const CHECK_BITS = 14n;
/** A new key, from the platform's random source where none is handed in. */
export function newKey(random = randomBytes) {
    return random(32);
}
async function check(key) {
    const digest = await sha256(key);
    return BigInt((((digest[0] ?? 0) << 8) | (digest[1] ?? 0)) >> 2);
}
/** A key as it is shown to its person. */
export async function keyString(key) {
    if (key.length !== 32)
        throw new RangeError("a key is 32 bytes");
    let value = 0n;
    for (const byte of key)
        value = (value << 8n) | BigInt(byte);
    value = (value << CHECK_BITS) | (await check(key));
    let chars = "";
    for (let at = CHARS - 1; at >= 0; at -= 1) {
        chars += CROCKFORD[Number((value >> BigInt(5 * at)) & 31n)];
    }
    return PREFIX + (chars.match(/.{6}/g) ?? []).join("-");
}
/**
 * A key read back from its string, or nothing where the string is not a
 * key. Lenient about what a person does to one: case, spaces and dashes are
 * ignored, I and L are taken for 1 and O for 0, and the prefix may be left
 * off. Strict about the rest: a character outside the alphabet, a wrong
 * length, or a check that does not match is not a key, and is never rounded
 * to the nearest one.
 */
export async function readKey(text) {
    const chars = text
        .toUpperCase()
        .replace(/[\s-]+/g, "")
        // The prefix's own 1 is typed as I or L as readily as any other.
        .replace(/^RUFFEL[1IL]/, "")
        .replace(/[IL]/g, "1")
        .replace(/O/g, "0");
    if (chars.length !== CHARS)
        return null;
    let value = 0n;
    for (const char of chars) {
        const index = CROCKFORD.indexOf(char);
        if (index === -1)
            return null;
        value = (value << 5n) | BigInt(index);
    }
    const key = new Uint8Array(32);
    let rest = value >> CHECK_BITS;
    for (let at = 31; at >= 0; at -= 1) {
        key[at] = Number(rest & 0xffn);
        rest >>= 8n;
    }
    const said = value & ((1n << CHECK_BITS) - 1n);
    return said === (await check(key)) ? key : null;
}
//# sourceMappingURL=key.js.map