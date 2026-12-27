# Four-workload release phase comparison (#3123)

Shared-host, provisional measurements on an Apple M5 Pro, not a quiet-machine M2 completion result. The host was also running other work, including a heavy-wrapped test suite. Each cell below is the median of nine rotated fresh-process samples. Phases are import/parse/simulate/map in milliseconds; wall includes process startup and all other overhead. The tsx column is the candidate with the tsx loader, not a third core version. The JSON includes every sample, IQRs, output hashes, deck hashes, package integrity, source revision, versions and import footprints.

| Workload | 0.4.0 phases ms | Candidate phases ms | 0.4.0 wall ms | Candidate wall ms | Candidate-with-tsx wall ms | Candidate / baseline |
|---|---:|---:|---:|---:|---:|---:|
| resistor-mesh-op-100 | 27.03/10.32/18.50/7.52 | 37.60/11.51/18.31/7.81 | 262.83 | 285.88 | 2162.08 | 1.088 |
| resistor-mesh-op-1000 | 28.41/29.98/73.43/9.02 | 53.40/29.76/91.89/9.67 | 373.10 | 428.38 | 2432.18 | 1.148 |
| rc-ladder-tran-1000 | 26.08/31.84/139.81/17.67 | 38.30/35.00/130.62/16.84 | 463.43 | 456.97 | 2461.01 | 0.986 |
| cmos-inverter-chain-tran-100 | 27.49/14.00/141.13/9.73 | 37.19/17.09/146.86/9.19 | 419.54 | 429.59 | 2510.15 | 1.024 |

Three candidate wall medians were slower, so the four-workload condition was not met. The prior exploratory run in `samples.json` used the same nine-round protocol before the final metadata and loader-label changes. Its candidate/baseline ratios were 1.026, 1.061, 1.230 and 0.997 in table order. In particular, the RC result changed direction between runs, illustrating the shared-host variability. Neither run establishes a speedup or a milestone outcome. Baseline/candidate output differences are not evidence of correctness gains. The final receipt's dirty flag reflects the untracked exploratory receipt; core source was unchanged from its recorded revision.

Reproduce from the repository root, with Node and pnpm installed:

```sh
pnpm install --frozen-lockfile
pnpm build
BASELINE_DIR="${TMPDIR:-/tmp}/spice-3123-npm"
mkdir -p "$BASELINE_DIR"
npm install --prefix "$BASELINE_DIR" --ignore-scripts --no-audit --no-fund @spice-ts/core@0.4.0
spice-heavy pnpm exec tsx benchmarks/release/phase-comparison.ts --m2 "$BASELINE_DIR/node_modules/@spice-ts/core" benchmarks/release/issue-3123/receipt.json
pnpm exec tsx benchmarks/release/phase-comparison.ts --m2-check benchmarks/release/issue-3123/receipt.json
pnpm exec tsx --test benchmarks/release/phase-comparison.test.ts
```

The check rejects incomplete/invalid samples and prints whether all four cold-wall medians meet the baseline. It does not fail merely because a workload is slower.
