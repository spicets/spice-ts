import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parseAsync } from './index.js';

it('preserves canonical parsed state for every classic corpus deck', async () => {
  const directory = fileURLToPath(new URL('../../../../benchmarks/corpus/classic/fixtures/spice3f5/', import.meta.url));
  const files = readdirSync(directory).filter(name => name.endsWith('.cir')).sort();
  expect(files).toHaveLength(20);
  const corpus = [];
  for (const file of files) {
    const circuit = await parseAsync(readFileSync(`${directory}/${file}`, 'utf8'));
    const state = JSON.stringify(circuit, (_key, value: unknown) =>
      value instanceof Map ? { map: [...value] } : value instanceof Set ? { set: [...value] } : value);
    corpus.push({ file, ok: true, state });
  }
  expect(createHash('sha256').update(JSON.stringify(corpus)).digest('hex'))
    .toBe('10fc20daad0ff0093d84dccb55a95cbb54cc9208f87decc5096d2214330f4907');
});
