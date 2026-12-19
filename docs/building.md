# Building

```sh
make            # the three builds, then the static site in dist/
make full       # the full build only, in out/full/
make compat     # the compat build only, in out/compat/
make latest     # the full build of the latest Rocq only, in out/latest/
make serve      # dist/ at http://localhost:8080/
```

A build takes a while, mostly because of the plugins, so a machine with many
cores helps (see `JOBS` below).

## Prerequisites

- Two opam switches, each with OCaml 5.4.1, `ocaml-emcc` (pinned from its
  repository, 45e4b43 or later, for vsrocq's recipe), vsrocq's dependencies
  (`.github/opam/tools`), Rocq and the Rocq libraries the site offers
  (`.github/opam/libraries`). `.github/opam/install.sh` installs them:
  - `rocq-web`, for full and compat: the newest Rocq that every library
    supports, each library at its newest version for it
    (`.github/opam/stable`);
  - `rocq-web-latest`, for latest: the newest Rocq, with the libraries that
    support it (`.github/opam/latest`).

  `.github/opam/resolve.sh` writes these versions from opam's repositories,
  and those of vsrocq's dependencies, the newest for vsrocq and the stable
  Rocq. `scripts/update.sh` runs it with the other updates
  ([deploying.md](deploying.md#continuous-deployment)).
  The build ships every package of its switch. [status.md](status.md) lists
  the current ones.
- c_of_ocaml 083e5706 or later, built separately as described in
  ocaml-emcc's README. It is looked up in `~/C_of_ocaml`, or set
  `C_OF_OCAML=...`. With an older one, Ltac loops overflow the stack and
  reductions cannot be interrupted.
- emscripten (emsdk) in `~/tools/emsdk`, or set `EMSDK=...`.
- node 24 or later, taken from nvm if present (`NODE_DIR=...`), and pnpm
  for the app.

The `Makefile` sets up this environment by itself. To get it in a shell, run
`eval "$(make -s env)"` (with `BUILD=latest` for the latest switch). Use
`SWITCH=...` for a switch with another name.

## The worker and the plugins

`make full`, `make compat` and `make latest` write their output in
`out/BUILD/`. latest is linked as full, from the switch `rocq-web-latest`.
The two switches share dune's `_build/default.wasm64`, so build latest and
the others one after the other, not at once. The
`Makefile` is commented step by step and doubles as an example of a large
OCaml program built with ocaml-emcc.

1. ocaml-emcc builds vsrocq's OCaml libraries for WebAssembly, into its
   sysroot, from the recipe `emcc-recipes/vsrocq-language-server/`. The
   recipe names its sources (a release of vsrocq, and memprof-limits, built
   with it since opam would rebuild Rocq to install it), and its `patches/`
   change what rocq-web needs (see each patch). This happens once, and
   again when the recipe changes. Build a single program after the recipe
   changes: the programs built at once would all patch its sources.
2. ocaml-emcc compiles three dune executables to C, then to WebAssembly.
   `rocq_web.js` is `rocq compile`, used by the tests under node.
   `lsp_worker.js` is vsrocq's server under node, and the program the
   plugins are linked against. `web/lsp_worker.js` is vsrocq's server for a
   Web Worker. Every build has threads (`--threads`), so every plugin is
   built for shared memory.
3. `ocaml-emcc plugin` compiles each plugin from its bytecode archive to a
   side module. This covers the plugins declared by the switch's
   libraries and the findlib packages they need
   that the worker does not link. Opam installs coq_makefile plugins as
   native code only, so their bytecode is first compiled from the package
   sources in `_build/byte-plugins/SWITCH/`.
4. `scripts/assets.mjs` puts in `web/` what the page serves, the worker and
   Rocq's files.

| build | browsers | memory |
|-------|----------|--------|
| `full` | Chrome and Edge 137+, Firefox 153+ (memory64 and JSPI) | 64-bit, up to 16 GB |
| `compat` | the others | the same code lowered to 32 bits, up to 4 GB |
| `latest` | as full | as full |

The page picks full or compat at startup, latest instead of full when the
header's version menu asks for the latest Rocq. `?build=full`, `?build=compat` or
`?build=latest` in the URL forces it. [design.md](design.md) explains the difference.

| variable | effect |
|----------|--------|
| `JOBS` | plugins compiled in parallel (half the cores by default, to save memory) |
| `STACK` | emscripten's C stack (64MB by default for compat) |
| `NO_TAIL_CALLS=1` | compat without wasm tail calls (a deep recursion then aborts the worker, see [status.md](status.md)) |
| `OCAML_EMCC_JOBS` | parallel compilation of the C by ocaml-emcc (environment variable) |

`make plugins BUILD=...` rebuilds only the plugins, for instance after
adding packages to the switch. `make -k` keeps going past a plugin that
fails.

## The app

```sh
cd app && pnpm install && pnpm dev     # http://localhost:5173/
```

The development server serves `out/BUILD/web` through the links
`app/public/rocq/BUILD`.

## The static site

`make dist` writes the built app and the files of the three builds to `dist/`,
each file with a brotli copy `FILE.br`. `make serve` serves it the way it
must be served, cross-origin isolated (Rocq's threads need it) and
compressed. Set `PORT=...` to change the port. [deploying.md](deploying.md)
covers putting it online.

## Tests

| command | what it checks |
|---------|----------------|
| `tests/compare.sh [full\|compat\|latest]` | each `tests/*.v` with native Rocq and with the worker under node, outputs compared |
| `tests/packages.sh [full\|compat\|latest]` | every package of the build's switch loads under node |
| `tests/lsp.mjs` | vsrocq's server over stdio (`LSP_MODE=1`: continuous checking) |
| `node tests/NAME.mjs [URL]` | the app in headless Chromium (`browser`, `goals`, `workspace`, `interrupt`...), at `http://localhost:5173/` by default |
| `node tests/service_worker.mjs [DIR]` | the site of `make dist` (`dist` by default) offline, a new version, a host without headers |
| `tests/remote.sh [-p PORT] HOST TEST.mjs` | one browser test run on another machine, reaching the local app through ssh |

Browser tests take playwright from `PLAYWRIGHT_DIR` (`~/tools/pw` by
default). Install it there with `npm i playwright`, then
`npx playwright install chromium`. `BROWSER=firefox` or `BROWSER=webkit`
changes the browser, `ROCQ_WEB_BUILD=compat` or `latest` makes the page pick
that build (`tests/packages.mjs` then requires that build's packages), and
`SCREENSHOT=FILE.png` saves a screenshot for the tests that take one.
`tests/libraries.mjs` and `tests/library_links.mjs` need the network to fetch
a library from GitHub.
