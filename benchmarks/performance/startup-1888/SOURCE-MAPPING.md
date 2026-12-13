# Source-mapped startup CPU profiles

`profile-summary.mjs` defaults to its existing raw V8 summary. Mapping is opt-in. Supply each emitted local JavaScript file and its matching local map explicitly, from the exact build that generated the profile:

```sh
node benchmarks/performance/startup-1888/profile-summary.mjs \
  --map packages/core/dist/index.js packages/core/dist/index.js.map \
  --map packages/core/dist/chunk-example.js packages/core/dist/chunk-example.js.map \
  profile.cpuprofile > summary.json
```

Repeat `--map` for each relevant bundle. No map discovery or network fetch occurs. Missing or syntactically malformed requested maps fail the command. Regular version 3 maps are supported; indexed maps are not. Source paths are resolved relative to the map and its `sourceRoot`. A resolved source URL identifies a location; it is not fetched. The caller must ensure maps correspond to the profiled build. Unprovided maps leave their frames unmapped.

V8 call-frame and original source line and column numbers are **zero-based**. Node's `SourceMap.findEntry` supplies the nearest segment on the same generated line; unmapped segments stay unmapped. Function-start positions in CPU profiles are not precise execution lines. Inlining and sampling limit attribution, and a source map does not prove a function's original name. Raw V8 names and coordinates are retained in `buckets` and in each mapped bucket's `rawFrames`.

Mapped buckets aggregate all raw identities at an original source position. Unmapped identities remain separate, including native, GC, idle and anonymous frames. `mappedTop15` sorts by descending self time, then deterministic identity. `mappingCoverage` reports mapped and unmapped sample counts and microseconds. `selfTimeFraction` is null when total sampled time is zero. Each sample's time delta is attributed once, including zero-duration samples. Self time is sampled process time, not measured per-phase wall time.

This does not measure internal startup phases, parser/solver counters, allocation sources or full #2628 completion. It does not establish a speedup. Capture and unprofiled benchmark methodology remain separate. Use a sufficiently representative profile before drawing performance conclusions.
