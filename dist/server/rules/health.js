/**
 * The sync server's rules, pure over the interfaces in `src/contracts`.
 * Nothing here imports Cloudflare, so the rules run in Node as they run
 * deployed.
 */
/** What the server says of itself. */
export function health() {
    return { ok: true, service: "sync" };
}
//# sourceMappingURL=health.js.map