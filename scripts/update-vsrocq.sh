#!/usr/bin/env bash
# Points vsrocq's recipe (emcc-recipes/vsrocq-language-server/recipe.sh) at
# the release VERSION, or by default at its latest 2.x release, with that
# archive's SHA256. Prints changed=true and version=VERSION when it moved,
# changed=false otherwise (for $GITHUB_OUTPUT).
#   scripts/update-vsrocq.sh [VERSION]
set -euo pipefail
repo=https://github.com/rocq-prover/vsrocq
recipe=$(dirname "$0")/../emcc-recipes/vsrocq-language-server/recipe.sh

current=$(sed -n 's|^SOURCE=url:.*/archive/refs/tags/v\(.*\)\.tar\.gz$|\1|p' "$recipe")
latest=${1:-$(git ls-remote --tags --refs "$repo.git" 'refs/tags/v2.*' | sed 's|.*refs/tags/v||' |
  grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)}
[ -n "$current" ] && [ -n "$latest" ]
if [ "$current" = "$latest" ]; then
  echo changed=false
  exit 0
fi
sha256=$(curl -fsSL "$repo/archive/refs/tags/v$latest.tar.gz" | sha256sum | cut -d' ' -f1)
sed -i -e "s|^SOURCE=url:.*|SOURCE=url:$repo/archive/refs/tags/v$latest.tar.gz|" \
  -e "s|^SHA256=.*|SHA256=$sha256|" "$recipe"
echo changed=true
echo "version=$latest"
