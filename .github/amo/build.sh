#!/usr/bin/env bash
# Builds the Firefox add-on as version $1 into packages/extension/.output/firefox-mv3 and writes the matching source
# archive to $2/source.zip.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
VERSION="$1" bun -e 'const f = "packages/extension/package.json"; const p = await Bun.file(f).json(); p.version = process.env.VERSION; await Bun.write(f, JSON.stringify(p, null, 2) + "\n")'
bun run build:firefox
[ "$(jq -r .version packages/extension/.output/firefox-mv3/manifest.json)" = "$1" ] || { echo "::error::The manifest is not version $1"; exit 1; }
.github/amo/source-archive.sh "$2/source.zip"
