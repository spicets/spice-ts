import type { ControlVector } from './vector.js';

/** Render the ngspice wrdata table, with a scale per vector unless requested otherwise. */
export function wrdataTable(scale: ControlVector, vectors: readonly ControlVector[], singleScale: boolean, names: boolean): string {
  const columns: { name: string; values: Float64Array }[] = [];
  vectors.forEach((vector, index) => {
    if (!singleScale || index === 0) columns.push({ name: scale.name, values: scale.re });
    columns.push({ name: vector.name, values: vector.re });
    if (vector.im) columns.push({ name: vector.name, values: vector.im });
  });
  const format = (value: number) => value.toExponential(8).replace(/e([+-])(\d)$/, 'e$10$2').padStart(15);
  const rows = Array.from({ length: scale.re.length }, (_, index) => columns.map(column => ` ${format(column.values[index])}`).join('') + ' ');
  if (names) rows.unshift(columns.map(column => ` ${column.name.padEnd(15)}`).join('') + ' ');
  return `${rows.join('\n')}\n`;
}
