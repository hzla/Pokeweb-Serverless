import { lessonLevelScripts } from "../pokeweb/academyLevelScripts";
import { readLevelScripts } from "../pokeweb/levelScripts";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {textRepairs, partnerPresets, partnerSprites} from "../pokeweb/academyAdvanced";
import { lessonExample } from "../pokeweb/academyExamples";
import { hasPokeAddRuntime } from "../pokeweb/pokeAddRuntime";
import { PokemonStorage } from "../pokeweb/save/storage";
import { readBag } from "../pokeweb/save/bag";
import { SaveDocument } from "../pokeweb/save/document";
import { Trainer } from "../pokeweb/save/trainer";
import { EventWork } from "../pokeweb/save/eventWork";
import { scenarios,lessonSave, materializeLesson } from "../pokeweb/academyBuild";
import { installPokemonOverworldSprites, pokemonOverworldSpriteLabels, pokemonOverworldSpritesStatus, preparePokemonOverworldSprites } from "../pokeweb/pokemonOverworldSprites";
import { checkLesson, checkScript, encounterSolution, lessonSource, lastLessonEntry, newActor, openLesson, practiceCopy, spawnFor, type LessonSession } from "../pokeweb/academySession";
import { compileBw2Script, decompileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { appendBw2ScriptText, bw2ScriptTextEntries } from "../pokeweb/bw2ScriptTextModel";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { getOverworldScene } from "../pokeweb/overworldModel";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { formatAcademyCopy, plainAcademyCopy } from "../ui/academyCopy";
import { lessonMatches, lessonTopics } from "../pokeweb/academyTopics";
import { lessonNumber, nextLesson, scriptLessons, units } from "../pokeweb/scriptLessons";
import { makeEditProject } from "./fixtures/editProject";
import { romFixtureExists } from "./romFixtures";

describe("Scripting lessons", () => {
  it("links to distinct earlier lessons for review", () => {
    const byId = new Map(scriptLessons.map((lesson) => [lesson.id, lesson]));
    for (const lesson of scriptLessons) {
      expect(new Set(lesson.prerequisites).size).toBe(lesson.prerequisites.length);
      for (const id of lesson.prerequisites) {
        expect(byId.has(id)).toBe(true);
        expect(scriptLessons.indexOf(byId.get(id)!)).toBeLessThan(scriptLessons.indexOf(lesson));
      }
    }
    expect(byId.get(1)?.prerequisites).toEqual([]);
    expect(byId.get(104)?.prerequisites).toEqual([57, 70, 94]);
  });

  it("keeps the project and its mutable data separate from practice builds", () => {
    const p = makeEditProject();
    p.originalRomBytes = Uint8Array.of(1, 2);
    const before = structuredClone(p);
    const practice = practiceCopy(p);
    expect(practice.originalRomBytes).toBe(p.originalRomBytes);
    practice.narcs.moves!.dirty.add(1);
    practice.narcs.moves!.rawFiles[1].fill(3);
    practice.session.fileIds.moves = 500;
    practice.texts.banks.moves![1] = "Practice";
    expect(p).toEqual(before);
  });
  it("sets the encounter flag only on the caught preset and supplies a Master Ball", () => {
    const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
    expect(scenarios(133)).toEqual(["fresh", "claimed"]);
    for (const preset of scenarios(133)) {
      const s = { lesson: { id: 133 }, draft: { preset } } as LessonSession;
      const doc = SaveDocument.open(lessonSave(raw, s, 1400));
      expect(new EventWork(doc).flag(1400)).toBe(preset === "claimed");
      expect(readBag(doc, () => undefined).pockets[0]).toContainEqual(expect.objectContaining({ item: 1, count: 1 }));
    }
  });
  it("starts every reward scenario from the original disposable save", () => {
    const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
    const original = raw.slice();
    for (const preset of ["stack", "claimed", "fresh"]) {
      const s = { draft: { preset }, lesson: { id: 11 } } as LessonSession;
      const doc = SaveDocument.open(lessonSave(raw, s, 1400));
      expect(new EventWork(doc).flag(1400)).toBe(preset === "claimed");
      const potions = readBag(doc, () => undefined).pockets[1].find((entry) => entry.item === 17);
      expect(potions?.count ?? 0).toBe(preset === "stack" ? 999 : 0);
    }
    expect(isDeepStrictEqual(raw, original)).toBe(true);
  });
  it("stages a distinct first battle, pending reward and completed reward", () => {
    const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
    for (const id of [73, 75, 80]) {
      for (const preset of ["fresh", "pending", "claimed"]) {
        expect(scenarios(id)).toContain(preset);
        const session = { lesson: { id }, draft: { preset }, bindings: { spare: 1401 } } as LessonSession;
        const work = new EventWork(SaveDocument.open(lessonSave(raw, session, 1400)));
        expect(work.flag(1400)).toBe(preset !== "fresh");
        expect(work.flag(1401)).toBe(preset === "claimed");
      }
    }
  });
  it.each([
    [73, "nearlyFull", 17, 998], [79, "balls", 4, 999], [80, "antidotes", 18, 999],
    [84, "fresh", 1, 1], [85, "fresh", 1, 1],
  ] as const)("prepares the right item stack for lesson %i", (id, preset, item, count) => {
    expect(scenarios(id)).toContain(preset);
    const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
    const session = { lesson: { id }, draft: { preset }, bindings: { spare: 1401 } } as LessonSession;
    const bag = readBag(SaveDocument.open(lessonSave(raw, session, 1400)), () => undefined);
    expect(bag.pockets.flat().filter(entry => entry.item === item)).toEqual([{ item, count }]);
  });
  it("gives the same lead a distinct nickname for the word slot exercises", () => {
    const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
    const original = new PokemonStorage(SaveDocument.open(raw)).party()[0]!;
    for (const id of [88, 92]) {
      expect(scenarios(id)).toContain("nicknamed");
      const session = { lesson: { id }, draft: { preset: "nicknamed" } } as LessonSession;
      const lead = new PokemonStorage(SaveDocument.open(lessonSave(raw, session, 0))).party()[0]!;
      expect(lead.species).toBe(original.species);
      expect(lead.nickname).toBe("Scout");
      expect(lead.isNicknamed).toBe(true);
    }
  });
  it("sets both saved inputs for all six partner presets", () => {
    const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
    const expected = [363, 364, 365, 360, 361, 362];
    for (const [index, preset] of scenarios(104).entries()) {
      const s = { draft: { preset }, lesson: { id: 104 } } as LessonSession;
      const doc = SaveDocument.open(lessonSave(raw, s, 0));
      const work = new EventWork(doc);
      expect(new Trainer(doc).female).toBe(index >= 3);
      expect(work.work(0x4030)).toBe(index % 3);
      expect(partnerPresets[preset].trainer).toBe(expected[index]);
    }
    expect(scenarios(104)).toHaveLength(expected.length);
  });
  it("preserves stable IDs and places tracing in the introductory units", () => {
    expect(scriptLessons.map((l) => l.id).sort((a,b)=>a-b)).toEqual(Array.from({ length: 137 }, (_, i) => i + 1));
    expect(scriptLessons.slice(0,12).map(l=>l.id)).toEqual([117,118,119,120,121,122,123,124,1,51,52,53]);
    expect(scriptLessons.filter(l=>l.id>=54 && l.id<=56).map(l=>l.unit)).toEqual([2,2,2]);
    expect([...new Set(scriptLessons.map((l) => l.unit))]).toEqual(units.map((_, i) => i));
  });
  it("uses the visible lesson numbers and accepts older search terms", () => {
    const matches=(query:string)=>scriptLessons.filter(l=>lessonMatches(l,query,new Set())).map(l=>l.id);
    expect(new Set(scriptLessons.map(l=>lessonNumber(l.id))).size).toBe(scriptLessons.length);
    expect(matches("0.1")).toEqual([117]);
    expect(matches("2")).toEqual([51]);
    expect(lessonNumber(41)).toBe("49");
    expect(nextLesson(41)?.id).toBe(133);
    expect(lessonNumber(133)).toBe("50");
    expect(nextLesson(133)?.id).toBe(42);
    expect(matches("pokemon overworld sprites")).toContain(133);
    expect(scriptLessons.filter(l => units[l.unit] === "Level scripts").map(l => l.id)).toEqual([134,135,136,137]);
    expect(nextLesson(102)?.id).toBe(134);
    expect(nextLesson(137)?.id).toBe(103);
    expect(nextLesson(124)?.id).toBe(1);
    expect(nextLesson(56)?.id).toBe(129);
    expect(matches("character")).toEqual(matches("NPC"));
    expect(matches("visibility flag")).toContain(126);
    expect(matches("map header")).toContain(53);
    expect(matches("activation file")).toContain(94);
    for (const l of scriptLessons) {
      expect([l.title,l.task,l.concept,l.challenge].join(" ")).not.toMatch(/\b(?:characters?|speakers?|visibility flag|activation file|global routine|stationary encounter)\b/i);
    }
  });
  it("renders only inline code and treats both code and prose as plain text", () => {
    const source = "Use `if x < 3` then `say 2` <img src=x>.";
    expect(formatAcademyCopy(source)).toBe("Use <code>if x &lt; 3</code> then <code>say 2</code> &lt;img src=x&gt;.");
    expect(plainAcademyCopy(source)).toBe("Use if x < 3 then say 2 <img src=x>.");
    expect(formatAcademyCopy("`<b>` and `unfinished")).toBe("<code>&lt;b&gt;</code> and `unfinished");
    expect(formatAcademyCopy("`one\ntwo`")).toBe("`one\ntwo`");
  });
  it("has three authored steps for every lesson and keeps the challenge filter", () => {
    for (const lesson of scriptLessons) {
      for (const line of [lesson.concept,lesson.setup,lesson.task,lesson.challenge]) {
        expect(line.trim().length,lesson.title).toBeGreaterThan(0);
        expect(plainAcademyCopy(line),lesson.title).not.toContain("`");
      }
    }
    expect(scriptLessons.filter(l=>lessonTopics(l.id).includes("challenges"))).toHaveLength(15);
  });
  it.each([[119,120],[121,122],[123,124]])("compiles lessons %i and %i to the same commands", (long,short) => {
    function bytes(id: number) {
      const example = lessonExample(id, {entry:1, actor:2, other:3, flag:1301, stage:0x41a0,
        messages:[6,7,8], destination:{zone:9,x:7,y:2}, x:8, y:11});
      return compileBw2Script([example.definitions,example.solution].join("\n")).bytes;
    }
    expect(bytes(long)).toEqual(bytes(short));
  });
  it.each(scriptLessons)("can re-open both versions of lesson $id · $title", ({ id }) => {
    const ex = lessonExample(id, {
      entry: 1,
      actor: 4,
      other: 2,
      flag: 1301,
      stage: 0x41a0,
      messages: [6, 7, 8, 9, 10, 11, 12],
      destination: { zone: 9, x: 7, y: 2 },
      x: 8,
      y: 11,
    });
    if (ex.change) expect(ex.start).not.toBe(ex.solution);
    for (const code of [ex.start, ex.solution]) {
      const compiled = compileBw2Script(["preserve_layout", ex.definitions, code].join("\n"));
      const imported = decompileBw2Script(compiled.bytes);
      expect(imported.editable).toBe(true);
      expect(compileBw2Script(imported.source).bytes).toEqual(compiled.bytes);
    }
  });
});

function solve(s: LessonSession) {
  const {
    draft: d,
    room: r,
    lesson: { id },
  } = s;
  if (d.levels) d.levels = lessonLevelScripts(id, s.bindings);
  if (id === 133) {
    d.added = true;
    d.actors.push({ ...newActor(r.spot, r.entry, 117), flag: s.bindings.flag });
  }
  if(id===125)d.actors[0].script=r.entry;
  if (!s.existing || id===125) d.code = s.example.solution;
  if(s.trace)d.response=s.trace.value;
  if(id===58)d.actors[1].script=r.entry+1;
  if(id===66)d.actors[0].flag=0;
  if(id===67)d.sight=1;
  if(textRepairs[id])d.texts[s.base]=textRepairs[id];
  if (id === 1) d.texts[r.speaker.message] = "My first line";
  if (id === 2 || id === 6) d.actors.push(newActor(r.spot, r.speaker.script));
  if (id === 6)
    d.actors.push(newActor({ x: r.spot.x - 1, y: r.spot.y }, r.speakers.find((v) => v.script !== r.speaker.script)!.script, 22));
  if (id === 3) {
    d.added = true;
    d.texts.push("Hello!");
    d.actors[0].script = r.entry;
  }
  if (id === 4) Object.assign(d.actors[0], { movement: 2, limitX: 1, limitY: 1 });
  if (id === 5) d.texts[s.base] = "Go left";
  if (s.pickup) {
    d.linked = true;
    d.quantity = id === 8 ? 2 : 3;
  }
  if(id===77){d.item=4;d.quantity=2;}
  if(id===78){d.item=18;d.quantity=1;}
  if (id === 18) d.actors[0].flag = s.bindings.flag;
  if (id === 22) {
    d.target = r.door.targetZone;
    d.slot = r.door.targetWarpId;
  }
  if (id === 23) {
    d.target = s.second.zone;
    d.slot = s.second.door.index;
    d.returnTarget = r.zone;
    d.returnSlot = r.door.index;
  }
  if (id === 24) d.width = 2;
  if (id === 36) d.sight = 3;
}

for (const name of ["cleanwhite2.nds", "cleanblack2.nds"]) {
  const path = new URL("../../../" + name, import.meta.url);
  it.skipIf(!romFixtureExists(path))("adds a matching static encounter with stock and patched sprites in " + name, async () => {
    const project = await loadProjectFromRomBytes(new Uint8Array(readFileSync(path)), name, {
      selectedNarcs: ["headers", "story_texts", "trdata", "scripts", "maps", "matrix", "overworlds"],
    });
    const s = await openLesson(project, 133);
    const { draft, room } = s;
    expect(draft.added).toBe(false);
    expect(draft.actors).toHaveLength(0);
    expect(lastLessonEntry(s)).toBe(room.entry - 1);
    const npc = newActor(room.spot, 0, 117);
    draft.actors.push(npc);
    expect(() => checkLesson(s)).toThrow(/Event flag/);
    npc.flag = s.bindings.flag;
    expect(() => checkLesson(s)).toThrow(/Add entry/);
    draft.added = true;
    expect(() => checkLesson(s)).toThrow(/pv_play/);
    draft.code = s.example.start.replaceAll("SPECIES_ZAPDOS", "SPECIES_VIRIZION");
    expect(() => checkLesson(s)).toThrow(/set_flag/);
    draft.code = s.example.solution;
    expect(() => checkLesson(s)).toThrow(/Set Script/);
    npc.script = room.entry;
    checkLesson(s);
    expect(lessonSource(s).source.startsWith(room.source)).toBe(true);

    vi.stubGlobal("fetch", async (url: URL) => new Response(new Uint8Array(readFileSync(url))));
    try {
      await installPokemonOverworldSprites(s.p);
      await preparePokemonOverworldSprites(s.p);
    } finally { vi.unstubAllGlobals(); }
    const snivy = [...pokemonOverworldSpriteLabels(s.p)].find(([,label]) => label.startsWith("Snivy (male)"));
    expect(snivy).toBeDefined();
    npc.sprite = snivy![0];
    expect(() => checkLesson(s)).toThrow(/SPECIES_SNIVY/);
    draft.code = encounterSolution(s);
    checkLesson(s);
    const built = await materializeLesson(s);
    const scene = getOverworldScene(built.project, room.scene.overworldId, room.scene.headerRowId);
    expect(scene.npcs.at(-1)?.spriteId).toBe(npc.sprite);
    expect(pokemonOverworldSpritesStatus(built.project)).toBe("installed");
    expect(pokemonOverworldSpritesStatus(project)).toBe("ready");
  }, 60000);
  it.skipIf(!romFixtureExists(path))("appends extra conversations without replacing existing entries in " + name, async () => {
    const project = await loadProjectFromRomBytes(readFileSync(path), name, {
      selectedNarcs: ["headers", "story_texts", "trdata", "scripts", "maps", "matrix", "overworlds"],
    });
    const s = await openLesson(project,6);
    solve(s);
    const {room:r,draft:d}=s;
    const original = r.source;
    d.code += "\n\nscript :script_2, entry: 2 do\n  lock\n  say message: 1\n  finish_interaction\nend";
    const plan = lessonSource(s);
    expect(plan.source.startsWith(original)).toBe(true);
    expect(plan.added[0]).toMatchObject({entry:r.entry,name:"script_"+r.entry});
    expect(lessonSource(s,plan.code).source).toBe(plan.source);
    expect(lastLessonEntry(s)).toBe(r.entry);
    d.actors[1].script=r.entry;
    checkLesson(s);
    const built=await materializeLesson(s);
    const scene=getOverworldScene(built.project,r.scene.overworldId,r.scene.headerRowId);
    expect(scene.raw["npc_"+scene.npcs.at(-1)!.index+"_script_id"]).toBe(r.entry);
    expect(r.source).toBe(original);
    expect(() => checkScript(s,d.code.replace("say message: 1","unknown_command"))).toThrow(/line 9,/);
    d.code += '\n\nscript :visitor, entry: 2 do\n  lock\n  say "Hello visitor!"\n  finish_interaction\nend';
    expect(lastLessonEntry(s)).toBe(r.entry+1);
    d.actors[1].script=r.entry+1;
    checkLesson(s);
    d.code=r.speaker.snippet;
    expect(()=>checkLesson(s)).toThrow(/local conversations/);
  },30000);
  it.skipIf(!romFixtureExists(path))(
    "checks the course and stages each solution without changing " + name,
    async () => {
      const p = await loadProjectFromRomBytes(readFileSync(path), name, {
        selectedNarcs: ["headers", "story_texts", "trdata", "items", "scripts", "maps", "matrix", "overworlds"],
      });
      // Normalize Node Buffer views to Uint8Array on both sides of the comparison.
      const before = structuredClone(p.narcs);
      for (const { id, title } of scriptLessons) {
        if (id === 63) vi.stubGlobal("fetch", async (url: URL) => new Response(new Uint8Array(readFileSync(url))));
        let s: LessonSession;
        try { s = await openLesson(p, id); }
        finally { if (id === 63) vi.unstubAllGlobals(); }
        if (id === 63) {
          expect(s.trace?.value).toBe(s.bindings.flag);
          expect(s.trace?.detail).toContain(`Flag ${s.bindings.flag}   0 → 1`);
        }
        const { setup, task, challenge, concept } = s.lesson;
        expect([setup,task,challenge,concept].join(" "), title).not.toMatch(/\{\w+\}|undefined|NaN/);
        if (id===2) expect(task).toContain(s.room.speaker.snippet.split(":")[1].split(",")[0]);
        if (id===27) expect(task).toContain(s.example.travel);
        expect(() => checkLesson(s), title).toThrow();
        if ([120,122,124].includes(id)) expect(()=>checkLesson(s)).toThrow(s.lesson.task);
        if (id===128) expect(()=>checkLesson(s)).toThrow(/question is still open/);
        if (id===129) expect(s.globalTarget).toBe("File 1238 · entry 6");
        if (id===132) {
          expect(s.importChecks?.[0]).toContain("byte-identical");
          expect(s.importChecks?.[1]).toContain("valid");
          expect(s.importChecks?.[2]).toContain("read-only · bytes preserved");
        }
        if (id === 22) {
          expect(s.warpDestination?.zone).toBe(s.room.door.targetZone);
          expect(s.warpDestination?.door.index).toBe(s.room.door.targetWarpId);
        }
        if (id === 23) {
          s.draft.target = s.second.zone;
          s.draft.slot = s.second.door.index;
          expect(() => checkLesson(s)).toThrow(/second warp/);
        }
        solve(s);
        expect(() => checkLesson(s), title).not.toThrow();
        expect(spawnFor(s).zoneId).toBe(id===98?s.second.zone:s.room.zone);
        let materialized: Awaited<ReturnType<typeof materializeLesson>>;
        if (id === 103) vi.stubGlobal("fetch", async (url: URL) => new Response(new Uint8Array(readFileSync(url))));
        try { materialized = await materializeLesson(s); }
        finally { if (id === 103) vi.unstubAllGlobals(); }
        const { project, flag } = materialized;
        if (s.draft.levels) {
          materializeProjectEdits(project);
          const bytes = project.narcs.scripts!.rawFiles[s.room.level];
          expect(readLevelScripts(bytes).rows).toEqual(s.draft.levels);
          expect(project.narcs.overworlds!.rawFiles[s.room.scene.overworldId].slice(-bytes.length)).toEqual(bytes);
        }
        if ([94, 95, 98, 101, 102].includes(id)) {
          materializeProjectEdits(project);
          const bytes = project.narcs.scripts!.rawFiles[s.room.level];
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          const guard = Number(id === 95 || id === 102);
          expect([0, 8, 10, 12].map(offset => view.getUint16(offset, true))).toEqual([1, s.bindings.stage, guard, s.room.entry + guard]);
          expect(project.narcs.overworlds!.rawFiles[s.room.scene.overworldId].slice(-bytes.length)).toEqual(bytes);
        }
        if ([98,99,114,126,130,131].includes(id)) {
          const door = getOverworldScene(project, s.second.scene.overworldId, s.second.scene.headerRowId).warps[s.second.door.index];
          expect([door.targetZone, door.targetWarpId]).toEqual([s.room.zone, s.room.door.index]);
        }
        if (id === 133) {
          const scene = getOverworldScene(project, s.room.scene.overworldId, s.room.scene.headerRowId);
          const npc = scene.npcs.at(-1)!;
          expect(scene.npcs.length).toBe(s.room.scene.npcs.length + 1);
          expect([npc.spriteId, npc.overworldId]).toEqual([117, s.bindings.actor]);
          expect(scene.raw["npc_" + npc.index + "_script_id"]).toBe(s.room.entry);
          expect(scene.raw["npc_" + npc.index + "_overworld_flag"]).toBe(flag);
        }
        if (id===127) {
          const script=(practice:typeof project) => {
            const scene=getOverworldScene(practice,s.room.scene.overworldId,s.room.scene.headerRowId);
            return scene.raw["npc_"+scene.npcs.at(-1)!.index+"_script_id"];
          };
          expect(script(project)).toBe(s.room.entry);
          s.draft.preset="sight";
          expect(script((await materializeLesson(s)).project)).toBe(3005);
        }
        if (id===130) {
          const scene=getOverworldScene(project,s.second.scene.overworldId,s.second.scene.headerRowId);
          expect(scene.npcs.at(-1)?.overworldId).toBe(s.bindings.destinationActor);
          expect(s.bindings.destinationActor).not.toBe(s.bindings.actor);
          expect(bw2ScriptTextEntries(project,s.second.bank)[s.base+1].value[1]).toBe(s.draft.texts[s.base+1]);
          s.draft.preset="annex";
          expect(spawnFor(s).zoneId).toBe(s.second.zone);
        }
        if (id === 106) {
          const scene = getOverworldScene(project,s.room.scene.overworldId,s.room.scene.headerRowId);
          expect(scene.triggers.at(-1)).toMatchObject({width:2,height:1,variable:s.bindings.stage,value:0});
          const left=spawnFor(s);
          s.draft.preset="right";
          expect(spawnFor(s)).toMatchObject({tileX:left.tileX+1,tileZ:left.tileZ});
        }
        if (id === 107 || id === 115) expect(new Set(s.bindings.teams).size).toBe(3);
        if (id === 114) {
          const origin=getOverworldScene(project,s.room.scene.overworldId,s.room.scene.headerRowId);
          expect(origin.warps[s.room.door.index]).toMatchObject({targetZone:s.second.zone,targetWarpId:s.second.door.index});
          expect(bw2ScriptTextEntries(project,s.second.bank)[s.base].value[1]).toBe(s.draft.texts[s.base]);
        }
        if (id === 104) {
          const scene = getOverworldScene(project, s.room.scene.overworldId, s.room.scene.headerRowId);
          const partners = scene.npcs.filter(npc => npc.overworldId === s.bindings.actor || npc.overworldId === s.bindings.actor + 1);
          expect(partners.map(npc => npc.spriteId)).toEqual([partnerSprites.Rosa, partnerSprites.Nate]);
          expect(partners.map(npc => scene.raw["npc_" + npc.index + "_script_id"])).toEqual([s.room.entry + 1, s.room.entry + 1]);
          const activation = project.narcs.scripts!.rawFiles[s.room.level];
          expect(new DataView(activation.buffer, activation.byteOffset).getUint32(2, true)).toBe(s.room.entry);
        }
        if (id === 103) {
          expect(hasPokeAddRuntime(project)).toBe(true);
          expect(hasPokeAddRuntime(p)).toBe(false);
          const raw = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
          for (const [preset, count] of [["fresh", 1], ["full", 6]] as const) {
            s.draft.preset = preset;
            const doc = SaveDocument.open(lessonSave(raw, s, flag));
            expect(new PokemonStorage(doc).party().filter(Boolean)).toHaveLength(count);
          }
        }
        if (id === 23) {
          for (const [from, to] of [[s.room, s.second], [s.second, s.room]]) {
            const warp = getOverworldScene(project, from.scene.overworldId, from.scene.headerRowId).warps[from.door.index];
            expect([warp.targetZone, warp.targetWarpId]).toEqual([to.zone, to.door.index]);
          }
        }
        if (id === 24) {
          s.draft.height = 2;
          const spawn = spawnFor(s);
          const x = spawn.tileX - s.room.scene.translateX, y = spawn.tileZ - s.room.scene.translateY;
          expect(x >= s.draft.point.x && x < s.draft.point.x + 2 && y >= s.draft.point.y && y < s.draft.point.y + 2).toBe(false);
          const { project: taller } = await materializeLesson(s);
          const trigger = getOverworldScene(taller, s.room.scene.overworldId, s.room.scene.headerRowId).triggers.at(-1);
          expect(trigger).toMatchObject({ width: 2, height: 2, variable: s.bindings.stage, value: 0 });
          const save = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
          s.draft.preset = "stage1";
          expect(new EventWork(SaveDocument.open(lessonSave(save, s, 0))).work(s.bindings.stage)).toBe(1);
        }
        if(id>50){
          const bytes=new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav",import.meta.url)));
          for(const preset of scenarios(id)){
            s.draft.preset=preset;
            const doc=SaveDocument.open(lessonSave(bytes,s,flag));
            const state=new EventWork(doc);
            const storage=new PokemonStorage(doc);
            const team=storage.party().filter(m=>!!m);
            if (id===126) {
              expect(state.flag(flag)).toBe(["first","claimed"].includes(preset));
              expect(state.flag(s.bindings.spare!)).toBe(["second","claimed"].includes(preset));
            }
            if (id===127) {
              expect(state.flag(state.layout.trainerBase+5)).toBe(preset==="defeated");
              if(preset==="loss") {
                expect(team).toHaveLength(1);
                expect(team[0].currentHp).toBe(1);
              }
            }
            if (id===131) {
              expect(state.work(s.bindings.stage)).toBe(0);
              expect(state.flag(flag)).toBe(["enabled","both"].includes(preset));
              expect(readBag(doc,()=>undefined).pockets[1].some(e=>e.item===17)).toBe(["ticket","both"].includes(preset));
            }
            if (id===105) {
              expect(team[0].ivs.atk).toBe(10);
              expect(team.at(-1)?.isEgg).toBe(preset==="egg");
            }
            if (id===107) expect(state.work(s.bindings.stage)).toBe(({easy:1,normal:2,challenge:3} as Record<string,number>)[preset]??0);
            if (id===108) {
              expect(team.length).toBe(preset==="full"?6:1);
              expect(state.work(s.bindings.stage)).toBe(preset.startsWith("roll")?Number(preset.slice(4)):0);
            }
            if (id===109 || id===105) {
              const bag=readBag(doc,()=>undefined);
              expect(bag.pockets[1].find(e=>e.item===17)?.count??0).toBe(preset==="none"?0:id===105||preset==="short"?1:2);
              if(id===109) for (const item of [82,84]) expect(bag.pockets[0].find(e=>e.item===item)?.count??0).toBe(preset==="stones"?999:0);
            }
            if (id===110) {
              expect(team[0].move(0)===57).toBe(preset!=="noSurf");
              expect(team[1].species===400).toBe(preset!=="dry");
            }
            if (id===111) {
              expect(state.flag(flag)).toBe(["first","both"].includes(preset));
              expect(state.flag(s.bindings.spare!)).toBe(["second","both"].includes(preset));
              expect(state.work(s.bindings.stage)).toBe(Number(preset==="crossed"));
            }
            if (id===112) {
              const offer=Number(preset==="alternate");
              expect(state.work(s.bindings.stage)).toBe(offer);
              expect(team.some(m=>m.species===s.bindings.offers![offer][0])).toBe(preset!=="invalid");
            }
            if (id===113) {
              expect(team.at(-1)?.species===201).toBe(preset!=="absent");
              if (preset!=="absent") expect(team.at(-1)?.form).toBe(preset==="transformed"?26:0);
            }
            if (id===114) {
              expect(team[0].currentHp).toBe(1);
              expect(spawnFor(s).zoneId).toBe(preset==="annex"?s.second.zone:s.room.zone);
            }
            if (id===116) {
              expect(state.work(s.bindings.stage)).toBe(Math.max(0,["fresh","midway","last","complete"].indexOf(preset)));
              if (preset==="pcFull") for(let box=0;box<24;box++) expect(storage.box(box).filter(Boolean)).toHaveLength(30);
            }
            if ([107,108,110,112,115].includes(id)) expect(state.flag(flag)).toBe(preset==="claimed");
            if ([59, 64, 94, 95, 96, 97, 99, 100, 101, 102, 134, 135, 136, 137].includes(id))
              expect(state.work(s.bindings.stage)).toBe(preset === "stage2" ? 2 : preset === "stage1" ? 1 : 0);
            if (id === 62) expect(state.flag(state.layout.trainerBase + 5)).toBe(preset === "defeated");
            if (id === 66) expect(state.flag(flag)).toBe(true);
            if(id===57)expect(state.work(0x4030)).toBe(["grass","fire","water"].indexOf(preset));
          }
        }
        if (id === 50) {
          // A hack may already have extra messages in either room.
          for (const room of [s.room, s.second]) {
            const edited = practiceCopy(p);
            appendBw2ScriptText(edited, room.bank);
            const quest = await openLesson(edited, id);
            solve(quest);
            const result = await materializeLesson(quest);
            for (const bank of [quest.room.bank, quest.second.bank]) {
              expect(bw2ScriptTextEntries(result.project, bank)[quest.base].value[1]).toBe(quest.draft.texts[quest.base]);
            }
          }
        }
        if (id === 26) {
          materializeProjectEdits(project);
          const table = project.narcs.scripts!.rawFiles[s.room.level];
          expect(table[0]).toBe(1);
          expect(project.narcs.overworlds!.rawFiles[s.room.scene.overworldId].slice(-table.length)).toEqual(table);
        }
        if (id === 12 || id === 56) {
          const { flag, messages } = s.bindings;
          const repeat = id === 12 ? messages[2] : messages[1];
          expect(s.example.solution).toContain(`give_item_once ITEM_POTION, 1, flag: ${flag}`);
          expect(s.example.solution).toContain(`before_msg: ${messages[0]}, after_msg: ${messages[1]}, repeat_msg: ${repeat}`);
          if (id === 56) expect(s.trace?.detail).toContain("File 942 ·");
          if (id === 12) {
            s.draft.texts[repeat] = "";
            expect(() => checkLesson(s)).toThrow(/missing or empty/);
          }
        }
        if (id === 11) {
          s.draft.code = s.example.solution.replace("give_item", "set_flag " + s.bindings.flag + "\n      give_item");
          expect(() => checkLesson(s)).toThrow();
          s.draft.code = s.example.solution;
          s.draft.actors[0].script = s.room.speaker.script;
          expect(() => checkLesson(s)).toThrow(/Set Script/);
        }
      }
      expect(isDeepStrictEqual(structuredClone(p.narcs), before)).toBe(true);
      expect(p.bw2ScriptEditor).toBeUndefined();
    },
    180000,
  );
}
