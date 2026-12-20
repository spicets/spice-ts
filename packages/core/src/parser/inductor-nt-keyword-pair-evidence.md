# Inductor NT keyword-pair evidence

The test deck is self-authored for this issue and offered under the MIT license. It is not a redistributed benchmark fixture. The input is the `deck` function in `inductor-nt-keyword-pair.test.ts` at base ec14780e489998e127ee4d0c03ecc9c566511bc0, with its single inductor parameter varied as shown below. The native run used the same circuit and `.ac lin 3 1k 3k`, replacing `.end` with the following equivalent ngspice output directives:

```
.control
set numdgt=15
ac lin 3 1k 3k
print im(i(V1))
.endc
.end
```

Run `ngspice -n -b <deck>` with ngspice-47. All 16 invocations exited 0. `dia=1u` emitted ngspice's small-coil warning. The results below are imaginary current through V1 in amperes at 1, 2 and 3 kHz. Bare `NT n` and assigned `NT=n` printed identical native results in all six geometry/turn combinations. The spice-ts values were measured with `simulate(deck('NT=n', geometry)).ac.current('V1')`, reconstructing imaginary current as `magnitude * sin(phase * PI / 180)`. These are comparisons, not parity assertions.

| Geometry | Turns | ngspice imaginary current, A | spice-ts imaginary current, A |
|---|---:|---|---|
| CSECT=1u | 1 | 5.223543083096553e-6, 1.044708616533795e-5, 1.567062924586902e-5 | 7.895683520569829e-6, 1.5791367037716004e-5, 2.3687050549147972e-5 |
| CSECT=1u | 2 | 2.089417232383463e-5, 4.178834459293908e-5, 6.268251675258321e-5 | 3.158273405200863e-5, 6.316546791526701e-5, 9.474820139993755e-5 |
| CSECT=1u | 3 | 4.701188764524991e-5, 9.402377466708905e-5, 1.410356604421066e-4 | 7.106115132841775e-5, 1.4212230050505083e-4, 2.1318344537525098e-4 |
| DIA=1u | 1 | 6.201255336869679e-12, 1.240251067373936e-11, 1.860376601060904e-11 | 6.201828280236039e-12, 1.2402645917372463e-11, 1.8603463554508887e-11 |
| DIA=1u | 2 | 2.480502134747872e-11, 4.961004269495744e-11, 7.441506404243616e-11 | 2.4805169370065012e-11, 4.961066036465996e-11, 7.441481909162536e-11 |
| DIA=1u | 3 | 5.581129803182711e-11, 1.116225960636542e-10, 1.674338940954814e-10 | 5.5811478001796384e-11, 1.1162238944970301e-10, 1.6743374498681947e-10 |

For CSECT, the existing assigned-form discrepancy is about 51.16% relative at NT=2 and 1 kHz. This parser change does not change the geometry model or claim cross-engine parity. For DIA, reconstructing imaginary current from phase in degrees is ill-conditioned at these very small currents, so the small differences include phase conversion precision.

Four additional native runs compared repeated parameters at the same three frequencies. `NT 1 NT 2` and `NT=1 NT=2` matched the NT=2 CSECT row; `NT 2 NT=1` and `NT=2 NT 1` matched NT=1. The last assignment wins.

Reproduction: `pnpm -C packages/core exec vitest run src/parser/inductor-nt-keyword-pair.test.ts`. On the refreshed base, the first public parse+AC test failed 1/1 with `Unknown L parameter 'NT'` (exit 1). After adding NT to the inductor keyword-pair list, it passed 1/1 (exit 0). The complete new test plus the three adjacent passive parser files passed 60/60 (exit 0). The NT-squared check uses two decimal places because extracting reactance from the near-180-degree DIA phase loses precision; it is not a cross-engine comparison.
