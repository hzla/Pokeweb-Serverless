import { bw2CommandByName } from "./bw2ScriptCompiler/commands";
import { parseBw2Script } from "./bw2ScriptCompiler/parser";
import { BW2_SCRIPT_CONSTANTS, bw2RomScriptConstants } from "./bw2ScriptCompiler/scriptConstants";
import type { Program, Statement, Value } from "./bw2ScriptCompiler/types";
import { bw2ScriptTextEntries, BW2_SCRIPT_MESSAGE_LIMIT } from "./bw2ScriptTextModel";
import type { ProjectState } from "./projectStore";

export const interactionScenes = {
  Dialogue: 'say "Hello!"',
  "Yes or no": 'reply = ask "Ready to go?"\nif reply == ANSWER_YES\n  say "Let us go!"\nelse\n  say "Maybe later."\nend',
  "Item offer": 'reply = ask "Need supplies?"\nif reply == ANSWER_YES\n  give_item 17, 1\nelse\n  say "Safe travels!"\nend',
  "Pokémon gift": 'delivery = poke_add species: 498, level: 5\nif delivery == 0\n  say "There is no room."\nend',
  "Heal party": 'poke_party_recover_all\nsay "Your party is feeling better!"',
  "Trainer battle": "call_trainer_battle 5, 0, 0\nbattle_won = trainer_battle_is_victory\nif battle_won == 1\n  call_trainer_battle_end\nelse\n  call_trainer_lose\nend",
  "Wild battle": "call_wild_battle_ex 504, 5, 0, WILD_BATTLE_LEGENDARY_RETRY\nbattle_won = 0\nwild_battle_is_victory battle_won\nif battle_won == 1\n  call_wild_battle_end\nelse\n  call_wild_lose\nend",
};
export type SceneName = keyof typeof interactionScenes;

/** Keep inserted scenes independent of work bindings and other scenes. */
export function sceneSource(template: string, source: string) {
  const names = new Set(source.match(/\w+/g));
  return template.replace(/\b(reply|delivery|battle_won)\b/g, name => {
    let next = name;
    for (let i = 2; names.has(next); i++) next = name + "_" + i;
    return next;
  });
}

export function nestedStatements(s: Statement): Statement[][] {
  if (s.kind === "loop") return [s.body];
  if (s.kind === "if" || s.kind === "case") {
    const branches = s.kind === "if" ? s.branches : s.cases;
    return [...branches.map(b => b.body), s.otherwise];
  }
  return [];
}

export function scriptValues(project: ProjectState, program: Program) {
  const constants = new Map([...bw2RomScriptConstants(project.texts.banks), ...BW2_SCRIPT_CONSTANTS]);
  for (const b of program.bindings) {
    if (b.kind === "constant") constants.set(b.name, b.value);
    else constants.delete(b.name);
  }
  return (v?: Value) => v?.kind === "number" ? v.value : v?.kind === "name" ? constants.get(v.name) : undefined;
}

/** A replacement is confined to a parsed operand, including its sign, colon or string delimiters. */
export function operandToken(line: string, v: Value): string {
  const tail = line.slice(v.column - 1);
  if (v.kind === "text") return tail.slice(0, v.sourceLength);
  const token = (v.kind === "number" ? /^[+-]?\s*(?:0[xX][\da-fA-F]+|\d+)/ : v.kind === "symbol" ? /^:\s*\w+[?!]?/ : /^\w+[?!]?/).exec(tail);
  if (!token) throw Error("The value moved. Select the block again.");
  return token[0];
}

export type MessageOperand = { value: Value; bank?: number; id?: number };
export function messageOperands(s: Statement, resolve: ReturnType<typeof scriptValues>, bank?: number, overlay?: number): MessageOperand[] {
  const messages = (values: (Value | undefined)[], from: number | undefined) => values.flatMap(value => {
    if (!value) return [];
    const id = resolve(value);
    return [{ value, bank: from === 0x400 ? bank : from, id: id !== undefined && id >= 0 && id < BW2_SCRIPT_MESSAGE_LIMIT ? id : undefined }];
  });
  if (s.kind === "macro") {
    const k = s.keywords;
    return messages([k.message, k.before_msg, k.after_msg, k.repeat_msg, ...s.menuOptions ?? [], k.cancel], bank);
  }
  if (s.kind !== "call" || s.helperOnly) return [];
  const op = bw2CommandByName(s.name, true, overlay)?.opcode;
  if (op === undefined) return [];
  if ([0x34, 0x35, 0x38, 0x3a, 0x43, 0x45, 0x4a].includes(op)) return messages([s.args[0]], bank);
  if ([0x3c, 0x3d, 0x48, 0x49].includes(op)) {
    const from = resolve(s.args[0]);
    return messages(s.args.slice(1, op >= 0x48 ? 3 : 2), from !== undefined && from < 0x4000 ? from : undefined);
  }
  return [];
}

export function dialogueLookup(project: ProjectState) {
  const banks = new Map<number, Map<number, string | undefined>>();
  return ({ bank, id, value }: MessageOperand) => {
    if (value.kind === "text") return value.text;
    if (bank === undefined || id === undefined) return;
    if (!banks.has(bank)) {
      const texts = new Map<number, string | undefined>();
      for (const row of bw2ScriptTextEntries(project, bank)) {
        const text = row.value[1];
        texts.set(row.entry, texts.has(row.entry) && texts.get(row.entry) !== text ? undefined : text);
      }
      banks.set(bank, texts);
    }
    return banks.get(bank)!.get(id);
  };
}

export type BlockRange = { start: number; end: number; indent: string };
export function statementRange(s: Statement, lines: string[]): BlockRange | undefined {
  const end = s.endLine ?? s.sourceEnd?.line;
  if (!end || lines[s.line - 1].slice(0, s.column - 1).trim()) return;
  // Compact scripts with several statements per line stay editable in Source.
  if (lines.slice(s.line - 1, end).some(line => line.replace(/"(?:[^"\\]|\\.)*"|#.*/g, "").includes(";"))) return;
  return { start: s.line, end, indent: lines[s.line - 1].slice(0, s.column - 1) };
}

/** Change only whole statements. Drop positions use the original line numbers. */
export function editBlockLines(source: string, at: number, indent: string, insert: string, cut?: BlockRange) {
  const lines = source.split("\n");
  if (cut) {
    if (at > cut.start && at <= cut.end) throw Error("A block cannot move inside itself.");
    lines.splice(cut.start - 1, cut.end - cut.start + 1);
    if (at > cut.end) at -= cut.end - cut.start + 1;
  }
  if (insert) lines.splice(at - 1, 0, ...insert.split("\n").map(s => indent + s));
  const text = lines.join("\n");
  parseBw2Script(text);
  return { text, line: at };
}
