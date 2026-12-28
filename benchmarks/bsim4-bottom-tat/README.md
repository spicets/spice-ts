# BSIM4 bottom trap-assisted leakage, issue #3132

The four original decks are MIT licensed. They use identical bytes for both engines. The oracle is ngspice-47, BSIM4 4.8.3, source revision `a80f6e3e95d51534905b1f23410a951802666656`. BSIM4 model equations are copyright University of California and licensed ECL-2.0; the license is in `packages/core/src/devices/bsim4/LICENSE-ECL-2.0`. Sources: [b4set.c:2083-2166](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4/b4set.c#L2083-L2166), [b4temp.c:2227-2261](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4/b4temp.c#L2227-L2261), [b4ld.c:903-999](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4/b4ld.c#L903-L999).

Run `spice-heavy python3 benchmarks/bsim4-bottom-tat/generate.py`, then `pnpm -C packages/core exec vitest run src/devices/bsim4/bottom-tat-parity.test.ts`. Measured on Darwin arm64. Each DC sweep has 21 points and each OP one. The unchanged corpus metric is absolute error divided by the greater of native signal peak and the 1e-4 V or 1e-10 A floor. The uniform bound is 0.01. RMS is over those normalized errors. The low-density cases are floor-limited; strong cases also exercise currents above the floor. Results are not a claim about all BSIM4 models or dynamic analyses. Before this change all four were rejected for JTSS, so no numerical pre-change error exists.

Below, paired signals have identical results. Values are max / RMS normalized error. All measured losses are included; zero means exact equality in this run.

| Deck | Analysis | Signal(s) | max / RMS |
|---|---|---|---|
| asymmetric-27 | DC | v(bias), v(nb), v(pb) | 5.5511e-17 / 2.2713e-17 |
| asymmetric-27 | DC | i(vbias) | 0 / 0 |
| asymmetric-27 | DC | i(vnd), i(vpd) | 8.0779e-18 / 3.3584e-18 |
| asymmetric-27 | DC | i(vns), i(vps) | 8.0779e-18 / 2.8966e-18 |
| asymmetric-27 | OP | v(bias), v(nb), v(pb), i(vbias) | 0 / 0 |
| asymmetric-27 | OP | i(vnd), i(vpd) | 6.0585e-18 / 6.0585e-18 |
| asymmetric-27 | OP | i(vns), i(vps) | 2.0195e-18 / 2.0195e-18 |
| inherited-100 | DC | v(bias), v(nb), v(pb) | 5.5511e-17 / 2.2713e-17 |
| inherited-100 | DC | i(vbias) | 0 / 0 |
| inherited-100 | DC | i(vnd), i(vpd) | 1.2925e-16 / 4.4777e-17 |
| inherited-100 | DC | i(vns), i(vps) | 2.5849e-16 / 1.0609e-16 |
| inherited-100 | OP | v(bias), v(nb), v(pb), i(vbias) | 0 / 0 |
| inherited-100 | OP | i(vnd), i(vpd) | 3.2312e-17 / 3.2312e-17 |
| inherited-100 | OP | i(vns), i(vps) | 9.6935e-17 / 9.6935e-17 |
| strong-100 | DC | v(bias), v(nb), v(pb) | 5.5511e-17 / 2.2713e-17 |
| strong-100 | DC | i(vbias) | 0 / 0 |
| strong-100 | DC | i(vnd), i(vpd) | 5.7441e-16 / 1.9945e-16 |
| strong-100 | DC | i(vns), i(vps) | 7.7145e-16 / 3.1906e-16 |
| strong-100 | OP | v(bias), v(nb), v(pb), i(vbias) | 0 / 0 |
| strong-100 | OP | i(vnd), i(vpd) | 4.3542e-16 / 4.3542e-16 |
| strong-100 | OP | i(vns), i(vps) | 2.8811e-16 / 2.8811e-16 |
| strong-27 | DC | v(bias), v(nb), v(pb) | 5.5511e-17 / 2.2713e-17 |
| strong-27 | DC | i(vbias) | 0 / 0 |
| strong-27 | DC | i(vnd), i(vpd) | 3.6557e-16 / 1.3418e-16 |
| strong-27 | DC | i(vns), i(vps) | 2.2659e-16 / 7.2444e-17 |
| strong-27 | OP | v(bias), v(nb), v(pb), i(vbias), i(vns), i(vps) | 0 / 0 |
| strong-27 | OP | i(vnd), i(vpd) | 4.2775e-16 / 4.2775e-16 |
