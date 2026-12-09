import type { Circuit } from '../circuit.js';

export interface SaveSelection {
  readonly name: string;
  readonly line: number;
  readonly context: string;
}

const selections = new WeakMap<Circuit, SaveSelection[]>();

export function addSaveSelections(circuit: Circuit, line: number, context: string): void {
  const saves = selections.get(circuit) ?? [];
  // Use complete operands: tokenization separates parentheses from a malformed suffix.
  const directive = context.split(/[;$]/, 1)[0];
  for (const match of directive.matchAll(/(?:^|[\s,])(@[^\s,]+)/g)) {
    saves.push({ name: match[1], line, context });
  }
  selections.set(circuit, saves);
}

export function saveSelections(circuit: Circuit): readonly SaveSelection[] {
  return selections.get(circuit) ?? [];
}
