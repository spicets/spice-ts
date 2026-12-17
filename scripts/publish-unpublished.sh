#!/usr/bin/env bash
# Publish every public package whose version is not on npm yet, via npm trusted publishing (OIDC).
# pnpm pack rewrites workspace:* ranges; npm (>= 11.5.1) publishes the tarball with an OIDC token.
set -euo pipefail
for dir in packages/core packages/circuit-json packages/mcp packages/ui; do
  name=$(node -p "require('./$dir/package.json').name")
  version=$(node -p "require('./$dir/package.json').version")
  if npm view "$name@$version" version >/dev/null 2>&1; then
    echo "skip $name@$version (already on npm)"; continue
  fi
  tgz=$(cd "$dir" && pnpm pack --pack-destination "$RUNNER_TEMP" | tail -1)
  echo "publish $name@$version from $tgz"
  npm publish "$tgz" --access public --provenance
  echo "$name@$version" >> "$RUNNER_TEMP/published.txt"
done
