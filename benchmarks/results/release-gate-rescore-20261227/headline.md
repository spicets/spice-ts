| Frozen 100 fixtures | npm baseline | candidate | ngspice |
|---|---:|---:|---:|
| Run success | 68/100 | 68/100 | 52/100 |
| Failed / unsupported | 1 / 31 | 4 / 28 | 48 / 0 |
| Matched vs complete ngspice reference | 31/100 | 31/100 | reference |
| Worst matched-point absolute max (V) | 2.715901e+0 | 2.715901e+0 | — |
| Worst matched-point absolute max (A) | 3.700213e-3 | 3.700213e-3 | — |

| Scaling workload (requested nodes) | baseline median wallMs | candidate median wallMs | ngspice median wallMs | baseline / candidate | ngspice / candidate | baseline median runtimeMs | candidate median runtimeMs | ngspice median runtimeMs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| rc-ladder-tran-10 | 354.79 | 428.90 | 492.57 | 0.83× | 1.15× | 108.00 | 139.47 | 50.19 |
| rc-ladder-tran-100 | 500.94 | 471.77 | 507.74 | 1.06× | 1.08× | 199.28 | 161.20 | 92.46 |
| rc-ladder-tran-1000 | 615.16 | 612.52 | 441.98 | 1.00× | 0.72× | 314.71 | 339.30 | 64.70 |
| rc-ladder-tran-10000 | 2212.94 | 2166.48 | 968.79 | 1.02× | 0.45× | 1385.97 | 1385.61 | 573.66 |
| rc-ladder-tran-50000 | 9339.46 | 9401.79 | 3392.97 | 0.99× | 0.36× | 5350.92 | 5486.80 | 2813.02 |
| resistor-mesh-op-10 | 378.39 | 390.11 | 557.99 | 0.97× | 1.43× | 90.94 | 98.32 | 121.36 |
| resistor-mesh-op-100 | 424.63 | 384.88 | 539.16 | 1.10× | 1.40× | 105.78 | 117.46 | 104.39 |
| resistor-mesh-op-1000 | 462.73 | 554.84 | 559.00 | 0.83× | 1.01× | 204.96 | 277.69 | 102.27 |
| resistor-mesh-op-10000 | 1180.86 | 1129.67 | 6121.63 | 1.05× | 5.42× | 909.80 | 849.91 | 5725.65 |
| resistor-mesh-op-50000 | 3955.46 | 3858.58 | failed/timeout | 1.03× | — | 3633.99 | 3498.82 | failed/timeout |
| cmos-inverter-chain-tran-10 | 430.95 | 421.10 | 590.12 | 1.02× | 1.40× | 148.87 | 172.84 | 158.54 |
| cmos-inverter-chain-tran-100 | 537.01 | 561.58 | 582.18 | 0.96× | 1.04× | 275.92 | 286.89 | 188.34 |
| cmos-inverter-chain-tran-1000 | 1224.78 | 1277.62 | 1007.55 | 0.96× | 0.79× | 917.92 | 975.42 | 595.14 |
| cmos-inverter-chain-tran-10000 | 7586.61 | 7859.17 | 11721.75 | 0.97× | 1.49× | 6272.69 | 6579.08 | 11219.51 |
| cmos-inverter-chain-tran-50000 | 48496.35 | 50544.92 | 111824.04 | 0.96× | 2.21× | 41796.91 | 43877.43 | 111442.23 |

Ratios >1 favour the candidate. Timings are not correctness wins. Failed/timeout cells have no speed ratio.
