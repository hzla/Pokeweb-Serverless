import type { LevelScript } from "./levelScripts";
import type { LessonBindings } from "./academyExamples";

export const levelLessons = [134, 135, 136, 137];

export function lessonLevelScripts(id: number, { stage, entry }: LessonBindings): LevelScript[] {
  const first: LevelScript = { type: 1, work: stage, value: 0, entry };
  const spawn: LevelScript = { type: 2, entry: entry + 1 };
  switch (id) {
    case 134: return [first];
    case 135: return [first, { ...first, value: 1, entry: entry + 1 }];
    case 136: return [spawn];
    case 137: return [spawn, { ...first, entry: entry + 2 }];
    default: return [];
  }
}

export function missingLevelRule(id: number, bindings: LessonBindings, rows: LevelScript[]) {
  return lessonLevelScripts(id, bindings).find(expected => !rows.some(row =>
    row.entry === expected.entry && (expected.type === 1
      ? row.type === 1 && row.work === expected.work && row.value === expected.value
      : row.type === expected.type)));
}

export function describeLevelRule(row: LevelScript) {
  return row.type === 1
    ? `Type 1 · Work 0x${row.work.toString(16).toUpperCase()} · Fire when ${row.value} · Script ID ${row.entry}`
    : `Type ${row.type} · Script ID ${row.entry}`;
}
