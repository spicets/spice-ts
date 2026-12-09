import type { Circuit } from '../circuit.js';

export interface SaveSelection {
  readonly name: string;
  readonly line: number;
  readonly context: string;
}

const selections = new WeakMap<Circuit, SaveSelection[]>();

export function addSaveSelections(circuit: Circuit, words: readonly string[], line: number, context: string): void {
  const saves = selections.get(circuit) ?? [];
  for (const name of words) if (name.startsWith('@')) saves.push({ name, line, context });
  selections.set(circuit, saves);
}

export function saveSelections(circuit: Circuit): readonly SaveSelection[] {
  return selections.get(circuit) ?? [];
}
