#!/usr/bin/env bash
# Writes the versions of the Rocq libraries the site offers (libraries),
# with Rocq's, for each switch:
#   stable  the newest Rocq every library supports, each library at its
#           newest version for it
#   latest  the newest Rocq, with the libraries that support it, each at its
#           newest version for it
# The OCaml tools (tools) keep their versions, which vsrocq's recipe needs.
# It solves in an empty switch of a throwaway opam root, $OPAMROOT if set.
#   .github/opam/resolve.sh
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
recipe=$dir/../../emcc-recipes/vsrocq-language-server/recipe.sh
vsrocq=vsrocq-language-server.$(sed -n 's|^SOURCE=url:.*/archive/refs/tags/v\(.*\)\.tar\.gz$|\1|p' "$recipe")
compiler=ocaml-base-compiler.5.4.1
mapfile -t tools < "$dir/tools"
mapfile -t libraries < "$dir/libraries"

if [ -z "${OPAMROOT-}" ]; then
  OPAMROOT=$(mktemp -d)
  trap 'rm -rf "$OPAMROOT"' EXIT
fi
export OPAMROOT OPAMSWITCH=resolve OPAMYES=1
if ! opam switch list --short 2>/dev/null | grep -qx resolve; then
  opam init --bare --disable-sandboxing --no-setup -q default https://opam.ocaml.org > /dev/null
  opam repo add -q rocq-released https://rocq-prover.org/opam/released --dont-select > /dev/null
  opam switch create resolve --empty --repos=rocq-released,default -q > /dev/null
else
  opam update -q > /dev/null
fi

# The packages opam would install for these, as NAME.VERSION
solve() {
  opam install --dry-run --show-actions "$compiler" "$vsrocq" "${tools[@]}" "$@" 2> /dev/null |
    awk '$1 == "∗" { print $2 "." $3 }'
}
lock() {
  local file=$1 rocq=$2
  shift 2
  solve "rocq-core.$rocq" "$@" | grep -E "^($(IFS='|'; echo "rocq-core|rocq-runtime|$*"))\." | sort > "$dir/$file"
  echo "$file: Rocq $rocq, $(($(wc -l < "$dir/$file") - 2)) of ${#libraries[@]} libraries"
}

mapfile -t rocqs < <(opam show rocq-core --field=all-versions | tr -s ' ' '\n' | grep -E '^[0-9]+(\.[0-9]+)+$' | sort -rV)

for rocq in "${rocqs[@]}"; do
  if [ -n "$(solve "rocq-core.$rocq" "${libraries[@]}")" ]; then
    lock stable "$rocq" "${libraries[@]}"
    break
  fi
done

rocq=${rocqs[0]}
kept=()
for library in "${libraries[@]}"; do
  if [ -n "$(solve "rocq-core.$rocq" "${kept[@]}" "$library")" ]; then
    kept+=("$library")
  else
    echo "latest: no $library for Rocq $rocq" >&2
  fi
done
lock latest "$rocq" "${kept[@]}"
