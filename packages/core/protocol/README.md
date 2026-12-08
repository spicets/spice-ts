# @spice-ts/core/protocol

Environment-neutral protocol v1 types, JSON Schema 2020-12 documents, conformance fixtures, and dependency-free canonical JSON/SHA-256 utilities.

## Canonical JSON

`canonicalJson` accepts only JSON values. It sorts object keys lexicographically by Unicode code point, emits no insignificant whitespace, uses UTF-8 bytes, normalizes `-0` to `0`, and rejects non-finite numbers, unsupported values, sparse arrays, and cycles. `sha256CanonicalJson` returns the lowercase SHA-256 hex digest of those bytes. Consumers must run schema validation and `checkConformanceV1` before canonicalization when non-canonical input such as `-0` must be rejected rather than normalized.

Result hashes cover only canonical `SimulationResultV1`. Partial hashes cover canonical point events in event order. Envelope metadata, timing, request IDs, and job IDs are outside these hash boundaries.

## Schemas and fixtures

Committed schemas are in `schemas/`; the exported `protocolSchemasV1` registry contains the same documents. Shared positive and negative conformance fixtures are in `fixtures/`. Structural constraints live in JSON Schema; cross-field rules (case-insensitive uniqueness, sorted record keys, series lengths, stream point ordering/discriminators, and canonical number diagnostics) are checked by `checkConformanceV1`.

## Simulation options

`options.rshunt` sets an explicit node-to-ground shunt resistance in ohms on
`spice-ts-js`. It must be finite and greater than `1e-30`. Omitting it leaves
existing circuit options unchanged. It overrides a SPICE-text `.options rshunt`
when both are supplied. Other protocol backends reject this option. This is a
physical shunt, not the junction `gmin` convergence option.

## Output selection

An optional top-level `outputs` array selects result vectors, for example
`"outputs": ["v(out)", "i(V1)"]`. It contains 1–64 strings, each at most
256 Unicode characters, in the exact `v(node)` or `i(branch)` form without
whitespace or differential operands. Names resolve against compiled non-ground
nodes and MNA branches, using an exact spelling first and then case-insensitive
matching. Missing or malformed names return `INVALID_REQUEST` with an
`/outputs` or `/outputs/<index>` path. Duplicates are harmless. Result keys
retain their original spelling and ordering.

Selection is supported only for OP, DC, AC and transient analyses. Axis values,
step coordinates, units, measurements and Fourier tables are unchanged. Omit
`outputs` to retain the complete existing response. Selection filters protocol
serialization after execution, not solver work: the full result is still
computed and accounted for by result point and serialized-byte limits.
Specialized noise, pole-zero and operating-point-report entrypoints reject it.

## Native transient measurements

Native `tran` requests may include up to 100 `measurements`, evaluated independently
for each analysis and each step with the same core evaluator as SPICE `.meas`:

```json
{ "type": "tran", "timestep": 0.00001, "stopTime": 0.001,
  "measurements": [
    { "name": "delay", "kind": "trig", "trig": { "vector": "v(out)", "value": 0.2, "rise": 1 }, "targ": { "vector": "v(out)", "value": 0.2, "fall": 1 } },
    { "name": "sample", "kind": "find", "vector": "v(out)", "at": 0.0002 },
    { "name": "cross", "kind": "find", "vector": "v(in)", "when": { "vector": "v(out)", "value": 0.2, "rise": 1 } },
    { "name": "rms", "kind": "rms", "vector": "v(out)", "from": 0, "to": 0.001 }
  ] }
```

Window functions are `avg`, `min`, `max`, `pp`, `rms`, and `integ`; `from` and
`to` are optional. Crossings support one of `rise`, `fall`, or `cross` (positive
integer or `"last"`) and optional `td`. Names are case-insensitively unique;
results use lower-case names, matching text `.meas`. Vector operands follow the
core `.meas` vector resolver; unresolved operands yield a failed measurement.
Results contain either `{ name, value }` or `{ name, diagnostic: { code:
"MEASUREMENT_FAILED", message } }`. Invalid requests yield `INVALID_REQUEST`
with a JSON pointer. `solve:measurement` checks cancellation and wall time
before each synchronous measurement. The capability envelope advertises
`measurements:tran` on the transient analysis. Only native `spice-ts` documents
are supported; this does not change the numerical evaluator or WASM.

## Native DC measurements

A native single-source `dc` sweep may also supply `measurements`, using the same
`find` (`at` or `when`) and window kinds as transient, evaluated against the sweep
axis. The corresponding DC result contains the same value or per-measurement
`MEASUREMENT_FAILED` diagnostic shape. Capability `measurements:dc` advertises
this support. TRIG/TARG and nested DC measurements are rejected. The core
measurement evaluator does not attach units to these values; the protocol likewise
omits the optional unit rather than inferring one.

## Native transient Fourier tables

Each native `tran` analysis may request its own Fourier tables:

```json
{ "type": "tran", "timestep": 0.00001, "stopTime": 0.003,
  "fourier": { "fundamentalHz": 1000, "outputs": ["v(out)", "v(out,ref)", "i(V1)"], "harmonics": 9 } }
```

`fundamentalHz` must be finite and positive. `outputs` has 1–16 entries and supports only
`v(node)`, `v(node,reference)`, and `i(voltageSource)` (case-insensitive names,
including expanded subcircuit names; ground is `0` or `gnd`). Arbitrary expressions
and currents through other device kinds are not supported. `harmonics` is a positive
integer, defaults to 9, and is capped at 199 for the fixed 200-point grid. It counts
positive harmonics; the signed DC row is additional, so the default table has 10 rows.
The output and harmonic caps bound each transient's Fourier work to at most 16
transforms of 200 rows each (including DC). Cancellation and wall-time limits are
checked at `solve:fourier-output` before each operand's allocation/transform;
an individual transform remains synchronous.

The corresponding `tran` result has optional `fourier` tables, in operand order,
with `vector`, `fundamental` (Hz), `gridSize`, `degree`, `periods`, `thd` (percent),
and `harmonics` rows (`harmonic`, `frequency` in Hz, `magnitude`, `phase` in degrees,
`normalizedMagnitude`, `normalizedPhase` in degrees). Nonfinite numeric results
(for example normalization and THD for zero signal) are represented by JSON `null`.
Netlist `.four` tables are preserved in the same wire shape.

Postprocessing uses the unchanged ngspice-compatible Fourier routine, linear
interpolation of the last complete period, a 200-point endpoint-excluding grid,
and one period. The saved waveform must span at least that period. Invalid
configuration, unresolved nodes/voltage-source branches, or insufficient span
produce `INVALID_REQUEST` with an exact JSON Pointer in `details.path`.
Without `fourier`, native transient requests and results are unchanged; tables do
not leak between analyses. This adds no WASM or Fourier numerical changes.

## Native global nodes

Native documents can declare shared hierarchical nodes with the optional
document-level `globalNodes` array, for example `"globalNodes": ["VDD", "VSS"]`.
Each entry must be nonempty and contain only ASCII letters, digits, `_`, `.`,
`:`, `+`, or `-`. This conservative token set prevents SPICE comments and
separators from changing the serialized `.global` directive. Declarations are
case-insensitive and duplicates retain the first spelling, as in `Circuit`.
The node `0` is already global and is not recorded; `gnd` follows the core
ground alias behavior. Without this field, hierarchical nodes remain local.
Invalid declarations return `INVALID_REQUEST` with the offending JSON Pointer.

## Native sensitivity requests

Native documents accept DC and AC sensitivity analyses. AC uses the core sweep field names, for example
`{ "type": "sens", "mode": "ac", "outputNode": "out", "variation": "dec", "points": 10, "startFreq": 10, "stopFreq": 1000 }`.
Use `outputReferenceNode` for differential voltage, or `outputType: "current"` with a voltage-source name in `outputNode` for branch current. Points must be positive integers; frequencies must be finite and positive, with `stopFreq >= startFreq`.

Execute the document with `simulate(circuitFromDocument(document))` from `@spice-ts/core` and read its structured `sensitivity` result, as for DC sensitivity. Generic `simulateProtocolV1` result envelopes still do not support sensitivity. MCP's dedicated `spice_sensitivity` tool consumes the shared request schema and uses its own selectors and result shape.

This is JSON-to-SPICE-text parity within the existing core AC sensitivity slice, not ngspice parity. Nonzero AC excitation with diode/BJT parameter sensitivity remains unsupported; zero-excitation source-magnitude derivatives are supported. Known ngspice losses are tracked in #812.

This subpath has no runtime dependencies and does not import the simulator entry point.
It supersedes the standalone `@spice-ts/protocol@0.3.0` package without changing protocol v1.
Import JSON documents from `@spice-ts/core/protocol/schemas/*` and
`@spice-ts/core/protocol/fixtures/*`.

## Native behavioral sources

In a native `spice-ts` document's top-level `circuit.components`, a B source
uses the generic component shape, for example:

```json
{"type":"B","id":"B1","name":"B1","ports":[{"name":"p","net":"out"},{"name":"n","net":"0"}],"params":{"kind":"voltage","expression":"v(in)*v(in)+1"}}
```

The two ports are ordered positive then negative. `kind` is `voltage` or
`current`; current flows from positive to negative. `expression` uses the
core SPICE behavioral-expression syntax. Only `kind` and `expression` are
accepted in `params`; instance options, models and native subcircuit B sources
are not supported. OP and DC sweep behavior is covered by parity tests. The
generic component schema validates structure; the simulation adapter validates
B-specific fields and returns an `INVALID_REQUEST` with the field path.

## Native AC measurements

Native `ac` analyses accept up to 100 measurements. Use `find` with `at` in
Hz, or `avg`, `min`, `max`, `pp`, `rms`, and `integ` with optional `from`
and `to` in Hz. Vectors are limited to `vm(node)`, `vdb(node)`, and `vp(node)`;
differential operands and expressions are not supported. Frequencies must be
finite and nonnegative. The shared text measurement engine determines window
and out-of-range behavior. A failed measurement returns `MEASUREMENT_FAILED`
instead of a scalar. The capability is `measurements:ac`. Circuit-json
measurements remain unsupported.

