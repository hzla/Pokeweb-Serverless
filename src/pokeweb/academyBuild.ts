import { labPresets } from "./academyLabs";
import { projectPresets } from "./academyProjects";
import { markDirty, type ProjectState } from "./projectStore";
import {
  getOverworldScene,
  addOverworldEntity,
  moveOverworldEntity,
  updateOverworldEntityField,
  type OverworldEntitySelection,
} from "./overworldModel";
import {battlePrizes,advancedFlags,advancedStages,guardLessons,trainerPlacements,onLoad,partnerPresets} from "./academyAdvanced";
import { addItemBallNpc, addTrainerNpcs,replaceItemBallReward } from "./overworldShortcutModel";
import {replaceHiddenItemReward, hiddenItemReward, loadHiddenItemTable, placeHiddenItem } from "./hiddenItemModel";
import { applyBw2ProjectScript, replaceBw2ProjectScript } from "./bw2ScriptModel";
import {
  applyPracticeFlag,
  checkScript,
  checkLesson,
  composeSource,
  newActor,
  practiceCopy,
  spawnFor,
  validatePlacement,
  writePracticeTexts,
  type PracticeActor,
  type LessonSession,
  type Room,
  type Point,
} from "./academySession";
import { SaveDocument } from "./save/document";
import { EventWork } from "./save/eventWork";
import { Trainer } from "./save/trainer";
import { BOX_COUNT, BOX_SLOTS, PokemonStorage } from "./save/storage";
import { readBag, writeBag } from "./save/bag";
import { buildMapExploreTestDownloads } from "./mapExploreTest";

const move = (p: ProjectState, room: Room, sel: OverworldEntitySelection, pos: Point) =>
  moveOverworldEntity(p, room.scene.overworldId, sel.kind, sel.index, pos.x, pos.y);
function fields(p: ProjectState, room: Room, sel: OverworldEntitySelection, values: Record<string, number>) {
  for (const [field, value] of Object.entries(values)) updateOverworldEntityField(p, room.scene.overworldId, sel, field, value);
}
function connect(p: ProjectState, room: Room, targetZone: number, targetWarpId: number) {
  fields(p, room, room.door, { targetZone, targetWarpId });
}
function addActor(p: ProjectState, r: Room, a: PracticeActor, objectId?:number) {
  const sel = { kind: "npc" as const, index: addOverworldEntity(p, r.scene.overworldId, "npc") };
  move(p, r, sel, a);
  fields(p, r, sel, {
    ...(objectId===undefined?{}:{overworld_id:objectId}),
    script_id: a.script,
    overworld_sprite: a.sprite,
    direction: a.direction,
    movement_permissions: a.movement,
    horizontal_leash: a.limitX,
    vertical_leash: a.limitY,
    overworld_flag: a.flag,
    z_cord: 0,
  });
}
export async function materializeLesson(s: LessonSession) {
  if (!s.mapOnly) checkScript(s);
  if ([128,130].includes(s.lesson.id)) checkLesson(s);
  validatePlacement(s);
  const {
    room: r,
    second,
    draft: d,
    lesson: { id },
    bindings: b,
  } = s;
  const p = practiceCopy(s.p),
    ow = r.scene.overworldId;

  if (!s.mapOnly) {
    writePracticeTexts(p, r, d.texts);
    await applyBw2ProjectScript(p, r.file, composeSource(s));
  }
  let flag = b.flag;
  if (s.door) {
    connect(p, r, d.target, d.slot);
    if (id === 23) connect(p, second, d.returnTarget!, d.returnSlot!);
  }
  if (s.pickup && !d.linked) throw Error("Place the pickup on the map first.");
  if (id === 8) addItemBallNpc(p, ow, { ...d.point, itemId: d.item, quantity: d.quantity, flag });
  if(id===77){
    const {npcIndex}=addItemBallNpc(p,ow,{...d.point,itemId:17,quantity:1,flag});
    replaceItemBallReward(p,ow,npcIndex,d.item,d.quantity);
  }
  if (id === 9||id===78) {
    const table = await loadHiddenItemTable(p);
    const index = placeHiddenItem(p, table, getOverworldScene(p, ow, r.scene.headerRowId), {
      ...d.point,
      itemId: id===78?17:d.item,
      quantity: id===78?1:d.quantity,
      height: 0,
    });
    if(id===78)replaceHiddenItemReward(p,ow,index,d.item,d.quantity);
    const placed = getOverworldScene(p, ow, r.scene.headerRowId).furniture[index];
    flag = hiddenItemReward(p, placed.script)?.flag ?? 0;
    if (flag !== b.flag) throw Error("The hidden item’s collection flag changed. Reopen this lesson.");
  }
  if (trainerPlacements.includes(id) || (id===127 && ["sight","defeated"].includes(d.preset))) {
    const a = d.actors[0];
    addTrainerNpcs(p, ow, { trainerId: id===69?b.duo!:5, pair:id===69&&d.response===s.trace!.value?{sprite:22}:undefined, direction: a.direction, sprite: a.sprite, sight: d.sight, x: a.x, y: a.y });
  } else for (const a of d.actors) addActor(p, r, a);
  if (s.sign) fields(p, r, s.sign, { script: r.entry });
  if (s.trigger) {
    const sel = { kind: "trigger", index: addOverworldEntity(p, ow, "trigger") } as const;
    move(p, r, sel, d.point);
    fields(p, r, sel, { script: r.entry, variable: b.stage, value: 0, type: 0, width: d.width, height: d.height });
  }
  if (onLoad.includes(id)) {
    const table = new Uint8Array(id === 104 ? 8 : 16);
    const view = new DataView(table.buffer);
    if (id === 104) {
      // Type 2 runs synchronously before the map spawns its actors.
      view.setUint16(0, 2, true);
      view.setUint32(2, r.entry, true);
    } else {
      // Type 1 selects an entry from a saved work/value pair.
      view.setUint16(0, 1, true);
      view.setUint32(2, 2, true);
      view.setUint16(8, b.stage, true);
      view.setUint16(10, Number(guardLessons.includes(id)), true);
      view.setUint16(12, r.entry + Number(guardLessons.includes(id)), true);
    }
    p.narcs.scripts!.rawFiles[r.level] = table;
    p.narcs.scripts!.records.delete(r.level);
    markDirty(p, "scripts", r.level);
    // The runtime reads a second copy from the event file's footer.
    const events = p.narcs.overworlds!,
      bytes = events.rawFiles[ow];
    const record = events.records.get(ow)!;
    const start = bytes.length - Number(record.raw!.footer_length);
    if (!Number.isInteger(start) || start < 8 || bytes.subarray(start).some(Boolean))
      throw Error("This room has a custom event footer.");
    const updated = new Uint8Array(start + table.length);
    updated.set(bytes.subarray(0, start));
    updated.set(table, start);
    events.rawFiles[ow] = updated;
    record.raw!.footer_length = table.length;
    markDirty(p, "overworlds", ow);
  }
  if (id === 126 || id === 98 || id === 99 || (second !== r && [61, 84, 85, 94, 95, 101, 102].includes(id))) {
    connect(p, second, r.zone, r.door.index);
    if (id !== 99) connect(p, r, second.zone, second.door.index);
  }
  if ([50,114,130,131].includes(id)) {
    if (id === 114 || id===130) connect(p,r,second.zone,second.door.index);
    const code = d.code.replace(/^(\s*script\s+:\w+,\s*entry:\s*)\d+/m, (_, prefix) => prefix + second.entry);
    const texts = second.messages.slice();
    // Reserve matching message numbers without replacing either room’s existing lines.
    while (texts.length < s.base) texts.push("");
    for (let i = s.base; i < d.texts.length; i++) texts[i] = d.texts[i];
    writePracticeTexts(p, second, texts);
    replaceBw2ProjectScript(p, second.file, [second.source, s.example.definitions, code].join("\n\n"));
    addActor(p, second, newActor({ x: second.spot.x, y: second.spot.y + Number(id===50 || id===131) }, second.entry, 20), b.destinationActor);
    connect(p, second, r.zone, r.door.index);
  }
  return { project: p, flag };
}

export const presets: Record<string, string> = {
  ...Object.fromEntries(Object.entries(partnerPresets).map(([id, { player, starter }]) => [id, `${player} · ${starter} starter`])),
  fresh: "First visit",
  pending: "Prize pending",
  nicknamed: "Nicknamed lead",
  antidotes: "999 Antidotes",
  balls: "999 Poké Balls",
  nearlyFull: "998 Potions",
  grass:"Grass choice",fire:"Fire choice",water:"Water choice",solo:"One battler",pair:"Two battlers",defeated:"Trainer defeated",
  claimed: "Already completed",
  stack: "999 Potions",
  none: "No Potions",
  one: "First badge",
  all: "All badges",
  full: "Full party",
  hurt: "Injured lead",
  stage1: "Stage 1",
  stage2: "Stage 2",
};
export function scenarios(id: number) {
  if (labPresets[id]) return Object.keys(labPresets[id]);
  if (projectPresets[id]) return Object.keys(projectPresets[id]);
  if(id===104)return Object.keys(partnerPresets);
  if(id===57)return ["fire","grass","water"];
  if(id===62)return ["fresh","defeated"];
  const keys = ["fresh"];
  if([68,69,71,75].includes(id))keys.push("solo","pair");
  if((advancedFlags.includes(id)&&id!==66)||id===78||id===67||id===69)keys.push("claimed");
  if (advancedStages.includes(id) && id !== 98) keys.push("stage1");
  if ([64, 99].includes(id)) keys.push("stage2");
  if([81,82].includes(id))keys.push("full");
  if (battlePrizes.includes(id)) keys.push("pending");
  if (id === 73) keys.push("nearlyFull");
  if (id === 79) keys.push("balls");
  if (id === 80) keys.push("antidotes");
  if (id === 88 || id === 92) keys.push("nicknamed");
  if ([65,73,75,100].includes(id)) keys.push("stack");
  if([97,100].includes(id))keys.unshift("hurt");
  if ([8, 9, 11, 12, 13, 15, 18, 19, 21, 29, 30, 31, 32, 36, 39, 41, 42, 50].includes(id)) keys.push("claimed");
  if ([10, 11, 12, 13, 17, 21].includes(id)) keys.push("none", "stack");
  if ([16, 19, 28, 42].includes(id)) keys.push("one", "all");
  if ([29, 30, 31, 32, 103].includes(id)) keys.push("full");
  if ([33, 34, 35].includes(id)) keys.unshift("hurt");
  if ([20, 21, 24, 25, 26, 48, 50].includes(id)) keys.push("stage1", "stage2");
  return keys;
}
export function lessonSave(raw: Uint8Array, s: LessonSession, flag: number) {
  const doc = SaveDocument.open(raw),
    work = new EventWork(doc),
    trainer = new Trainer(doc),
    party = new PokemonStorage(doc);
  const preset = s.draft.preset,
    id = s.lesson.id;
  if (id !== 36 && flag && scenarios(id).includes("claimed")) applyPracticeFlag(work, flag, preset);
  if(trainerPlacements.includes(id))work.setFlag(work.layout.trainerBase+(id===69?s.bindings.duo!:5),preset==="claimed");
  if(id===62){work.setFlag(work.layout.trainerBase+5,preset==="defeated");work.setFlag(work.layout.trainerBase+6,false);}
  if (battlePrizes.includes(id)) {
    work.setFlag(flag, preset === "pending" || preset === "claimed");
    work.setFlag(s.bindings.spare!, preset === "claimed");
  }
  if (id===126) {
    work.setFlag(flag,preset==="first"||preset==="claimed");
    work.setFlag(s.bindings.spare!,preset==="second"||preset==="claimed");
  }
  if (id===127) work.setFlag(work.layout.trainerBase+5,preset==="defeated");
  if (id===131) {
    work.setFlag(flag,["enabled","both"].includes(preset));
    work.setWork(s.bindings.stage,0);
  }
  if(id===65)work.setFlag(s.bindings.spare!,false);
  if(id===66)work.setFlag(flag,true);
  if (id === 104) {
    const partner = partnerPresets[preset];
    trainer.female = partner.female;
    work.setWork(0x4030, partner.starterIndex);
  }
  if(id===57)work.setWork(0x4030,["grass","fire","water"].indexOf(preset));
  if (advancedStages.includes(id)||s.trigger || [20, 21, 26, 50].includes(id))
    work.setWork(s.bindings.stage, preset === "stage1" ? 1 : preset === "stage2" ? 2 : 0);
  const stage=s.bindings?.stage;
  if (id===107) work.setWork(stage,Math.max(0,["fresh","easy","normal","challenge"].indexOf(preset)));
  if (id===108 && preset.startsWith("roll")) work.setWork(stage,Number(preset.slice(4)));
  if (id===111) {
    work.setFlag(flag,preset==="first" || preset==="both");
    work.setFlag(s.bindings.spare!,preset==="second" || preset==="both");
    work.setWork(stage,Number(preset==="crossed"));
  }
  if (id===112) work.setWork(stage,Number(preset==="alternate"));
  if (id===116) work.setWork(stage,Math.max(0,["fresh","midway","last","complete"].indexOf(preset)));
  if (scenarios(id).includes("all")) trainer.badges = preset === "all" ? 255 : preset === "one" ? 1 : 0;
  const team = party.party().filter((v) => !!v);
  if (team.length) {
    if(scenarios(id).includes("pair")){team.splice(preset==="solo"?1:2);if(preset!=="solo"&&team.length===1)team.push(team[0]);}
    if (preset === "nicknamed") {
      team[0].setNickname("Scout");
      team[0].isNicknamed = true;
    }
    if (preset === "hurt") team[0].currentHp = 1;
    if (preset === "full") while (team.length < 6) team.push(team[0]);
    else if (scenarios(id).includes("full")) team.splice(1);
    // These fixtures only modify the emulator's disposable team.
    const substitute = (index:number,species:number,name:string) => {
      const mon=team[index];
      mon.species=species;
      mon.form=0;
      mon.setNickname(name);
      mon.isNicknamed=false;
    };
    if (id===105) {
      team[0].setIv("atk",10);
      if (preset==="egg") team[team.length-1].isEgg=true;
    }
    if (id===110) {
      team.splice(2);
      if (preset!=="dry") substitute(1,400,"Bibarel");
      if (preset!=="noSurf") team[0].setMove(0,57);
    }
    if (id===112) {
      const species=s.bindings.offers![Number(preset==="alternate")][0];
      for (let i=team.length-1;i>=0;i--) if (team[i].species===species) team.splice(i,1);
      if (preset!=="invalid") substitute(0,species,s.p.texts.banks.pokedex?.[species] ?? (species===587?"Emolga":species===530?"Excadrill":"Partner"));
    }
    if (id===113 && preset!=="absent") {
      substitute(team.length-1,201,"Unown");
      const unown=team[team.length-1];
      unown.gender=2;
      if (preset==="transformed") unown.form=26;
    }
    if (id===127 && preset==="loss") {
      team.splice(1);
      team[0].exp=0;
      team[0].level=1;
      team[0].setPartyStats({hp:12, atk:6, def:6, spe:6, spa:6, spd:6});
      team[0].currentHp=1;
      team[0].setMove(0,150);
      for (let slot=1;slot<4;slot++) team[0].setMove(slot,0);
    }
    if (id===114) team[0].currentHp=1;
    if (id===116 && preset==="pcFull") {
      for (let box=0;box<BOX_COUNT;box++) for (let index=0;index<BOX_SLOTS;index++)
        party.set({area:"box",box,index},team[0]);
    }
    party.setParty(team);
  }
  if ([83, 84, 85].includes(id)) {
    const bag = readBag(doc, () => undefined);
    // Let learners compare capture, KO and escape on the same disposable save.
    bag.pockets[0] = [{ item: 1, count: 1 }, ...bag.pockets[0].filter(entry => entry.item !== 1)];
    writeBag(doc, bag, () => undefined);
  }
  if ([7, 8, 9, 10, 11, 12, 13, 17, 21, 42,54,55,56,65,73,75,77,78,79,80,100,105,107,109,110,115,123,124,126,127,128,129,131].includes(id)) {
    const bag = readBag(doc, () => undefined);
    const medicine = bag.pockets[1].filter((e) => e.item !== 17 && (![78, 80].includes(id) || e.item !== 18));
    if (id===131 && ["ticket","both"].includes(preset)) medicine.unshift({item:17,count:1});
    if (id===105 && preset!=="none") medicine.unshift({item:17,count:1});
    if (id===109) {
      medicine.unshift({item:17,count:preset==="short"?1:2});
      bag.pockets[0]=bag.pockets[0].filter(e=>e.item!==82 && e.item!==84);
      if (preset==="stones") bag.pockets[0].unshift({item:82,count:999},{item:84,count:999});
    }
    if (preset === "antidotes") medicine.unshift({ item: 18, count: 999 });
    if (preset === "nearlyFull") medicine.unshift({ item: 17, count: 998 });
    if (preset === "stack") medicine.unshift({ item: 17, count: 999 });
    else if (preset !== "none" && [17, 21].includes(id)) medicine.unshift({ item: 17, count: 2 });
    if (id < 117) bag.pockets[0] = bag.pockets[0].filter((e) => e.item !== 4);
    if (preset === "balls") bag.pockets[0].unshift({ item: 4, count: 999 });
    bag.pockets[1] = medicine;
    writeBag(doc, bag, () => undefined);
  }
  return doc.encode();
}
export async function buildLessonTest(session: LessonSession) {
  const s = { ...session, draft: structuredClone(session.draft) };
  const destination = spawnFor(s);
  const { project, flag } = await materializeLesson(s);
  return buildMapExploreTestDownloads(project, destination, {
    walkThroughWalls: false,
    prepareSave: (raw) => lessonSave(raw, s, flag),
  });
}
