# RC transient sample worker

Build the core, then run one fresh Node process per sample:

```sh
pnpm build
node benchmarks/performance/startup-1888/worker.mjs packages/core/dist/index.js 10
node --test benchmarks/performance/startup-1888/worker.test.mjs
```

The first argument selects the built core entry. The second is 10, 100 or 1000 nodes. The output is one JSON object. The vector hash uses the sorted name and little-endian Float64 encoding in `packages/core/src/analysis/rc-ladder-startup-1888.test.ts`. Missing convergence counters are `null`.

`parsePrecheckMs` times a separate explicit parse. `simulateInclusiveMs` includes everything inside `simulate`, which may parse and compile again. Neither isolates compile or transient execution. `resultMappingMs` includes vector hashing and counter validation. These are individual samples, not a paired comparison or a speed claim. The 15-round comparison and internal phase attribution remain in #2628.
