# BJT ITF temperature oracle (#3193)

The generator and 60 decks are original project-authored material under the
[MIT licence](../../../../LICENSE). No external netlists are copied. The same
embedded deck bytes are used for ngspice-47 and spice-ts. They cover NPN/PNP,
0/27/85 C, two base biases, and linear, quadratic, combined and explicit-zero
coefficient cases, plus a signed ITF case. Four frequencies and three voltage-source currents give 1,440
scalar current components.

The reference is ngspice-47 revision
[a80f6e3e95d51534905b1f23410a951802666656](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656),
[Modified BSD licence](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING).
In [bjttemp.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjttemp.c#L81-L129),
ITF is multiplied by `1 + TITF1*dt + TITF2*dt*dt`, with `dt` equal to
instance temperature minus model TNOM, and then by area. The defaults of ITF
and both coefficients are zero in [bjtsetup.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtsetup.c).
[bjtload.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjtload.c#L654-L674)
uses the effective ITF in the forward diffusion charge, skipping the ratio when
it is zero. Negative values are not clamped there.

From the repository root, regenerate or verify the committed fixture using:

```sh
spice-heavy python3 packages/core/src/devices/bjt-titf-oracle.py
spice-heavy python3 -O packages/core/src/devices/bjt-titf-oracle.py --check
pnpm -C packages/core exec vitest run src/devices/bjt-titf-temperature.test.ts
```

The comparator uses `1e-12 A + 2e-5 * |reference|` per real or imaginary
component. Relative-error statistics use the existing `1e-30` denominator floor;
near-zero reference components can therefore produce large relative numbers even
when their absolute errors are below the absolute tolerance. Off-nominal cases
with nonzero coefficients were rejected before this change, so no comparable
before error can be measured for them.
