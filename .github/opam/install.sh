#!/usr/bin/env bash
# An opam switch of docs/building.md: rocq-web for stable (the default),
# rocq-web-latest for latest. OCaml 5.4.1, the tools (tools), Rocq and the
# libraries resolved for it (stable or latest, from resolve.sh), ocaml-emcc
# and the dependencies of c_of_ocaml (built from a clone by the workflow).
# Run again on a partial switch restored from the cache, it installs what is
# missing. A library of latest that fails to build is left out.
#   .github/opam/install.sh [stable|latest]
set -euo pipefail
export OPAMYES=1 OPAMCONFIRMLEVEL=unsafe-yes OPAMJOBS=${OPAMJOBS:-$(nproc)}
dir=$(cd "$(dirname "$0")" && pwd)
which=${1:-stable}
case $which in
  stable) switch=rocq-web ;;
  latest) switch=rocq-web-latest ;;
  *) echo "usage: $0 [stable|latest]" >&2; exit 2 ;;
esac
S=--switch=$switch

if [ -f "${OPAMROOT:-$HOME/.opam}/config" ]; then
  opam update --repositories
else
  opam init --bare --disable-sandboxing --no-setup
fi
if ! opam switch list --short | grep -qx "$switch"; then
  opam switch create "$switch" ocaml-base-compiler.5.4.1 \
    --repos=rocq-released=https://rocq-prover.org/opam/released,default
fi

for p in $(grep -E '^rocq-(runtime|core)\.' "$dir/$which"); do
  opam pin add $S --no-action "${p%%.*}" "${p#*.}"
done
opam pin add $S --no-action ocaml-emcc git+https://github.com/rboudrouss/ocaml-emcc.git#main

# c_of_ocaml has no opam package. Its dependencies, from the opam file of its
# compiler (opam ignores pin-depends with --deps-only).
cofo=$(mktemp -d)
git clone -q --depth 1 https://github.com/rboudrouss/C_of_ocaml.git "$cofo"
sed -n 's/^ *\["\([^"]*\)" "\([^"]*\)"\].*/\1 \2/p' "$cofo/js_of_ocaml-compiler.opam" | sort -u |
  while read -r pkg url; do opam pin add $S --no-action "$pkg" "$url"; done
opam install $S --deps-only "$cofo/js_of_ocaml-compiler.opam"
rm -rf "$cofo"

opam install $S ocaml-emcc $(cat "$dir/tools") $(grep -E '^rocq-(runtime|core)\.' "$dir/$which")
if [ "$which" = stable ]; then
  opam install $S $(cat "$dir/$which")
else
  opam install $S $(cat "$dir/$which") || true
  installed=$(opam list $S --installed --short)
  for p in $(cat "$dir/$which"); do
    grep -qx "${p%%.*}" <<< "$installed" || echo "latest: ${p%%.*} failed, left out" >&2
  done
fi
opam clean $S --download-cache --logs
