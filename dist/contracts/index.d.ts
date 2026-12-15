/**
 * What the library and the sync server both read: the words on the wire,
 * the limits, and the interfaces every effect comes in through.
 *
 * It imports nothing, so the wire format can be read and tested on its own,
 * and it is the only part of the library the server may import.
 */
/**
 * The header every answer of the sync server carries, and nothing else's
 * does. A static host answers an unknown path with the app's own page and a
 * 200, so a status is the server's only with this beside it.
 */
export declare const SPEAKS = "X-Ruffel-Sync";
/** Where the server says it is up. */
export declare const HEALTH_ROUTE = "/sync/health";
/** What the server answers at {@link HEALTH_ROUTE}. */
export interface Health {
    readonly ok: true;
    readonly service: "sync";
}
