export function stageSeedPolicy(input: Buffer): Buffer {
  const text = input.toString('utf8');
  const lines = text.split(/\r?\n/);
  let inControl = false;
  let options = '';
  for (const originalLine of lines.slice(1)) {
    const line = originalLine.split('$', 1)[0];
    if (/^\s*\.control\b/i.test(line)) inControl = true;
    if (/^\s*\.endc\b/i.test(line)) { inControl = false; continue; }
    if (inControl || /^\s*\*/.test(line)) continue;
    if (/^\s*\.options?\b/i.test(line)) options = line;
    else if (/^\s*\+/.test(line) && options) options += ` ${line.slice(line.indexOf('+') + 1)}`;
    else options = '';
    if (/\bseed\s*=/i.test(options)) return input;
  }
  const end = input.indexOf(10);
  if (end < 0) throw new Error('seed policy requires a title line followed by a newline');
  const newline = end > 0 && input[end - 1] === 13 ? '\r\n' : '\n';
  return Buffer.concat([input.subarray(0, end + 1), Buffer.from(`.options seed=1${newline}`), input.subarray(end + 1)]);
}
