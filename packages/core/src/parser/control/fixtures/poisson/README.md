# Poisson control oracle

`oracle.cir` is an original deck authored for spice-ts, licensed under the MIT license (https://opensource.org/license/mit). No third-party circuit material is included.

Run from the repository root: `ngspice -b packages/core/src/parser/control/fixtures/poisson/oracle.cir` (ngspice-47). With seed 55, native output is `zero 0 negative 0 huge 1000 rowlen 3` and `stats 3.9978 1.96806` (mean and sample standard deviation of 4096 draws at mean 4). Negative input is not rejected by ngspice; it returns zero. Its bounded inverse-CDF algorithm also returns 1000 for lambda 1000 due to exp underflow. Source: https://github.com/imr/ngspice/blob/ngspice-47/src/maths/misc/randnumb.c and https://github.com/imr/ngspice/blob/ngspice-47/src/maths/cmaths/cmath2.c .

Distribution bounds are mean (3.8, 4.2) and standard deviation (1.8, 2.2), fixed from the theoretical mean 4 and standard deviation 2 with generous sampling margin; samples and thresholds are not fitted to waveform residuals. Native and spice-ts use the identical deck, but exact cross-engine RNG sample equality is not required.

`distribution.cir` is an independently seeded authored MIT deck. Before executing seed 73, the same bounds were written in the test. `ngspice -b packages/core/src/parser/control/fixtures/poisson/distribution.cir` exits 0 and prints `stats 4.04321 2.00484`; spice-ts prints the same rounded metrics.
