# platform

Public. The shared library, sync server and pipeline for the ruffel.dev apps.

- Changes land by pull request, merged by the owner. Nothing here is deployed by an
  agent.
- This repo is public. No token, key, account id or resource id is written
  here, and nothing from a private repo is copied in without the owner saying so.
- Nothing is built before an app uses it. An empty module stays empty until a
  consumer pulls it.
- `pnpm run ci` green before every push.
- The import rules in `.dependency-cruiser.cjs` are the design. A change that
  needs a new arrow changes the rule in the same pull request and says why.
- A fix carries a test that fails without it.
- A pull request that touches `.github/`, a migration or `server/cloudflare/`
  says so in its first line.
