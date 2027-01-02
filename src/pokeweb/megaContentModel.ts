import bw2Animation from "../assets/data/megaAnimationBW2.json";
import { guidedVersion } from "./guidedParticleRuntime";
import { requireAnimationAccess } from "./aiFeatureAccess";
import contentJson from "../assets/data/megaContent.json";
import { unzipSync } from "fflate";
import { recordGenericChange } from "./actionChangelog";
import { ABILITY_IMPORT_LIBRARY } from "./abilityLibrary";
import { createCustomAbilities } from "./abilityEffectsModel";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { getItemExpansionStatus, isItemExpansionInstalled, expandedItemArticle, itemFamily, stageItemExpansion } from "./itemExpansionModel";
import { writeItemSprite } from "./itemSpriteModel";
import { stageMegaBattleMessages } from "./megaBattleMessages";
import { megaFormSuffix, nameMegaForm } from "./megaEditorModel";
import { installPrimalWeather, UNIVERSAL_STONE_CLASSES, getMegaEvolutionStatus, isMegaEvolutionInstalled, materializeMegaEvolutionTable, megaEvolutionVersion, stageMegaEvolution, type MegaEvolutionConfig, type MegaRoute } from "./megaEvolutionModel";
import { allocateMoveExpansionParticleAssets, detectMoveExpansionPatch, firstDirectMoveAnimationId, MOVE_ANIMATION_ARCHIVE_OFFSET } from "./moveExpansionPatch";
import { addPokemonForm } from "./pokemonFormModel";
import { addFairyTypeSupport, addMoveExpansion, detectFairyTypePatch } from "./romPatchModel";
import { updatePokemonField } from "./pokemonModel";
import { decodeRecord, markDirty, type ProjectState } from "./projectStore";
import { hasPwanRuntimeDll, installPwanRuntime } from "./pwanAnimationModel";
import { NintendoDSRom } from "../nds/rom";
import { loadActiveRomBytes } from "./persistence";
import { commitTextBank, getTextBank } from "./textModel";

/**
 * The Mega Evolution content package: the Mega forms of species 1-649 (stats, types, abilities, weight), their Mega
 * Stones (item IDs 657-780, with the item expansion), Hibiki's transformation
 * animation, the battle messages and the routes, all from the user's White2Upgrade / pokebw2 work
 * (runtime/mega-evolution/content/build_content.py builds the package).
 *
 * Black / White take the same package: their sprite, icon, item and battle-effect archives have Black 2 / White 2's
 * formats. New forms copy the base sprite and icon. The battle messages go to Black /
 * White's own bank and the animation script drops the Black 2 / White 2-only background commands.
 */

export type MegaContentForm = {
  key: string;
  name: string;
  species: number;
  baseName: string;
  stats: number[];
  types: number[];
  abilities: number[];
  abilityNames: Record<string, string>;
  abilityDescriptions: Record<string, string>;
  height: number;
  weight: number;
  stone?: number;
  move?: { id: number; name: string };
};
export type MegaContentStone = { id: number; key: string; name: string; forms: string[]; description: string; icon?: string };
type MegaContent = {
  format: string;
  credits: Array<{ name: string; role: string }>;
  animation: { script: string; particles: Record<string, string>; revealFrame: number };
  genericStoneIcon: string;
  forms: MegaContentForm[];
  stones: MegaContentStone[];
  zipSha256: string;
};

const BW2_ANIMATION_URL = new URL("../assets/mega/megaAnimationBW2.zip", import.meta.url);
const PRIMAL_URL = new URL("../assets/mega/primalAnimationsBW2.zip", import.meta.url);
const PRIMAL_HASH = "40271979bd1a4b221d5c58c2399ea98f247e4fed88f072e16ab635b98654265a";
const CONTENT_ZIP_URL = new URL("../assets/mega/megaContent.zip", import.meta.url);
export const MEGA_CONTENT = contentJson as unknown as MegaContent;
export const MEGA_CONTENT_VERSION = 1;
const STONE_ITEM_TEMPLATE = 229; // Everstone: a held item without a battle function
const PLACEHOLDER = "???";

export type MegaContentStatus = {
  supported: boolean;
  installed: boolean;
  ready: boolean;
  forms: number;
  /** The Mega Pokémon are installed but the transformation animation isn't (installed before it could be). */
  animationMissing: boolean;
  primalMissing: boolean;
  /** The Mega Pokémon were installed before the Mega Ring was part of the package (set ringItem to 0 to go without). */
  ringMissing: boolean;
  /** The Mega Pokémon were installed before the universal stones (Megite, Megite X, Y, Z, G). */
  universalMissing: boolean;
  /** G-Max Megas installed (of GMAX_MEGAS). */
  gmaxForms: number;
  message: string;
};

export type MegaContentReport = {
  forms: Array<{ key: string; name: string; species: number; form: number; trigger: string }>;
  stones: number;
  skipped: Array<{ name: string; reason: string }>;
  abilitiesAdded: string[];
  abilityFallbacks: string[];
  typeFallbacks: string[];
  animation: boolean;
  /** Move Expansion, which Mega Rayquaza (Dragon Ascent) needs: installed by this install, already there, or not possible. */
  moveExpansion?: "installed" | "present" | "unavailable";
  /** Fairy Type Support was installed with the Mega Pokémon. */
  fairyTypeInstalled?: boolean;
  /** The universal stones' item IDs (Megite, Megite X, Y, Z, G), when this install added them. */
  universalStones?: number[];
  /** G-Max Megas this install added. */
  gmax?: string[];
};

export type MegaAnimationChoice = "enhanced" | "original";
export type MegaContentOptions = {
  /** Omit to preserve a selected effect, including a custom one. */
  animation?: MegaAnimationChoice;
  /** Also install the G-Max Megas (Mega forms for G-Max species with the base form's stats, types and abilities). */
  gmax?: boolean;
};

export function getMegaContentStatus(project: ProjectState): MegaContentStatus {
  const supported = Boolean(megaEvolutionVersion(project));
  const installed = Boolean(project.codeInjection?.megaEvolution?.content);
  const status: MegaContentStatus = { supported, installed, ready: false, forms: project.codeInjection?.megaEvolution?.content?.forms.length ?? 0,
    primalMissing: installed && Boolean(guidedVersion(project)) && !project.codeInjection?.megaEvolution?.primalAnimations,
    animationMissing: installed && !project.codeInjection?.megaEvolution?.animationMove,
    ringMissing: installed && project.codeInjection?.megaEvolution?.ringItem === undefined,
    universalMissing: installed && !project.codeInjection?.megaEvolution?.universalStones,
    gmaxForms: project.codeInjection?.megaEvolution?.content?.forms.filter((form) => form.key.startsWith("GMAX_MEGA_")).length ?? 0, message: "" };
  if (!supported) return { ...status, message: "Mega Pokémon support US Black, White, Black 2 and White 2." };
  if (installed) return { ...status, message: `${status.forms} Mega forms are installed.` };
  if (!isItemExpansionInstalled(project)) {
    const items = getItemExpansionStatus(project); // installed with the Mega content: the Mega Stones use item IDs 657-780
    if (!items.compatible) return { ...status, message: items.message };
  }
  const mega = getMegaEvolutionStatus(project);
  if (!mega.installed && !mega.compatible) return { ...status, message: mega.message };
  return { ...status, ready: true, message: "Ready to install." };
}

async function loadContentFiles(url = CONTENT_ZIP_URL, expectedHash = MEGA_CONTENT.zipSha256): Promise<Record<string, Uint8Array>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load the Mega content package.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== expectedHash) throw new Error("The bundled Mega content package is invalid; reload Pokeweb.");
  return unzipSync(bytes);
}

function file(files: Record<string, Uint8Array>, name: string): Uint8Array {
  const bytes = files[name];
  if (!bytes) throw new Error(`The Mega content package is missing ${name}.`);
  return bytes;
}

function normalize(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/gu, "");
}

/** The library's template for an ability name (its label or in-game name, ignoring case, spaces and punctuation). */
export function abilityTemplateNamed(name: string): (typeof ABILITY_IMPORT_LIBRARY)[number] | undefined {
  const key = normalize(name);
  return ABILITY_IMPORT_LIBRARY.find((entry) => normalize(entry.label) === key || normalize(entry.defaultName) === key);
}

/**
 * National ability IDs as this ROM knows them: retail IDs as they are, newer ones by name or created from the ability
 * library, all new ones in one runtime build. Unknown IDs map to undefined (the form keeps its base ability there).
 */
export async function resolveAbilities(project: ProjectState, forms: ReadonlyArray<Pick<MegaContentForm, "abilities" | "abilityNames" | "abilityDescriptions">>,
  report: Pick<MegaContentReport, "abilitiesAdded">): Promise<Map<number, number | undefined>> {
  const resolved = new Map<number, number | undefined>();
  const names = project.texts.banks.abilities ?? [];
  const toCreate: Array<{ national: number; name: string; rules: (typeof ABILITY_IMPORT_LIBRARY)[number]["rule"]; description?: string }> = [];
  for (const form of forms) {
    for (const id of form.abilities) {
      if (resolved.has(id) || toCreate.some((entry) => entry.national === id)) continue;
      if (id <= 164) { resolved.set(id, id); continue; }
      const name = form.abilityNames[String(id)];
      const existing = name ? names.findIndex((candidate) => normalize(candidate ?? "") === normalize(name)) : -1;
      if (existing > 0) { resolved.set(id, existing); continue; }
      // By name: the content's IDs come from White2Upgrade, whose numbering differs for a few Gen 9 abilities
      // (Supersweet Syrup 300, Hospitality 301, Toxic Chain 302), so an ID can name another library ability.
      const template = name ? abilityTemplateNamed(name) : undefined;
      if (!template) { resolved.set(id, undefined); continue; }
      toCreate.push({ national: id, name: template.defaultName, rules: template.rule, description: form.abilityDescriptions[String(id)] });
    }
  }
  const created = await createCustomAbilities(project, toCreate.map(({ name, rules, description }) => ({ name, rules, description })));
  toCreate.forEach((entry, index) => { resolved.set(entry.national, created[index]); report.abilitiesAdded.push(entry.name); });
  return resolved;
}

function setPersonal(project: ProjectState, personalId: number, field: string, value: number): void {
  updatePokemonField(project, personalId, "personal", field, String(value));
}

function stoneRecord(project: ProjectState): Uint8Array {
  const record = project.narcs.items!.rawFiles[STONE_ITEM_TEMPLATE].slice();
  // White2Upgrade's Mega Stones: no price, no hold effect, no Fling, Items pocket, no battle use, sorted last.
  record[0] = 0; record[1] = 0; record[2] = 0; record[3] = 0; record[4] = 0; record[5] = 0; record[6] = 0; record[7] = 0;
  record[8] = 31; record[9] = 0; record[10] = 0; record[11] = 0; record[12] = 0; record[13] = 1; record[14] = 0; record[15] = 255;
  return record;
}

function installStones(project: ProjectState, romBytes: Uint8Array, files: Record<string, Uint8Array>, stones: MegaContentStone[]): void {
  const store = project.narcs.items!;
  const textBanks = itemFamily(project).textBanks;
  const banks = {
    names: getTextBank(project, "message_texts", textBanks.names),
    descriptions: getTextBank(project, "message_texts", textBanks.descriptions),
    plurals: getTextBank(project, "message_texts", textBanks.plurals),
    articles: getTextBank(project, "message_texts", textBanks.articles),
  };
  for (const stone of stones) {
    const current = banks.names[stone.id]?.[1]?.trim() ?? "";
    if (current && current !== PLACEHOLDER && current !== stone.name) {
      throw new Error(`Item ${stone.id} is already "${current}"; the Mega Stones need IDs ${stones[0].id}-${stones.at(-1)!.id}.`);
    }
  }
  for (const stone of stones) {
    store.rawFiles[stone.id] = stoneRecord(project);
    store.records.delete(stone.id);
    markDirty(project, "items", stone.id);
    banks.names[stone.id][1] = stone.name;
    banks.descriptions[stone.id][1] = stone.description;
    banks.plurals[stone.id][1] = `${stone.name}s`;
    banks.articles[stone.id][1] = expandedItemArticle(stone.name);
  }
  for (const bank of Object.values(textBanks)) commitTextBank(project, "message_texts", bank);
  for (const stone of stones) {
    const pixels = new Uint8ClampedArray(file(files, stone.icon ?? MEGA_CONTENT.genericStoneIcon));
    writeItemSprite(project, romBytes, stone.id, { width: 32, height: 32, pixels }, 0, 0, false);
  }
}

/**
 * The Mega Ring: the key item the player needs in the bag to Mega Evolve (the runtime's ringItem). White2Upgrade's
 * item: ID 124, an unused retail slot in all four games (so a retail save can hold it), its data (Key Items, important,
 * no price, sort index 23), text and icon.
 */
export const MEGA_RING_ITEM = 124;
const MEGA_RING = {
  name: "Mega Ring",
  plural: "Mega Rings",
  description: "This ring contains an untold power that\\nsomehow enables Pokémon carrying Mega\\nStones to Mega Evolve in battle.",
};

/**
 * Black 2 / White 2 read a retail item's pocket from ARM9's table (pokebw2's sItemPockets; the item expansion's bag
 * validator too), Black / White from the item data (the expansion's PWIP table is filled from it at export).
 */
const BW2_ITEM_POCKET_TABLE: Partial<Record<string, number>> = { B2: 0x0208f4d0, W2: 0x0208f4fc };
const KEY_ITEMS_POCKET = 4;

/** Some translations replace the unused name with one full-width question mark.
 * Only accept that spelling on the unchanged retail slot with no description. */
export function isMegaRingSlotAvailable(name: string, record?: Uint8Array, description?: string, pocket = 0): boolean {
  if (!name || name === PLACEHOLDER || name === MEGA_RING.name) return true;
  return (name === "\\xFF1F" || name === "？") && description === "" && pocket === 0 && record?.length === 36 &&
    record.every((byte, i) => byte === (i === 13 ? 2 : i === 15 ? 4 : 0));
}

function installMegaRing(project: ProjectState, romBytes: Uint8Array, files: Record<string, Uint8Array>): void {
  const textBanks = itemFamily(project).textBanks;
  const names = getTextBank(project, "message_texts", textBanks.names);
  const descriptions = getTextBank(project, "message_texts", textBanks.descriptions);
  const current = names[MEGA_RING_ITEM]?.[1]?.trim() ?? "";
  const items = project.narcs.items!;
  const pocketTable = BW2_ITEM_POCKET_TABLE[project.session.baseVersion];
  const pocketIndex = pocketTable === undefined ? undefined :
    pocketTable - new NintendoDSRom(romBytes, { fileData: "view" }).arm9RamAddress + MEGA_RING_ITEM;
  if (pocketIndex !== undefined && project.arm9[pocketIndex] === undefined) throw new Error("Reload the ROM before installing the Mega Ring.");
  const original = items.dirty.has(MEGA_RING_ITEM) ? undefined : items.rawFiles[MEGA_RING_ITEM];
  if (!isMegaRingSlotAvailable(current, original, descriptions[MEGA_RING_ITEM]?.[1], pocketIndex === undefined ? 0 : project.arm9[pocketIndex])) {
    throw new Error(`Item ${MEGA_RING_ITEM} is already "${current}"; the Mega Ring needs that ID.`);
  }
  const record = stoneRecord(project);
  record[8] = 0x3f; record[9] = 0x02; // natural gift type none (31), important, field pocket Key Items (4)
  record[13] = 0; record[15] = 23; // item class 0, sort index 23
  items.rawFiles[MEGA_RING_ITEM] = record;
  items.records.delete(MEGA_RING_ITEM);
  markDirty(project, "items", MEGA_RING_ITEM);
  if (pocketIndex !== undefined) {
    project.arm9[pocketIndex] = KEY_ITEMS_POCKET;
    project.arm9Dirty = true;
  }
  names[MEGA_RING_ITEM][1] = MEGA_RING.name;
  descriptions[MEGA_RING_ITEM][1] = MEGA_RING.description;
  getTextBank(project, "message_texts", textBanks.plurals)[MEGA_RING_ITEM][1] = MEGA_RING.plural;
  getTextBank(project, "message_texts", textBanks.articles)[MEGA_RING_ITEM][1] = expandedItemArticle(MEGA_RING.name);
  for (const bank of Object.values(textBanks)) commitTextBank(project, "message_texts", bank);
  // The package's generic stone icon is White2Upgrade's Mega Ring icon.
  writeItemSprite(project, romBytes, MEGA_RING_ITEM, { width: 32, height: 32, pixels: new Uint8ClampedArray(file(files, MEGA_CONTENT.genericStoneIcon)) }, 0, 0, false);
}

/** Custom Mega Stones go after the package's stones (657-780), in Item Expansion's free placeholder slots. */
export const CUSTOM_MEGA_STONE_IDS = { first: 781, last: 1023 } as const;

/**
 * Creates a Mega Stone for a custom Mega Evolution in the first free item slot from 781: White2Upgrade's stone item
 * data (no price, no hold effect), name, plural, article, a description naming the Pokémon and the generic stone icon.
 * Needs Item Expansion. Returns the item ID.
 */
export async function stageCustomMegaStone(project: ProjectState, stone: { name: string; pokemon: string; description?: string }): Promise<number> {
  const name = stone.name.trim();
  if (!name) throw new Error("Name the Mega Stone.");
  if (name.length > 16) throw new Error("Item names fit 16 characters.");
  if (!isItemExpansionInstalled(project)) throw new Error("Install Item Expansion before creating a Mega Stone.");
  project.originalRomBytes ??= await loadActiveRomBytes();
  if (!project.originalRomBytes) throw new Error("Reload the ROM before adding a Mega Stone.");
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  loadCodeInjectionNarcs(project, rom, ["items", "message_texts"]);
  const names = getTextBank(project, "message_texts", itemFamily(project).textBanks.names);
  const taken = names.findIndex((entry, id) => id > 0 && entry?.[1]?.trim().toLowerCase() === name.toLowerCase());
  if (taken > 0) throw new Error(`Item ${taken} is already called ${name}.`);
  let id: number = CUSTOM_MEGA_STONE_IDS.first;
  const free = (candidate: number) => {
    const current = names[candidate]?.[1]?.trim() ?? "";
    return !current || current === PLACEHOLDER;
  };
  while (id <= CUSTOM_MEGA_STONE_IDS.last && !free(id)) id++;
  if (id > CUSTOM_MEGA_STONE_IDS.last || !names[id] || !project.narcs.items!.rawFiles[id]) throw new Error(`No free item slot between ${CUSTOM_MEGA_STONE_IDS.first} and ${CUSTOM_MEGA_STONE_IDS.last}.`);
  const description = stone.description?.trim() || `One of the mysterious Mega Stones.\\nHave ${stone.pokemon} hold it, and it\\ncan Mega Evolve in battle.`;
  installStones(project, project.originalRomBytes, await loadContentFiles(), [{ id, key: `CUSTOM_${id}`, name, forms: [], description }]);
  recordGenericChange(project, "items", `Mega Stone: ${name} (item ${id}).`, "Mega Evolution", { key: `items:mega-stone:${id}` });
  return id;
}

/**
 * The universal stones: each lets any Pokémon Mega Evolve into its Mega form of that kind ("-Mega", "-Mega-X" ...;
 * megaEvolutionModel's route classes). Five consecutive item IDs, in class order.
 */
export const UNIVERSAL_STONES = UNIVERSAL_STONE_CLASSES.map((kind) => {
  const name = kind ? `Megite ${kind}` : "Megite";
  return { name, description: `A Mega Stone for any Pokémon with\\na Mega${kind ? ` ${kind}` : ""} form: hold it, and it can\\nMega Evolve in battle.` };
});

/**
 * Optional Mega forms for G-Max species, using the base form's stats, types and abilities. A species that already has a Mega gets "-Mega-G" and "<its stone> G"; the
 * others get "-Mega" and a stone of their own.
 */
export const GMAX_MEGAS: ReadonlyArray<{ key: string; species: number; baseName: string; stone: string; iconOf?: string }> = [
  { key: "GMAX_MEGA_VENUSAUR_2", species: 3, baseName: "Venusaur", stone: "Venusaurite G", iconOf: "Venusaurite" },
  { key: "GMAX_MEGA_CHARIZARD_3", species: 6, baseName: "Charizard", stone: "Charizardite G", iconOf: "Charizardite X" },
  { key: "GMAX_MEGA_BLASTOISE_2", species: 9, baseName: "Blastoise", stone: "Blastoisinite G", iconOf: "Blastoisinite" },
  { key: "GMAX_MEGA_BUTTERFREE_1", species: 12, baseName: "Butterfree", stone: "Butterfreeite" },
  { key: "GMAX_MEGA_PIKACHU_17", species: 25, baseName: "Pikachu", stone: "Pikachuite" },
  { key: "GMAX_MEGA_MEOWTH_3", species: 52, baseName: "Meowth", stone: "Meowthite" },
  { key: "GMAX_MEGA_MACHAMP_1", species: 68, baseName: "Machamp", stone: "Machampite" },
  { key: "GMAX_MEGA_GENGAR_2", species: 94, baseName: "Gengar", stone: "Gengarite G", iconOf: "Gengarite" },
  { key: "GMAX_MEGA_KINGLER_1", species: 99, baseName: "Kingler", stone: "Kinglerite" },
  { key: "GMAX_MEGA_LAPRAS_1", species: 131, baseName: "Lapras", stone: "Laprasite" },
  { key: "GMAX_MEGA_EEVEE_2", species: 133, baseName: "Eevee", stone: "Eeveeite" },
  { key: "GMAX_MEGA_SNORLAX_1", species: 143, baseName: "Snorlax", stone: "Snorlaxite" },
  { key: "GMAX_MEGA_GARBODOR_1", species: 569, baseName: "Garbodor", stone: "Garbodorite" },
];

/** Raw ROMs carry routes and item names but no editor package metadata.
 * Require the complete set of standard stone routes before offering package updates. */
export function hydrateMegaContentFromRoutes(project: ProjectState): void {
  const config = project.codeInjection?.megaEvolution;
  const { items, moves } = project.texts.banks;
  if (!config || config.content || config.ringItem !== MEGA_RING_ITEM || !config.universalStones ||
      items?.[MEGA_RING_ITEM] !== MEGA_RING.name || config.routes.length < MEGA_CONTENT.stones.length) return;
  const first = config.universalStones;
  if (UNIVERSAL_STONES.some((stone, i) => items[first + i] !== stone.name) ||
      MEGA_CONTENT.stones.some(stone => items[stone.id] !== stone.name)) return;

  const routes = config.routes.filter(route => route.sourceForm === 0 && route.targetForm > 0);
  const forms: NonNullable<MegaEvolutionConfig["content"]>["forms"] = [];
  const stones = [...MEGA_CONTENT.stones.map(stone => stone.id), ...UNIVERSAL_STONES.map((_, i) => first + i)];
  for (const { key, name, species, stone, move } of MEGA_CONTENT.forms) {
    const route = routes.find(r => r.species === species && (move
      ? r.moveTrigger && normalize(moves?.[r.trigger] ?? "") === normalize(move.name)
      : !r.moveTrigger && r.trigger === stone));
    if (!route) {
      if (move) continue; // Dragon Ascent requires Move Expansion.
      return;
    }
    forms.push({ key, name, species, form: route.targetForm });
  }
  for (const { key, species, baseName, stone, iconOf } of GMAX_MEGAS) {
    const route = routes.find(r => r.species === species && !r.moveTrigger && items[r.trigger] === stone);
    if (!route) continue;
    forms.push({ key, name: `Mega ${baseName}${iconOf ? " G" : ""}`, species, form: route.targetForm });
    stones.push(route.trigger);
  }
  config.content = { version: MEGA_CONTENT_VERSION, forms, stones };
}

/** Free item slots for the added stones: the rest of the package's range (740-780), then the custom stones' range. */
const EXTRA_STONE_RANGES: Array<[number, number]> = [[740, 780], [CUSTOM_MEGA_STONE_IDS.first, CUSTOM_MEGA_STONE_IDS.last]];

function freeItemIds(project: ProjectState, count: number, consecutive: boolean, taken: Set<number>): number[] {
  const names = getTextBank(project, "message_texts", itemFamily(project).textBanks.names);
  const free = (id: number) => !taken.has(id) && Boolean(names[id] && project.narcs.items!.rawFiles[id]) &&
    (!names[id][1]?.trim() || names[id][1].trim() === PLACEHOLDER);
  const out: number[] = [];
  for (const [first, last] of EXTRA_STONE_RANGES) {
    for (let id = first; id <= last && out.length < count; id++) {
      if (!free(id)) { if (consecutive) out.length = 0; continue; }
      out.push(id);
    }
    if (out.length === count) break;
    if (consecutive) out.length = 0;
  }
  if (out.length < count) throw new Error(`No ${consecutive ? `${count} consecutive` : count} free item slots for the Mega Stones (740-1023).`);
  out.forEach((id) => taken.add(id));
  return out;
}

/**
 * The universal stones (if missing) and, with `gmax`, the G-Max Megas that are missing, with their stones and routes.
 * On a staged project whose Mega content is installed (stageMegaContent calls it; so does Update Mega Evolution).
 */
export async function stageMegaExtras(project: ProjectState, options: MegaContentOptions = {}): Promise<{
  universalStones?: number[]; gmax: MegaContentReport["forms"]; stones: number;
}> {
  const config = project.codeInjection?.megaEvolution;
  if (!config?.content) throw new Error("Install Mega Evolution first.");
  if (!project.originalRomBytes) throw new Error("Reload the ROM before installing the Mega content.");
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  loadCodeInjectionNarcs(project, rom, ["personal", "learnsets", "evolutions", "pokemon_sprites", "pokemon_icons", "message_texts", "items"]);
  const files = await loadContentFiles();
  const taken = new Set<number>();
  const result: { universalStones?: number[]; gmax: MegaContentReport["forms"]; stones: number } = { gmax: [], stones: 0 };
  const stones: MegaContentStone[] = [];
  let universalStones = config.universalStones;
  if (!universalStones) {
    const ids = freeItemIds(project, UNIVERSAL_STONES.length, true, taken);
    UNIVERSAL_STONES.forEach((stone, index) => stones.push({ id: ids[index], key: `UNIVERSAL_${index}`, name: stone.name, forms: [], description: stone.description }));
    universalStones = ids[0];
    result.universalStones = ids;
  }
  const routes: MegaRoute[] = [];
  const formsInstalled: NonNullable<typeof config.content>["forms"] = [];
  if (options.gmax) {
    const have = new Set(config.content.forms.map((form) => form.key));
    for (const gmax of GMAX_MEGAS) {
      if (have.has(gmax.key) || !decodeRecord(project, "personal", gmax.species).raw) continue;
      const { baseName, iconOf } = gmax;
      const suffix = iconOf ? "Mega-G" : "Mega";
      const name = `Mega ${baseName}${iconOf ? " G" : ""}`;
      // addPokemonForm copies the base form's personal record: the base form's stats, types and abilities.
      const added = addPokemonForm(project, gmax.species);
      nameMegaForm(project, added.personalId, suffix);
      const [id] = freeItemIds(project, 1, false, taken);
      const icon = iconOf ? MEGA_CONTENT.stones.find((stone) => stone.name === iconOf)?.icon : undefined;
      stones.push({ id, key: `${gmax.key}_STONE`, name: gmax.stone, forms: [gmax.key], icon,
        description: `One of the mysterious Mega Stones.\\nHave ${baseName} hold it, and it\\ncan Mega Evolve in battle.` });
      routes.push({ species: gmax.species, trigger: id, sourceForm: 0, targetForm: added.formIndex });
      formsInstalled.push({ key: gmax.key, name, species: gmax.species, form: added.formIndex });
      result.gmax.push({ key: gmax.key, name, species: gmax.species, form: added.formIndex, trigger: `item ${id}` });
    }
  }
  if (stones.length) installStones(project, project.originalRomBytes, files, stones);
  result.stones = stones.length - (result.universalStones?.length ?? 0);
  project.codeInjection!.megaEvolution = {
    ...config,
    universalStones,
    routes: [...config.routes, ...routes],
    content: { ...config.content, forms: [...config.content.forms, ...formsInstalled], stones: [...config.content.stones, ...stones.map((stone) => stone.id)] },
  };
  materializeMegaEvolutionTable(project);
  if (stones.length) {
    recordGenericChange(project, "code_injection",
      [result.universalStones ? `universal stones ${UNIVERSAL_STONES.map((stone) => stone.name).join(", ")} (items ${result.universalStones[0]}-${result.universalStones.at(-1)})` : "",
        result.gmax.length ? `${result.gmax.length} G-Max Megas (${result.gmax.map((form) => form.name).join(", ")}; the base forms' stats)` : ""]
        .filter(Boolean).join("; ").replace(/^./u, (first) => `Mega Evolution: ${first}`) + ".",
      "Mega Evolution", { key: "code-injection:mega-extras" });
  }
  return result;
}

const BATTLE_EFFECT_FIRST = 0x231; // effect IDs from here read the battle-effect archive (ID - 0x231): a/0/6/6, a/0/6/7 in Black / White

/**
 * The selected script and its particles. With Move Expansion on Black 2 / White 2 it goes past member
 * 1,000 of the move animations (played as its ID + 115, the expansion's routing); otherwise at the end of the
 * battle-effect archive, which the retail engine plays for any effect ID from 0x231 (ID - 0x231). Black / White's
 * Move Expansion routes expanded moves through the move command (the runtime's direct call never passes it) and
 * leaves effect IDs from 0x231 alone, so Black / White always use the battle-effect archive. Returns the effect ID.
 */
export function installAnimation(project: ProjectState, files: Record<string, Uint8Array>, remap: (bytes: Uint8Array, map: Map<number, number>) => Uint8Array,
  viaMoveExpansion: boolean, source: Pick<MegaContent["animation"], "script" | "particles"> = MEGA_CONTENT.animation): number {
  const particles = project.narcs.move_spas!;
  const allocation = allocateMoveExpansionParticleAssets(particles, Object.entries(source.particles)
    .map(([id, name]) => ({ sourceParticleId: Number(id), bytes: file(files, name) })));
  for (const id of allocation.addedIds) markDirty(project, "move_spas", id);
  if (allocation.addedIds.some(id => id > 0xffff)) throw new Error("No free particle IDs for the transformation.");
  const script = remap(file(files, source.script), allocation.particleIdMap);
  const sameScript = (existing: Uint8Array) => existing.length === script.length && existing.every((byte, index) => byte === script[index]);
  if (viaMoveExpansion) {
    const animations = project.narcs.move_animations!;
    const previous = animations.rawFiles.findIndex((bytes, id) => id >= 1000 && sameScript(bytes));
    if (previous >= 0) return previous + MOVE_ANIMATION_ARCHIVE_OFFSET;
    const member = Math.max(1000, animations.rawFiles.length);
    while (animations.rawFiles.length < member) animations.rawFiles.push(animations.rawFiles[0].slice());
    animations.rawFiles[member] = script;
    animations.fileCount = animations.rawFiles.length;
    animations.records.delete(member);
    markDirty(project, "move_animations", member);
    return member + MOVE_ANIMATION_ARCHIVE_OFFSET;
  }
  const effects = project.narcs.battle_animations!;
  let member = effects.rawFiles.findIndex(sameScript);
  if (member < 0) {
    member = effects.rawFiles.length;
    effects.rawFiles.push(script);
    effects.fileCount = effects.rawFiles.length;
    effects.records.delete(member);
    markDirty(project, "battle_animations", member);
  }
  return BATTLE_EFFECT_FIRST + member;
}

async function stageAnimation(project: ProjectState, rom: NintendoDSRom, legacyFiles?: Record<string, Uint8Array>, choice: MegaAnimationChoice = "enhanced") {
  const target = project.session.baseRom === "BW" ? "BW" : "BW2";
  const enhanced = target === "BW2" && choice === "enhanced";
  const files = enhanced ? await loadContentFiles(BW2_ANIMATION_URL, bw2Animation.zipSha256)
    : legacyFiles ?? await loadContentFiles();
  const viaMoveExpansion = target === "BW2" && firstDirectMoveAnimationId(project) !== undefined;
  loadCodeInjectionNarcs(project, rom, ["move_spas", viaMoveExpansion ? "move_animations" : "battle_animations"]);
  const { remapMoveAnimationAssets } = await import("./moveAnimationModel");
  const animationMove = installAnimation(project, files, (bytes, map) => remapMoveAnimationAssets(bytes, map, new Map(), target).bytes, viaMoveExpansion);
  return enhanced
    ? { animationMove, revealFrame: bw2Animation.revealFrame, bw2Animation: { effectId: animationMove, revision: bw2Animation.revision } }
    : { animationMove, revealFrame: MEGA_CONTENT.animation.revealFrame,
      ...(target === "BW2" ? { originalAnimation: { effectId: animationMove } } : {}) };
}

function installedAnimation(project: ProjectState) {
  requireAnimationAccess();
  const config = project.codeInjection?.megaEvolution;
  if (!config || !isMegaEvolutionInstalled(project)) throw new Error("Install Mega Evolution first.");
  if (!project.originalRomBytes) throw new Error("Reload the ROM before changing the Mega Evolution animation.");
  return { config, rom: new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) };
}

function selectAnimation(project: ProjectState, next: MegaEvolutionConfig, description: string) {
  project.codeInjection!.megaEvolution = next;
  materializeMegaEvolutionTable(project);
  recordGenericChange(project, "code_injection", description, "Mega Evolution", { key: "code-injection:mega-animation" });
  return next.animationMove;
}

export function hasCurrentMegaAnimation(config: MegaEvolutionConfig) {
  return config.animationMove === config.bw2Animation?.effectId && config.bw2Animation.revision === bw2Animation.revision;
}

export function megaAnimationChoice(config?: MegaEvolutionConfig): MegaAnimationChoice | undefined {
  if (!config?.animationMove || hasCurrentMegaAnimation(config)) return "enhanced";
  if (config.originalAnimation?.effectId === config.animationMove) return "original";
  // Imported ROMs and older projects may have no editor history. Never infer a bundle from timing alone.
  return undefined;
}

async function ensureAnimationRuntime(project: ProjectState) {
  if (project.session.baseRom === "BW2" && getMegaEvolutionStatus(project).updateAvailable) await stageMegaEvolution(project);
  return project.codeInjection!.megaEvolution!;
}

/** Offer a draft only for a stock silent effect. Keep the project's SPA slots and any edits to the banks. */
export async function primalAudioDraft(style: "alpha" | "omega", script: string): Promise<string | undefined> {
  requireAnimationAccess();
  if (/^Play(?:Sound|PokemonCry) /m.test(script)) return;
  const { decompileMoveAnimationBytes, getMoveAnimationParticleIds, remapMoveAnimationParticleIds } = await import("./moveAnimationModel");
  const ids = getMoveAnimationParticleIds(script);
  if (ids.length !== 5) return;
  const files = await loadContentFiles(PRIMAL_URL, PRIMAL_HASH);
  const template = file(files, style === "alpha" ? "Kyogre/animation.bin" : "Groudon/animation.bin");
  const banks = new Map(ids.map((id, index) => [744 + index, id]));
  const draft = decompileMoveAnimationBytes(remapMoveAnimationParticleIds(template, banks).bytes);
  // The sounds share one audio container. The cry takes one tick from the final hold.
  const silent = draft.replace(/^PlaySound .*\n/gm, "")
    .replace(/^PlayPokemonCry .*\nWait (\d+)$/m, (_, ticks) => `Wait ${Number(ticks) + 1}`);
  return silent === script ? draft : undefined;
}

/** Stage the pair once. Each script has its own local SPA IDs, so remap the two banks independently.
 * Keep a custom Mega script and its reveal timing intact. Runtime-only projects also need a default effect. */
export async function stagePrimalAnimations(project: ProjectState) {
  const { rom } = installedAnimation(project);
  if (!guidedVersion(project)) throw new Error("Primal Reversion requires US Black 2 or White 2 revision 0.");
  let config = await ensureAnimationRuntime(project);
  if (!config.animationMove) {
    config = { ...config, ...await stageAnimation(project, rom) };
    project.codeInjection!.megaEvolution = config;
    materializeMegaEvolutionTable(project);
  }
  const { stageMoveSpaRuntime } = await import("./moveSpaModel");
  await stageMoveSpaRuntime(project, true);
  installPrimalWeather(project);
  if (config.primalAnimations) {
    materializeMegaEvolutionTable(project);
    return config.primalAnimations;
  }
  const files = await loadContentFiles(PRIMAL_URL, PRIMAL_HASH);
  const expanded = firstDirectMoveAnimationId(project) !== undefined;
  loadCodeInjectionNarcs(project, rom, ["move_spas", expanded ? "move_animations" : "battle_animations"]);
  const { remapMoveAnimationAssets } = await import("./moveAnimationModel");
  const install = (folder: "Kyogre" | "Groudon") => installAnimation(project, files,
    (bytes, map) => remapMoveAnimationAssets(bytes, map, new Map(), "BW2").bytes, expanded, {
      script: `${folder}/animation.bin`,
      particles: Object.fromEntries([744, 745, 746, 747, 748].map(id => [id, `${folder}/spa_${id}.spa`])),
    });
  const primalAnimations = { alpha: install("Kyogre"), omega: install("Groudon"), revealFrame: 198 };
  project.codeInjection!.megaEvolution = { ...config, primalAnimations };
  materializeMegaEvolutionTable(project);
  recordGenericChange(project, "code_injection", "Installed Alpha and Omega Primal Reversion animations.", "Mega Evolution",
    { key: "code-injection:primal-animations" });
  return primalAnimations;
}

/** Ordinary patch updates may fill an empty slot, but must never replace an existing effect. */
export async function stageMegaAnimation(project: ProjectState): Promise<number> {
  const { config, rom } = installedAnimation(project);
  if (config.animationMove) return config.animationMove;
  const runtime = await ensureAnimationRuntime(project);
  return selectAnimation(project, { ...runtime, ...await stageAnimation(project, rom) }, "Installed Mega Evolution animation.");
}

/** The original BW2 script lives in the content bundle. Keep BW2 commands and use the same archive
 * routing as the enhanced effect. Switching never rewrites the outgoing script or its particles. */
export async function stageOriginalMegaAnimation(project: ProjectState): Promise<number> {
  const { config, rom } = installedAnimation(project);
  if (project.session.baseRom !== "BW2") throw new Error("Black and White already use the original animation.");
  if (megaAnimationChoice(config) === "original") return config.animationMove;
  const runtime = await ensureAnimationRuntime(project);
  const { animationMove, revealFrame } = await stageAnimation(project, rom, undefined, "original");
  const previous = runtime.animationMove && (runtime.animationMove !== animationMove || runtime.revealFrame !== revealFrame)
    ? { animationMove: runtime.animationMove, revealFrame: runtime.revealFrame } : undefined;
  return selectAnimation(project, { ...runtime, animationMove, revealFrame, originalAnimation: { effectId: animationMove, previous } },
    "Selected Hibiki's original Mega Evolution animation.");
}

/** Run through installCodeInjectionPatch so allocation, remapping and both runtime fields commit together. */
export async function stageMegaAnimationUpgrade(project: ProjectState): Promise<number> {
  const { config, rom } = installedAnimation(project);
  if (project.session.baseRom !== "BW2" || !config.animationMove) throw new Error("Select an existing BW2 Mega animation first.");
  const runtime = await ensureAnimationRuntime(project);
  if (hasCurrentMegaAnimation(runtime)) return runtime.animationMove;
  const saved = runtime.originalAnimation?.effectId === runtime.animationMove ? runtime.originalAnimation.previous : undefined;
  if (saved && hasCurrentMegaAnimation({ ...runtime, ...saved })) return stageRestoreMegaAnimation(project);
  const { animationMove, revealFrame } = await stageAnimation(project, rom);
  const outgoing = saved ?? config;
  const previous = outgoing.animationMove === animationMove && outgoing.revealFrame === revealFrame
    ? undefined : { animationMove: outgoing.animationMove, revealFrame: outgoing.revealFrame };
  return selectAnimation(project, { ...runtime, animationMove, revealFrame, bw2Animation: { effectId: animationMove, revision: bw2Animation.revision, previous } },
    "Selected the BW2 Mega Evolution animation.");
}

export async function stageRestoreMegaAnimation(project: ProjectState): Promise<number> {
  const { config, rom } = installedAnimation(project);
  const original = config.animationMove === config.originalAnimation?.effectId;
  const active = original ? config.originalAnimation : config.bw2Animation;
  const previous = active?.previous;
  if (project.session.baseRom !== "BW2" || !previous || config.animationMove !== active.effectId)
    throw new Error("No previous Mega animation is available.");
  const { megaAnimationScriptSlot, getMegaAnimationTargetInfo } = await import("./moveAnimationModel");
  loadCodeInjectionNarcs(project, rom, ["move_animations"]);
  loadCodeInjectionNarcs(project, rom, [megaAnimationScriptSlot(project, previous.animationMove).storeName]);
  if (!getMegaAnimationTargetInfo(project, previous.animationMove)) throw new Error("The previous animation is missing.");
  const history = original ? { originalAnimation: undefined } : { bw2Animation: undefined };
  return selectAnimation(project, { ...config, ...previous, ...history }, "Restored the previous Mega Evolution animation.");
}

export async function stageMegaAnimationChoice(project: ProjectState, choice?: MegaAnimationChoice) {
  if (choice === "original") return stageOriginalMegaAnimation(project);
  if (choice === "enhanced" && project.session.baseRom === "BW2" && project.codeInjection?.megaEvolution?.animationMove)
    return stageMegaAnimationUpgrade(project);
  return stageMegaAnimation(project);
}

/** Adds the Mega Ring to a project whose Mega Pokémon predate it, and makes Mega Evolution need it. */
export async function stageMegaRing(project: ProjectState): Promise<void> {
  const config = project.codeInjection?.megaEvolution;
  if (!config?.content) throw new Error("Install Mega Evolution first.");
  if (!project.originalRomBytes) throw new Error("Reload the ROM before installing the Mega content.");
  loadCodeInjectionNarcs(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), ["message_texts", "items"]);
  installMegaRing(project, project.originalRomBytes, await loadContentFiles());
  project.codeInjection!.megaEvolution = { ...config, ringItem: MEGA_RING_ITEM };
  materializeMegaEvolutionTable(project);
  recordGenericChange(project, "code_injection", `Mega Evolution: the Mega Ring (item ${MEGA_RING_ITEM}), needed to Mega Evolve.`, "Mega Evolution",
    { key: "code-injection:mega-ring" });
}

/**
 * Installs the package on a staged project (through installCodeInjectionPatch): the runtime if needed, then every
 * Mega form whose species exists. Needs Item Expansion; the PWAN runtime must be installed first
 * (installMegaContent does both).
 */
export async function stageMegaContent(project: ProjectState, options: MegaContentOptions = {}): Promise<MegaContentReport> {
  requireAnimationAccess();
  const status = getMegaContentStatus(project);
  if (!status.ready) throw new Error(status.message);
  if (!project.originalRomBytes) throw new Error("Reload the ROM before installing the Mega content.");
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  if (!isItemExpansionInstalled(project)) await stageItemExpansion(project);
  loadCodeInjectionNarcs(project, rom, ["personal", "learnsets", "evolutions", "pokemon_sprites", "pokemon_icons", "message_texts", "items"]);
  if (!isMegaEvolutionInstalled(project) || getMegaEvolutionStatus(project).updateAvailable) await stageMegaEvolution(project);
  const files = await loadContentFiles();
  const report: MegaContentReport = { forms: [], stones: 0, skipped: [], abilitiesAdded: [], abilityFallbacks: [], typeFallbacks: [], animation: false };
  const typeCount = detectFairyTypePatch(project) === "patched" ? 18 : 17; // type 17 is Fairy
  const moveNames = project.texts.banks.moves ?? [];
  const routes: MegaRoute[] = [];
  const formsInstalled: NonNullable<MegaEvolutionConfig["content"]>["forms"] = [];

  const existingRoutes = project.codeInjection!.megaEvolution!.routes;
  const installable = MEGA_CONTENT.forms.flatMap((form) => {
    let moveTrigger: number | undefined;
    if (form.move) {
      moveTrigger = moveNames.findIndex((name) => normalize(name ?? "") === normalize(form.move!.name));
      if (moveTrigger <= 0) { report.skipped.push({ name: form.name, reason: `needs the move ${form.move.name} (Move Expansion)` }); return []; }
    }
    if (existingRoutes.some((route) => route.species === form.species && route.sourceForm === 0 &&
      route.trigger === (moveTrigger ?? form.stone) && Boolean(route.moveTrigger) === (moveTrigger !== undefined))) {
      report.skipped.push({ name: form.name, reason: "a custom Mega route already uses this trigger" });
      return [];
    }
    if (!decodeRecord(project, "personal", form.species).raw) { report.skipped.push({ name: form.name, reason: "the species is missing" }); return []; }
    return [{ form, moveTrigger }];
  });
  const abilities = await resolveAbilities(project, installable.map(({ form }) => form), report);

  for (const { form, moveTrigger } of installable) {
    const added = addPokemonForm(project, form.species);
    const personalId = added.personalId;
    nameMegaForm(project, personalId, megaFormSuffix(form.name, form.baseName));
    const stats: Array<[string, number]> = [["base_hp", form.stats[0]], ["base_atk", form.stats[1]], ["base_def", form.stats[2]],
      ["base_speed", form.stats[3]], ["base_spatk", form.stats[4]], ["base_spdef", form.stats[5]]];
    for (const [field, value] of stats) setPersonal(project, personalId, field, value);
    form.types.forEach((type, slot) => {
      if (type < typeCount) setPersonal(project, personalId, `type_${slot + 1}`, type);
      else report.typeFallbacks.push(`${form.name} (Fairy needs the Fairy type patch)`);
    });
    for (let slot = 0; slot < 3; slot++) {
      const ability = abilities.get(form.abilities[slot]);
      if (ability === undefined) {
        if (slot === 0) report.abilityFallbacks.push(`${form.name}: ${form.abilityNames[String(form.abilities[slot])] ?? form.abilities[slot]}`);
        continue; // the form keeps its base form's ability in this slot
      }
      setPersonal(project, personalId, `ability_${slot + 1}`, ability);
    }
    setPersonal(project, personalId, "weight", form.weight);
    setPersonal(project, personalId, "height", Math.round(form.height / 10));

    routes.push(moveTrigger !== undefined
      ? { species: form.species, trigger: moveTrigger, sourceForm: 0, targetForm: added.formIndex, moveTrigger: true }
      : { species: form.species, trigger: form.stone!, sourceForm: 0, targetForm: added.formIndex });
    formsInstalled.push({ key: form.key, name: form.name, species: form.species, form: added.formIndex });
    report.forms.push({ key: form.key, name: form.name, species: form.species, form: added.formIndex,
      trigger: moveTrigger !== undefined ? form.move!.name : `item ${form.stone}` });
  }

  const usedStones = new Set(routes.filter((route) => !route.moveTrigger).map((route) => route.trigger));
  const stones = MEGA_CONTENT.stones.filter((stone) => usedStones.has(stone.id));
  installStones(project, project.originalRomBytes, files, stones);
  report.stones = stones.length;
  installMegaRing(project, project.originalRomBytes, files);

  stageMegaBattleMessages(project, true);
  const config = project.codeInjection!.megaEvolution!;
  // A runtime-only installation may already point at a custom transformation.
  const animation = config.animationMove ? undefined : await stageAnimation(project, rom, files, options.animation);
  report.animation = Boolean(config.animationMove || animation);
  project.codeInjection!.megaEvolution = {
    ...config,
    routes: [...config.routes, ...routes],
    ...animation,
    autoFoes: true,
    ringItem: MEGA_RING_ITEM,
    content: { version: MEGA_CONTENT_VERSION, forms: formsInstalled, stones: stones.map((stone) => stone.id) },
  };
  if (config.animationMove && options.animation) await stageMegaAnimationChoice(project, options.animation);
  if (guidedVersion(project)) await stagePrimalAnimations(project);
  const extras = await stageMegaExtras(project, options);
  report.universalStones = extras.universalStones;
  report.gmax = extras.gmax.map((form) => form.name);
  report.stones += extras.stones;
  report.forms.push(...extras.gmax);
  materializeMegaEvolutionTable(project);
  recordGenericChange(project, "code_injection",
    `Mega content: ${formsInstalled.length} Mega forms, ${stones.length} Mega Stones, the Mega Ring (item ${MEGA_RING_ITEM}, needed to Mega Evolve), transformation animation. ` +
    "Mega Evolution by Dararo. Battle UI and original animation by Hibiki.",
    "Mega Evolution", { key: "code-injection:mega-content" });
  return report;
}

/** Publish the dependencies and the package together, including when an item conflict is found late. */
export async function installMegaContent(
  project: ProjectState,
  install: (stage: (staged: ProjectState) => Promise<MegaContentReport>) => Promise<MegaContentReport>,
  options: MegaContentOptions = {},
): Promise<MegaContentReport> {
  requireAnimationAccess();
  const status = getMegaContentStatus(project);
  if (!status.ready) throw new Error(status.message);
  return install(staged => stageMegaContentWithDependencies(staged, options));
}

async function stageMegaContentWithDependencies(project: ProjectState, options: MegaContentOptions): Promise<MegaContentReport> {
  if (!hasPwanRuntimeDll(project)) await installPwanRuntime(project);
  // Fairy Type Support first, so the Fairy Megas get their type (and Move Expansion its Fairy moves); then Move
  // Expansion, so the content adds Mega Rayquaza (Dragon Ascent) and, on Black 2 / White 2, routes the animation.
  const fairyBefore = detectFairyTypePatch(project);
  if (fairyBefore === "unpatched") await addFairyTypeSupport(project, { updateModernFairyTypings: true });
  let moveExpansion: MegaContentReport["moveExpansion"] = "present";
  const moveState = detectMoveExpansionPatch(project);
  if (moveState === "unpatched" || moveState === "routing-only") {
    await addMoveExpansion(project);
    moveExpansion = "installed";
  } else if (moveState !== "patched") {
    moveExpansion = "unavailable";
  }
  const report = await stageMegaContent(project, options);
  return { ...report, moveExpansion, fairyTypeInstalled: fairyBefore === "unpatched" && detectFairyTypePatch(project) === "patched" };
}
