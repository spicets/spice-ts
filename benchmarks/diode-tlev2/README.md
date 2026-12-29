# TLEV=2 transient reference

`transient-oracle.cir` is the project-authored transient test circuit in
`packages/core/src/devices/diode-tlev2.test.ts`, released under this repository's
MIT license. It is not a third-party circuit. The broader project-authored diode
fixture family is registered in `benchmarks/SOURCES.md`, diode junction
temperature laws (#1533).

Run `ngspice -b benchmarks/diode-tlev2/transient-oracle.cir` with ngspice-47.
The deck runs at 100 °C with the same model, pulse and transient settings as the
test. `linearize v(out)` interpolates onto the 0.1 µs output grid. Indices 12,
20 and 28 correspond to 1.2, 2.0 and 2.8 µs; the test independently linearly
interpolates spice-ts output at those times. The fixed tolerance is 1 mV absolute.
