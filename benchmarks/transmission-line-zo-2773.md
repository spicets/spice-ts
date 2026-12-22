# Lossless line ZO alias, issue #2773

The OP, AC and pulse decks are self-authored for this issue and licensed MIT. Their exact netlists and assertions are in `packages/core/src/parser/transmission-line-zo-alias.test.ts`. Reference is ngspice-47, `ngspice -b deck.cir` (exit 0). Native source is [ngspice TRA](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/tra), licensed [BSD-3-Clause](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING). No third-party deck is redistributed.

For ngspice, append `.print ac vm(out) vp(out)` to the AC deck before `.end` and run `ngspice -b deck.cir`. ngspice prints magnitude 0.5 and phase -0.785398 radians at 125 MHz (spice-ts phase -45 degrees). The OP deck gives v(out)=0.5 V and i(V1)=-0.01 A. For the pulse deck insert `.measure tran before FIND v(output) AT=5n`, `.measure tran high FIND v(output) AT=7n`, and `.measure tran low FIND v(output) AT=11n` before `.end`. ngspice prints 0, 0.5 and 0 V respectively. The tests compare the alias against the corresponding Z0 deck and these reference values at existing line-test tolerances. Before this change all five initial ZO public-API/parser cases failed with unsupported parameter; numerical ZO output was unavailable. Afterward the tests pass with the above values. This is not a speed benchmark.

Duplicate probe: use `V1 in 0 DC 1 AC 1`, `R1 in a 50`, `T1 a 0 out 0 <assignments> TD=1n`, `R2 out 0 100`, `.ac lin 1 100meg 100meg` and `.print ac vr(out) vi(out)` in a titled deck ending `.end`. `ngspice -b deck.cir` printed the following real and imaginary values for v(out):

| Assignments | Real | Imaginary |
| --- | ---: | ---: |
| ZO=25 | 0.3766730 | -0.410503 |
| Z0=100 | 0.5393447 | -0.391857 |
| ZO=25 Z0=100 | 0.5393447 | -0.391857 |
| Z0=100 ZO=25 | 0.3766730 | -0.410503 |
| ZO=25 ZO=100 | 0.5393447 | -0.391857 |
| Z0=25 Z0=100 | 0.5393447 | -0.391857 |

The native parser applies the last assignment. The new tests pin this for both spellings and both mixed orders. No numerical line laws or tolerances changed.
