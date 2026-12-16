import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { simulate } from '../simulate.js';

// Keep identical to scaling-m2-fixture.mjs rcLadderTran, without a save filter.
function deck(nodes: number): string {
  const lines = [`* spice-ts generated RC ladder transient: ${nodes} nodes`, '.options acct',
    'V1 n0 0 PULSE(0 1 0 1n 1n 50n 100n)'];
  for (let index = 1; index < nodes; index++) {
    lines.push(`R${index} n${index - 1} n${index} 1k`, `C${index} n${index} 0 1p`);
  }
  lines.push('.tran 1n 100n', `.print tran v(n${Math.min(nodes - 1, 10)})`, '.end');
  return `${lines.join('\n')}\n`;
}

const hashes: Record<number, string> = {
  10: 'e4143b8bbae4f3cee1d29a0685dd1647c6ddfdb978235e338f4e018f447aa496',
  100: 'e6ebb9ce1ad39bef02b24c2240c681c469d143eaa52a8e5b6d1cbc8bf55cca67',
  1000: '11164c811f40dc95aa1e01a75186e3fef65d2461032534564fa86d100d4320c9',
};

it.each([10, 100, 1000])('pins all transient vectors and work counts for %i nodes', async nodes => {
  const result = await simulate(deck(nodes));
  const tran = result.transient!;
  const vectors: Array<[string, ArrayLike<number>]> = [
    ['time', tran.time],
    ...[...tran.voltages].map(([name, values]): [string, ArrayLike<number>] => [`v(${name})`, values]),
    ...[...tran.currents].map(([name, values]): [string, ArrayLike<number>] => [`i(${name})`, values]),
    ...tran.deviceVectors,
  ];
  // UTF-8 name length, name, vector length, then explicitly little-endian Float64.
  vectors.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const hash = createHash('sha256');
  for (const [name, values] of vectors) {
    const nameBytes = Buffer.from(name, 'utf8');
    const header = Buffer.alloc(8);
    header.writeUInt32LE(nameBytes.length, 0);
    header.writeUInt32LE(values.length, 4);
    hash.update(header.subarray(0, 4)).update(nameBytes).update(header.subarray(4));
    const bytes = Buffer.alloc(values.length * 8);
    for (let i = 0; i < values.length; i++) bytes.writeDoubleLE(values[i], i * 8);
    hash.update(bytes);
  }
  const { acceptedSteps, rejectedSteps, newtonIterations, nrRetries, lteRetries } = result.convergence!.transient;
  const actual = { hash: hash.digest('hex'), points: tran.time.length,
    counters: [acceptedSteps, rejectedSteps, newtonIterations, nrRetries, lteRetries] };
  expect(actual).toEqual({ hash: hashes[nodes], points: 120, counters: [119, 0, 238, 0, 0] });
}, 120000);
