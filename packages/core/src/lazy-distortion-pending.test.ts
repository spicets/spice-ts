import { expect, it } from 'vitest';
import { parseAsync } from './parser/index.js';
import { simulate } from './simulate.js';

it('snapshots control deck analyses before deferred solver loading', async () => {
  const circuit = await parseAsync(`pending control
V1 in 0 DC 0 DISTOF1 1
R1 in out 1k
D1 out 0 DM
.model DM D
.disto dec 2 1k 10k
.control
set filetype=ascii
run
quit
.endc
.end`);
  const pending = simulate(circuit);
  circuit.analyses.splice(0, circuit.analyses.length);
  const result = await pending;
  expect(result.control?.runs).toHaveLength(1);
  expect(result.control?.runs[0].result.distortion).toBeDefined();
});
