# BSIM3 ACM=3 static junction oracle (#3216)

The generated decks are original spice-ts work under MIT. The JSON includes the exact OP and DC inputs; the generator adds only ngspice output controls. The 300 cases cover NMOS and PMOS, two widths, three bulk biases, omitted GEO and GEO=0/1/2/3, native and nondefault WMLT/XW/HDIF, independently omitted and explicit areas/perimeters including explicit zero. Each OP deck has a three-point DC sweep. Both junction densities are nonzero and deliberately large enough to expose geometry differences.

The oracle is ngspice-47, pinned at commit `a80f6e3e95d51534905b1f23410a951802666656`, modified BSD licence, listed in `benchmarks/SOURCES.md`. Source examined: [b3ld.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3ld.c), [b3set.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3set.c), [devsup.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/devsup.c), and [b3temp.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3temp.c). No upstream source is redistributed here.

`b3set.c` defaults GEO to zero. `devsup.c` uses the full drain geometry for GEO 0/2 and the full source geometry for GEO 0/1; other integer values take the inner geometry branch. This bounded implementation accepts only GEO 0 through 3. Let H=HDIF*WMLT and width=W*WMLT+XW. Omitted full area is 2*H*width and perimeter is 4*H+width; omitted inner area is H*width and perimeter is 2*H. Explicit areas and perimeters independently override these defaults and are multiplied by WMLT squared and WMLT respectively. Explicit zero is not omission. Native IJTH thresholds still depend on explicitly supplied geometries. Only LEVEL=8 VERSION=3.3.0 (including omitted version) with zero RD/RS/RDC/RSC/RSH is enabled. AC/TRAN remain unsupported.

Reproduce using ngspice-47 on PATH:

```sh
spice-heavy pnpm exec tsx benchmarks/bsim3-acm3-3216/reference.ts --check
pnpm exec tsx benchmarks/bsim3-acm3-3216/compare.ts
pnpm -C packages/core exec vitest run src/devices/bsim3v3-acm3-3216.test.ts src/devices/bsim3v3-acm2-3194.test.ts src/devices/bsim3v3-acm1-3190.test.ts
```

On the development Mac, the generator and its repeat agreed for all 300 native cases. On the baseline the public OP/DC regression had 360 failures and 8 passes for the initial 180 native decks, all OP/DC failures rejected ACM=3 before calculation. The final comparator checks 300 OP and 900 sweep points, 4,800 terminal currents, and found zero losses using `1e-12 + 2e-5*abs(reference)` amperes. Maximum absolute error was `6.734287315081491e-14 A`, RMS `7.274428306628512e-15 A`; maximum KCL residual was `4.0657581468206416e-20 A`. Maximum relative error was 0.2427844523 and RMS 0.0288817945 across 3,600 nonzero reference currents; near-zero references dominate relative error. Zero references remain in absolute counts.

Sample OP source current, actual versus native: NMOS width 2 GEO=1, `7.064586541467032e-6` versus `7.064586541467037e-6 A`; PMOS width 5 GEO=2 partial geometry, `-1.1889951285884352e-5` versus `-1.18899512858843e-5 A`. The comparison script prints all four terminal currents for both samples.
