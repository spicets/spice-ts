# BSIM3 ACM=1 static junction oracle (#3190)

These self-authored decks and generator are MIT licensed. The reference was generated with ngspice-47 at 27 °C. The generator stores each simulator input deck verbatim and adds only a `.control` block for extracting reference vectors. The same stored decks are passed to spice-ts.

Native reference, ngspice commit `a80f6e3e95d51534905b1f23410a951802666656`, under the ngspice Modified BSD licence (see its [COPYING](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING)):

- [`devsup.c`, `ACM_saturationCurrents`](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/devsup.c): ACM=1 uses area `(W*WMLT+XW)*WMLT` and perimeter `W*WMLT+XW`, ignoring explicit junction geometry in that calculation.
- [`b3set.c`](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3set.c): defaults `WMLT=1`, `XW=0`, and zero explicit series resistances.
- [`b3ld.c`](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3ld.c) invokes the helper. [`b3temp.c`](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3temp.c) calculates diode linearization thresholds using the explicit junction geometry instead.

Regenerate and compare:

```sh
spice-heavy pnpm exec tsx benchmarks/bsim3-acm1-3190/reference.ts --check
pnpm exec tsx benchmarks/bsim3-acm1-3190/compare.ts
pnpm -C packages/core exec vitest run src/devices/bsim3v3-acm1-3190.test.ts
```

The 12 OP decks cover both polarities, two geometries and three substrate biases. Each corresponding sweep has three drain points. Four source currents are checked per point, with `1e-12 A + 2e-5 * |reference|` tolerance. Relative metrics exclude exactly zero references and are not the pass criterion.
