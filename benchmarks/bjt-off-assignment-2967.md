# BJT OFF assignment evidence for #2967

The NPN and PNP decks in `packages/core/src/parser/bjt-off-assignment-parity.test.ts` are self-authored for this issue and offered under the MIT license. They are test decks, not a public benchmark corpus addition. Register them in `benchmarks/SOURCES.md` if they are promoted into that corpus.

## Reference

ngspice-47, invoked as `ngspice -b <deck>`, on the identical test decks. NPN uses VC=5, VB=0.7 and `.model qm npn`; PNP reverses both sources and uses `.model qm pnp`. Each Q card is on line 4. ngspice exited 1 with `Error on line 4 or its substitute` for `OFF=0`, `OFF=1`, `off = 0`, and `oFf = 1`, for both polarities. It exited 0 for no flag, `OFF`, `OFF OFF`, and `off OfF`. The printed `i(VC)` was -5.67035e-05 A for NPN and 5.670347e-05 A for PNP for each accepted spelling (native default output precision).

Before the fix, spice-ts accepted all four assigned forms. After the fix it reports `ParseError` at line 4 naming Q1. Its converged `i(VC)` is -0.000056703477014422715 A for NPN and 0.000056703472014422735 A for PNP, identical across the four accepted forms within each polarity. The regression test compares bare flags to no flag with 1e-9 relative plus 1e-12 A absolute tolerance; the reference printout is not precise enough to establish that tolerance against ngspice itself.

The existing corpus-E `d_bjt-schmitt-nobypass.ckt` contains `off=1` and is rejected by both ngspice-47 and spice-ts after this fix. Its convergence test uses a derived `off` variant without changing the source fixture. This is a known corpus admission loss relative to earlier spice-ts, not a change to the benchmark fixture.
