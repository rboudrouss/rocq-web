#!/usr/bin/env bash
# Writes the versions of the Rocq libraries the site offers (libraries),
# with Rocq's, for each switch:
#   stable  the newest Rocq every library supports, each library at its
#           newest version for it
#   latest  the newest Rocq, with the libraries that support it, each at its
#           newest version for it
# and vsrocq's OCaml dependencies (tools) at their newest versions for vsrocq
# and the stable Rocq, which latest keeps.
# It solves in an empty switch of a throwaway opam root, $OPAMROOT if set.
#   .github/opam/resolve.sh
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
recipe=$dir/../../emcc-recipes/vsrocq-language-server/recipe.sh
vsrocq=$(sed -n 's|^SOURCE=url:.*/archive/refs/tags/v\(.*\)\.tar\.gz$|\1|p' "$recipe")
compiler=ocaml-base-compiler.5.4.1
mapfile -t tools < <(sed 's/\..*//' "$dir/tools")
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

versions() { opam show "$1" --field=all-versions | tr -s ' ' '\n' | grep -E '^[0-9]+(\.[0-9]+)+$' | sort -rV; }
# (a release opam does not have yet: solved for the newest it has)
if ! opam show "vsrocq-language-server.$vsrocq" > /dev/null 2>&1; then
  known=$(versions vsrocq-language-server | head -1)
  echo "opam has no vsrocq-language-server $vsrocq, solved for $known" >&2
  vsrocq=$known
fi
vsrocq=vsrocq-language-server.$vsrocq

# The packages opam would install for these, as NAME.VERSION
solve() {
  local json
  json=$(mktemp)
  opam install --dry-run --json="$json" "$compiler" "$vsrocq" "${tools[@]}" "$@" > /dev/null 2>&1 || true
  jq -r '.solution[]?.install // empty | "\(.name).\(.version)"' "$json"
  rm -f "$json"
}
# Those of the packages $2... among them, into $1
keep() {
  local file=$1
  shift
  grep -E "^($(IFS='|'; echo "$*"))\." | LC_ALL=C sort > "$dir/$file"
}
lock() {
  local file=$1 rocq=$2
  shift 2
  solve "rocq-core.$rocq" "$@" | keep "$file" rocq-core rocq-runtime "$@"
  echo "$file: Rocq $rocq, $(($(wc -l < "$dir/$file") - 2)) of ${#libraries[@]} libraries"
}

mapfile -t rocqs < <(versions rocq-core)

stable=
for rocq in "${rocqs[@]}"; do
  if [ -n "$(solve "rocq-core.$rocq" "${libraries[@]}")" ]; then
    stable=$rocq
    break
  fi
done
if [ -z "$stable" ]; then
  echo "no Rocq has every library with $vsrocq" >&2
  exit 1
fi
solve "rocq-core.$stable" "${libraries[@]}" | keep tools "${tools[@]}"
mapfile -t tools < "$dir/tools"
lock stable "$stable" "${libraries[@]}"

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
