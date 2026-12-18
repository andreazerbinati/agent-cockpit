#!/usr/bin/env bash
# Checks that the cockpit and tidy.py agree: runs a read-only tidy.py scan, then the two parity
# tests against it. Prints counts only; set COCKPIT_PARITY_VERBOSE=1 to print names.
#
# The two flags of tidy.py are fixed on purpose: --no-fetch (no git fetch) and --no-mr (no network).
# Never run `tidy.py apply` from here.
set -euo pipefail

cd "$(dirname "$0")/.."

scan="$(mktemp "${TMPDIR:-/tmp}/cockpit-tidy-scan.XXXXXX")"
trap 'rm -f "$scan"' EXIT

# The digest on stdout names repositories; only the JSON file is used.
python3 ~/.claude/skills/tidy-up/scripts/tidy.py scan --no-fetch --no-mr --out "$scan" > /dev/null

COCKPIT_TIDY_SCAN="$scan" npx vitest run --reporter=verbose \
  src/main/scan/git/parity.facts.test.ts \
  src/main/scan/parity.classes.test.ts
