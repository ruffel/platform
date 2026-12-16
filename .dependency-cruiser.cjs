/**
 * Which part may import which. Every import points toward `contracts`,
 * and the server never reaches a key.
 */
const area = (name) => `^src/${name}/`;
const tests = "\\.test\\.ts$";

/** `from` may import nothing under src/ or server/ but the areas listed. */
const only = (name, from, allowed) => ({
  name,
  severity: "error",
  from: { path: from, pathNot: tests },
  to: { path: "^(src|server)/", pathNot: [from, ...allowed] },
});

module.exports = {
  forbidden: [
    only("contracts-imports-nothing", area("contracts"), []),
    only("identity-imports-contracts-only", area("identity"), [area("contracts")]),
    only("sync-imports-contracts-and-identity", area("sync"), [
      area("contracts"),
      area("identity"),
    ]),
    only("storage-imports-contracts-only", area("storage"), [area("contracts")]),
    only("testing-imports-contracts-and-sync", area("testing"), [
      area("contracts"),
      area("sync"),
    ]),
    {
      name: "server-imports-contracts-only",
      comment:
        "The server holds nothing that opens data, so it cannot import a key. Its tests may: they reach it as a device does, through the library's own client and the contract every vault is held to.",
      severity: "error",
      from: { path: "^server/", pathNot: tests },
      to: { path: "^src/", pathNot: area("contracts") },
    },
    {
      name: "rules-stay-pure",
      comment: "The server's rules run anywhere; only the adapter knows Cloudflare.",
      severity: "error",
      from: { path: "^server/rules/" },
      to: { path: "^server/cloudflare/" },
    },
    {
      name: "cloudflare-stays-in-the-adapter",
      comment:
        "Cloudflare's own modules are imported from server/cloudflare/ and nowhere else.",
      severity: "error",
      from: { pathNot: "^server/cloudflare/" },
      to: { path: "^(cloudflare:|@cloudflare/|wrangler$|miniflare$)" },
    },
    {
      name: "library-never-imports-server",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^server/" },
    },
    {
      name: "no-cycles",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
  },
};
