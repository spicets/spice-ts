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

The runner launches the unchanged worker in a fresh Node process for each sample. It alternates order each round and reports raw samples, parent-observed process wall times, medians, interpolated quartiles and candidate-minus-baseline median differences. It validates identity and vector stability within each engine, but reports cross-engine differences without requiring equality. Missing counters remain `null`. Output is written only after all samples succeed; an existing report is left untouched on failure.

For example, fetch the published MIT-licensed [@spice-ts/core 0.3.0 package](https://www.npmjs.com/package/@spice-ts/core/v/0.3.0) without redistributing its source. Its registry tarball integrity is `sha512-PPI9ECcSdzw3GdyCiJAORldivfb0PEzgXRfMC8DRLv1pUW7yhaLr2GeXKP99ssyV+vHShMpGUpeUdxO5WkhyFA==`. Fixture provenance is documented in [benchmarks/SOURCES.md](../../SOURCES.md).

```sh
pnpm build
mkdir -p "$TMPDIR/spice-paired-baseline"
(cd "$TMPDIR/spice-paired-baseline" && npm pack @spice-ts/core@0.3.0 && tar -xzf spice-ts-core-0.3.0.tgz)
spice-heavy node benchmarks/performance/startup-1888/paired-runner.mjs \
  --baseline "$TMPDIR/spice-paired-baseline/package/dist/index.cjs" \
  --candidate "$PWD/packages/core/dist/index.js" --sizes 10 --rounds 2 \
  --output "$TMPDIR/paired-startup.json"
node --test benchmarks/performance/startup-1888/*.test.mjs
```

**Known limitation:** the published 0.3.0 result exposes `voltageArrays` and `currentArrays`, while the unchanged worker requires `voltages`, `currents`, and `deviceVectors`. This command currently fails closed on the baseline and does not produce a comparison. An adapter or worker schema change is required before this example can yield measurements; neither is included in this bounded runner.
