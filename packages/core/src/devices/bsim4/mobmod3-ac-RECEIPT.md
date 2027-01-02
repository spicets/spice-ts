# BSIM4 MOBMOD=3 OP and quasi-static AC reference

The eight common-source decks in `mobmod3-ac-vectors.ts` were authored for issue #3424 and are licensed MIT. Their exact text and SHA-256 digests are recorded alongside the vectors. They cover NMOS and PMOS at -15 °C and 85 °C, with two nonzero mobility-degradation coefficient sets. Each uses the same model and circuit for ngspice and spice-ts, with 1 MHz, 10 MHz and 100 MHz samples. An added ngspice control section only selects analyses and exports vectors.

The reference is ngspice-47. Its BSIM4 source is [ngspice commit a80f6e3e95d51534905b1f23410a951802666656](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4), Educational Community License 2.0. The installed ngspice executable reports version 47; the version string alone does not establish its exact build commit. The generator runs `ngspice -b <deck>` twice per case, checks both OP and AC output files for byte-identical results, and retains three frequency rows and one OP row per deck.

Reproduce the references and comparisons from the repository root:

```sh
ngspice --version
spice-heavy python3 packages/core/src/devices/bsim4/generate-mobmod3-ac-oracle.py --check
pnpm -C packages/core exec vitest run src/devices/bsim4/mobmod3-ac.test.ts src/devices/bsim4/bsim4-mobmod2-ac.test.ts src/devices/bsim4/mobmod2-parity.test.ts src/devices/bsim4/mobmod3-boundary.test.ts src/devices/bsim4/mobmod3-parity.test.ts
```

The comparison checks the drain voltage and four source currents. It uses the existing MOBMOD2 AC per-component tolerance, `max(1e-12, 1e-6 * abs(reference))`, for both OP values and AC real and imaginary components. With 40 matched OP scalars, the observed maximum and RMS absolute errors were 4.440892098500626e-16 and 1.3597410273542513e-16. With 240 matched AC components, they were 6.990935608186533e-16 and 1.286320868691574e-16. There were zero tolerance losses. Errors combine voltage and current units and are not relative-error or performance claims.

Before the admission change these MOBMOD3 AC decks failed with `UnsupportedModelParameterError`; the existing MOBMOD2 AC baseline passed 120 matched components with maximum 4.440892098500626e-16 and RMS 7.549599634595354e-17 absolute error. These numbers characterize only the authored cases, not general model parity. Nonbaseline selectors, extrinsic networks, transient and noise remain outside this admission.
