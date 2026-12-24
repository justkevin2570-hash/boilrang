#!/usr/bin/env bash
# Builds the school package: out/boilrang.zip (app files, no docs/tests) and out/version.json
# (version · commit · sha256 · size), which update.ps1 reads. Usage: .github/package.sh [version-suffix]
set -euo pipefail
cd "$(dirname "$0")/.."
commit="$(git rev-parse HEAD)"
version="$(TZ=Asia/Seoul git log -1 --date=format-local:%Y.%m.%d --format=%cd)-${commit:0:7}${1:-}"
rm -rf out pkg && mkdir -p out pkg
git archive HEAD | tar -x -C pkg
rm -rf pkg/docs pkg/test pkg/tools pkg/.github pkg/.gitattributes
printf '{ "version": "%s", "commit": "%s" }\n' "$version" "$commit" > pkg/version.json
if command -v zip >/dev/null 2>&1; then
  (cd pkg && zip -qr -X ../out/boilrang.zip .)
else
  (cd pkg && 7z a -tzip -mx=9 -bd ../out/boilrang.zip . >/dev/null)
fi
rm -rf pkg
if command -v sha256sum >/dev/null; then sha="$(sha256sum out/boilrang.zip | cut -d' ' -f1)"; else sha="$(shasum -a 256 out/boilrang.zip | cut -d' ' -f1)"; fi
size="$(wc -c < out/boilrang.zip | tr -d ' ')"
printf '{\n  "version": "%s",\n  "commit": "%s",\n  "sha256": "%s",\n  "size": %s,\n  "built": "%s"\n}\n' \
  "$version" "$commit" "$sha" "$size" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > out/version.json
cat out/version.json
