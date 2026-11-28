#!/usr/bin/env bash
# Zips the source AMO reviewers need to rebuild the Firefox add-on: the Bun workspace (tracked files only, as they are
# in the working tree, so a stamped version is included) plus BUILD.md. WXT's own sources zip leaves out the workspace
# packages the extension imports.
set -euo pipefail
mkdir -p "$(dirname "$1")"
out="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
root=$(git rev-parse --show-toplevel)
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
cd "$root"
git ls-files -- package.json bun.lock tsconfig.base.json packages/extension packages/shared packages/companion \
  | rsync -a --files-from=- . "$staging/"
cp .github/amo/BUILD.md "$staging/BUILD.md"
rm -f "$out"
(cd "$staging" && zip -qrX "$out" .)
echo "Source archive: $out ($(du -h "$out" | cut -f1))"
