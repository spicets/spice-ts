export function summarize(rows, gaps) {
  if (rows.length !== 100 || new Set(rows.map(row => row.name)).size !== 100) throw new Error('expected 100 unique fixtures');
  const counts = { matched: 0, mismatch: 0, unsupported: 0, failed: 0, total: 100 };
  const unmatched = new Set();
  for (const row of rows) {
    const { status, matched } = row.candidate;
    if (!['success', 'unsupported', 'failed'].includes(status) || typeof matched !== 'boolean') throw new Error('invalid candidate outcome');
    if (matched && status !== 'success') throw new Error('matched execution must succeed');
    if (matched) counts.matched++;
    else {
      unmatched.add(row.name);
      counts[status === 'success' ? 'mismatch' : status]++;
    }
  }
  const seen = new Set();
  for (const gap of gaps) {
    if (!unmatched.has(gap.name) || seen.has(gap.name) || !Number.isInteger(gap.issue) || gap.issue < 1 || gap.state !== 'OPEN') throw new Error('invalid or closed gap link');
    seen.add(gap.name);
  }
  if (seen.size !== unmatched.size) throw new Error('missing gap link');
  return counts;
}
