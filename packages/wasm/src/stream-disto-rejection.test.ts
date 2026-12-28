import { describe, expect, it } from 'vitest';
import { createSpiceEngine } from './index.js';

const request = { apiVersion: '1' as const, input: { format: 'spice' as const, source: 'V1 in 0 DC 0.4 DISTOF1 0.001\nD1 in out DM\nR1 out 0 1k\n.model DM D IS=1e-14 TT=0.1n CJO=2p\n.disto dec 1 1k 1k' } };

describe('distortion at the streaming boundary', () => {
  it('keeps batch results but returns a structured stream failure', async () => {
    const engine = await createSpiceEngine({ backend: 'spice-ts-js' });
    try {
      expect(await engine.simulate(request, { requestId: 'batch' })).toMatchObject({ ok: true, data: { analyses: [{ type: 'disto' }] } });
      const reads = [];
      for await (const read of engine.simulateStream(request, { requestId: 'stream' })) reads.push(read);
      expect(reads).toHaveLength(1);
      expect(reads[0]).toMatchObject({ status: 'failed', events: [], terminal: { ok: false, error: { code: 'UNSUPPORTED_FEATURE', details: { feature: 'disto-streaming' } } } });
    } finally { await engine.close(); }
  });
});
