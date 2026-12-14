# Issue 2728 BJT split-current preparation

Scope: https://github.com/spicets/spice-ts/issues/2728 only. No claim about #1731, #2727 or corpus residuals.

## Provenance and licence

The oracle is ngspice-47, tag `ngspice-47`, commit `a80f6e3e95d51534905b1f23410a951802666656`. Installed `ngspice --version` identifies ngspice-47; this does not establish that its binary was built from the pinned commit. Source links are pinned independently:

- [bjtmpar.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtmpar.c#L49-L55), Given flags even for explicit zero.
- [bjtsetup.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtsetup.c#L50-L55), omitted split values default to zero, with the selection deferred to temperature processing.
- [bjttemp.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjttemp.c#L162-L201), both flags are required to use split values. One omitted means both use IS. With both Given, zero remains zero; for TLEV 0/1, BE and BC use `exp(factlog/NF)` and `exp(factlog/NR)` respectively, and BE uses AREA while BC uses AREAB for vertical or AREAC for lateral devices. For TLEV 3 the code uses the TIS1/TIS2 power law instead. Inspect the fallback and subsequent BC area multiplication literally rather than assuming it is identical to the split path.
- [bjtload.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtload.c#L427-L486) evaluates separate junction currents, adds gmin to leakage branches, and [stamps with multiplicity](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtload.c#L900-L961), including gmin.

The pinned [COPYING](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING) identifies ngspice source as Modified BSD except listed exceptions. These BJT files are not among those exceptions. COPYING's licensing document itself is CC-BY-SA 4.0. No upstream source or deck is reproduced here. The self-authored deck generator in `packages/core/src/devices/bjt-split-saturation-baseline-2728.test.ts` is offered under MIT, as is this receipt.

## Baseline and RED

Baseline origin/main `744c40810f36d9a41903ab39c42c2445baf1ce1a`. Prior original RED is preserved in Kanban task `t_16753cd0`, comment reporting two failing NPN/PNP tests with `IBE` rejection. It was not overwritten.

Fresh public `simulate` reproduction, same authored deck for each polarity and analysis with `IS=1e-14 BF=100 BR=1 IBE=2e-14 IBC=7e-14`, fails in all four cases, `.op` and `.dc`, NPN and PNP. The observed message is `Unsupported bounded BJT model parameter: 'IBE'`. The observed throw site is a plain `Error` in `bjt.ts`, not a verified `UnsupportedModelParameterError`; do not mislabel it as a typed failure. The original task comment calls it typed, but that was not verified here.

Command `pnpm -C packages/core exec vitest run src/devices/bjt-split-saturation-baseline-2728.test.ts` exited 1, 4 expected RED failures and 4 default-IS passes. It writes source current `VC` in amperes. Default-IS results at AREA=1, M=1:

| polarity | analysis | `i(VC)` |
| --- | --- | --- |
| NPN | .op | -0.0001187196303787004 |
| PNP | .op | 0.0001187196293787004 |
| NPN | .dc VB -0.2 0.6 0.4 | -2.2100288060441067e-12, -2.4622567119215315e-11, -0.0001187196303787004 |
| PNP | .dc VB -0.2 0.6 0.4 | 2.362256711921532e-11, 1.2100288060441071e-12, 1.6100009632862295e-12 |

These DC sweeps use the same signed source sweep for both polarities, so the PNP sweep is not a mirrored forward-bias test. They are baseline measurements, not oracle comparisons. The fixed baseline assertions apply to this exact nominal deck, not M>1.

## Results

`spice-heavy python3 packages/core/src/devices/bjt-split-saturation-2728-oracle.py` exited 0 and generated 336 ngspice-47 operating points. The generator and JSON are adjacent to the test. The self-authored MIT decks cover NPN and PNP, 27 and 67 C, three mirrored biases, omitted/one/both/zero split parameters, and AREA/M combinations (1,1), (2,1), (1,3), (2,3). Public simulate tests compare all three source currents with relative 1e-6 above 1e-12 A, absolute 1e-12 A at or below it, and KCL <=1e-10 A. Separate ngspice-47 .dc runs of the identical two-point sweep decks supply the sweep expectations in the test. Transient charging is a relative regression, not an ngspice waveform comparison.

For the baseline decks above, the before result for unequal split parameters was rejection. After implementation the public `i(VC)` values (A) were:

| polarity | analysis | after |
| --- | --- | --- |
| NPN | .op | -0.00023743925945736346 |
| PNP | .op | 0.00023743925845736303 |
| NPN | .dc | -2.320056266011386e-12, -4.754512969542137e-11, -0.00023743925945736346 |
| PNP | .dc | 4.6545129695421374e-11, 1.3200562660113863e-12, 1.7200013586962975e-12 |

For the parser AREA=3 AREAB=1 M=2 deck ngspice returns v(2)=0.7217898051124116, v(3)=4.308499040406050; for its separately scaled M=1 model, v(2)=0.7217898051576445, v(3)=4.308499060538862. These are not exactly equivalent because ngspice scales gmin with M. The old exact-equivalence assertion failed by 7.683608194142266e-10 V before its authorized correction. Baseline default IS at M=1 remains exact as tested above. These comparisons do not resolve #1731, #2727 or corpus residuals.
