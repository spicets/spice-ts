# Single-tone distortion control fixture

`single-tone.cir` is an original fixture authored for spice-ts issue #2608 and is distributed under the repository's MIT license. It uses no third-party circuit material.

The tests reuse the identical circuit lines for control and `.disto` runs. The ngspice-47 reference was captured with `set numdgt=16`, `disto dec 2 1k 10k`, and `print frequency v(out) i(v1)` in each of the two harmonic plots. Ngspice labels them `disto1` (second) and `disto2` (third); both use the swept fundamental frequency as their complex scale, not the harmonic frequency.
