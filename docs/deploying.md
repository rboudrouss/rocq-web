# Deploying

The site is static. `make dist` writes it to `dist/` once the builds are
made ([building.md](building.md)). Any host works if it does the following.

- **Cross-origin isolation.** Send `Cross-Origin-Opener-Policy: same-origin`
  and `Cross-Origin-Embedder-Policy: require-corp`. Rocq runs in threads
  that share memory, which only a cross-origin isolated page has. Also send `Cross-Origin-Resource-Policy:
  cross-origin`, without which a cross-origin isolated page cannot embed the
  site. `dist/_headers` sets them on Netlify and Cloudflare Pages. On hosts
  without custom headers (GitHub Pages), the service worker (`sw.js`) adds
  them, and the page reloads once to get them. It does nothing in an iframe,
  which only the page around it can isolate.
- **Brotli.** Serve `FILE.br` with `Content-Encoding: br` when it exists, or
  compress on the fly. The full build's libraries are 861 MB, 305 MB
  compressed, fetched file by file when a document needs them.
- **HTTP/2 and caching** (recommended). The worker fetches 16 files at a
  time, and Rocq's files are fetched with their version (`?v=`), so the
  browser can keep them for good instead of revalidating each one on every
  visit. `dist/_headers` sets `Cache-Control: immutable`.

`make serve` (`scripts/serve.mjs`, `PORT=...`) does all of this except
HTTP/2.

The service worker (`app/sw.js`) keeps the page, its scripts and the small
files of each build (`rocq/worker.js`, `lsp_worker.js`, `files.json`,
`packages.json`) from the first visit, and `lsp_worker.wasm` and
`search.tsv` once fetched when the site serves them. The page then works
offline. Rocq's libraries, fetched with their version, stay in the
browser's cache. `scripts/sw.mjs` writes `DIR/sw.js` with the list of these
files and a hash of each, so that a deployment changes `sw.js` when it
changes one of them. `make dist` runs it, and `make cloudflare` again for
its copy. A new version waits in the cache until the user clicks New version
in the header, which reloads the page with it. An open page looks for one at
each load and every hour. `sw.js` must not be cached by the server for
long, as the browser looks for a new version through it.

## Cloudflare Pages

```sh
make deploy
```

Cloudflare Pages serves no file over 25 MiB, so the `lsp_worker.wasm` of each
build is served from an R2 bucket (`rocqweb`) and the rest of the site by the
Pages project `rocqweb`. The site is [rocq.rboud.com](https://rocq.rboud.com/)
and the big files are at `rocq-wasm.rboud.com`.

### Setup, once

1. Connect the bucket to a custom domain, the one of `ASSETS_URL` below (the
   `r2.dev` URL is rate-limited and meant for development). Give it a CORS
   policy allowing the site's origin in Settings > CORS Policy.
   ```json
   [{ "AllowedOrigins": ["https://SITE_DOMAIN"], "AllowedMethods": ["GET", "HEAD"] }]
   ```
2. Run `npx wrangler login`, or set `CLOUDFLARE_API_TOKEN`.

### Each deployment

Once `out/full/web`, `out/compat/web` and `out/latest/web` are built, `make deploy` runs these
steps.

```sh
make dist          # dist/
make cloudflare    # dist-cloudflare/ and dist-r2/
make r2            # dist-r2/ into the bucket
make pages         # dist-cloudflare/ on Pages
```

`ASSETS_URL` defaults to `https://rocq-wasm.rboud.com`, `BUCKET` and
`PROJECT` to `rocqweb`.

`make cloudflare` (`scripts/cloudflare.mjs`) writes the site without the big
files to `dist-cloudflare/`, and without the `.br` since Cloudflare
compresses by itself. It compresses only some content types, not
`application/octet-stream`, so `dist/_headers` gives `boot.bin` the type
`application/wasm`. The big files go to `dist-r2/HASH/`. They must match
the page's `lsp_worker.js`, so their directory is named after their hash. An
upload then never replaces a file a deployed page uses, and the files can be
cached for good. `dist-cloudflare/rocq/worker.js` holds their URLs.

`make r2` can be skipped when only the app changed, as `dist-r2/` then has
the same `HASH` as the last upload. Directories of old builds stay in the
bucket until deleted by hand.

`make pages` deploys with `--branch main`. If `main` is the project's
production branch (Settings > Builds & deployments), this is a production
deployment whatever branch is checked out. Any other branch name gives a
preview deployment.

## Continuous deployment

`.github/workflows/deploy.yml` builds and deploys the site on GitHub's
runners, for each push to `main` and every Monday when something moved.
Running the workflow by hand makes a full build.

On Mondays, `scripts/update.sh` moves every pinned version to the newest
release of the same major version: vsrocq (its latest 2.x release, through
`scripts/update-vsrocq.sh`) and memprof-limits in vsrocq's recipe, Rocq,
the libraries and vsrocq's OCaml dependencies (`.github/opam/resolve.sh`),
emsdk (`.github/actions/setup`), wrangler (`.github/wrangler-version`) and
the app's dependencies within their ranges. New commits of ocaml-emcc or
c_of_ocaml since the last full build count too. When nothing moved, the run
stops there. Otherwise the jobs apply what moved, and the workflow commits
it to `main` once the site is deployed. A version that breaks the build
fails the run and is not committed, and the next Mondays fail the same way
until it is fixed by hand. Major versions (emsdk, node, pnpm, vsrocq 3) and
OCaml's are moved by hand. Dependabot (`.github/dependabot.yml`) proposes
the new versions of the GitHub Actions as pull requests, since the
workflow's token cannot change the workflow.

The opam switches (`.github/opam/`, stable and latest) are installed once
and kept in GitHub's cache, again when their files change. Its install takes hours, so a run
stopped by the 6 hour limit saves what it installed and the next run goes on
from there. ocaml-emcc's libraries for wasm64 are cached the same way, by
the switch's files, emsdk's version, the commits of ocaml-emcc and
c_of_ocaml and the recipes, for each switch. They are built from scratch
when the switch or emsdk changes, since ocaml-emcc does not rebuild a recipe
whose dependencies moved.
`full`, `compat` and `latest` are then built in parallel, and kept 90 days
as artifacts.

A change since the last full build of only the app, the docs, the tests,
the workflow, wrangler's version, `LICENSE` or the site's scripts
(`dist.mjs`, `cloudflare.mjs`, `serve.mjs`) runs only
`make dist cloudflare pages`, with that build's artifacts. Any other change rebuilds everything, the plugins
too, since they are linked against the programs.

The workflow needs the repository secrets `CLOUDFLARE_API_TOKEN` (with R2
and Pages edit permissions) and `CLOUDFLARE_ACCOUNT_ID`.
