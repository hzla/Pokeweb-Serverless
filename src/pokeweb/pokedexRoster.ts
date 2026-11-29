import { readU16, writeU16 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch, loadCodeInjectionNarcs, withProjectMutationLock } from "./codeInjectionInstall";
import { BW_NARCS, BW2_NARCS, isGen5Project, type NarcName } from "./constants";
import { activeRomMatchesProject, loadActiveRomBytes } from "./persistence";
import { markDirty, type ProjectState } from "./projectStore";
import { expansionSpeciesOf, installedExpansionNationals, nationalNumberOf, regionalDexFile, speciesExpansionConfig } from "./speciesExpansionIds";

export const VICTINI = 494;
export const DEX_ABSENT = 999;
export const DEX_NATIONAL_ORDER = 3;
export const DEX_REGIONAL_ORDER = 4;
const RETAIL_SPECIES = 649;
const GAME_CODES = { B: "IRBO", W: "IRAO", B2: "IREO", W2: "IRDO" } as const;
export type DexGame = keyof typeof GAME_CODES;
export type DexRow = { species: number; national: number; regional?: number };

export function dexGame(project: ProjectState, romBytes = project.originalRomBytes): DexGame | undefined {
  const game = project.session.baseVersion as DexGame;
  if (!isGen5Project(project) || project.session.romProfile || !GAME_CODES[game] || project.romInfo.idCode !== GAME_CODES[game]) return undefined;
  return romBytes && romBytes[0x1e] === 0 ? game : undefined;
}

export async function loadDexArchives(project: ProjectState): Promise<Uint8Array | undefined> {
  if (!isGen5Project(project)) return undefined;
  const bytes = project.originalRomBytes ?? (await activeRomMatchesProject(project) ? await loadActiveRomBytes() : undefined);
  if (!bytes) return undefined;
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  for (const archive of ["pokedex_search", "pokemon_footprints", "pokemon_form_footprints", "pokemon_icons", "pokemon_sprites"] as const) {
    const path = dexArchivePath(project, archive);
    if (!path || project.narcs[archive] || rom.filenames.idOf(path) === undefined) continue;
    try { loadCodeInjectionNarcs(project, rom, [archive]); }
    catch { /* The remaining entry data can still be opened. */ }
  }
  return bytes;
}

export function dexArchivePath(project: ProjectState, name: NarcName): string | undefined {
  const definitions = project.session.baseRom === "BW" ? BW_NARCS : BW2_NARCS;
  return definitions.find((definition) => definition.name === name)?.path;
}

export function readDexWords(bytes?: Uint8Array): number[] {
  if (!bytes?.length || bytes.length % 2 !== 0) return [];
  return Array.from({ length: bytes.length / 2 }, (_, index) => readU16(bytes, index * 2));
}

export function dexWords(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 2);
  values.forEach((value, index) => writeU16(bytes, index * 2, value));
  return bytes;
}

export function replaceDexMember(project: ProjectState, archive: NarcName, id: number, bytes: Uint8Array): void {
  const store = project.narcs[archive];
  if (!store?.rawFiles[id]) throw new Error(`Pokédex resource ${archive}/${id} is missing.`);
  const before = store.rawFiles[id];
  if (before.length === bytes.length && before.every((value, index) => value === bytes[index])) return;
  store.rawFiles[id] = bytes;
  store.records.delete(id);
  markDirty(project, archive, id);
}

export function dexRows(project: ProjectState): DexRow[] {
  const personal = project.narcs.personal;
  if (!personal) return [];
  const size = project.session.baseRom === "BW" ? 60 : 76;
  const supportedIds = [
    ...Array.from({ length: RETAIL_SPECIES }, (_, index) => index + 1),
    ...installedExpansionNationals(project).map(expansionSpeciesOf),
  ];
  const map = readDexWords(personal.rawFiles[regionalDexFile(project)]);
  const hasMap = map.length >= RETAIL_SPECIES + 1 && map[VICTINI] === 0 && map[0] === DEX_ABSENT;
  return supportedIds.flatMap((species) => {
    if (personal.rawFiles[species]?.length !== size) return [];
    const regional = hasMap && map[species] < DEX_ABSENT ? map[species] : undefined;
    return [{ species, national: nationalNumberOf(project, species), regional }];
  });
}

export function regionalDexRows(rows: DexRow[]): DexRow[] {
  return rows.filter((row) => row.regional !== undefined).sort((a, b) => a.regional! - b.regional!);
}

type RegionalResources = { map: number[]; order: number[]; regional: number[]; installed: number[] };

export function regionalDexResources(project: ProjectState): RegionalResources {
  const map = readDexWords(project.narcs.personal?.rawFiles[regionalDexFile(project)]);
  const search = project.narcs.pokedex_search;
  const order = readDexWords(search?.rawFiles[DEX_REGIONAL_ORDER]);
  const rows = dexRows(project);
  const installed = rows.map(({ species }) => species);
  const ids = new Set(installed);
  const regional = regionalDexRows(rows).map(({ species }) => species);
  if (installed.length < RETAIL_SPECIES || map.length <= (installed.at(-1) ?? 0) || regional[0] !== VICTINI ||
      order.length !== ids.size || new Set(order).size !== order.length || order.some((id) => !ids.has(id)) ||
      map.some((value, id) => value !== DEX_ABSENT && (value >= DEX_ABSENT || !ids.has(id))) ||
      new Set(regional.map((id) => map[id])).size !== regional.length) {
    throw new Error("The regional Pokédex tables could not be verified for this ROM.");
  }
  return { map, order, regional, installed };
}

export function excludedFromRegionalCompletion(game: DexGame, species: number): boolean {
  return species === VICTINI || species >= (game === "B" || game === "W" ? 645 : 647) && species <= 649;
}

export async function saveRegionalDex(project: ProjectState, draft: readonly number[], romBytes: Uint8Array | undefined): Promise<boolean> {
  const game = dexGame(project, romBytes);
  if (!game || !romBytes) throw new Error("Regional roster editing requires a verified US Black, White, Black 2, or White 2 ROM.");
  const { map, order, regional, installed } = regionalDexResources(project);
  const valid = new Set(installed);
  const selected = new Set(draft);
  if (draft[0] !== VICTINI || draft.length < 2 || draft.length > DEX_ABSENT || selected.size !== draft.length ||
      draft.some((id) => !valid.has(id)) || draft.every((id) => excludedFromRegionalCompletion(game, id))) {
    throw new Error("Keep Victini at #000 and choose distinct installed Pokémon, including at least one that counts toward completion.");
  }
  const nextMap = new Array<number>(map.length).fill(DEX_ABSENT);
  draft.forEach((id, number) => { nextMap[id] = number; });
  const nextOrder = [...draft, ...order.filter((id) => !selected.has(id))];
  const membershipChanged = regional.length !== draft.length || regional.some((id) => !selected.has(id));
  const isExpanded = Boolean(speciesExpansionConfig(project));
  const filteredOrder = order.filter((member) => selected.has(member));
  const unchanged = draft.length === regional.length && draft.every((id, index) => id === regional[index] && map[id] === index) &&
    draft.every((id, index) => id === filteredOrder[index]);

  if (unchanged) return false;
  const apply = (target: ProjectState) => {
    const current = regionalDexResources(target);
    if (map.some((value, index) => value !== current.map[index]) || order.some((value, index) => value !== current.order[index])) {
      throw new Error("The roster changed while editing. Reopen the Pokédex and try again.");
    }
    replaceDexMember(target, "personal", regionalDexFile(target), dexWords(nextMap));
    replaceDexMember(target, "pokedex_search", DEX_REGIONAL_ORDER, dexWords(nextOrder));
    recordGenericChange(target, "pokedex_search", `Regional Pokédex updated (${draft.length} species).`, "Regional Pokédex", { key: "pokedex:regional" });
  };

  if (!membershipChanged && !isExpanded) {
    await withProjectMutationLock(project, async () => apply(project));
    return true;
  }
  await installCodeInjectionPatch(project, async (staged) => {
    if (membershipChanged) {
      const { stageRegionalDexRuntime } = await import("./pokedexRuntime");
      await stageRegionalDexRuntime(staged, game, romBytes);
    }
    if (isExpanded) {
      const { stageSpeciesExpansionDexSearch } = await import("./speciesExpansionModel");
      await stageSpeciesExpansionDexSearch(staged);
      replaceDexMember(staged, "pokedex_search", DEX_NATIONAL_ORDER, dexWords(installed));
    }
    apply(staged);
  }, romBytes);
  return true;
}
