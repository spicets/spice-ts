# Paired startup attribution report

`attribution-report.mjs` consumes the JSON from the existing paired runner, including its profile manifest, and reads every referenced CPU profile. It rejects missing or inconsistent sizes, rounds, module identities, versions, counters and profile manifest entries. It retains all samples and manifest references in the generated report. CPU profiles do not encode the runner's engine, size or round, so this validates manifest identity, not independent provenance of the profile contents. Missing counters are `null`.

```sh
pnpm install --frozen-lockfile
pnpm build
spice-heavy node benchmarks/performance/startup-1888/paired-runner.mjs \
  --baseline "$BASELINE/package/dist/index.cjs" \
  --candidate "$PWD/packages/core/dist/index.js" --sizes 10,100,1000 --rounds 15 \
  --cpu-profile-dir "$PROFILE_DIR" --output "$PAIRED_JSON"
node benchmarks/performance/startup-1888/attribution-report.mjs "$PAIRED_JSON" "$REPORT_JSON"
node --test benchmarks/performance/startup-1888/*.test.mjs
```

The baseline is the published MIT-licensed npm `@spice-ts/core@0.3.0`. Registry tarball integrity is `sha512-PPI9ECcSdzw3GdyCiJAORldivfb0PEzgXRfMC8DRLv1pUW7yhaLr2GeXKP99ssyV+vHShMpGUpeUdxO5WkhyFA==`. This run used an existing artifact. The extracted entry and the tarball entry both hashed to SHA-256 `70cb40d3c7cd1acaa43ddc00545a3a08d24a8abc70472a635a88d11ee2936f67`. The tarball SHA-256 was `66c4c3d7f4169ded60fcf96a58d680b346dae85c68dbc7d7e76563ce747be9c7`. The candidate was built from main commit `2e0e9fa1e7713731db1f93b408f016bd24c82cb2`, core version `0.5.0`, entry SHA-256 `112233cdf01025b3d2f2184be1feb4c24a75f2192dc614b656918142952f48c4`. Node was `v22.23.4`. All 90 workers ran with CPU profiling enabled. Captured raw profile paths in the manifest are local temporary references and are not redistributed. The committed report contains all worker samples and top-15 aggregates, but cannot recreate the raw CPU profiles after their temporary directory is removed.

The measured command, run from the worktree at the candidate commit, was:

```sh
spice-heavy node benchmarks/performance/startup-1888/paired-runner.mjs \
  --baseline /var/folders/6z/w66pxg8s31s53844b3pp9wx00000gn/T/spice-paired-baseline/package/dist/index.cjs \
  --candidate "$PWD/packages/core/dist/index.js" --sizes 10,100,1000 --rounds 15 \
  --cpu-profile-dir "$HOME/.hermes/profiles/spice-ts-engineer/cache/scratch/startup-profiles-ff7d" \
  --output "$HOME/.hermes/profiles/spice-ts-engineer/cache/scratch/startup-paired-ff7d.json"
node benchmarks/performance/startup-1888/attribution-report.mjs \
  "$HOME/.hermes/profiles/spice-ts-engineer/cache/scratch/startup-paired-ff7d.json" \
  benchmarks/performance/startup-1888/attribution-evidence.json
```

## Observed medians

The table is candidate minus baseline, in milliseconds. Negative means candidate was faster for that measurement. IQRs, every sample, all raw counters and top-15 frame buckets are in [attribution-evidence.json](attribution-evidence.json).

| RC nodes | import | extra parse precheck | inclusive simulate | result mapping | process wall | points baseline/candidate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | +10.154 | +3.803 | +4.265 | -0.172 | +19.399 | 164/120 |
| 100 | +9.522 | +5.473 | -0.028 | -0.116 | +13.703 | 172/120 |
| 1000 | +9.339 | +14.128 | -15.267 | -1.532 | +5.734 | 172/120 |

Baseline counters were unavailable for every sample. Candidate accepted/rejected/Newton counters were 119/0/238 at all sizes; retry counters were zero. Different point counts and hashes do not establish numerical equivalence. CPU top self-time buckets were `(program)` / `compileSourceTextModule` at 10 nodes, garbage collector / `compileSourceTextModule` at 100, and garbage collector / garbage collector at 1000, baseline / candidate respectively. The existing summarizer reports raw V8 frame identities, not source-mapped functions. Mapping coverage is unavailable, not assumed.

Largest positive measured delta is process wall at 10 and 100 nodes, and extra parse precheck at 1000. These profiled measurements include profiling overhead and host noise. Process wall and inclusive simulate overlap other timings; never add them or infer a causal share of a wall delta. Parse precheck is an extra parse, not internal parse time. These results do not prove a speedup or explain the wall differences.

Parent #2628 remains open. Missing measurements include separately bounded internal parse, compile and transient stepping, parse and compile call counts, source-mapped function attribution, and a defensible causal share of any wall regression. This report does not supply them.
