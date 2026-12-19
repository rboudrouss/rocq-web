# Design

Rocq and vsrocq's language server are compiled to WebAssembly by
[ocaml-emcc](https://github.com/rboudrouss/ocaml-emcc) in compiled mode
(c_of_ocaml, then emcc). They run in a Web Worker and fetch plugins and
libraries when a document needs them.

## Two builds

| | full | compat |
|-|------|--------|
| target | wasm64 (63-bit OCaml integers) | the same code, its memory lowered to 32 bits |
| deep recursion | `--jspi` | `--cps-stack` |
| plugins | wasm side modules, fetched on `Declare ML Module` (`--dynlink`) | the same, lowered and with `--cps-stack` |
| browsers | Chrome and Edge 137+, Firefox 153+ | all with wasm tail calls |
| memory | up to 16 GB | up to 4 GB |
| `.vo` files | those of the switch | the same |

At startup the page checks that `WebAssembly.validate` accepts a module with
a 64-bit memory and that `WebAssembly.Suspending` (JSPI) exists. If either is
missing it uses compat. `?build=compat` or `?build=full` in the URL forces
one.

### Two Rocqs

full and compat have the stable Rocq: the newest Rocq that every library of
`.github/opam/libraries` supports, each library at its newest version for
it. A third build, latest, has the newest Rocq and the libraries that
support it, at their newest versions. It is built as full only, so a
browser without JSPI or memory64 has the stable Rocq. The version menu of
the header switches between the two (`rocq-web:rocq` in local storage), and
`?build=latest` forces latest. `.github/opam/resolve.sh` picks the versions
of both.

### Why compat is 64-bit code

A wasm32 Rocq, with 31-bit OCaml integers, would need its own `.vo` files.
Rocq picks its primitive integers by word size (`uint63_31.ml` is a boxed
`Int64`, `uint63_63.ml` an immediate), so marshalled terms differ, and a
32-bit OCaml cannot read the 63-bit integers of a 64-bit `.vo`.

Compat is therefore the code of full, compiled for wasm64 and sharing its
objects, but linked with emscripten's `MEMORY64=2`. Binaryen's
`--memory64-lowering` turns 64-bit addresses into addresses in a 32-bit
memory, and the code keeps computing with 64-bit pointers and integers. The
result runs in engines without memory64 and reads the same `.vo`. Plugins
are the same side modules, lowered the same way
(`EMCC_CFLAGS=-sMEMORY64=2` for `ocaml-emcc plugin`).

Without JSPI, deep recursions continue in CPS on the heap (`--cps-stack`,
which works with `--dynlink` since ocaml-emcc 09ee06a). They still grow
emscripten's C stack through over-applications and C functions, so that
stack is the limit. It is 64 MB and checked with
`-sSTACK_OVERFLOW_CHECK=2`, so an overflow aborts the worker instead of
overwriting the static data below the stack. The check has no measurable
cost.

Compat keeps wasm tail calls and needs an engine that has them (Safari 18.2,
Firefox 121, Chrome 112 and later). `make compat NO_TAIL_CALLS=1` turns them
into ordinary calls, but then a deep recursion aborts the worker inside
c_of_ocaml (see [status.md](status.md)).

### Threads and messages

vsrocq's server runs its loop in one thread and checks in another, so that
it can answer and interrupt while Rocq checks. Every build has threads
(ocaml-emcc's `--threads`, emscripten's pthreads). Rocq checks in the
program's main thread and the loop runs in a new one (patch 0009): the
segmented stack of `--jspi` and the CPS stack of `--cps-stack` do not reach
the code a new thread starts with, a callback from C, so a deep recursion
there overflows the engine's stack. The main thread runs in a thread of its
own too (`-sPROXY_TO_PTHREAD`), so the worker's JavaScript thread stays free
for the page's messages, with or without JSPI. `web/rocq-web-io.js` queues them as the server's standard
input. The server waits for them with `Unix.select`, which ocaml-emcc's
threads make emscripten's `poll`: called from a thread, it is proxied to the
worker's thread and waits there until a message comes. The page's file
operations (`web/rocq-web-fs.js`) are done by the worker's thread too,
between the file system calls of Rocq's threads, which are proxied to it.

Threads share memory, which browsers only give to a cross-origin isolated
page. Elsewhere, such as an iframe in a page without these headers, Rocq
does not start and the app says why.

## Plugins

The plugins loaded by Corelib's prelude (ltac, number_string_notation,
tauto, cc, firstorder) are linked into the
worker, which starts faster than loading them. All others are side modules.

Rocq resolves `Declare ML Module "pkg"` with findlib and `Dynlink`. The
worker installs its own loader with `Mltop.set_top`, without patching Rocq.
Package `pkg` maps to the side module `plugins/pkg.wasm`, which
`ocaml-emcc plugin` builds from the package's `.cma` against this exact
build of the program, interfaces checked. The plugins are thus versioned
with the program. A plugin may use the libraries of plugins loaded before
it (elpi, then rocq-elpi).

Opam installs plugins built by coq_makefile as native code only, since
coq_makefile builds a `.cma` only with `make byte`. The `Makefile` compiles
their bytecode from the package sources in `_build/byte-plugins/`.

## Packages

For each build, an opam package such as rocq-mathcomp-ssreflect is made of
`.vo` and `.glob` files, `.v` sources for go to definition, plugins, and an
entry in a JSON manifest with its logical paths and dependencies. The `.vo`
built by the native 64-bit Rocq load as they are in the full build.

In the worker, these files are lazy entries of emscripten's file system,
fetched on first read and then kept. The files Rocq reads at startup (the
prelude's `.vo`, findlib's META files) come in a single request instead,
`boot.bin`, fetched while the worker's WebAssembly compiles. Their list is
`web/boot-files.txt`, recorded by `tests/startup.mjs --record`.

A `Require` reads a `.vo`, then the libraries it requires, then theirs. For a
large library this is hundreds of files (406 for MetaRocq's
`Common.EnvironmentReflect`), and one synchronous request per file would
cost a round trip each. So the manifest records what each file needs
(`scripts/assets.mjs`). For a `.vo`, that is the libraries of its summary
(`scripts/vo-deps.ml`) and the plugins it declares. For a plugin, it is what
findlib loads before it.

The first read of a file starts downloading everything it needs that is not
there yet, 16 files at a time. A worker of `web/rocq-web-fs.js` writes them
into shared memory, and each read waits for its file with `Atomics.wait`.
A file outside the manifest, or whose download failed, falls back to a
synchronous request. Files are fetched with their version (`?v=`) and the
browser caches them for good.

The app's package browser lists the opam packages that contain Rocq
libraries (`packages.json`, from the switch's metadata) with their modules.

## The user's files

The app keeps the files in the browser's local storage, organised in folders.
The page also writes them into the worker's file system
(`web/rocq-web-fs.js`, with messages handled between two of Rocq's steps),
so `Load` reads them. Files Rocq writes there, like `Extraction` output, are
listed, shown and downloadable. `/workspace` is the worker's current
directory.

`Redirect` writes what Rocq prints during its command to a file. Rocq swaps
its formatters for the command, which only coqc's console prints to, so
vsrocq's feeders write Rocq's messages there while they are swapped
(patch 0006). Its warnings stay in the diagnostics too, and its errors only
go there, as coqc prints them after the command. The worker gives Rocq
`-output-directory /workspace`, as coqc's default, without its warning.

### Workspaces

A workspace is a folder checked as a Rocq project of its own. Workspaces are
not chosen by the user but found from the files: a folder with a project
file (`_RocqProject` or `_CoqProject`) is one, unless a folder above it
is, and so is each folder at the root that holds none and that the root's
project file, if any, does not bind (`-R . MyLib` binds them all, as in a
project of Rocq's own layout). Workspaces do not nest. A folder at the root without a project file has its files as the
modules `NAME.*`, where `NAME` is the folder's name, through a generated
project file (`-R . NAME`), which the user can write instead (menu "Write
its _RocqProject"). The other files, at the root or in a folder at the root
that holds a project deeper, are the modules `Workspace.DIR.NAME`, unless a
`_RocqProject` at the root says otherwise. In Mopsa, workspaces told the
analyser which files to analyse together; Rocq finds that by itself through
`Require`, so only the load path is left to set, and it follows from the
folders.

Each workspace sees the others, and files at the root see all of them. Their
modules are required by qualified name (`From Lib Require Base`,
`Require Lib.Base`). The generated project files add a `-Q` for each
directory of the other workspaces' load paths, relative to the folder
(`-Q ../Lib Lib`). The root's project file adds them with `-R` instead,
before its `-R . Workspace`, which covers the workspaces' folders too: Rocq
binds a folder to the first name given, and the warning for a folder bound
twice is off. A project file written by the user decides for itself what it
sees. "Write its _RocqProject" starts from the generated one, so these lines
are there. The root's files are in no workspace's load path.

The generated project files are written into the worker, in the
workspaces' folders under `/workspace`. vsrocq reads a document's project
file when it opens it, from the document's folder up. When a project file
changes or a workspace is added or removed, the document is closed and
opened again, without restarting Rocq, and
`workspace/didChangeWatchedFiles` makes vsrocq drop the closed documents it
keeps (patch 0008), so that they read theirs again.

### Libraries added by the user

A library of Rocq files is added in a folder at the root, a workspace, from the Packages panel ("Add
a library", `app/src/hooks/useLibraries.ts` and `app/src/lib/library.ts`).
Archives imported from the Files panel become libraries too. A library can
come from a GitHub repository, an archive URL whose server allows it, or an
archive (zip, tar, tar.gz, `app/src/lib/archive.ts`) or folder on disk.

GitHub repositories are fetched through jsDelivr. `data.jsdelivr.com` lists
the files and `cdn.jsdelivr.net/gh/OWNER/REPO@REF/` serves them. GitHub's own
archives on `codeload.github.com` cannot be used from another site because
of CORS.

The library's project file at its top is kept, along with the `.v` of the
directories it names. Its OCaml plugins (`Declare ML Module`) cannot be
built in the browser yet, so only the build's packages have plugins, and the
app says so.

### Compiling dependencies

Before checking a file, the app compiles the files it requires, in order.
Each one is opened in vsrocq, checked to its end, written as a `.vo` by
`rocqWeb/saveVo`, then closed. `rocqWeb/saveVo` (patch 0004) refuses a
document with errors or not checked to its end, and names the module from
the document's own load path, the one of its state. `prover/resetRocq`
then makes vsrocq check the open documents again with these `.vo`, and
`workspace/didChangeWatchedFiles` drops the closed ones, which would
otherwise keep what they required before.

Switching files closes the previous one. vsrocq keeps the states of a
closed document, so going back to it is quick, until its memory goes over a
limit (4 GB, 1 GB in the compat build) or the files it reads change.

Compiled `.vo` are kept in IndexedDB, the most recently used up to 256 MB.
They are keyed by a SHA-256 of what they were compiled from: the version of
the worker's libraries (a hash of their files, sent by the worker at
startup), the file's module, its workspace's project file (or its name, for
a generated one), its text, and the `.vo` of the files it requires. On the
next page load, the app writes them into the worker instead of compiling
again.

### Step by step checking

Step by step checking uses vsrocq's manual mode. A document is checked only
up to the points of requests (`prover/interpretToPoint`), here the goals at
the point the page moves one sentence at a time, to the cursor, to the start
or to the end. Otherwise vsrocq checks the whole document as it changes
(continuous mode). The page finds sentences itself
(`app/src/lib/sentences.ts`). It stops before the first error in the
diagnostics, since vsrocq checks past errors, and moves the point back
before an edit.

vsrocq reports its progress with `prover/updateHighlights`: what it
checked (`processedRange`), the sentence it checks (`processingRange`) and
the ones waiting (`preparedRange`). The page shows the last two in blue.
Step by step, the text up to the point is green at once, and what vsrocq
has not reported checked yet is blue over it.

### Goals

vsrocq answers `prover/interpretToPoint` with the proof view of the last
sentence ending before the point: its goals and messages. The page asks for
one point at a time, and takes the first view of a sentence ending before
it, since vsrocq also sends views as it checks. Goals are Rocq documents
(`ppmode` "Pp"), their hypotheses apart (patch 0003). The page lays them out
for the panel's width (`app/src/components/goals/Pp.tsx`, Format's boxes and
breaks). The goals before the sentence (the view at its start) give what it
changed. Words outside the longest common subsequence of the two are
highlighted. Patch 0005 makes vsrocq answer for a sentence that failed
without a state too, with its error.

### Search

Library search uses an index of the declarations in their sources
(`search.tsv`, 129,000 declarations, 2 MB with brotli). It is written with
the assets and downloaded on the first search.

## Interrupts

vsrocq checks in its prover thread, each task under a token of
memprof-limits (built in vsrocq's recipe, since installing it with opam
rebuilds Rocq). The page sends `prover/interrupt` with each edit. The
server's thread reads it while Rocq checks and sets the token, then
memprof-limits' Memprof callback, run at allocations in the prover thread,
raises an exception. This stops Rocq in reductions too (`Eval compute`,
unification), which never check for interrupts. Released Rocq is not safe
for exceptions raised at any allocation (`Coq.Version.safe_for_memprof`, see
[status.md](status.md)).

The requests vsrocq answers at once (hover, queries, the proof view) run
under the same tokens, with a time limit. Patch 0007 makes these limits 10
times longer, as Rocq runs slower in WebAssembly and a request that times
out gives nothing.

`Timeout` works by replacing Rocq's `Control.timeout` through
`Control.set_timeout` (`worker/lsp_worker.ml`). Rocq's own uses `setitimer`
and `SIGALRM`, which WebAssembly never delivers. A thread sets the token of
a command once its deadline has passed, and the command fails with
`Control.Timeout`.

## Not supported

`native_compute` runs ocamlopt and loads the result, which cannot happen in
the browser. Rocq falls back to `vm_compute`, which works since Rocq's VM is
C. Plugins that run external programs (coq-hammer's provers) or compile
OCaml at run time (QuickChick) do not work either.
