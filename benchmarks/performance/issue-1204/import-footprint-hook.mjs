import { appendFileSync } from 'node:fs';

// The hook observes Node's load operations, not speculative dependency edges.
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  // Async hooks cannot observe nested require() calls, so fail closed.
  if (result.format === 'commonjs') throw Error('CommonJS graphs are not supported by this measurement');
  if (url.startsWith('file:')) appendFileSync(process.env.SPICE_FOOTPRINT_LOG, `${url}\n`);
  return result;
}
