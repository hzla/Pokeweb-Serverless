import { makeTrainerTestProject } from "./trainerTestProject";
import { duplicateTrainerPokemon, deleteTrainerPokemon, moveTrainerPokemon, updateTrainerPokemonField,
  updateTrainerField, formatTrainerPokemonShowdownText, importTrainerPokemonShowdownText } from "../pokeweb/trainerModel";
import { newTeraTrainer, trainerTeraOptions, trainerTeraType } from "../pokeweb/trainerTera";
import { TERA_INHERIT, TERA_NATURAL } from "../pokeweb/teraConfig";
import { renderTrainerDetail } from "../ui/trainerDetail";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../nds/sha256";
import { readTeraConfig, writeTeraConfig, teraByte, TERA_BATTLE_MESSAGES, TERA_TYPES, type TeraConfig } from "../pokeweb/teraConfig";
import { decodeGen5TextBank, encodeGen5TextBank } from "../pokeweb/text";
import { installTeraPatch, stageTera, saveTeraRules, teraInstallState } from "../pokeweb/teraModel";
import { teraPanel } from "../ui/teraPanel";
import { type ProjectState } from "../pokeweb/projectStore";
import { decompileMoveAnimationBytes, getMoveAnimationParticleIds, parseMoveAnimationScript } from "../pokeweb/moveAnimationModel";
import { selectMegaCameraCommands } from "../pokeweb/moveAnimationPreviewModel";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive } from "../pokeweb/nitroSpa";
import manifest from "../assets/codeinjection/teraManifest.json";
import shards from "../assets/codeinjection/teraShardManifest.json";

const dll = (name: string) => new Uint8Array(readFileSync(new URL(`../assets/codeinjection/Pokeweb${name}.dll`, import.meta.url)));
const config = (n: number): TeraConfig => ({
  orb: 781, message: 1153, blast: 0,
  effects: Array.from({ length: n }, (_, i) => 720 + i),
  shards: Array.from({ length: n }, (_, i) => 782 + i),
  species: [{ species: 18, type: 10 }],
  trainers: [{ ...newTeraTrainer(156), enabled: true, type: n - 1 }, newTeraTrainer(204)],
});

describe("Terastallization", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["W2", "B2"] as const)("round-trips both type counts in the %s modules", game => {
    const bytes = dll("Tera" + game);
    expect(sha256Hex(bytes)).toBe(manifest.games[game].sha256);
    expect(sha256Hex(dll("Shards" + game))).toBe(shards[game].sha256);
    expect(readTeraConfig(bytes)).toBeUndefined();
    for (const ext of ["4bpp", "pal"]) {
      const art = readFileSync(new URL(`../../runtime/mega-evolution/content/tera-button/tera.${ext}`, import.meta.url));
      expect(art.length).toBe(ext === "4bpp" ? 2 * 60 * 32 : 32);
      expect(Buffer.from(bytes).includes(art)).toBe(true);
    }
    const table = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const offset = table.indexOf("TERA");
    expect(offset).toBeGreaterThanOrEqual(0);
    expect(table.lastIndexOf("TERA")).toBe(offset);
    for (const n of [18, 17]) {
      const next = config(n);
      writeTeraConfig(bytes, next);
      expect(Array.from({ length: 7 }, (_, i) => table.readUInt16LE(offset + 4 + i * 2)))
        .toEqual([next.orb, next.message, next.blast, n, next.species.length, next.trainers.length, next.effects[0]]);
      expect(readTeraConfig(bytes)).toEqual(next);
      writeTeraConfig(bytes, { ...next, trainers: [], species: [] });
      expect(readTeraConfig(bytes)).toEqual({ ...next, trainers: [], species: [] });
    }
    expect(() => writeTeraConfig(dll("Mega" + game), config(17))).toThrow(/missing/);
  });

  it("preserves player and opposing battler names and type tokens in the two message triplets", () => {
    const bank = encodeGen5TextBank(TERA_BATTLE_MESSAGES.map((text, i) => [`0_${i}`, text, 0]));
    const lines = decodeGen5TextBank(bank).map(([, text]) => text.replace("\\n", " ")
      .replace("VAR(258, 0)", "Windrunner").replace("VAR(259, 1)", "Water"));
    expect(lines).toEqual([
      "Windrunner is storing energy!",
      "The wild Windrunner is storing energy!",
      "The opposing Windrunner is storing energy!",
      "Windrunner terastallized into the Water-type!",
      "The wild Windrunner terastallized into the Water-type!",
      "The opposing Windrunner terastallized into the Water-type!",
    ]);
  });

  it("rejects invalid party slots, types, duplicate IDs and oversized tables before writing", () => {
    const bytes = dll("TeraW2");
    const original = config(17);
    writeTeraConfig(bytes, original);
    for (const change of [
      { trainers: [{ ...newTeraTrainer(100), slots: [] }] },
      { trainers: [{ ...newTeraTrainer(100), type: 17 }] },
      { message: 65535 - TERA_BATTLE_MESSAGES.length + 1 },
      { species: [{ species: 3, type: 17 }] },
      { species: Array.from({ length: 129 }, (_, i) => ({ species: i + 1, type: 1 })) },
      { trainers: [...original.trainers, ...original.trainers] },
      { orb: original.shards[0] },
    ]) {
      expect(() => writeTeraConfig(bytes, { ...original, ...change })).toThrow();
      expect(readTeraConfig(bytes)).toEqual(original);
    }
  });

  it.each(["W2", "B2"])("fits 128 complete parties and team defaults in the %s table", game => {
    const bytes = dll("Tera" + game);
    const trainers = Array.from({ length: 128 }, (_, i) => ({
      trainer: i + 1, enabled: i % 2 === 0, type: TERA_NATURAL,
      slots: [TERA_INHERIT, 0, 2, 9, 10, 17].map((type, j) => ({ type, allowed: j % 2 === 0 })),
    }));
    const full = { ...config(18), trainers };
    writeTeraConfig(bytes, full);
    const flags = Buffer.from(bytes).indexOf("TERA") + 16 + 36 + 128 * 4 + 9;
    expect(bytes[flags]).toBe(0x95);
    expect(bytes[flags + 10]).toBe(0x15);
    expect(readTeraConfig(bytes)).toEqual(full);
    expect(() => writeTeraConfig(bytes, { ...full, trainers: [...trainers, newTeraTrainer(129)] })).toThrow(/128/);
    expect(() => writeTeraConfig(bytes, { ...full, trainers: [trainers[0], newTeraTrainer(1)] })).toThrow(/once/);
    expect(readTeraConfig(bytes)).toEqual(full);
  });

  it("edits each party member independently and keeps the trainer default when the party changes", () => {
    const project = makeTrainerTestProject();
    const tera = { ...config(17), trainers: [newTeraTrainer(1)] };
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=true" });
    const detail = () => renderTrainerDetail(project, 1, 0, false);
    expect(detail()).not.toContain("tera_type_0");
    project.codeInjection = { megaEvolution: { tera, version: 3, routes: [], autoFoes: false,
      messages: { reacting: 0, evolved: 0, wish: 0 }, animationMove: 0, revealFrame: 0 } };
    const type = (slot: number) => trainerTeraType(tera, 1, slot);
    const change = (slot: number, value: number) => updateTrainerPokemonField(project, 1, slot, `tera_type_${slot}`, String(value));
    expect(detail()).toContain('data-slot-select="tera_type_0"');
    expect(detail()).toContain('data-trainer-check="tera_enabled"');
    expect(detail()).not.toContain("Can Terastallize");
    const toggle = (slot: number, on: boolean) => updateTrainerPokemonField(project, 1, slot, `tera_allowed_${slot}`, on ? "1" : "0");
    const enable = (on: boolean) => updateTrainerField(project, 1, "tera_enabled", on);
    enable(true);
    expect(detail()).toContain('data-slot-tera="tera_allowed_0"');
    expect(trainerTeraOptions(tera, 1)).toContainEqual([String(TERA_INHERIT), "Team · Natural"]);
    expect(detail()).not.toContain(">Fairy</option>");
    change(0, 10);
    expect(detail()).toContain('<option value="10" selected>Water</option>');
    expect(() => change(0, 17)).toThrow();
    expect(type(0)).toBe(10);
    expect(tera.trainers[0].slots.every(slot => !slot.allowed)).toBe(true);
    toggle(0, true);
    enable(false);
    expect(tera.trainers[0].enabled).toBe(false);
    expect(tera.trainers[0].slots[0]).toEqual({ allowed: true, type: 10 });
    enable(true);
    duplicateTrainerPokemon(project, 1, 0);
    expect(type(1)).toBe(10);
    expect(tera.trainers[0].slots[1].allowed).toBe(true);
    toggle(1, false);
    change(1, 0);
    moveTrainerPokemon(project, 1, 1, 0);
    expect([type(0), type(1)]).toEqual([0, 10]);
    expect(tera.trainers[0].slots.slice(0, 2).map(slot => slot.allowed)).toEqual([false, true]);
    deleteTrainerPokemon(project, 1, 0);
    expect([type(0), type(1)]).toEqual([10, TERA_INHERIT]);
    expect(formatTrainerPokemonShowdownText(project, 1, 0)).toContain("Tera Type: Water");
    importTrainerPokemonShowdownText(project, 1, 0, "Ivysaur\nTera Type: Fire");
    expect(type(0)).toBe(9);
    change(0, TERA_INHERIT);
    expect(tera.trainers[0].slots[0]).toEqual({ allowed: true, type: TERA_INHERIT });
    expect(tera.trainers[0].slots[1].allowed).toBe(false);
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=false" });
    expect(detail()).not.toContain("tera_type_0");
    expect(() => change(0, 10)).toThrow(/locked/);
    expect(() => enable(false)).toThrow(/locked/);
    expect(() => toggle(0, false)).toThrow(/locked/);
  });

  it("uses five bits and keeps zero for no personal override", () => {
    for (let high = 0; high < 256; high += 32) {
      expect(teraByte(high | 31, undefined)).toBe(high);
      TERA_TYPES.forEach((_, i) => expect(teraByte(high | 31, i)).toBe(high + i + 1));
    }
    expect(() => teraByte(0, 18)).toThrow();
  });

  it("gates the BW2 controls, install and settings on the same unlock", async () => {
    const project = { session: { baseRom: "BW2", baseVersion: "W2" }, romInfo: { idCode: "IRDO" } } as ProjectState;
    vi.stubGlobal("location", { hostname: "localhost", search: "?okWithAI=0" });
    expect(teraPanel(project, "")).toBe("");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(installTeraPatch(project)).rejects.toThrow(/locked/);
    expect(fetch).not.toHaveBeenCalled();
    await expect(stageTera(project)).rejects.toThrow(/locked/);
    expect(() => saveTeraRules(project, config(17))).toThrow(/locked/);
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=true" });
    expect(teraPanel(project, "")).toContain("Install Terastallization");
    expect(teraPanel(project, "")).toContain("Expanded animation engine");
    expect(teraPanel(project, "")).toContain("Tera Orb + 17 Tera Shards");
    expect(teraPanel({ ...project, session: { ...project.session, fairy: true } }, "")).toContain("Tera Orb + 18 Tera Shards");
    expect(teraPanel(project, "", "Item conflict")).toContain("data-apply disabled");
    expect(teraPanel(project, "", "Item conflict")).toContain("Item conflict");
    expect(teraPanel({ ...project, session: { ...project.session, baseRom: "BW" } }, "")).toBe("");
  });

  it.each(["W2", "B2"] as const)("checks the actual %s animation and menu modules before treating Tera as installed", async game => {
    const tera = config(17);
    const enginePath = "patches/GuidedParticles" + game + ".dll";
    const menuPath = "patches/" + shards[game].fileName;
    const menu = dll("Shards" + game);
    const at = Buffer.from(menu).indexOf("PWTR") + 8 + 29 * 2;
    const view = new DataView(menu.buffer, menu.byteOffset, menu.byteLength);
    tera.shards.forEach((id, i) => view.setUint16(at + 2 * i, id, true));
    const engine = (folder: string) => new Uint8Array(readFileSync(new URL(
      `../assets/codeinjection/${folder}GuidedParticles${game}.dll`, import.meta.url)));
    const additions = { [enginePath]: engine("shell/"), [menuPath]: menu };
    const project = {
      session: { baseRom: "BW2", baseVersion: game }, romInfo: { idCode: game === "W2" ? "IRDO" : "IREO" },
      fileSystem: { additions },
      originalRomBytes: new Uint8Array(512), texts: { banks: {} }, codeInjection: { megaEvolution: { tera } },
    } as unknown as ProjectState;
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=false" });
    expect(teraPanel(project, "")).toBe("");
    await expect(stageTera(project)).rejects.toThrow(/locked/);
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=true" });
    const panel = teraPanel(project, "");
    expect(panel).toContain("Save Tera settings");
    expect(panel.match(/data-apply/g)).toHaveLength(1);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(stageTera(project)).resolves.toBe(tera);
    expect(fetch).not.toHaveBeenCalled();
    expect(teraInstallState(project)).toMatchObject({ engine: true, menu: true, needsUpdate: false });
    additions[enginePath] = engine("");
    expect(teraInstallState(project)).toMatchObject({ engine: false, menu: true, needsUpdate: true });
    expect(teraPanel(project, "")).toContain("Update Terastallization");
    additions[enginePath] = engine("shell/");
    view.setUint16(at, 901, true);
    expect(teraInstallState(project)).toMatchObject({ engine: true, menu: false, needsUpdate: true });
    view.setUint16(at, tera.shards[0], true);
    project.session.fairy = true;
    expect(teraInstallState(project)).toMatchObject({ count: 18, needsTypes: true, needsUpdate: true });
    expect(teraPanel(project, "")).toContain("Fairy available");
    expect(tera).toEqual(config(17));
  });

  it("ships a native script and all five particle banks for every supported type", () => {
    const bundle = unzipSync(readFileSync(new URL("../assets/mega/teraAnimationsBW2.zip", import.meta.url)));
    for (const name of TERA_TYPES) {
      const script = decompileMoveAnimationBytes(bundle[name + "/animation.bin"]);
      const lines = script.split("\n");
      expect(lines.filter(line => line.startsWith("PlayPokemonCry ")), name).toEqual([
        "PlayPokemonCry ATTACKER, 0, 127, 0, 0, NORMAL, 0",
      ]);
      const cry = lines.findIndex(line => line.startsWith("PlayPokemonCry "));
      const burst = lines.findIndex(line => line.startsWith("ShakeScreen VERTICAL, 644,"));
      expect(burst).toBeGreaterThan(0);
      expect(cry).toBeGreaterThan(burst);
      expect(cry).toBeLessThan(lines.findIndex(line => line.startsWith("MoveCamera ")));
      const sounds = lines.filter(line => line.startsWith("PlaySound "));
      const delays = sounds.map(line => Number(line.split(", ")[3]));
      expect(delays[0]).toBe(0);
      expect(delays).toContain(325);
      expect(delays).toContain(name === "Fire" ? 148 : name === "Ice" ? 156 : 154);
      // Water Gun can switch to screen-aligned sprites without moving the
      // camera first. Hand the next move the standard view with no pan pending.
      const parsed = parseMoveAnimationScript(script);
      const root = parsed.scripts.get(parsed.headerLabels[0])!;
      const framing = selectMegaCameraCommands(root, 0, 0).map(c => c.line)
        .filter(line => /^(ToggleHUD|AdjustCamera|MoveCamera|LetCMDsFinish) /.test(line));
      expect(framing, name).toEqual([
        "ToggleHUD DRAW_OFF, ALL",
        "AdjustCamera INTERPOLATION, 9px, 31130, 21px, 0, 8806, 0, 14, 0, 10",
        "MoveCamera INTERPOLATION, INIT, 16, 0, 10",
        "LetCMDsFinish ALL",
        "ToggleHUD DRAW_ON, ALL",
      ]);
      const shots = new Set<string>();
      for (const [rule, count] of [[1, 4], [2, 6]]) {
        for (let view = 2; view < count + 2; view++) {
          const commands = selectMegaCameraCommands(root, rule, view);
          const pans = commands.filter(c => c.name === "AdjustCamera");
          expect(pans).toHaveLength(1);
          const [mode, x, y, z, tx, ty, tz, duration] = pans[0].params;
          expect([mode, x - tx, y - ty, z - tz, duration]).toEqual([1, 36864, 22324, 86016, 18]);
          shots.add([tx, tz].join(","));
          expect(commands.filter(c => c.name === "LoadSPA")).toHaveLength(5);
        }
      }
      expect(shots.size).toBe(10);
      const ids = getMoveAnimationParticleIds(script);
      expect(ids).toEqual([744, 745, 746, 747, 748]);
      const banks = ids.map(id => {
        const bytes = bundle[`${name}/spa_${id}.spa`];
        expect(getGen5BattleSpaWorkspaceBytes(bytes)).toBeLessThanOrEqual(0x4800);
        return parseSpaArchive(bytes).resources;
      });
      // Stock SPL places the polygon relative to its centre, and the
      // battle script narrows the emitter scale to signed 4.12.
      const crystals = banks[1];
      expect(crystals).toHaveLength(7);
      for (const crystal of crystals) {
        expect(crystal).toMatchObject({ offsetPos: 0, polygonY: 1, scaleAnimDir: 2 });
      }
      expect(Math.max(...crystals.map(x => x.baseScale))).toBeGreaterThan(2.8);
      const column = banks[2].find(x => x.startDelayFrames === 41);
      expect(column).toMatchObject({ polygonY: 1, scaleAnimDir: 1 });
      expect(column!.baseScale).toBeGreaterThan(4);
      const flash = banks[3].find(x => x.particleLifeFrames === 15);
      expect(flash?.scaleAnim).toMatchObject({ start: 2, mid: 2, end: 2 });
      expect(flash!.baseScale * flash!.scaleAnim!.mid).toBeGreaterThan(14);
      for (const layer of banks.flat()) expect(layer.baseScale).toBeLessThan(8);
    }
  });
});
