#!/bin/sh
# Run from chart-build with npm and Bun installed. Keep the public site self-contained.
set -eu
npm ci --ignore-scripts --no-fund --no-audit
bun build entry.js --target browser --minify --outfile ../pages/layout.js
find node_modules -name LICENSE | sort | while read -r file; do
  printf '%s\n' "$file"
  sed 's/[[:space:]]*$//' "$file"
done > ../pages/layout-licenses.txt
