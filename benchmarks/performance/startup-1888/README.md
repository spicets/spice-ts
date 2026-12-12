# RC transient sample worker

Build the core, then run one fresh Node process per sample:

```sh
pnpm build
node benchmarks/performance/startup-1888/worker.mjs packages/core/dist/index.js 10
node --test benchmarks/performance/startup-1888/worker.test.mjs
```

The first argument selects the built core entry. The second is 10, 100 or 1000 nodes. The output is one JSON object. The vector hash uses the sorted name and little-endian Float64 encoding in `packages/core/src/analysis/rc-ladder-startup-1888.test.ts`. Missing convergence counters are `null`.

`parsePrecheckMs` times a separate explicit parse. `simulateInclusiveMs` includes everything inside `simulate`, which may parse and compile again. Neither isolates compile or transient execution. `resultMappingMs` includes vector hashing and counter validation. These are individual samples, not a paired comparison or a speed claim. The 15-round comparison and internal phase attribution remain in #2628.

## Paired runner

The runner launches the worker in a fresh Node process for each sample. It alternates order each round and reports raw samples, parent-observed process wall times, medians, interpolated quartiles and candidate-minus-baseline median differences. It validates identity and vector stability within each engine, but reports cross-engine differences without requiring equality. Missing counters remain `null`. Output is written only after all samples succeed; an existing report is left untouched on failure.

For example, fetch the published MIT-licensed [@spice-ts/core 0.3.0 package](https://www.npmjs.com/package/@spice-ts/core/v/0.3.0) without redistributing its source. Its registry tarball integrity is `sha512-PPI9ECcSdzw3GdyCiJAORldivfb0PEzgXRfMC8DRLv1pUW7yhaLr2GeXKP99ssyV+vHShMpGUpeUdxO5WkhyFA==`. Fixture provenance is documented in [benchmarks/SOURCES.md](../../SOURCES.md).

```sh
pnpm build
mkdir -p "$TMPDIR/spice-paired-baseline"
(cd "$TMPDIR/spice-paired-baseline" && npm pack @spice-ts/core@0.3.0 && tar -xzf spice-ts-core-0.3.0.tgz)
spice-heavy node benchmarks/performance/startup-1888/paired-runner.mjs \
  --baseline "$TMPDIR/spice-paired-baseline/package/dist/index.cjs" \
  --candidate "$PWD/packages/core/dist/index.js" --sizes 10 --rounds 2 --oracle pinned \
  --output "$TMPDIR/paired-startup.json"
node --test benchmarks/performance/startup-1888/*.test.mjs
```

The worker accepts the 0.3.0 `voltageArrays`/`currentArrays` schema and the current `voltages`/`currents`/`deviceVectors` schema. It hashes all available vectors with the same canonical names and encoding. Baseline device vectors and unavailable counters are not synthesized. Mixed or incomplete schemas fail closed. Two rounds are a smoke test, not the 15-round comparison or an attribution of transient stepping.

To capture raw Node CPU profiles, add `--cpu-profile-dir "$TMPDIR/paired-profiles-new"` to the paired command. The directory must not already exist, and its parent must exist. Each sample runs in a fresh plain Node process with `--cpu-prof`; the report's `profiles` array maps each validated `.cpuprofile` path to engine, size, round, module path and Node version. Without this option, profiling is disabled. A failed run leaves any raw profiles in the newly created directory for diagnosis but does not publish a report; choose a new directory for a retry. Profile data may contain local paths. Profiling adds overhead, so these timings must not be compared as unprofiled measurements. Raw capture is not source-mapped top-15 attribution; that and the 15-round comparison remain in #2628.

`--oracle pinned` opts into checking every candidate sample against the pre-optimisation hashes, point count and convergence counters pinned in `packages/core/src/analysis/rc-ladder-startup-1888.test.ts`. Any mismatch aborts before the output is written. The baseline is not checked against the oracle; its differences remain in the report. Omitting the flag preserves descriptive comparison behavior. These exact hashes are sensitive to numerical and runtime changes and are not a tolerance-based accuracy comparison.

One size-10 smoke on Node v22.23.4, using candidate checkout based on `2dfe26df8eee63af965243be43388be730d6c190`, measured baseline vs candidate medians in ms: import 8.833 vs 17.539, extra parse precheck 1.013 vs 4.258, inclusive simulate 9.379 vs 12.994, mapping 0.909 vs 0.785, child wall 47.428 vs 62.300. These are two samples per engine, not a speed claim. Baseline returned 164 points and SHA-256 `ddb40e77e98afc3538888da247ed25d5d5af46610d5ddb55e2fc0c7854b9d641`; candidate returned 120 points and `e4143b8bbae4f3cee1d29a0685dd1647c6ddfdb978235e338f4e018f447aa496`. Different grids and hashes do not establish numerical equivalence.
