# RF port coercion evidence, issue #2974

Issue: https://github.com/spicets/spice-ts/issues/2974. The decks are self-authored for this issue and licensed MIT. Native: `/opt/homebrew/bin/ngspice`, ngspice-47 with KLU (`ngspice --version`). Native characterization was run by the independent characterization lane as `spice-heavy python3 /Users/mattiafiumara/.hermes/profiles/spice-ts-engineer/cache/scratch/rf2974_probe.py`, exit 0; each case ran `ngspice -b <deck>`. The full per-deck record is attached to Kanban task t_df58e3e4.

The native and public test use this identical `rf-port-2974.cir` deck:

```spice
RF port probe
V1 a 0 DC 1 PORTNUM=1.4 Z0=50
R1 a 0 50
.op
.end
```

Native `ngspice -b packages/core/src/parser/fixtures/rf-port-2974.cir`: exit 0, `v(a) = 5.000000e-01` V. Public simulation checks 0.5 V with absolute tolerance 1e-10 plus relative tolerance 1e-6.

Measured native results: 0.4 disables the port, yielding 1 V; 0.5, 1.49, 1.4e0 and 1400m yield 0.5 V. Alone, 1.5 and 1.6 exit 1 with `Fatal error: v1: incorrect port ordering`; with port 1 present each is accepted as port 2, yielding 0.5 V and 1 V for 1 V and 2 V sources with 50-ohm loads. Negative -0.4, -0.5, -1.4 and -1.5 disable the port and yield 1 V. Those measurements do not distinguish negative rounding rules. The positive cases are consistent with nearest integer, ties upward. `nan`, `inf` and `foo` produce native undefined-parameter errors; `1e999` produces an ordering error, whereas spice-ts rejects it as nonfinite. Native accepts `1x`, bare PORTNUM and Z0-only; these are not claimed as parity by this change. Omitted port yields 1 V.

RED on refreshed base: `pnpm -C packages/core exec vitest run src/parser/rf-port-admission-2974.test.ts`, exit 1, 1 failed and 2 passed. The failure was the preexisting noninteger PORTNUM rejection at 1.4. The original independent RED is recorded on task t_54d496e0. The GREEN and regression commands, PR URL, exact head and externally requested checks are recorded in the PR and Kanban handoff because committing a commit's own hash would change it.
