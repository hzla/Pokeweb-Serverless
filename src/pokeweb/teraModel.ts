import { unzipSync } from "fflate";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { writeU16 } from "../nds/binary";
import { requireAnimationAccess } from "./aiFeatureAccess";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch, loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { guidedVersion, hasShellParticleRuntime } from "./guidedParticleRuntime";
import { stageMegaEvolution, materializeMegaEvolutionTable } from "./megaEvolutionModel";
import { installAnimation } from "./megaContentModel";
import { stageMoveSpaRuntime } from "./moveSpaModel";
import { firstDirectMoveAnimationId } from "./moveExpansionPatch";
import { detectFairyTypePatch } from "./romPatchModel";
import { remapMoveAnimationAssets } from "./moveAnimationModel";
import { stageItemExpansion, getItemExpansionStatus, expandedItemArticle, itemFamily, ITEM_CAPACITY, materializeItemExpansionTables } from "./itemExpansionModel";
import { writeExpandedItemIcons } from "./itemSpriteModel";
import { hasShardMenu, stageShardMenu } from "./trainingItemsModel";
import { addTextEntries, getTextBank, commitTextBank, parseTextEntryId } from "./textModel";
import { markDirty, type ProjectState } from "./projectStore";
import { TERA_BATTLE_MESSAGES, TERA_TYPES, validateTeraConfig, type TeraConfig } from "./teraConfig";

const archive = new URL("../assets/mega/teraAnimationsBW2.zip", import.meta.url);
const hash = "ad07818bc43ff28d97e90aa842274747563d2e64f6d98b518dd6852cfeb03d14";
const hues = [0x9998a4, 0xdb582a, 0x91bbff, 0xaa50da, 0xe8b555, 0xb49d38, 0x92c11e, 0x7153a7, 0xabb9d6, 0xff6338,
  0x299aff, 0x57bc3a, 0xffcc29, 0xff429c, 0x72eced, 0x6055df, 0x534654, 0xf38edf];

// The party menu uses tiled 4bpp icons. Keep a clear one-pixel dark border at 1x.
function itemIcons(count: number) {
  const bytes = new Uint8Array(544 * (count + 1));
  for (let j = 0; j <= count; j++) {
    const base = j * 544, color = j ? hues[j - 1] : 0x208dff;
    const tone = (level: number) => [16, 8, 0].reduce((sum, k, i) => {
      const c = (color >> k) & 255;
      return sum | ((Math.round(level < 1 ? c * level : c + (255 - c) * (level - 1)) >> 3) << (5 * i));
    }, 0);
    [0, 0x2862, tone(.48), tone(.75), tone(1), tone(1.43), tone(1.78), 0x7fff, 0x7f85, 0x6d5e].forEach((v, i) => writeU16(bytes, base + 512 + 2 * i, v));
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const u = x - 15, v = y - 15, d = u * u + v * v;
      let index = 0;
      if (!j) {
        if (d <= 133) index = d >= 107 ? 1 : v > 6 ? 2 : u + v > 4 ? 3 : u - v > 6 ? 5 : 4;
        if (d < 99 && Math.abs(u + v * .48) < 2) index = 9;
        if (d < 100 && Math.abs(v - u * .48) < 2) index = 8;
        if (Math.abs(u) + Math.abs(v) < 5 || (u + 5) ** 2 + (v + 6) ** 2 < 6) index = 7;
        if (d <= 96 && d > 73 && u + v < 0) index = 6;
      } else {
        const w = u + v * .36;
        const dist = Math.min(6 - Math.abs(w), 12 - Math.abs(v) - Math.abs(w) * 1.25);
        if (dist >= 0) index = dist < 1.2 ? 1 : v < -5 + w * .5 ? 6 : w < -2 ? 5 : w > 2 ? 2 : v > 5 + w ? 3 : 4;
        if (dist > 1 && Math.abs(w + 2) < .65 && v < 1) index = 7;
        if (Math.abs(u + 8) + Math.abs(v + 6) < 2) index = 6;
      }
      const px = ((y >> 3) * 4 + (x >> 3)) * 64 + (y & 7) * 8 + (x & 7);
      bytes[base + (px >> 1)] |= index << ((px & 1) * 4);
    }
  }
  return bytes;
}

async function installItems(project: ProjectState, rom: NintendoDSRom, n: number, existing?: TeraConfig) {
  const status = getItemExpansionStatus(project);
  if (!status.compatible) throw Error(status.message);
  if (!status.installed || !status.complete || status.updateAvailable) await stageItemExpansion(project);
  loadCodeInjectionNarcs(project, rom, ["items", "message_texts"]);
  const store = project.narcs.items!;
  const banks = Object.values(itemFamily(project).textBanks).map(id => ({ id, entries: getTextBank(project, "message_texts", id) }));
  // A project can gain Fairy support later. Keep every assigned item ID and icon.
  const assigned = existing ? [existing.orb, ...existing.shards] : [];
  const needed = n + 1 - assigned.length;
  const ids: number[] = [];
  for (let id = 781; id < ITEM_CAPACITY && ids.length < needed; id++) {
    if (assigned.includes(id)) continue;
    if (!store.rawFiles[id]?.length || store.rawFiles[id].some(Boolean) || project.codeInjection?.itemExpansion?.icons?.[id]
      || Object.values(store.records.get(id)?.raw ?? {}).some(v => v !== 0)
      || banks.some(({ entries }) => !entries[id] || !["", "???"].includes(entries[id][1]))) continue;
    ids.push(id);
  }
  if (ids.length !== needed) throw Error(`Terastallization needs ${needed} unused expanded item slot${needed === 1 ? "" : "s"}.`);
  for (const [index, id] of ids.entries()) {
    const i = assigned.length + index;
    const type = TERA_TYPES[i - 1];
    const name = i ? `${type} Shard` : "Tera Orb";
    const description = i ? `Changes one Pokémon’s Tera Type\\nto ${type}. Used once.` : "Enables Terastallization once per\\nbattle. Always fully charged.";
    const data = store.rawFiles[id].slice();
    writeU16(data, 8, i ? 0x009f : 0x023f);
    if (i) data[10] = data[14] = data[15] = 1;
    else data[15] = 23;
    store.rawFiles[id] = data;
    store.records.delete(id);
    markDirty(project, "items", id);
    const text = [description, name, expandedItemArticle(name), name + "s"];
    banks.forEach(({ entries }, k) => { entries[id][1] = text[k]; });
  }
  for (const { id } of banks) commitTextBank(project, "message_texts", id);
  writeExpandedItemIcons(project, project.originalRomBytes!, ids, itemIcons(n).subarray(assigned.length * 544));
  materializeItemExpansionTables(project, rom);
  const [orb, ...shards] = [...assigned, ...ids];
  await stageShardMenu(project, shards);
  return { orb, shards };
}

function messages(project: ProjectState) {
  const bank = 18;
  const first = Math.max(...getTextBank(project, "message_texts", bank).map(([id]) => parseTextEntryId(id).entry)) + 1;
  if (first + TERA_BATTLE_MESSAGES.length > 0xffff) throw Error("No room for Terastallization battle messages.");
  addTextEntries(project, "message_texts", bank, TERA_BATTLE_MESSAGES.length);
  for (const entry of getTextBank(project, "message_texts", bank)) {
    const i = parseTextEntryId(entry[0]).entry - first;
    if (i >= 0 && i < TERA_BATTLE_MESSAGES.length) entry[1] = TERA_BATTLE_MESSAGES[i];
  }
  commitTextBank(project, "message_texts", bank);
  return first;
}

export function saveTeraRules(project: ProjectState, rules: Pick<TeraConfig, "species" | "trainers">) {
  requireAnimationAccess();
  const config = project.codeInjection?.megaEvolution;
  if (!config?.tera) throw Error("Install Terastallization first.");
  const previous = config.tera;
  const next = { ...previous, species: rules.species, trainers: rules.trainers };
  validateTeraConfig(next);
  config.tera = next;
  try { materializeMegaEvolutionTable(project); } catch (e) { config.tera = previous; throw e; }
  recordGenericChange(project, "code_injection", "Updated Tera Types and trainer selections.", "Terastallization", { key: "code-injection:tera-rules" });
}

export function teraInstallState(project: ProjectState, rom?: NintendoDSRom) {
  const config = project.codeInjection?.megaEvolution?.tera;
  const typeCount = detectFairyTypePatch(project) === "patched" ? TERA_TYPES.length : TERA_TYPES.length - 1;
  const count = Math.max(typeCount, config?.shards.length ?? 0);
  if (!config) return { count, installed: false, needsUpdate: false };
  if (!rom && project.originalRomBytes) rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const engine = hasShellParticleRuntime(project, rom);
  const menu = hasShardMenu(project, config.shards, rom);
  const needsTypes = config.shards.length < count;
  return { count, installed: true, engine, menu, needsTypes, needsUpdate: !engine || !menu || needsTypes };
}

/** Check access before staging PMC or loading any bundled dependencies. */
export async function installTeraPatch(project: ProjectState, rules?: Pick<TeraConfig, "species" | "trainers">) {
  requireAnimationAccess();
  return installCodeInjectionPatch(project, async staged => {
    await stageTera(staged);
    if (rules) saveTeraRules(staged, rules);
    return staged.codeInjection!.megaEvolution!.tera!;
  });
}

// Runs within installCodeInjectionPatch. Share the action hooks with Mega
// without installing Mega species, stones or routes in a Tera-only project.
export async function stageTera(project: ProjectState) {
  requireAnimationAccess();
  if (!guidedVersion(project) || !project.originalRomBytes) throw Error("Requires US Black 2 or White 2 revision 0.");
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const existing = project.codeInjection?.megaEvolution?.tera;
  const state = teraInstallState(project, rom);
  const n = state.count;
  if (existing && !state.needsUpdate) return existing;
  if (existing && !state.needsTypes) {
    if (!state.engine) await stageMoveSpaRuntime(project, true);
    if (!state.menu) {
      loadCodeInjectionNarcs(project, rom, ["message_texts"]);
      await stageShardMenu(project, existing.shards);
    }
    recordGenericChange(project, "code_injection", "Restored Tera animation and shard support.",
      "Terastallization", { key: "code-injection:tera" });
    return existing;
  }
  const response = await fetch(archive);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!response.ok || sha256Hex(bytes) !== hash) throw Error("Invalid Terastallization animation package.");
  const files = unzipSync(bytes);
  const { orb, shards } = await installItems(project, rom, n, existing);
  if (!existing) await stageMegaEvolution(project, true);
  if (!state.engine) await stageMoveSpaRuntime(project, true);
  const expanded = firstDirectMoveAnimationId(project) !== undefined;
  loadCodeInjectionNarcs(project, rom, ["move_spas", expanded ? "move_animations" : "battle_animations"]);
  const effects = [...(existing?.effects ?? [])];
  for (const name of TERA_TYPES.slice(effects.length, n)) effects.push(installAnimation(project, files,
    (script, map) => remapMoveAnimationAssets(script, map).bytes, expanded, {
    script: name + "/animation.bin",
    particles: Object.fromEntries([744, 745, 746, 747, 748].map(id => [id, name + "/spa_" + id + ".spa"])),
  }));
  const blast = Math.max(0, project.texts.banks.moves?.findIndex(v => v?.trim().toLowerCase() === "tera blast") ?? 0);
  const tera: TeraConfig = existing ? { ...existing, shards, effects } :
    { orb, shards, blast, effects, message: messages(project), species: [], trainers: [] };
  validateTeraConfig(tera);
  project.codeInjection!.megaEvolution!.tera = tera;
  materializeMegaEvolutionTable(project, rom);
  recordGenericChange(project, "code_injection", `Tera Orb #${orb}, ${n} Tera Shards and battle effects.`,
    "Terastallization", { key: "code-injection:tera" });
  return tera;
}
