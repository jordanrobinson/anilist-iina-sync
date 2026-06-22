#!/usr/bin/env bash
# Builds anilist-sync.iinaplgz from the plugin source files.
#
# Usage:
#   ./build.sh           # validate, test, then package
#   ./build.sh --skip-tests   # package without running the test suite

set -euo pipefail

cd "$(dirname "$0")"

OUT="anilist-sync.iinaplgz"
SOURCES=(Info.json main.js preferences.html README.md)

echo "==> Checking required files"
for f in "${SOURCES[@]}"; do
  if [[ ! -f "$f" ]]; then
    echo "Missing required file: $f" >&2
    exit 1
  fi
done

echo "==> Validating Info.json"
python3 -c "import json,sys; json.load(open('Info.json'))" \
  && echo "    OK" \
  || { echo "Info.json is not valid JSON" >&2; exit 1; }

echo "==> Checking main.js syntax"
node --check main.js && echo "    OK"

if [[ "${1:-}" != "--skip-tests" ]]; then
  echo "==> Running test suite"
  node --test tests/*.test.js
else
  echo "==> Skipping tests (--skip-tests)"
fi

echo "==> Packaging $OUT"
rm -f "$OUT"
# Files must sit at the ARCHIVE ROOT (not inside a wrapped folder) or IINA
# will refuse to load the plugin.
zip -q "$OUT" "${SOURCES[@]}"
echo "    Wrote $(pwd)/$OUT"

echo "==> Done"
