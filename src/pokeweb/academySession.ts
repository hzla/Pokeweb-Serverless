import { levelLessons, lessonLevelScripts, missingLevelRule, describeLevelRule } from "./academyLevelScripts";
import { mapLevelScripts, type LevelScript } from "./levelScripts";
import { parseBw2Script } from "./bw2ScriptCompiler/parser";
import { GIVE_ITEM_ONCE_GLOBAL } from "./bw2ScriptCompiler/macros";
import { scanGen5InGameTrades } from "./ingameTradeModel";
import { SaveDocument } from "./save/document";
import { EventWork } from "./save/eventWork";
import { getTestBattleConfigForProject, loadTestBattleSave } from "./testBattle";
import { pokemonOverworldSpriteSpecies, preparePokemonOverworldSprites } from "./pokemonOverworldSprites";
import { supportsPokeAdd } from "./pokeAddRuntime";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { BW2_NARCS, headerDefinitionsFor } from "./constants";
import { createNarcStore, type ProjectState } from "./projectStore";
import { activeRomMatchesProject, loadActiveRomBytes } from "./persistence";
import { resolveBw2ScriptOverlay, prepareBw2ScriptOverlayContext } from "./bw2ScriptOverlayContext";
import { parseHeaders } from "./headerModel";
import { getOverworldScene, type OverworldScene } from "./overworldModel";
import { availableHiddenItemSlot,hiddenItemReward,loadHiddenItemTable,placeHiddenItem } from "./hiddenItemModel";
import { readU16 } from "../nds/binary";
import { globalCallers, globalTarget as resolveGlobal, scriptGlobals } from "./bw2ScriptGlobals";
import { globalName } from "./bw2ScriptCompiler/globalScripts";
import {decodeRecord} from "./projectStore";
import {detectStartersFromScriptBytes} from "./starterModel";
import {academySpeciesName,battlePrizes,advancedFlags,advancedStages,onLoad,guardLessons,stationary,trainerPlacements,textRepairs,partnerPresets,partnerSprites,partnerTrainerIds} from "./academyAdvanced";
import { suggestItemFlag,usedEventFlags } from "./overworldShortcutModel";
import { compileBw2ProjectScript, decompileBw2ProjectScript } from "./bw2ScriptModel";
import { decompileBw2Script, compileBw2Script, Bw2ScriptCompileError } from "./bw2ScriptCompiler";
import { bw2CommandByOpcode } from "./bw2ScriptCompiler/commands";
import { appendBw2ScriptText, bw2ScriptTextEntries, updateBw2ScriptText } from "./bw2ScriptTextModel";
import { exampleTexts, lessonExample } from "./academyExamples";
import { lessonById } from "./scriptLessons";
import { gen5HeightAt } from "./gen5MapHeightGeneration";
import { readGen5MapBin } from "./gen5MapImportFormats";
import type { TestLocation } from "./testLocation";

export type Point = { x: number; y: number };
export type Room = ReturnType<typeof readRoom>;
export type LessonSession = Awaited<ReturnType<typeof openLesson>>;
export type PracticeActor = Point & {
  sprite: number;
  direction: number;
  script: number;
  movement: number;
  limitX: number;
  limitY: number;
  flag: number;
};
export type LessonDraft = {
  levels?: LevelScript[];
  response?:number;
  code: string;
  texts: string[];
  actors: PracticeActor[];
  selected: number;
  point: Point;
  added: boolean;
  linked: boolean;
  width: number;
  height: number;
  quantity: number;
  item: number;
  sight: number;
  target: number;
  slot: number;
  returnTarget?: number;
  returnSlot?: number;
  preset: string;
};
const existing = [117,125,1, 2, 6, 8, 9, 22, 23, 36,51,52,53,67,69,77,78];
export function practiceCopy(project: ProjectState): ProjectState {
  // Only the immutable export base is shared. Unapplied drafts stay in the editor.
  const copy = structuredClone({
    ...project,
    originalRomBytes: undefined,
    romHistory: undefined,
    scriptSources: undefined,
    actionChangelog: undefined,
  }) as ProjectState;
  copy.originalRomBytes = project.originalRomBytes;
  return copy;
}
export async function prepareAcademy(project: ProjectState, lessonId?: number) {
  if (project.session.baseRom !== "BW2") throw new Error("Load Black 2 or White 2 for scripting lessons.");
  const p = practiceCopy(project);
  p.bw2ScriptEditor = undefined;
  if (!p.originalRomBytes && (await activeRomMatchesProject(project))) p.originalRomBytes = await loadActiveRomBytes();
  if (!p.originalRomBytes) throw new Error("Reconnect your source ROM to play a lesson.");
  const rom = new NintendoDSRom(p.originalRomBytes, { fileData: "view" });
  for (const { name, path } of [...headerDefinitionsFor("BW2"), ...BW2_NARCS]) {
    if (!["headers", "story_texts", "scripts", "maps", "matrix", "overworlds", "trdata", ...(lessonId===112?["ingame_trades"]:[])].includes(name) || p.narcs[name]) continue;
    const file = rom.fileId(path);
    p.narcs[name] = createNarcStore(name, path, file, new NARC(rom.files[file]));
    p.session.fileIds[name] = file;
  }
  await prepareBw2ScriptOverlayContext(p);
  p.headers ??= parseHeaders(p);
  return p;
}

function tile(scene: OverworldScene, { x, y }: Point) {
  const map = scene.maps.find((t) => !t.empty && !t.missing && x >= t.x && y >= t.y && x < t.x + t.width && y < t.y + t.height);
  if (map) return { map, index: (y - map.y) * map.width + x - map.x };
}
export function freeTile(scene: OverworldScene, pos: Point, allowRoutePath = false) {
  const t = tile(scene, pos);
  if (!t || (t.map.layer3[t.index] & 1)) return false;
  const terrain = t.map.layer2[t.index];
  if (terrain !== 0 && !(allowRoutePath && terrain === 3)) return false;
  return ![...scene.npcs, ...scene.furniture, ...scene.warps, ...scene.triggers].some(
    (e) =>
      pos.x >= e.x && pos.y >= e.y && pos.x < e.x + ("width" in e ? e.width : 1) && pos.y < e.y + ("height" in e ? e.height : 1),
  );
}
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
function adjacent(scene: OverworldScene, pos: Point, occupied: Point[] = [], allowRoutePath = false) {
  const { x, y } = pos;
  const spots = [
    { x, y: y + 1, facing: "up" },
    { x, y: y - 1, facing: "down" },
    { x: x - 1, y, facing: "right" },
    { x: x + 1, y, facing: "left" },
  ] as const;
  return spots.find((s) => freeTile(scene, s, allowRoutePath) && !occupied.some((other) => same(s, other)));
}
function readRoom(p: ProjectState, row: number) {
  const h = p.headers!.rows[row],
    file = Number(h.script_id),
    bank = Number(h.text_bank_id);
  const scene = getOverworldScene(p, Number(h.overworlds_id ?? h.map_id), row);
  const footer = Number(scene.raw.footer_length);
  const events = p.narcs.overworlds!.rawFiles[scene.overworldId];
  if (footer && events.subarray(events.length - footer).some(Boolean)) throw Error("Custom map events.");
  const level = p.narcs.scripts!.rawFiles[Number(h.level_script_id)];
  if (
    !level ||
    level.some(Boolean) ||
    scene.triggers.length ||
    scene.npcs.length > 20 ||
    scene.maps.length !== 1 ||
    !scene.warps.some((w) => !w.isRail)
  )
    throw Error("Use a simple room.");
  const imported = decompileBw2ProjectScript(p, file);
  if (!imported.editable) throw Error("Read-only script.");
  const source = imported.source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n")
    .trimEnd();
  const entry = compileBw2Script(source).entries.length + 1;
  const messages = bw2ScriptTextEntries(p, bank);
  if (messages.some((m, i) => m.block !== 0 || m.entry !== i || m.value[0] !== `0_${i}`)) throw Error("Complex message bank.");
  const speakers = scene.npcs.flatMap((n) => {
    const prefix = "npc_" + n.index + "_";
    const script = scene.raw[prefix + "script_id"];
    if (scene.raw[prefix + "overworld_flag"] || !script || n.z !== 0 || !adjacent(scene, n)) return [];
    const match = [
      ...source.matchAll(/^script :\w+, entry: (\d+) do\s+lock\s+say message: (\d+)\s+finish_interaction\s+end/gm),
    ].find((x) => Number(x[1]) === script);
    if (!match || !messages[Number(match[2])]) return [];
    return [{ npc: n, script, message: Number(match[2]), snippet: match[0] }];
  });
  const speaker = speakers.find((s) => !scene.raw["npc_" + s.npc.index + "_movement_permissions"]);
  if (
    !speaker ||
    new Set(speakers.map((v) => v.script)).size < 2 ||
    entry >= 1999 ||
    messages.length > 1000 ||
    scene.npcs.some((n) => n.overworldId >= 253)
  )
    throw Error("Two local conversations are needed.");
  const spots: Point[] = [];
  for (let y = 0; y < scene.height; y++)
    for (let x = 0; x < scene.width; x++) {
      if (
        freeTile(scene, { x, y }) &&
        freeTile(scene, { x, y: y + 1 }) &&
        freeTile(scene, { x: x + 1, y }) &&
        freeTile(scene, { x: x - 1, y })
      )
        spots.push({ x, y });
    }
  const distance = (a: Point) => Math.abs(a.x - speaker.npc.x - 2) + Math.abs(a.y - speaker.npc.y);
  spots.sort((a, b) => distance(a) - distance(b));
  if (spots.length < 2) throw Error("No open practice tiles.");
  const door = scene.warps.find((w) => !w.isRail && adjacent(scene, w))!;
  if (!door) throw Error("The exit is blocked.");
  return {
    scene,
    source,
    entry,
    file,
    bank,
    speaker,
    speakers,
    door,
    spot: spots[0],
    messages: messages.map((m) => m.value[1]),
    zone: h.index,
    level: Number(h.level_script_id),
  };
}
function rooms(p: ProjectState, needsLevel: boolean) {
  const rows = Object.keys(p.headers!.rows).map(Number);
  const result: Room[] = [];
  const priority = [323, 128, 135, 92, 442, 415];
  for (const row of new Set([...priority.map((z) => rows.find((k) => p.headers!.rows[k].index === z)), ...rows])) {
    if (row === undefined) continue;
    try {
      const h = p.headers!.rows[row];
      if (
        !Number(h.matrix_id) ||
        result.some(
          (r) => r.file === h.script_id || r.bank === h.text_bank_id || r.scene.overworldId === (h.overworlds_id ?? h.map_id),
        )
      )
        continue;
      const room = readRoom(p, row);
      if (needsLevel && (mapLevelScripts(p, row).readOnly || room.entry > 1997)) continue;
      result.push(room);
      if (result.length === 2) break;
    } catch {
      /* Modified maps can be unsupported. Try the next self-contained room. */
    }
  }
  if (!result.length) throw Error("No editable room with two NPCs with local scripts, free floor tiles and a door was found.");
  return result;
}
function routeSignRoom(p: ProjectState, fallback: Room) {
  const zone = 437; // Route 19 entrance from Aspertia City
  const pair = Object.entries(p.headers!.rows).find(([, header]) => header.index === zone);
  if (!pair) throw Error("The Route 19 entrance could not be found.");
  const [row, header] = pair;
  const scene = getOverworldScene(p, Number(header.overworlds_id ?? header.map_id), Number(row));
  const file = Number(header.script_id), bank = Number(header.text_bank_id);
  const imported = decompileBw2ProjectScript(p, file);
  if (!imported.editable) throw Error("The Route 19 script is read-only.");
  const source = imported.source.split("\n").filter(line => !line.trimStart().startsWith("#")).join("\n").trimEnd();
  const entries = compileBw2Script(source).entries;
  const messages = bw2ScriptTextEntries(p, bank);
  const roadEntries = new Set([...source.matchAll(/^script :\w+, entry: (\d+) do\n  lock\n  read_sign [^\n]+style: :road/gm)].map(match => Number(match[1])));
  const door = scene.warps.find(warp => !warp.isRail);
  const sign = door && scene.furniture.filter(event => roadEntries.has(event.script) && adjacent(scene, event, [], true))
    .sort((a, b) => Math.abs(a.x - door.x) + Math.abs(a.y - door.y) - Math.abs(b.x - door.x) - Math.abs(b.y - door.y))[0];
  if (!sign || !door || messages.some((message, i) => message.value[0] !== "0_" + i)) {
    throw Error("No editable road sign was found near the entrance to Route 19.");
  }
  return {
    sign,
    room: { ...fallback, scene, zone, door, spot: { x: sign.x, y: sign.y }, source, file, bank,
      entry: entries.length + 1, messages: messages.map(message => message.value[1]), level: Number(header.level_script_id) },
  };
}
function warpEndpoint(project: ProjectState, zone: number, slot: number) {
  const row = Object.entries(project.headers!.rows).find(([, header]) => header.index === zone);
  if (!row || slot < 0) return;
  const [rowId, header] = row;
  const scene = getOverworldScene(project, Number(header.overworlds_id ?? header.map_id), Number(rowId));
  const door = scene.warps[slot];
  if (door) return { scene, zone, door };
}
export function newActor(point: Point, script: number, sprite = 20): PracticeActor {
  return { ...point, sprite, direction: 1, script, movement: 0, limitX: 0, limitY: 0, flag: 0 };
}
export async function openLesson(project: ProjectState, id: number) {
  const p = await prepareAcademy(project,id);
  if (id === 103 && !supportsPokeAdd(p)) throw Error("This lesson requires US Black 2 or White 2 revision 0.");
  let spriteError: string | undefined;
  if (id === 133) {
    try { await preparePokemonOverworldSprites(p); }
    catch (error) { spriteError = error instanceof Error ? error.message : String(error); }
  }
  const [practiceRoom, second] = rooms(p, levelLessons.includes(id) || onLoad.includes(id));
  const routeSign = id === 5 ? routeSignRoom(p, practiceRoom) : undefined;
  const room = routeSign?.room ?? practiceRoom;
  if (!second && [23, 27, 28, 50,98,99,114,126,130,131, ...levelLessons].includes(id)) throw Error("A second editable room is required for travel.");
  const destination = second ?? room;
  if (id===127 && (p.narcs.trdata!.fileCount<=5 || !decodeRecord(p,"trdata",5).raw?.num_pokemon))
    throw Error("The trainer comparison needs a team for trainer 5.");
  if (id === 104 && partnerTrainerIds.some(trainer => trainer >= p.narcs.trdata!.fileCount || !decodeRecord(p, "trdata", trainer).raw?.num_pokemon)) {
    throw Error("This lesson needs Nimbasa’s partner and opponent trainer records.");
  }
  const needsFlag = [126,127,128,131,133,136,137].includes(id) || id === 104 || advancedFlags.includes(id)||[8, 11, 12, 13, 15, 18, 19, 21, 29, 30, 31, 32, 39, 41, 42, 50].includes(id);
  const twoFlags = id === 126 || id === 111 || id === 65 || id === 104 || battlePrizes.includes(id);
  const flags = id === 60 || twoFlags ? usedEventFlags(p) : undefined;
  let flag = needsFlag ? suggestItemFlag(p,flags) : undefined;
  if (id === 9 || id === 78) {
    flag = availableHiddenItemSlot(p)?.flag;
    if (flag === undefined) {
      const preview = practiceCopy(p);
      const table = await loadHiddenItemTable(preview);
      const index = placeHiddenItem(preview, table, room.scene, { ...room.spot, height: 0, itemId: 17, quantity: 1 });
      const { script } = getOverworldScene(preview, room.scene.overworldId, room.scene.headerRowId).furniture[index];
      flag = hiddenItemReward(preview, script)?.flag;
    }
    if (!flag) throw Error("No collection flag is available for this hidden item.");
  }
  if (twoFlags && flag) flags!.set(flag, "Reserved for this lesson");
  const spare = twoFlags ? suggestItemFlag(p, flags) : undefined;
  if(twoFlags && !spare)throw Error("Two separate flags are required.");
  if (!flag && needsFlag) throw Error("No unreferenced saved flag was found for this lesson.");
  // Prefer a saved work ID with no literal references, even in opaque scripts.
  // This is a practice-only heuristic. Native code can also use these IDs.
  const used = new Set<number>();
  if (id===131 || advancedStages.includes(id)||[20, 21, 24, 25, 26, 34, 48, 50].includes(id))
    for (const bytes of p.narcs.scripts!.rawFiles) {
      for (let i = 1; i < bytes.length; i++) if (bytes[i] === 0x40 || bytes[i] === 0x41) used.add((bytes[i] << 8) | bytes[i - 1]);
    }
  // Persistent Season can reserve 0x41AE without referencing it in a field script.
  let stage = levelLessons.includes(id) ? 0x41ad : 0x41ae;
  while (stage > 0x4000 && used.has(stage)) stage--;
  if (stage === 0x4000) throw Error("No unreferenced stage variable found.");
  const starters=id===57?(p.starters?.speciesIds??detectStartersFromScriptBytes(p.narcs.scripts!.rawFiles[854]??new Uint8Array())??[495,498,501]):undefined;
  let duo:number|undefined, rematch:number|undefined;
  if([68,69,71,74,75].includes(id)){
    for(let i=1;i<p.narcs.trdata!.fileCount;i++){
      const tr=decodeRecord(p,"trdata",i).raw;
      if(!tr||tr.num_pokemon<2)continue;
      if(tr.battle_type_1===1)duo??=i;
      if(tr.battle_type_1===0&&i!==5)rematch??=i;
      if(duo&&rematch)break;
    }
    if(id===74?!rematch:!duo)throw Error("No suitable trainer team found.");
  }
  if(guardLessons.includes(id)&& (room.scene.translateX||room.scene.translateY))throw Error("Practice needs a room with local tile coordinates.");
  const teams:number[] = [];
  if (id === 107 || id === 115) {
    const bySize = new Map<number,number>();
    for (let i=1; i<p.narcs.trdata!.fileCount && bySize.size<3; i++) {
      const tr=decodeRecord(p,"trdata",i).raw;
      if (tr?.battle_type_1===0 && tr.num_pokemon>=1 && tr.num_pokemon<=3 && !bySize.has(tr.num_pokemon)) bySize.set(tr.num_pokemon,i);
    }
    if (bySize.size<3) throw Error("This lesson needs singles trainers with one, two and three Pokémon.");
    teams.push(bySize.get(1)!,bySize.get(2)!,bySize.get(3)!);
  }
  const trades:number[] = [], offers:number[][] = [];
  if (id === 112) {
    const records = scanGen5InGameTrades(p);
    for (const index of [26,29]) {
      const t = records.find(record => record.fileId === index);
      if (!t || t.requestedGender!==2 || ![t.requestedSpeciesId,t.givenSpeciesId].every(n=>n>0 && n<=649))
        throw Error("This lesson needs unrestricted Pokémon trades in records 26 and 29.");
      trades.push(index);
      offers.push([t.requestedSpeciesId,t.givenSpeciesId]);
    }
  }
  if (id === 106) {
    const {scene}=room;
    let center:Point|undefined;
    for (let y=1;y<scene.height-1 && !center;y++) {
      for (let x=1;x<scene.width-1;x++) {
        if (triggerFits(scene,{x:x-1,y:y-1},3,3)) { center={x,y}; break; }
      }
    }
    if (!center) throw Error("This guide needs three by three open floor tiles.");
    room.spot=center;
  }
  const trace = id === 63 ? await flagComparison(p, flag!) : lessonTrace(id,p,room,destination,stage,flag,flags,duo);
  const base = [50,114,130,131].includes(id) ? Math.max(room.messages.length, destination.messages.length) : room.messages.length,
    more = (existing.includes(id) && id!==125) || id === 3 ? [] : exampleTexts(id);
  const actor = Math.max(...room.scene.npcs.map((n) => n.overworldId)) + 1;
  const destinationId = Math.max(...destination.scene.npcs.map(n=>n.overworldId))+1;
  const bindings = {
    ...(id===130 ? {destinationActor:destinationId===actor?destinationId+1:destinationId}:{}),
    ...(id===132 ? {originalName:room.speaker.snippet.match(/script :(\w+)/)![1]}:{}),
    ...(id>=105?{teams,trades,offers,zone:room.zone,globalX:room.spot.x+room.scene.translateX}:{}),
    ...(id>50?{duo,rematch,spare,starters}:{}),
    entry: room.entry,
    actor,
    other: room.speaker.npc.overworldId,
    flag: flag ?? 0,
    stage,
    messages: Array.from({ length: Math.max(7,more.length) }, (_, i) => base + i),
    destination: {
      zone: destination.zone,
      x: destination.spot.x + destination.scene.translateX,
      y: destination.spot.y + destination.scene.translateY,
    },
    ...room.spot,
  };
  const example = lessonExample(id, bindings);
  if (id === 125) {
    example.change = `script :visitor, entry: ${room.entry} do\n  lock\n  say ${base+1}\n  finish_interaction\nend`;
    example.start = room.speaker.snippet+"\n\n# Append the new NPC’s entry here";
    example.solution = room.speaker.snippet+"\n\n"+example.change;
  }
  if(id===106||guardLessons.includes(id)){
    if(!room.source.includes("movement_alignment "))room.source=room.source.replace("preserve_layout","preserve_layout\nmovement_alignment 2");
    example.definitions=example.definitions.replace("movement_alignment 2\n","");
  }
  const actors: PracticeActor[] = [];
  if (!stationary.includes(id)&&![133,117,51,52,53,77,78,98,1, 2, 5, 6, 8, 9, 22, 23, 24, 25, 26, 34, 48].includes(id))
    actors.push(newActor(room.spot, id === 3 || trainerPlacements.includes(id) ? room.speaker.script : room.entry));
  if (id===106) actors[0]=newActor({x:room.spot.x-1,y:room.spot.y-1},room.speaker.script);
  if ([19, 41,61,66,84,85,136,137].includes(id)) actors[0].flag = bindings.flag;
  if (id === 104) {
    actors[0] = newActor(room.spot, room.entry + 1, partnerSprites.Rosa);
    actors.push(newActor({ x: room.spot.x + 1, y: room.spot.y }, room.entry + 1, partnerSprites.Nate));
    actors[0].flag = bindings.flag;
    actors[1].flag = bindings.spare!;
  }
  if(id===125) actors[0].script=room.speaker.script;
  if(id===126) actors[0].flag=bindings.flag;
  if(id===126||id===129) actors.push({...newActor({...room.spot,x:room.spot.x+1},room.entry+1,22),flag:id===126?spare!:0});
  if(id===58||id===65)actors.push(newActor({...room.spot,x:room.spot.x+1},room.entry+Number(id===65),22));
  const point = [22, 23, 26].includes(id) ? room.door : [1,51,52,53,117].includes(id) ? room.speaker.npc : room.spot;
  const triggerPoint = id === 24 ? [
    point,
    { x: point.x - 1, y: point.y },
    { x: point.x, y: point.y - 1 },
    { x: point.x + 1, y: point.y },
    { x: point.x, y: point.y + 1 },
  ].find(candidate => triggerFits(room.scene, candidate, 2, 2) && outsideTrigger(room.scene, candidate, 2, 2)) : undefined;
  const texts = room.messages.slice();
  while (texts.length < base) texts.push("");
  const draft: LessonDraft = {
    ...(levelLessons.includes(id) ? { levels: [] } : {}),
    ...(trace?{response:-1}:{}),
    actors,
    selected: 0,
    point: triggerPoint ?? { x: point.x, y: point.y },
    texts: [...texts, ...more],
    code: existing.includes(id) && id!==125 ? room.speaker.snippet : example.start,
    added: id !== 3 && id !== 133,
    linked: id===77||id===78,
    width: id===106?2:1,
    height: 1,
    quantity: 1,
    item: 17,
    sight: id===67?0:1,
    target: id === 22 ? -1 : room.door.targetZone,
    slot: id === 22 ? -1 : room.door.targetWarpId,
    ...(id === 23 ? { returnTarget: -1, returnSlot: -1 } : {}),
    preset: id === 104 ? "nate-grass" : id===57?"fire":[33, 34, 35,97,100].includes(id) ? "hurt" : "fresh",
  };
  let globalTarget = "Backing file unavailable for this ROM.";
  if (id === 129) {
    const target = resolveGlobal(p, scriptGlobals(p, room.file), 2805);
    if (target) globalTarget = `File ${target.fileId} · entry ${target.entry}`;
  }
  const lesson = { ...lessonById(id) };
  const values: Record<string, number | string | undefined> = {
    script: room.speaker.script, name: room.speaker.snippet.match(/script :(\w+)/)?.[1],
    message: room.speaker.message, npc: room.speaker.npc.overworldId,
    base, m1: base + 1, m2: base + 2, entry: room.entry, entry2: room.entry + 1,
    zone: room.zone, ow: room.scene.overworldId, level: room.level,
    door: room.door.index, target: room.door.targetZone,
    second: destination.zone, returnWarp: destination.door.index, travel: example.travel,
    actor, actor2: actor + 1, other: bindings.other, destinationActor: bindings.destinationActor,
    x: room.spot.x, right: room.spot.x + 1, water: starters?.[2],
    flag, spare, stage: "0x" + stage.toString(16).toUpperCase(), duo, rematch,
  };
  for (const key of ["setup", "task", "challenge"] as const) {
    lesson[key] = lesson[key].replace(/\{(\w+)\}/g, (_, token: string) => {
      const value = values[token];
      if (value == null) throw Error("Missing lesson value for " + token);
      return String(value);
    });
  }
  return {
    p,
    trace,
    globalTarget,
    spriteError,
    mapCommands: id===130 ? [room,destination].map(r=>resolveBw2ScriptOverlay(p,r.file).description):undefined,
    importChecks: id===132 ? importExamples(p,room):undefined,
    sign: routeSign?.sign,
    warpDestination: id === 22 ? warpEndpoint(p, room.door.targetZone, room.door.targetWarpId) : id === 23 ? destination : undefined,
    lesson,
    room,
    second: destination,
    bindings,
    example,
    draft,
    base,
    existing: existing.includes(id),
    actorLesson: [2, 3, 4, 6, 18, 19, 36,58,66,67,69,125,133].includes(id),
    mapOnly: [8, 9, 22, 23, 36,67,69,77,78].includes(id),
    door: [22, 23].includes(id),
    trigger: [24, 25, 34, 48, 106].includes(id),
    pickup: [8,9,77,78].includes(id),
  };
}
function importExamples(p:ProjectState,r:Room) {
  const clean=decompileBw2ProjectScript(p,r.file);
  const shared=compileBw2Script("preserve_layout\nentry 2, :hello\nscript :hello, entry: 1 do\n  halt\nend");
  const opaque=decompileBw2Script(Uint8Array.of(0x13,0xfd,0x80));
  return [
    `File ${r.file} · ${clean.roundTripVerified?"byte-identical":"check import"}`,
    `Shared target demo · entries 1 and 2 → offset ${shared.entries[0].offset} · ${shared.entries[0].offset===shared.entries[1].offset?"valid":"mismatch"}`,
    `Unknown bytes demo · ${opaque.editable?"editable":"read-only"} · ${opaque.roundTripVerified?"bytes preserved":"check import"}`,
    `Name already used · ${r.speaker.snippet.split("\n")[0]}`,
  ];
}

// The Script pane edits one conversation in place. Further public entries
// belong after the room's existing code, even when pasted with occupied IDs.
export function lessonSource(s: LessonSession, code = s.draft.code) {
  const { room, example, existing } = s;
  const added: {entry:number; name:string; line:number; end:number}[] = [];
  let source: string;
  let prefix: number;
  let split = Infinity, gap = 0;
  if (!existing) {
    source = [room.source, example.definitions, code].filter(Boolean).join("\n\n");
    prefix = source.slice(0,source.length-code.length).split("\n").length-1;
  } else {
    prefix = room.source.slice(0,room.source.indexOf(room.speaker.snippet)).split("\n").length-1;
    const lines = code.split("\n");
    if (!s.mapOnly && lines.filter(line => /^\s*script\s*:/.test(line)).length > 1) {
      let scripts;
      try {
        scripts = parseBw2Script(code).definitions.filter(d => d.kind === "script");
      } catch {
        // Keep incomplete typing intact so the compiler can give a syntax error.
      }
      if (scripts && scripts.length > 1 && scripts[0].entry === room.speaker.script) {
        split = scripts[0].endLine!;
        const occupied = new Set(parseBw2Script(room.source).definitions.map(d=>d.name));
        occupied.add(scripts[0].name);
        for (const block of scripts.slice(1)) {
          const entry = room.entry + added.length;
          let name = block.name;
          if (occupied.has(name)) {
            name = "script_" + entry;
            for (let i=2; occupied.has(name); i++) name = "script_" + entry + "_" + i;
          }
          occupied.add(name);
          lines[block.line-1] = lines[block.line-1].replace(
            /^(\s*script\s*:\s*)\w+(\s*,\s*entry\s*:\s*)(?:0[xX][\da-fA-F]+|\d+)/,
            (_,start,middle) => start + name + middle + entry,
          );
          added.push({entry,name,line:block.line,end:block.endLine!});
        }
        code = lines.join("\n");
      }
    }
    source = room.source.replace(room.speaker.snippet, () => lines.slice(0,split).join("\n"));
    if (added.length) {
      gap = source.split("\n").length + 1 - prefix - split;
      source += "\n\n" + lines.slice(split).join("\n");
    }
  }
  const fileLine = (line:number) => line + prefix + (line > split ? gap : 0);
  const editorLine = (line:number) => {
    const relative = line - prefix;
    if (relative > split && relative <= split + gap) return 0;
    return relative > split ? relative-gap : relative;
  };
  return {source,code,added,fileLine,editorLine};
}
export function composeSource(s: LessonSession, code = s.draft.code) {
  return lessonSource(s,code).source;
}
export function lastLessonEntry(s:LessonSession) {
  if (s.existing) return s.room.entry - 1 + lessonSource(s).added.length;
  return s.room.entry + (s.lesson.id === 137 ? 2 : Number([58,65,104,126,129,135,136].includes(s.lesson.id))) - Number(!s.draft.added);
}
export function writePracticeTexts(project: ProjectState, room: Room, texts: string[]) {
  texts.forEach((value, index) => {
    if (room.messages[index] === value) return;
    if (index >= room.messages.length && appendBw2ScriptText(project, room.bank) !== index)
      throw Error("The message bank changed. Reset the lesson.");
    updateBw2ScriptText(project, room.bank, "0_" + index, room.messages[index] ?? "", value);
  });
}
export function checkScript(s: LessonSession, code = s.draft.code) {
  if (!s.draft.added) throw Error("Use Add entry to create your script.");
  if (!code.trim()) throw Error("Add a script entry before testing.");
  const {source,editorLine,added} = lessonSource(s,code);
  try {
    const project = source.includes('"') ? practiceCopy(s.p) : s.p;
    if (project !== s.p) writePracticeTexts(project, s.room, s.draft.texts);
    const result = compileBw2ProjectScript(project, s.room.file, source);
    const entry = s.existing ? s.room.speaker.script : s.room.entry;
    if (!result.entries.some((x) => x.entry === entry)) throw Error("Keep the entry linked to this exercise.");
    const last = code.split("\n").length;
    const instructions = result.instructions.filter((c) => editorLine(c.line) > 0 && editorLine(c.line) <= last);
    if (!instructions.some((c) => c.offset === result.entries.find((x) => x.entry === entry)?.offset))
      throw Error("Keep the entry linked to this exercise.");
    const commands = instructions.map((c) => {
      const cmd = bw2CommandByOpcode(c.opcode, c.dispatchId);
      const args = c.operands.map((v, i) => {
        const kind = cmd?.definition.relative?.[i];
        if (!kind) return v;
        const next = result.instructions.find((x) => x.offset > c.offset)?.offset ?? result.bytes.length;
        const target = result.relocations.find((x) => x.operandOffset >= c.offset && x.operandOffset < next)?.targetOffset;
        if (kind === "jump" || kind === "call") {
          const index = instructions.findIndex((inst) => inst.offset === target);
          if (index >= 0) return kind + index;
        }
        const path = result.movementBlocks?.find((m) => m.offset === target);
        if (path) return result.bytes.slice(path.offset, path.endOffset).join(".");
        return kind;
      });
      return { line: editorLine(c.line), name: cmd?.name, values: c.operands, key: [c.opcode, ...args].join(",") };
    });
    const inline = result.inlineDialogue?.find(bank => bank.bankId === s.room.bank);
    function checkMessage(index: number | undefined) {
      if (index === undefined || index >= 0x4000) return;
      if (inline && index >= inline.firstId && index < inline.firstId + inline.count) return;
      if (!s.draft.texts[index]?.trim()) throw Error(`Message ${index} is missing or empty. Open Texts to add it.`);
    }
    for (const [i, c] of commands.entries()) {
      if (c.name === "rt_call_global" && c.values[0] === GIVE_ITEM_ONCE_GLOBAL && i >= 4 &&
          commands[i - 1].name === "rt_get_text_file" && commands[i - 1].values[0] === 0x8006) {
        // The three message slots are loaded just before rt_get_text_file.
        const messages = commands.slice(i - 4, i - 1);
        if (messages.every((arg, slot) => arg.name === "work_set" && arg.values[0] === 0x8003 + slot))
          messages.forEach(arg => checkMessage(arg.values[1]));
      }
      checkMessage(
        c.name === "message_actor" || c.name === "msg_actor_ex"
          ? c.values[1]
          : ["msg_system", "msg_place_sign", "list_menu_add"].includes(c.name ?? "")
            ? c.values[0]
            : undefined);
    }
    if (s.lesson.id > 50 && !s.existing) {
      const needed = s.lesson.id === 137 ? 3 : [58, 65, 95, 102, 104, 126, 129, 135, 136].includes(s.lesson.id) ? 2 : 1;
      for (let n = entry; n < entry + needed; n++) {
        const offset = result.entries.find(e => e.entry === n)?.offset;
        if (!instructions.some(c => c.offset === offset)) throw Error(`Keep entry ${n} linked to this event.`);
      }
    }
    for (const block of added) {
      const body = commands.filter(c => c.line >= block.line && c.line <= block.end);
      if (body.some(c=>c.name==="lock") && !body.some(c=>c.name==="unlock"))
        throw Error(`Release the player in entry ${block.entry} with finish_interaction.`);
    }
    if (commands.some((c) => c.name === "lock") && !commands.some((c) => c.name === "unlock"))
      throw Error("Release the player with finish_interaction.");
    return commands;
  } catch (error) {
    if (error instanceof Bw2ScriptCompileError) {
      const line = Math.max(1, editorLine(error.position.line));
      throw new Bw2ScriptCompileError(error.message.replace(/ \(line \d+, column \d+\)$/, ""), { ...error.position, line });
    }
    throw error;
  }
}

export function encounterSpecies(s: LessonSession) {
  const sprite = s.draft.actors[0]?.sprite;
  if (sprite === undefined) return;
  const species = sprite === 117 ? 640 : pokemonOverworldSpriteSpecies(s.p, sprite);
  if (species === 640 || species === 495) return species;
}

export function encounterSolution(s: LessonSession) {
  return s.example.solution.replaceAll("SPECIES_VIRIZION", academySpeciesName(encounterSpecies(s) ?? 640));
}

export function checkLesson(s: LessonSession) {
  const {
    lesson: { id, task },
    draft: d,
    room: r,
    second,
    bindings: b,
  } = s;
  if (levelLessons.includes(id)) {
    const rows = d.levels ?? [];
    const missing = missingLevelRule(id, b, rows);
    if (missing) throw Error("In Overworld → Level Scripts add or edit this rule. " + describeLevelRule(missing));
    if (rows.length !== lessonLevelScripts(id, b).length) throw Error("Remove the extra level script.");
    if ((id === 136 || id === 137) && d.actors[0]?.flag !== b.flag) throw Error("Keep the guard's event flag set to " + b.flag + ".");
  }
  const species = id === 133 ? encounterSpecies(s) : undefined;
  if (id === 133) {
    const npc = d.actors[0];
    if (!npc) throw Error("Pick a free tile in Overworld and click Add NPC.");
    if (!species) throw Error("Choose Virizion (117), or use Snivy with Pokémon Overworld Sprites enabled.");
    if (npc.flag !== b.flag) throw Error("Set the NPC’s Event flag to " + b.flag + " in Overworld.");
  }
  const actual = s.mapOnly ? [] : checkScript(s);
  if (species) {
    for (const name of ["pv_play", "call_wild_battle_ex"]) {
      if (actual.find(c => c.name === name)?.values[0] !== species) throw Error("Use " + academySpeciesName(species) + " in " + name + " to match the sprite.");
    }
    if (!actual.some(c => c.name === "actor_delete" && c.values[0] === b.actor))
      throw Error("Use actor_delete " + b.actor + " to remove this NPC by its Object ID.");
    if (!actual.some(c => c.name === "set_flag" && c.values[0] === b.flag))
      throw Error("Add set_flag " + b.flag + " inside the caught branch, before actor_delete " + b.actor + ".");
  }
  if(s.trace && d.response!==s.trace.value)throw Error("Check the number you entered for "+s.trace.label+" against the ROM data.");
  if (id===128) {
    const question = actual.findIndex(c=>c.name==="yes_no_win");
    if (question>=0 && actual[question+1]?.name!=="msg_win_close_all")
      throw Error("The question is still open after yes_no_win. Add msg_win_close_all before the branch.");
  }
  if (id===125) {
    const plan=lessonSource(s);
    const block=plan.added[0];
    if (!block || plan.added.length!==1 || !plan.source.startsWith(r.source))
      throw Error("Keep the original NPC’s entry unchanged and append one new script below it.");
    if (!actual.some(c=>c.line>=block.line && c.line<=block.end && c.name==="message_actor" && c.values[1]===s.base+1))
      throw Error("Use say "+(s.base+1)+" in the new entry.");
    if (d.actors[0]?.script!==block.entry) throw Error("Set the new NPC’s Script to "+block.entry+" in Overworld.");
  }
  if ([126,129].includes(id) && d.actors[1]?.script!==r.entry+1) throw Error("Keep the second NPC on entry "+(r.entry+1)+".");
  if (id===126 && (d.actors[0].flag!==b.flag || d.actors[1].flag!==b.spare)) throw Error("Keep the NPCs’ original spawn flags.");
  if (id>=119 && id<=124) {
    const statements = parseBw2Script(d.code).definitions.find(def=>def.kind==="script" && def.entry===r.entry)?.body;
    if (!statements) throw Error(task);
    const macro = (name:string)=>statements.some(st=>st.kind==="macro" && st.name===name);
    if (id===119 && macro("say") || id===120 && !macro("say") || id===121 && macro("ask") || id===122 && !macro("ask")) throw Error(task);
    const check = statements.find(st=>st.kind==="call" && st.name==="item_check_space");
    const condition=statements.find(st=>st.kind==="if")?.branches[0].condition;
    if (id===123 && (check?.kind!=="call" || check.result || check.args[0]?.kind!=="number" || condition?.kind!=="binary")) throw Error(task);
    if (id===124 && (check?.kind!=="call" || !check.result || check.args[0]?.kind!=="name" || check.args[0].name!=="ITEM_POTION" || condition?.kind!=="value")) throw Error(task);
  }
  if(id===58&&d.actors[1]?.script!==r.entry+1)throw Error("Set the second NPC’s Script to entry "+(r.entry+1)+".");
  if(id===65&&d.actors[1]?.script!==r.entry+1)throw Error("Keep the second pickup linked to its own entry.");
  if(id===66&&d.actors[0].flag!==0)throw Error(task);
  if([61,84,85].includes(id)&&d.actors[0].flag!==b.flag)throw Error("Keep the spawn flag linked to the script.");
  if(id===67&&(d.sight!==1||d.actors[0].direction!==1))throw Error(task);
  if (textRepairs[id]) {
    const line = d.texts[s.base].replace(/VAR\(\s*(\d+)\s*,\s*(\d+)\s*\)/g, "VAR($1, $2)");
    if (id === 87 && (!line.includes("VAR(257, 0)") || line.includes("VAR(257, 1)")))
      throw Error("Use VAR(257, 0) to read the species from slot 0.");
    if (id === 90 && !/VAR\(65280, 2\)ReadyVAR\(65280, 0\)VAR\(48642, 30\)\\r\\n.+/.test(line))
      throw Error("Keep Ready in color, reset the color, pause for 30 frames, then start the next page.");
  }
  if (id === 1 && !actual.some((c) => c.name === "message_actor" && c.values[1] === r.speaker.message))
    throw Error("Keep say linked to message " + r.speaker.message + ".");
  if (id === 1 && (!d.texts[r.speaker.message].trim() || d.texts[r.speaker.message] === r.messages[r.speaker.message]))
    throw Error("Edit message " + r.speaker.message + " in Texts.");
  if (id === 2 && !d.actors.some((a) => a.script === r.speaker.script))
    throw Error("Add an NPC and set Script to " + r.speaker.script + ".");
  const actorEntry = id===106?r.speaker.script:r.entry + Number(id === 104);
  if (!s.existing && d.actors.length && d.actors[0].script !== actorEntry)
    throw Error(`Your NPC runs entry ${d.actors[0].script}. Set Script to ${actorEntry}.`);
  if (id === 104 && (d.actors.length !== 2 || d.actors.some(actor => actor.script !== actorEntry))) {
    throw Error(`Link both partners to the shared battle entry ${actorEntry}.`);
  }
  if (id === 104 && (d.actors[0].flag !== b.flag || d.actors[1].flag !== b.spare)) {
    throw Error("Keep each partner’s spawn flag linked to the map entry.");
  }
  if (id === 4 && !d.actors.some((a) => a.movement === 2 && a.limitX === 1 && a.limitY === 1)) throw Error(task);
  if (id === 5 && d.texts[s.base] === exampleTexts(5)[0]) throw Error("Write your own directions in Texts.");
  if (id === 6) {
    const conversations = new Set(r.speakers.map(sp=>sp.script));
    for (const block of lessonSource(s).added) {
      if (actual.some(c=>c.line>=block.line && c.line<=block.end && ["message_actor","msg_actor_ex","msg_system"].includes(c.name ?? "")))
        conversations.add(block.entry);
    }
    if (d.actors.some(a=>!conversations.has(a.script))) throw Error("Choose two local conversations. New entries need a say command.");
  }
  if (id === 6 && (new Set(d.actors.map((a) => a.sprite)).size < 2 || new Set(d.actors.map((a) => a.script)).size < 2))
    throw Error(task);
  if (s.pickup && (!d.linked || d.item !== (id===77?4:id===78?18:17) || d.quantity !== (id===78?1:id===9?3:2))) throw Error(task);
  if (id === 18 && d.actors[0].flag !== b.flag) throw Error("Set Event flag (the spawn flag) to " + b.flag + ".");
  if (id === 22 && (d.target !== r.door.targetZone || d.slot !== r.door.targetWarpId)) throw Error(task);
  if (id === 23) {
    if (d.target !== second.zone || d.slot !== second.door.index)
      throw Error(`Set the first warp’s destination to zone ${second.zone}, warp ${second.door.index}.`);
    if (d.returnTarget !== r.zone || d.returnSlot !== r.door.index)
      throw Error(`Set the second warp’s destination to zone ${r.zone}, warp ${r.door.index}.`);
  }
  if ((id === 24 && d.width !== 2) || (id === 36 && d.sight !== 3)) throw Error(task);
  if (!s.existing) {
    const solution = id === 133 ? encounterSolution(s) : s.example.solution;
    const expected = checkScript(s, solution);
    if (id > 50) {
      const mismatch = expected.findIndex((c, i) => c.key !== actual[i]?.key);
      if (mismatch >= 0 || actual.length !== expected.length) {
        const line = mismatch >= 0 ? expected[mismatch].line : actual[expected.length].line;
        const instruction = solution.split("\n")[line - 1]?.trim();
        const guidance = species ? "Check the order of the battle commands and the caught branch." : task;
        throw Error(instruction ? guidance + " Compare your script with `" + instruction + "`." : guidance);
      }
    }
    // Keep branch destinations aligned with the matched commands. Extra
    // dialogue or pauses are fine, jumping past the award or unlock is not.
    const matched: number[] = [];
    const normalize = (key: string) => key.replace(/jump\d+$/, "jump");
    for (const [i, cmd] of actual.entries()) {
      const next = expected[matched.length];
      if (next && normalize(cmd.key) === normalize(next.key)) matched.push(i);
    }
    if (matched.length !== expected.length) throw Error(task + " You can see the line to edit under Hint.");
    if (id === 12 && (actual.length !== expected.length || actual.some((c, i) => c.key !== expected[i].key)))
      throw Error("Keep the one-time gift and change only its repeat message.");
    if ([11, 13].includes(id) && actual.filter((c) => c.name === "set_flag").length !== 1)
      throw Error("Set the reward flag only once, after the gift.");
    for (const [i, cmd] of expected.entries()) {
      const target = cmd.key.match(/jump(\d+)$/);
      if (!target) continue;
      const dest = Number(target[1]);
      const actualTarget = Number(actual[matched[i]].key.match(/jump(\d+)$/)?.[1]);
      if (!(actualTarget > (matched[dest - 1] ?? -1) && actualTarget <= matched[dest]))
        throw Error("Check the if, else and end lines. One branch skips a required step.");
    }
  }
  validatePlacement(s);
  spawnFor(s);
}
export function validatePlacement(s: LessonSession) {
  const {
    draft: d,
    room: r,
    lesson: { id },
  } = s;
  if ([2, 6, 133].includes(id) && !d.actors.length) throw Error("Place an NPC on a free tile first.");
  if(guardLessons.includes(id)||id===69){
    const a=d.actors[0];
    if(!same(a,r.spot)||(id===69&&a.direction!==1))throw Error("Keep the marked tile and face down so the tile to the right stays free.");
  }
  if (id===106 && (!same(d.point,r.spot) || d.width!==2 || d.height!==1 ||
      !same(d.actors[0],{x:r.spot.x-1,y:r.spot.y-1}) || d.actors[0].movement!==0))
    throw Error("Keep the guide and two-tile trigger in their starting positions.");
  if (s.trigger && !triggerFits(r.scene, d.point, d.width, d.height))
    throw Error("Keep the entire trigger on open floor.");
  if (s.pickup && d.quantity < 1) throw Error("Choose a quantity of at least one.");
  const lastEntry = lastLessonEntry(s);
  for (const [i, a] of d.actors.entries()) {
    if (!freeTile(r.scene, a) || d.actors.some((v, j) => j !== i && same(v, a)))
      throw Error("Choose a different open floor tile for each NPC.");
    if (!a.script || a.script > lastEntry)
      throw Error("Choose a valid Script entry for NPC " + (i + 1) + ".");
  }
  if (s.pickup && !freeTile(r.scene, d.point)) throw Error("Choose an open tile.");
  if (s.door) {
    if (!warpEndpoint(s.p, d.target, d.slot)) throw Error("Check the first warp’s destination zone and warp slot.");
    if (id === 23 && !warpEndpoint(s.p, d.returnTarget ?? -1, d.returnSlot ?? -1))
      throw Error("Enter the second warp’s destination zone and warp slot.");
  }
}
export function triggerFits(scene: OverworldScene, point: Point, width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > scene.width || height > scene.height) return false;
  for (let y = point.y; y < point.y + height; y++) {
    for (let x = point.x; x < point.x + width; x++) {
      if (!freeTile(scene, { x, y })) return false;
    }
  }
  return true;
}

function outsideTrigger(scene: OverworldScene, point: Point, width: number, height: number) {
  const { x, y } = point;
  const perimeter = [
    ...Array.from({ length: width }, (_, i) => ({ x: x + i, y: y + height, facing: "up" as const })),
    ...Array.from({ length: width }, (_, i) => ({ x: x + i, y: y - 1, facing: "down" as const })),
    ...Array.from({ length: height }, (_, i) => ({ x: x - 1, y: y + i, facing: "right" as const })),
    ...Array.from({ length: height }, (_, i) => ({ x: x + width, y: y + i, facing: "left" as const })),
  ];
  return perimeter.find(position => freeTile(scene, position));
}

export function spawnFor(s: LessonSession): TestLocation {
  const { draft: d } = s;
  const annex=[114,130].includes(s.lesson.id) && d.preset==="annex";
  const r=annex || s.lesson.id===98&&d.response===s.second.zone?s.second:s.room;
  const selected = s.lesson.id === 104 ? partnerPresets[d.preset].actorIndex
    : s.lesson.id===126 && d.preset==="first" ? 1
    : s.lesson.id===126 && d.preset==="second" ? 0 : d.selected;
  const focus = annex?r.spot:s.sign ?? d.actors[selected] ?? (s.door ? r.door : s.lesson.id===98?r.spot:d.point);
  const pos = s.lesson.id===106?{x:d.point.x+Number(d.preset==="right"),y:d.point.y+1,facing:"up" as const}:s.trigger ? outsideTrigger(r.scene, d.point, d.width, d.height) : adjacent(r.scene, focus, annex?[]:d.actors, Boolean(s.sign));
  if (!pos) throw Error("Leave a free tile next to the interaction for the player.");
  const { map, index } = tile(r.scene, pos)!;
  const per = readGen5MapBin(s.p.narcs.maps!.rawFiles[map.id]).files[1];
  return {
    zoneId: r.zone,
    tileX: pos.x + r.scene.translateX,
    tileZ: pos.y + r.scene.translateY,
    height: gen5HeightAt(per, index, 0.5, 0.5, "BW2") * 16,
    facing: pos.facing,
  };
}

export function applyPracticeFlag(work: EventWork, flag: number, preset: string) {
  work.setFlag(flag, preset === "claimed");
}

async function flagComparison(p: ProjectState, flag: number) {
  const { rawSaveBytes } = await loadTestBattleSave(getTestBattleConfigForProject(p));
  const [before, after] = ["fresh", "claimed"].map(preset => {
    const work = new EventWork(SaveDocument.open(rawSaveBytes));
    applyPracticeFlag(work, flag, preset);
    return work;
  });
  const changed = [];
  for (let n = 1; n <= before.layout.lastFlag; n++) {
    if (before.flag(n) !== after.flag(n)) changed.push(n);
  }
  const value = changed[0];
  const rows = [
    "First visit → Already completed",
    ...[value - 1, value, value + 1].map(n => `Flag ${n}   ${Number(before.flag(n))} → ${Number(after.flag(n))}`),
    `Work 0x4030   ${before.work(0x4030)} → ${after.work(0x4030)}`,
  ];
  return { label: "Changed flag", value, detail: rows.join("\n") };
}

function lessonTrace(id:number,p:ProjectState,r:Room,second:Room,stage:number,flag?:number,flags?:Map<number,string>,duo?:number){
  const prompt=(label:string,value:number,detail:string)=>({label,value,detail});
  const sp=r.speaker;
  switch(id){
    case 117:return prompt("Message ID",sp.message,"Read the number after say in the Script tab.");
    case 51:return prompt("Entry",sp.script,"Find NPC "+sp.npc.overworldId+" in Overworld.");
    case 52:return prompt("Message",sp.message,"“"+r.messages[sp.message]+"”");
    case 53:return prompt("Bank",r.bank,`Zone ${r.zone} · ${r.scene.locationName}\nOverworld file ${r.scene.overworldId}\nScript file ${r.file} · Entry ${sp.script}\nText bank ${r.bank} · Message ${sp.message}`);
    case 54:return prompt("Global ID",2805,compileBw2Script("preserve_layout\nscript :gift, entry: 1 do\n give_item item: 17, quantity: 1\n halt\nend").instructions.map(c=>c.opcode===28 ? `rt_call_global ${globalName(c.operands[0])}  # ${c.operands[0]}` : bw2CommandByOpcode(c.opcode)?.name+" "+c.operands.join(", ")).join("\n"));
    case 56:{
      const files = new Map<number, string[]>();
      for (const { fileId, offset } of globalCallers(p, GIVE_ITEM_ONCE_GLOBAL)) {
        const calls = files.get(fileId) ?? [];
        calls.push("0x" + offset.toString(16));
        files.set(fileId, calls);
      }
      const hits = [...files].map(([id, calls]) => "File " + id + " · " + calls.join(", "));
      return prompt("Files",hits.length,"Decoded direct calls · current project scripts\n"+hits.join("\n"));
    }
    case 60:{
      const owner=[...flags!].find(([n])=>n!==flag);
      if(!owner)throw Error("No occupied comparison flag found.");
      return prompt("Free flag",flag!,owner[0]+" · "+owner[1]+"\n"+flag+" · No known use");
    }
    case 69:return prompt("Pair script",5000+duo!,"Trainer "+duo+" · First NPC · Script "+(3000+duo!));
    case 94:return prompt("Entry",r.entry,`Level script file ${r.level} · type 1\nWork 0x${stage.toString(16)} = 0 → Entry ${r.entry}\nOther values → No cutscene`);
    case 98:return prompt("Zone",second.zone,r.scene.locationName+" · "+r.zone+" → "+second.scene.locationName+" · "+second.zone);
  }
}
