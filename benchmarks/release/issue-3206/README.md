# Pinned release evidence for #3206

Measured source: `adfb334cd5a7c1c2416d7a0b0f6938fa3c82c843`. [Source CI](https://github.com/spicets/spice-ts/actions/runs/52481526790) succeeded on that SHA. It is not the CI for the documentation head of [PR #3204](https://github.com/spicets/spice-ts/pull/3204). See that PR for its exact-head checks. This is not a release authorization.

The [raw receipt](receipt.json) records nine rotated fresh-process rounds per engine and workload, phase and wall samples, hashes, package integrity and source identity. The comparison and validation each exited 0; the validator reports `allColdWallMediansAtMostBaseline: false`. All four candidate wall medians were slower. The shared Apple M5 Pro ran other work; timings are provisional, and the large RC and CMOS IQRs preclude a quiet-machine claim. Sample/hash validation is not cross-engine correctness validation.

On 2026-12-29, macOS 27.2.1 arm64, Node 22.23.4, pnpm 10.28.1 and tsx 4.21.0, reproduce from a clean checkout of the pinned source. Keep receipt output outside that checkout so the harness records a clean tree:

```sh
pnpm install --frozen-lockfile
pnpm build
BASELINE_DIR="${TMPDIR:-/tmp}/spice-3206-baseline"
mkdir -p "$BASELINE_DIR"
npm install --prefix "$BASELINE_DIR" --ignore-scripts --no-audit --no-fund @spice-ts/core@0.4.0
spice-heavy pnpm exec tsx benchmarks/release/phase-comparison.ts --m2 "$BASELINE_DIR/node_modules/@spice-ts/core" "${TMPDIR:-/tmp}/spice-3206-receipt.json"
pnpm exec tsx benchmarks/release/phase-comparison.ts --m2-check "${TMPDIR:-/tmp}/spice-3206-receipt.json"
spice-heavy node benchmarks/release/packed-smoke.mjs
```

The install, build, baseline install, comparison, validation and packed smoke exited 0. Packed smoke passed core/protocol ESM and CommonJS imports, schemas and fixtures, core OP and RC transient, UI and circuit-json imports, MCP stdio tools, and WASM RC AC. No simulator suite or 100-circuit corpus was rerun for this docs-only change. The earlier five-round comparison and frozen corpus remain historical in the [release notes](../../../docs/releases/0.6.0.md); they use a different source and baseline.
