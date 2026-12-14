# platform

The shared code behind the ruffel.dev apps: a sync library, the sync server it
talks to, and the pipeline that ships them. Apps keep their data on the
device, sync it between devices, and the server stores only what it cannot
read.

It is built for these apps and makes no compatibility promise to anyone else.

## What is here

| Path                 | What                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| `src/contracts`      | The words on the wire, the limits, and the interfaces effects come in through |
| `src/identity`       | The key and every use of one                                                  |
| `src/sync`           | The sync engine, pure                                                         |
| `src/storage`        | The IndexedDB adapter                                                         |
| `src/testing`        | In-memory fakes, contract suites, the device simulator                        |
| `server/rules`       | The sync server's rules, pure                                                 |
| `server/cloudflare`  | The Worker and its adapters: the only Cloudflare imports                      |
| `specs/`, `vectors/` | The specs and the frozen test vectors                                         |

Most of it is empty. Nothing is built before an app uses it, and knurl is the
first.

## Working on it

```sh
pnpm install
pnpm run ci        # typecheck, lint, boundaries, tests, build
```

`pnpm run boundaries` holds the import rules in `.dependency-cruiser.cjs`:
every import points toward `contracts`, and the server never imports a key.

TypeScript stays below 7.1 until dependency-cruiser can read it; the
boundaries check fails loudly if the cruise sees nothing.

## How apps use it

An app pins a tagged release as a git dependency and imports an entry point:

```jsonc
// package.json
"dependencies": { "@ruffel/platform": "github:ruffel/platform#v0.1.0" }
```

```ts
import { SPEAKS } from "@ruffel/platform/contracts";
```

No release exists yet.
