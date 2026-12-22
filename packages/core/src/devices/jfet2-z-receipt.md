# JFET2 Z oracle, issue #2780

The decks and generator `jfet2-z-oracle.py` are self-authored for this project and are licensed under MIT. The JSON files are their ngspice output. Generate from the repository root with `spice-heavy python3 packages/core/src/devices/jfet2-z-oracle.py`. This makes 48 OP decks and six 20-point DC sweep decks. The test uses the same models, sources, and sweeps. OP values include native `@j1[gm]` and `@j1[gds]`.

Reference: ngspice-47, tag commit `a80f6e3e95d51534905b1f23410a951802666656`, PSids in https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/jfet2/psmodel.c . ngspice is BSD-3-Clause: https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING . No external fixture is copied. The native source computes `sqrt(1+Z)/2` without a Z-specific range check; no new range constraint is imposed here.

For NJF, Z=2, Vd=1 V, Vg=-0.5 V, native i(Vd) is -0.00461981610911554 A, gm is 0.004828866315817771 S and gds is 0.00199595824410847 S. Before this change the deck was rejected as unsupported; after the change spice-ts i(Vd) is -0.004619816109115538 A. The gate-drain gmin is included in the stamped drain diagonal but not the native intrinsic gds; tests subtract it before the native comparison.

This remains a bounded model. P/Q, MXI, VST, LFGAM, HFETA, HFGAM and other unsupported optional coefficients are not added. No claim is made about PR #2771.
