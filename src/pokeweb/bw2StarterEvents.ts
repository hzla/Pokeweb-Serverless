import { equalBytes, readU16, readU32, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { compileBw2Script, decompileBw2Script } from "./bw2ScriptCompiler";
import { gen5ScriptCommandOffsets } from "./gen5ScriptCommands";
import { decodeRecord, markDirty, type ProjectState } from "./projectStore";
import { commitTextBank, getTextBank } from "./textModel";
import { dexImperialDimension } from "./pokedexEntries";

const vanilla = [495, 498, 501];
const names = ["Snivy", "Tepig", "Oshawott"];

function slotTest(bytes: Uint8Array, at: number, slot: number): boolean {
  // Stack comparison of saved starter choice (0x4030) to a slot, followed by JumpIf.
  return (
    at >= 0 &&
    at + 19 <= bytes.length &&
    [9, 0x4030, 8, slot, 17, 1, 31].every((word, i) => readU16(bytes, at + 2 * i) === word) &&
    bytes[at + 14] === 255
  );
}

// Use only commands reachable from the relevant entry. The order of Alder's
// branches is Fire, Grass, else Water. Each names the rival's counterpick.
function dialogue(bytes: Uint8Array, rival: boolean, previous: number[], next: number[]): Uint8Array | undefined {
  const offsets = gen5ScriptCommandOffsets(bytes, "BW2", { entryIndices: [rival ? 3 : 0] });
  const words = offsets.filter((p) => readU16(bytes, p) === 0x57 && bytes[p + 2] === 0).sort((a, b) => a - b);
  if (words.length !== 3) return;
  const [a, b, c] = words;
  if (rival) {
    if (
      !slotTest(bytes, a - 19, 1) ||
      !slotTest(bytes, b - 19, 0) ||
      b !== a + 30 ||
      c !== b + 11 ||
      ![a, b].every((p) => readU16(bytes, p + 5) === 30 && p + 11 + readU32(bytes, p + 7) === c + 5) ||
      !offsets.includes(c + 5) ||
      readU16(bytes, c + 5) !== 0x3c ||
      readU16(bytes, c + 9) !== 5
    )
      return;
  } else {
    // Each quiz helper checks flag 0x150 before introducing the player's starter.
    if (
      !words.every(
        (p, slot) =>
          offsets.some(
            (k) => slotTest(bytes, k, slot) && readU16(bytes, k + 19) === 4 && k + 25 + (readU32(bytes, k + 21) | 0) === p - 19,
          ) &&
          readU16(bytes, p - 19) === 16 &&
          readU16(bytes, p - 17) === 0x150 &&
          offsets.includes(p + 5) &&
          readU16(bytes, p + 5) === 0x3d &&
          readU16(bytes, p + 9) === 0,
      )
    )
      return;
  }
  const slots = rival ? [2, 1, 0] : [0, 1, 2];
  const result = Uint8Array.from(bytes);
  for (const [index, p] of words.entries()) {
    const slot = slots[index],
      value = readU16(bytes, p + 3);
    if (value !== previous[slot] && value !== vanilla[slot] && value !== next[slot]) return;
    writeU16(result, p + 3, next[slot]);
  }
  return result;
}

function evolutionLines(project: ProjectState, starters: number[]): number[][] | undefined {
  const store = project.narcs.evolutions;
  const files =
    store?.rawFiles ??
    (project.originalRomBytes
      ? new NARC(new NintendoDSRom(project.originalRomBytes, { fileData: "view" }).getFileByName("a/0/1/9")).files
      : undefined);
  if (!files) return;
  const lines: number[][] = [];
  for (const starter of starters) {
    const line = new Set([starter]);
    for (const id of line) {
      const bytes = files[id],
        raw = store?.records.get(id)?.raw;
      if (!bytes || bytes.length < 42 || line.size > 32) return;
      for (let i = 0; i < Math.floor(bytes.length / 6); i++) {
        const method = raw?.["method_" + i] ?? readU16(bytes, 6 * i);
        const target = raw?.["target_" + i] ?? readU16(bytes, 6 * i + 4);
        if (method && target && target < 0x4000) line.add(target);
      }
    }
    lines.push([...line]);
  }
  return lines;
}

function partyCheck(project: ProjectState, bytes: Uint8Array, previous: number[], next: number[]): Uint8Array | undefined {
  // The retail check has three species comparisons per slot. Recompile to
  // relocate branches when the replacement has a split or shorter evolution line.
  const imported = decompileBw2Script(bytes);
  if (!imported.editable) return;
  const lines = imported.source.split("\n");
  const start = lines.findIndex((l) => l.endsWith(", entry: 3 do"));
  const at = lines.indexOf("  poke_party_get_species 0x8022, 0x8021", start);
  if (start < 0 || at < start || lines.indexOf("end", start) < at) return;
  const families = evolutionLines(project, next);
  if (!families) return;
  for (const slot of [0, 1, 2]) {
    const i = at + 1 + 7 * slot;
    const condition = lines[i]?.replace(
      /^(  jump :loc_[\da-f]+) if \(event_temp_2 != (0x[\da-f]+)\)$/,
      "$1 unless (event_temp_2 == $2)",
    );
    const match = condition?.match(/^(  (?:jump :loc_[\da-f]+ unless|if) )([() |&\w=]+)$/);
    if (
      !match ||
      !lines[i + 1]?.endsWith("if (starter_pokemon_type == 0x000" + slot + ")") ||
      lines[i + 2]?.trim() !== "event_temp_3 = 0x0001"
    )
      return;
    const ids = [...match[2].matchAll(/event_temp_2 == (0x[\da-f]+)/g)].map((m) => Number(m[1]));
    if (![previous[slot], vanilla[slot], next[slot]].includes(ids[0])) return;
    const expression = (values: number[]) =>
      values
        .map((id) => "(event_temp_2 == 0x" + id.toString(16).padStart(4, "0") + ")")
        .reduceRight((left, right) => "(" + right + " || " + left + ")");
    const guard = (expr: string) => "(" + expr + " && (starter_pokemon_type == 0x000" + slot + "))";
    if (match[2] !== expression(ids) && match[2] !== guard(expression(ids))) return;
    // A matching family skips the remaining checks, even for a different starter slot.
    const shared = families.slice(slot + 1).some((line) => line.some((id) => families[slot].includes(id)));
    const expr = expression(families[slot]);
    lines[i] = match[1] + (shared ? guard(expr) : expr);
  }
  const result = compileBw2Script(lines.join("\n")).bytes;
  if (decompileBw2Script(result).editable) return result;
}

// The English quiz expects No/No, Yes/Yes, No/Yes. Change the proposed
// measurements along with the name so the existing branches still make sense.
function quiz(project: ProjectState, slot: number, id: number, name: string): string[] | undefined {
  const raw = project.narcs.personal && decodeRecord(project, "personal", id).raw;
  if (!raw?.height || !raw.weight) return;
  const height = dexImperialDimension("height", raw.height + (slot === 1 ? 0 : 1));
  const weight = dexImperialDimension("weight", raw.weight + (slot === 0 ? 1 : 0));
  const intro = ["All righty, I'll quiz you about ", "Well, then I'll quiz you about ", "OK! I'll quiz you about "][slot];
  const title = intro + name + "!";
  return [
    (title.length <= 36 ? title : "I'll quiz you about " + name + "!") + "\\nIs " + name + "'s height " + height + "?",
    "Correct! OK, next question!\\nIs " + name + "'s weight " + weight + "?",
  ];
}

function updateText(project: ProjectState, bankId: number, isQuiz: boolean, previous: number[], next: number[]): boolean {
  if (!project.narcs.story_texts?.rawFiles[bankId]) return false;
  const original = getTextBank(project, "story_texts", bankId);
  const bank = structuredClone(original);
  let complete = true,
    changed = false;
  for (const [i, slot] of (isQuiz ? [0, 1, 2] : [0, 2, 1]).entries()) {
    const name = project.texts.banks.pokedex?.[next[slot]];
    const old = [names[slot], project.texts.banks.pokedex?.[previous[slot]], name].filter(Boolean);
    if (!name) {
      complete = false;
      continue;
    }
    const replace = (index: number, rewrite: (text: string, from: string) => string | undefined) => {
      const entry = bank[index];
      if (!entry || entry[0] !== "0_" + index) {
        complete = false;
        return;
      }
      const value = old.map((from) => rewrite(entry[1], from!)).find((v) => v !== undefined);
      if (!value) {
        complete = false;
        return;
      }
      if (value !== entry[1]) {
        entry[1] = value;
        changed = true;
      }
    };
    if (isQuiz) {
      const questions = quiz(project, slot, next[slot], name);
      if (!questions) {
        complete = false;
        continue;
      }
      replace(1 + 4 * i, (text, from) => {
        const start = text.split("\\n");
        if (
          start.length !== 2 ||
          !start[0].endsWith("quiz you about " + from + "!") ||
          !start[1].startsWith("Is " + from + "'s height ") ||
          !/ \d+'\d\d"\?$/.test(start[1])
        )
          return;
        return from === name && next[slot] === vanilla[slot] ? text : questions[0];
      });
      replace([3, 6, 11][i], (text, from) =>
        text.startsWith("Correct! OK, next question!\\nIs " + from + "'s weight ") && / \d+(?:\.\d+)? lbs\.?\?$/.test(text)
          ? from === name && next[slot] === vanilla[slot]
            ? text
            : questions[1]
          : undefined,
      );
    } else {
      replace(11 + i, (text, from) => (text === from ? name : undefined));
      replace(15 + i, (text, from) => (text === "Do you have " + from + "?" ? "Do you have " + name + "?" : undefined));
      replace(7 + i, (text, from) => {
        const prefix = "You have " + from + "! Then I will";
        const rest = text.slice(prefix.length);
        if (!text.startsWith(prefix) || !/^(?: |\\n)give(?: |\\n)you this!/.test(rest)) return;
        if (from === name) return text;
        return "You have " + name + "! Then I will\\ngive you this!" + rest.slice(rest.indexOf("you this!") + 9);
      });
    }
  }
  if (changed) commitTextBank(project, "story_texts", bankId, bank);
  return complete;
}

export function updateBw2StarterEvents(project: ProjectState, previous: number[], next: number[]): string[] {
  const store = project.narcs.scripts;
  if (project.session.baseRom !== "BW2" || !store) return [];
  const warnings: string[] = [];
  const events = [
    { zone: 439, file: 878, bank: 651, kind: "Alder" },
    { zone: 404, file: 808, bank: 633, kind: "Starter quiz" },
    { zone: 397, file: 794, bank: 626, kind: "Starter party check" },
    { zone: 44, file: 88, bank: 53, kind: "Starter gift menu" },
  ];
  for (const event of events) {
    const row = project.headers?.rows[event.zone + 1];
    const file = Number(row?.script_id ?? event.file),
      bank = Number(row?.text_bank_id ?? event.bank);
    const bytes = store.rawFiles[file];
    if (!bytes?.length) continue;
    try {
      if (event.file === 88) {
        const messages = gen5ScriptCommandOffsets(bytes, "BW2", { entryIndices: [4] })
          .filter((p) => readU16(bytes, p) === 0x3c)
          .map((p) => readU16(bytes, p + 4));
        if (![7, 8, 9, 15, 16, 17].every((id) => messages.includes(id))) throw Error("Unrecognized menu");
      } else {
        const result =
          event.file === 794 ? partyCheck(project, bytes, previous, next) : dialogue(bytes, event.file === 878, previous, next);
        if (!result) throw Error("Unrecognized event");
        if (!equalBytes(bytes, result)) {
          store.rawFiles[file] = result;
          store.records.delete(file);
          markDirty(project, "scripts", file);
        }
      }
      if ((event.file === 808 || event.file === 88) && !updateText(project, bank, event.file === 808, previous, next))
        warnings.push(event.kind + " has custom or missing text. Check story bank " + bank + ".");
    } catch {
      warnings.push("Check " + event.kind + " in script " + file + ". The original event could not be fully matched.");
    }
  }
  return warnings;
}
