/** Generate labels only. The pinned originals share every nonempty field script. */
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { NintendoDSRom } from "../src/nds/rom";
import { NARC } from "../src/nds/narc";
import { readU16 } from "../src/nds/binary";
import summaries from "../src/assets/data/white2ScriptSummaries.json";
import flags from "../src/assets/data/flagReference.json";
import { compileBw2Script, decompileBw2Script, bw2ScriptBytesEqual, type CompiledBw2Script } from "../src/pokeweb/bw2ScriptCompiler";
import { bw2CommandByName, bw2CommandByOpcode } from "../src/pokeweb/bw2ScriptCompiler/commands";
import { bw2MovementByOpcode } from "../src/pokeweb/bw2ScriptCompiler/movementCommands";
import { BW2_COMMAND_RESULT_OPERANDS, bw2WorkAlias } from "../src/pokeweb/bw2ScriptCompiler/workAliases";
import { globalName } from "../src/pokeweb/bw2ScriptCompiler/globalScripts";
import { bw2RomScriptConstants } from "../src/pokeweb/bw2ScriptCompiler/scriptConstants";
import { decodeGen5TextBank } from "../src/pokeweb/text";
import type { Bw2ScriptNames } from "../src/pokeweb/bw2ScriptCompiler/semanticNames";
import type { Bw2ScriptSummaryCatalog } from "../src/pokeweb/bw2ScriptSummaryTypes";
import { reviewedNames } from "./lib/bw2ReviewedScriptNames";

const [white, black, output = "src/assets/data/bw2ScriptNames.json"] = process.argv.slice(2);
if (!white || !black) throw Error("Usage: vite-node scripts/generate-bw2-script-names.ts white2.nds black2.nds [output.json]");
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
async function load(path: string, expected: string) {
  const bytes = await readFile(path);
  if (hash(bytes) !== expected) throw Error("The catalog requires clean US White 2 and Black 2 revision 0, in that order.");
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  const archive = (name: string) => new NARC(rom.getFileByName(name)).files;
  const items = decodeGen5TextBank(archive("a/0/0/2")[64]).map(row => row[1]);
  return { scripts: archive("a/0/5/6"), events: archive("a/1/2/6"), headers: archive("a/0/1/2")[0], items };
}
const w = await load(white, summaries.sourceRomSha256);
const b = await load(black, "2e6b2415354aa41471bc7617068dce059a59931bf5c4348a264f8043f297683a");
const itemNames = new Map([...bw2RomScriptConstants({ items: w.items })].map(([name, id]) => [id, name.slice(5)]));
const slug = (value: string) => value.normalize("NFD").replace(/\p{M}|['’]/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/_$/, "");
const publicFlags = new Map(flags.games.BW2.map(f => [f.id, "FLAG_" + slug(f.label)]));

function hiddenActors(rom: typeof w) {
  const result = new Map<number, Set<string>>();
  for (let p = 0; p < rom.headers.length; p += 48) {
    const file = readU16(rom.headers, p + 6), events = rom.events[readU16(rom.headers, p + 22)];
    if (!events) continue;
    for (let i = 0; i < events[5]; i++) {
      const at = 8 + events[4] * 20 + i * 36, flag = readU16(events, at + 8);
      if (!flag) continue;
      const actors = result.get(flag) ?? new Set<string>();
      actors.add(`FLAG_HIDE_NPC_${readU16(events, at)}_IN_FILE_${file}`);
      result.set(flag, actors);
    }
  }
  return result;
}
const whiteActors = hiddenActors(w), blackActors = hiddenActors(b);
function flagName(id: number) {
  if (publicFlags.has(id)) return publicFlags.get(id);
  const actors = whiteActors.get(id), other = blackActors.get(id);
  if (actors?.size === 1 && other?.size === 1 && other.has([...actors][0])) return [...actors][0];
}

// A name describes an actual effect within this helper. Prefer gameplay
// commands over setup, waits, boilerplate, or effects in a called helper.
type Instruction = CompiledBw2Script["instructions"][number];
const actions: Record<string, string> = {
  call_trainer_battle: "start_trainer_battle", call_trainer_multi_battle: "start_multi_battle",
  call_trainer_battle_end: "finish_trainer_battle", call_wild_battle: "start_wild_battle",
  poke_party_recover_all: "heal_party", poke_party_add: "give_pokemon", poke_party_add_ex: "give_custom_pokemon",
  poke_party_add_n_poke: "give_ns_pokemon", actor_delete: "remove_npc", actor_add: "spawn_npc",
  actor_set_g_pos: "position_npc", player_get_g_pos: "check_player_position", player_get_dir: "check_player_facing",
  msg_system: "show_system_message", msg_system_async: "start_system_message", msg_multi: "show_multi_message",
  msg_info: "show_info_box", msg_scream: "show_shout", yes_no_win: "ask_yes_no",
  list_menu_init_top_right: "show_choice_menu", list_menu_init_top_left: "show_choice_menu",
  map_change_core: "warp_player", map_change_warp: "use_map_warp", ev_camera_move_to: "move_camera",
  ev_camera_move_to_default: "restore_camera", poke_party_get_count: "check_party_size",
  trainer_card_get_sex: "check_player_gender", rtc_get_week_day: "check_weekday", rtc_get_season: "check_season",
  item_sub: "take_item", item_add: "add_item", item_check_count: "check_item_count", player_get_ex_state: "check_player_state",
  call_poke_select: "select_pokemon", call_poke_name_input: "name_pokemon", call_poke_move_replace: "replace_move",
  word_set_player_name: "insert_player_name", actor_walk_route: "walk_to_tile", game_get_version: "check_game_version",
};
function helperName(body: Instruction[]) {
  const effects = body.map(i => {
    const [first, second] = i.operands;
    const command = bw2CommandByOpcode(i.opcode, i.dispatchId)?.name;
    if (!command) return;
    if (i.opcode === 28) return globalName(first)?.slice(7).toLowerCase() ?? "call_global_" + first;
    if (i.opcode === 0x64) return first === 255 ? "move_player" : first < 0x4000 ? "move_npc_" + first : "move_actor";
    if (i.opcode === 0x3c || i.opcode === 0x3d) return second < 0x4000 ? "show_message_" + second : "show_dialogue";
    if (i.opcode === 0x23 || i.opcode === 0x24) return (i.opcode === 0x23 ? "set_flag" : "clear_flag") + (first < 0x4000 ? "_" + first : "");
    if (i.opcode === 0x28 && first >= 0x4000 && first < 0x8000) return "set_" + bw2WorkAlias(first).name;
    if (i.opcode < 0x34 || /^(cmd_|debug_|wait_|word_set_|msg_win_|msg_wait_|close_|fade_|play_sound|face_player|ev_camera_wait)/.test(command)) return;
    return command;
  }).filter((s): s is string => !!s);
  const priorities = [/battle$|battle_ex$|^poke_party_(add|recover)|^give_|^receive_|^item_(add|sub)|^map_change|^open_shop|^call_(?!global)/,
    /^list_menu_|^yes_no_win|^actor_(add|delete|pair)|^ev_camera_move|^poke_|^trainer_|^player_|^call_global_/,
    /^move_|^show_|^msg_|^bgm_|^pv_play/];
  const effect = priorities.map(pattern => effects.find(s => pattern.test(s))).find(Boolean) ?? effects[0];
  if (!effect) return;
  if (actions[effect]) return actions[effect];
  if (/^(show_|set_|clear_|move_)/.test(effect)) return effect;
  return "handle_" + effect;
}

function movementName(c: CompiledBw2Script, offset: number, end: number) {
  const actions: string[] = [];
  for (let at = offset; at + 4 <= end; at += 4) {
    const opcode = readU16(c.bytes, at), count = readU16(c.bytes, at + 2);
    if (opcode === 0xfe) break;
    const action = bw2MovementByOpcode(opcode);
    if (!action) return;
    actions.push(action.name + (count === 1 ? "" : "_" + count));
  }
  if (!actions.length) return;
  const actors = new Set(c.relocations.filter(r => r.kind === "movement" && r.targetOffset >= offset && r.targetOffset < end)
    .map(r => readU16(c.bytes, r.operandOffset - 2)));
  const [actor] = actors;
  const prefix = actors.size !== 1 ? "path" : actor === 255 ? "player" : actor === 254 ? "companion" : actor < 0x4000 ? "npc_" + actor : "actor";
  return prefix + "_" + actions.slice(0, 3).join("_then_");
}

const resultNames: Record<number, string> = {
  0x47: "player_choice", 0xb2: "menu_choice", 0xae: "menu_choice", 0x6e: "player_facing", 0x6a: "spawn_flag",
  0x8d: "battle_won", 0x97: "trainer_defeated", 0xb7: "has_space", 0xb8: "has_items", 0xba: "is_tm_or_hm",
  0xcb: "random_roll", 0xcf: "weekday", 0xd5: "has_badge", 0xe1: "player_gender", 0x103: "party_count",
  0x10c: "gift_added", 0x10f: "egg_added", 0x177: "wild_battle_won", 0x178: "encounter_result", 0x2af: "difficulty",
};
function workNames(c: CompiledBw2Script) {
  const roles = new Map<number, Set<string>>();
  const record = (id: number, role: string) => {
    if (!(id >= 0x4000 && id < 0x4010 || id >= 0x8008 && id < 0x800c || id === 0x8010 || id >= 0x8020 && id < 0x8060)) return;
    const names = roles.get(id) ?? new Set<string>();
    names.add(role);
    roles.set(id, names);
  };
  for (const { opcode, operands } of c.instructions) {
    const [first, second] = operands;
    if (opcode === 0x68) { record(first, "player_x"); record(second, "player_z"); continue; }
    const index = BW2_COMMAND_RESULT_OPERANDS[opcode] ?? ({ 0x6e: 0, 0x6a: 1, 0xba: 1, 0xae: 4 } as Record<number, number>)[opcode];
    if (index !== undefined && resultNames[opcode]) record(operands[index], resultNames[opcode]);
    // Ignore comparisons, reads, and clearing a scratch slot. An unrelated
    // writer disqualifies the slot across the entire member.
    else if (opcode === 0x28 && second === 0) continue;
    else if ([9, 0x10, 0x19, 0x1a, 0x23, 0x24, 0x64].includes(opcode)) continue;
    else for (const value of operands) record(value, "");
  }
  return [...roles].flatMap(([id, names]) => names.size === 1 && !names.has("") ? [[id, [...names][0]] as const] : []);
}

const catalog: Record<number, { sha256: string } & Partial<Record<keyof Bw2ScriptNames, Record<number, string>>>> = {};
const counts = { helpers: 0, movements: 0, works: 0, flags: 0 };
for (const [file, bytes] of w.scripts.entries()) {
  const member = (summaries as unknown as Bw2ScriptSummaryCatalog).files[file];
  const variant = member.variants[0];
  if (!variant || !variant.routines.length) continue;
  if (member.variants.length !== 1 || hash(bytes) !== member.sha256 || hash(b.scripts[file]) !== member.sha256)
    throw Error("Unexpected script version in file " + file);
  const overlayId = variant.overlay ?? undefined;
  const { source } = decompileBw2Script(bytes, { overlayId });
  const c = compileBw2Script(source);
  const names: Record<string, Record<number, string>> = {};
  const used = new Set(source.match(/\b[A-Za-z_]\w*/g));
  const add = (group: keyof typeof counts, id: number, name?: string) => {
    if (!name || names[group]?.[id]) return;
    let unique = name;
    for (let i = 2; used.has(unique) || bw2CommandByName(unique, true, overlayId); i++) unique = name + "_variant_" + i;
    used.add(unique);
    (names[group] ??= {})[id] = unique;
    counts[group]++;
  };
  const reviewed = reviewedNames[file] ?? {};
  for (const group of Object.keys(reviewed) as (keyof typeof counts)[])
    for (const [id, name] of Object.entries(reviewed[group]!)) add(group, Number(id), name);

  for (const block of c.codeBlocks ?? []) {
    if (!c.helpers.some(h => h.offset === block.offset)) continue;
    const body = c.instructions.filter(i => i.offset >= block.offset && i.offset < block.endOffset);
    add("helpers", block.offset, helperName(body));
  }
  for (const block of c.movementBlocks ?? []) {
    add("movements", block.offset, movementName(c, block.offset, block.endOffset));
  }
  for (const [id, name] of workNames(c)) if (source.includes("work :" + bw2WorkAlias(id).name + ",")) add("works", id, name);
  for (const match of source.matchAll(/\bgive_item_once item: (\d+), quantity: \d+, flag: (\d+)/g)) {
    const item = Number(match[1]), flag = Number(match[2]);
    if (itemNames.has(item) && w.items[item] === b.items[item]) add("flags", flag, "FLAG_RECEIVED_" + itemNames.get(item));
  }
  for (const i of c.instructions) if ([0x10, 0x23, 0x24, 0x25].includes(i.opcode)) add("flags", i.operands[0], flagName(i.operands[0]));
  if (c.helpers.some(helper => !names.helpers?.[helper.offset])) throw Error("Missing helper in file " + file);
  if (!Object.keys(names).length) continue;
  catalog[file] = { sha256: member.sha256, ...names };
}

// Different NPCs can give the same item. Keep flag constants unambiguous
// when someone copies a gift from one file to another.
const flagIds = new Map<string, Set<string>>();
for (const member of Object.values(catalog)) for (const [id, name] of Object.entries(member.flags ?? {})) {
  const ids = flagIds.get(name) ?? new Set();
  ids.add(id);
  flagIds.set(name, ids);
}
for (const [file, { helpers, movements, flags, works }] of Object.entries(catalog)) {
  const names = { helpers, movements, flags, works };
  for (const [id, name] of Object.entries(names.flags ?? {})) {
    if (flagIds.get(name)!.size > 1) names.flags![Number(id)] = name + "_" + id;
  }
  const bytes = w.scripts[Number(file)];
  const overlayId = (summaries as unknown as Bw2ScriptSummaryCatalog).files[file].variants[0].overlay ?? undefined;
  const named = decompileBw2Script(bytes, { overlayId, names });
  if (!bw2ScriptBytesEqual(compileBw2Script(named.source).bytes, bytes)) throw Error("Round trip failed for file " + file);
  for (const group of Object.values(names)) for (const name of Object.values(group ?? {}))
    if (!new RegExp("\\b" + name + "\\b").test(named.source)) throw Error("Unused name in file " + file + ": " + name);
}
await writeFile(output, JSON.stringify(catalog, null, 2) + "\n");
console.log("Named files", Object.keys(catalog).length, counts);
