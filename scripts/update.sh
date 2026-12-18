#!/usr/bin/env bash
# Moves the pinned versions to their newest releases of the same major
# version, and prints what moved, one per line:
#   vsrocq          its recipe (scripts/update-vsrocq.sh)
#   memprof-limits  built in vsrocq's recipe
#   opam            Rocq, the libraries and vsrocq's dependencies
#                   (.github/opam/resolve.sh)
#   emsdk           .github/actions/setup
#   wrangler        .github/wrangler-version
#   the app         its dependencies within their ranges (pnpm update)
#   scripts/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."

newest() {
  local url=$1 major=$2
  git ls-remote --tags --refs "$url" | sed 's|.*refs/tags/v\{0,1\}||' |
    grep -E "^$major\.[0-9]+\.[0-9]+$" | sort -V | tail -1
}
moved() { ! git diff --quiet -- "$@"; }

version=$(scripts/update-vsrocq.sh | sed -n 's/^version=//p')
[ -z "$version" ] || echo "vsrocq $version"

recipe=emcc-recipes/vsrocq-language-server/recipe.sh
current=$(sed -n 's|^MEMPROF_LIMITS=.*/archive/v\([^/]*\)/.*|\1|p' "$recipe")
latest=$(newest https://gitlab.com/gadmm/memprof-limits.git "${current%%.*}")
if [ -n "$latest" ] && [ "$latest" != "$current" ]; then
  url=https://gitlab.com/gadmm/memprof-limits/-/archive/v$latest/memprof-limits-v$latest.tar.gz
  sha256=$(curl -fsSL "$url" | sha256sum | cut -d' ' -f1)
  sed -i -e "s|^MEMPROF_LIMITS=.*|MEMPROF_LIMITS=$url|" -e "s|^MEMPROF_LIMITS_SHA256=.*|MEMPROF_LIMITS_SHA256=$sha256|" "$recipe"
  echo "memprof-limits $latest"
fi

.github/opam/resolve.sh >&2
if moved .github/opam; then
  rocq() { sed -n 's/^rocq-core\.//p' ".github/opam/$1"; }
  echo "opam packages (Rocq $(rocq stable), latest $(rocq latest))"
fi

setup=.github/actions/setup/action.yml
current=$(sed -n 's/.*key: emsdk-//p' "$setup")
latest=$(newest https://github.com/emscripten-core/emsdk.git "${current%%.*}")
if [ -n "$latest" ] && [ "$latest" != "$current" ]; then
  sed -i "s/\b${current//./\\.}\b/$latest/g" "$setup"
  echo "emsdk $latest"
fi

current=$(cat .github/wrangler-version)
latest=$(npm view "wrangler@^$current" version | tail -1 | sed "s/.* '\{0,1\}\([^']*\)'\{0,1\}$/\1/")
if [ -n "$latest" ] && [ "$latest" != "$current" ]; then
  echo "$latest" > .github/wrangler-version
  echo "wrangler $latest"
fi

(cd app && pnpm update --silent)
if moved app; then echo "the app's dependencies"; fi
