# Four-workload release phase comparison (#3123)

Shared-host, provisional measurements on an Apple M5 Pro, not a quiet-machine M2 completion result. Other work ran on the host, including lint during the first run. Each cell below is the median of nine fresh-process samples. For each workload, each engine runs three times in each position while workload order also rotates. Phases are import/parse/simulate/map in milliseconds; wall includes process startup and all other overhead. The tsx column is the candidate with the tsx loader, not a third core version. The JSON includes every sample, IQRs, output hashes, deck hashes, package integrity, source revision, versions and import footprints.

| Workload | 0.4.0 phases ms | Candidate phases ms | 0.4.0 wall ms | Candidate wall ms | Candidate-with-tsx wall ms | Candidate / baseline |
|---|---:|---:|---:|---:|---:|---:|
| resistor-mesh-op-100 | 13.28/4.58/8.77/3.96 | 17.80/5.26/9.03/3.94 | 134.05 | 137.05 | 1057.14 | 1.022 |
| resistor-mesh-op-1000 | 13.20/13.37/34.06/4.67 | 18.21/13.24/34.43/4.71 | 169.67 | 179.50 | 1103.61 | 1.058 |
| rc-ladder-tran-1000 | 13.11/15.00/57.07/9.64 | 18.64/16.14/61.37/8.10 | 209.15 | 221.31 | 1128.89 | 1.058 |
| cmos-inverter-chain-tran-100 | 13.09/6.27/61.88/4.63 | 17.78/7.74/66.00/4.59 | 192.08 | 199.71 | 1120.35 | 1.040 |

All four candidate wall medians were slower, so the four-workload condition was not met. The other balanced run in `samples.json` produced candidate/baseline ratios of 1.080, 1.105, 1.052 and 1.064 in table order. For the table run, baseline/candidate wall IQRs in ms were 5.59/3.38, 17.03/12.09, 8.63/11.11 and 6.03/11.38. The previous, unbalanced receipt reported ratios 1.088, 1.148, 0.986 and 1.024; those numbers are confounded by engine order and shared-host variability and cannot establish the effect of this change. Neither balanced run establishes a speedup or a milestone outcome. Baseline/candidate output differences are not evidence of correctness gains. Both balanced runs recorded a clean measurement revision; the subsequent commit updates only the receipts and this summary.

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
