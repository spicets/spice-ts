import { appendFileSync } from 'node:fs';

// The hook observes Node's load operations, not speculative dependency edges.
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (url.startsWith('file:')) appendFileSync(process.env.SPICE_FOOTPRINT_LOG, `${url}\n`);
  return result;
}
