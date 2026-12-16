# platform

The shared code behind the ruffel.dev apps: a sync library, the sync server
each app runs over its own database, and the pipeline that ships them. Apps
keep their data on the device, sync it between devices, and the server
stores only what it cannot read.

It is built for these apps and makes no compatibility promise to anyone else.

## What is here

| Path                 | What                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| `src/contracts`      | The words on the wire, the limits, and the interfaces effects come in through |
| `src/identity`       | The key and every use of one                                                  |
| `src/sync`           | The sync engine, pure                                                         |
| `src/storage`        | The IndexedDB adapter                                                         |
| `src/testing`        | In-memory fakes for an app's tests, and the contract suites                   |
| `server/rules`       | The sync server's rules, pure                                                 |
| `server/cloudflare`  | The D1 adapter, its migrations and what an app's Worker mounts                |
| `specs/`, `vectors/` | The specs and the frozen test vectors                                         |

It holds what knurl's first slice uses. Nothing is built before an app uses
it, and knurl is the first.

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
"dependencies": { "@ruffel/platform": "github:ruffel/platform#v0.2.0" }
```

In the browser, the app keeps its entries in the store and hands the sync
engine everything it needs:

```ts
import { indexedDbStore } from "@ruffel/platform/storage";
import { createSync, fetchVault, webLock } from "@ruffel/platform/sync";

const store = indexedDbStore("knurl", indexedDB);
const sync = createSync({
  store,
  vault: fetchVault(fetch),
  stream: "body",
  types: { bodyweight: 1 },
  now: Date.now,
  after: (ms, work) => {
    const timer = setTimeout(work, ms);
    return () => clearTimeout(timer);
  },
  lock: webLock(navigator.locks, "knurl-sync"),
});
```

The app's own Worker answers `/sync/*` over the app's own D1 database, with
two rate limit bindings (120 requests and 5 new streams a minute an address):

```ts
import { answerSync } from "@ruffel/platform/server";

const answered = await answerSync(request, {
  db: env.SYNC_DB,
  requests: env.SYNC_REQUESTS,
  makes: env.SYNC_MAKES,
});
if (answered) return answered;
```

The database's tables are in `server/cloudflare/migrations`, which ships with
a release. The app's Wrangler config points its database's `migrations_dir`
at `node_modules/@ruffel/platform/server/cloudflare/migrations`, and
`wrangler d1 migrations apply` does the rest.

## Releasing

The owner runs the `release` workflow from `main` with a version. It runs the
checks, then tags `v<version>` on a commit that carries the built files, so
an app that pins the tag builds nothing of ours. `tools/release.sh` is the
whole of it and pushes nothing by itself.

## The pipeline templates

Three workflows here are templates that an app calls from a few lines of its
own. None names an app or a Worker.

| Workflow             | What it does                                                                            |
| -------------------- | --------------------------------------------------------------------------------------- |
| `check.yml`          | Installs and runs the caller's `pnpm run ci`                                            |
| `deploy-worker.yml`  | Builds a Worker once, deploys it to staging, then promotes the same build to production |
| `preview-worker.yml` | Uploads a pull request as a preview of the staging Worker and comments its address      |

The Worker's names live in the app's Wrangler config, under `env.staging` and
`env.production`. The Cloudflare token and account id live in the app's
GitHub environments of the same names. Each workflow's header shows the
lines an app writes to call it.

`deploy-worker.yml` does not apply database migrations yet.

A preview takes none of staging's traffic and answers at its own address,
`pr-<number>`, that stays the same across pushes. It runs on staging's
bindings, so it uses the staging database, and it applies no migration. The
pull request only builds it; a workflow from main uploads it with main's
Wrangler config, so the Cloudflare token never runs beside the pull request's
code. A preview stays up after its pull request closes. Forks and Dependabot
get no preview.
