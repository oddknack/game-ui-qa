#!/usr/bin/env bash
set -euo pipefail
version=$(node -p "require('./package.json').version")
name="game-ui-qa-v$version"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
mkdir -p artifacts "$temp/$name"
git archive HEAD | tar -xf - -C "$temp/$name"
cp -R dist "$temp/$name/"
cp dist/game-ui-qa.html artifacts/game-ui-qa.html
(cd "$temp" && zip -q -r "$name.zip" "$name")
cp "$temp/$name.zip" artifacts/
cd artifacts
unzip -tq "$name.zip"
shasum -a 256 game-ui-qa.html "$name.zip" > SHA256SUMS
shasum -a 256 -c SHA256SUMS
