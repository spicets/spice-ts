#!/usr/bin/env bash
# Publish every public package whose version is not on npm yet, via npm trusted publishing (OIDC).
# pnpm pack rewrites workspace:* ranges; npm (>= 11.5.1) publishes the tarball with an OIDC token.
set -euo pipefail
npm --version
for dir in packages/core packages/circuit-json packages/mcp packages/ui; do
  name=$(node -p "require('./$dir/package.json').name")
  version=$(node -p "require('./$dir/package.json').version")
  if npm view "$name@$version" version >/dev/null 2>&1; then
    echo "skip $name@$version (already on npm)"; continue
  fi
  tgz=$(cd "$dir" && pnpm pack --pack-destination "$RUNNER_TEMP" | tail -1)
  echo "publish $name@$version from $tgz"
  # Publish from the unpacked directory: npm's OIDC exchange reads the package name from the cwd manifest.
  work=$(mktemp -d); tar -xzf "$tgz" -C "$work"
  (cd "$work/package" && npm publish --access public --provenance --loglevel verbose 2>&1 | grep -v -i -E "^npm (verbose|info) (title|argv|logfile|cwd|os|node|npm|exit|stack|pkgid)" )
  npm view "$name@$version" version >/dev/null 2>&1 || { echo "publish of $name@$version failed"; exit 1; }
  echo "$name@$version" >> "$RUNNER_TEMP/published.txt"
done
