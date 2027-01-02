import { equalBytes, readU16, writeU16, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch, withProjectMutationLock } from "./codeInjectionInstall";
import { FOLLOWER_DIRECTIONS, FOLLOWING_CODE_BASE, FOLLOWING_MAX_ASSETS, FOLLOWING_STOCK_ROWS,
  deriveFollowerGrounding, encodeFollowerAppearanceEdits, followerAnimationSelector, followerBillboardDrawMode,
  followerPreview, followerSheetFromFrames, followerSideGap, readFollowerStockAppearances, validateFollowerResource, type FollowerRegistry } from "./followingPokemonModel";
import { isAddedSpecies } from "./speciesExpansionIds";
import { listCodeInjectionDlls, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm, writeRpm, type RpmModule } from "./rpm";
import { loadActiveRomBytes } from "./persistence";

const APPEARANCE_PATH = "a/2/0/8";
const SLOT_NAMES_PATH = "following/field-slot-names.json";
const MARKER = Uint8Array.of(0x50, 0x57, 0x53, 1);
const profiles = {
  IRDO: { name: "PokewebPokemonOverworldSpritesW2.dll", descriptor: 0x02167fac, descriptorOriginal: "201ca7f641ff1c23", lookup: 0x020304ee, metadataCall: "dff799fc" },
  IREO: { name: "PokewebPokemonOverworldSpritesB2.dll", descriptor: 0x02167f6c, descriptorOriginal: "201ca7f661ff1c23", lookup: 0x020304c2, metadataCall: "dff7affc" },
} as const;
type Game = keyof typeof profiles;

function profileGame(project: ProjectState): Game | undefined {
  const game = project.romInfo.idCode;
  if (project.originalRomBytes && project.originalRomBytes[0x1e] !== 0) return;
  return project.session.baseRom === "BW2" && (game === "IRDO" || game === "IREO") ? game : undefined;
}

export function pokemonOverworldSpritesStatus(project: ProjectState): "unsupported" | "ready" | "installed" {
  const game = profileGame(project);
  if (!game) return "unsupported";
  return listCodeInjectionDlls(project).some(module => module.path === `patches/${profiles[game].name}`) ? "installed" : "ready";
}

function spriteCode(row: number): number {
  return FOLLOWING_CODE_BASE + row - FOLLOWING_STOCK_ROWS;
}

/** Keep existing field appearances and fill holes using ordinary, non-shiny
 * follower art. Gender 2 is the native wildcard for shared artwork. */
export function expandPokemonFieldAppearances(stock: Uint8Array, registry: FollowerRegistry): Uint8Array {
  const rows = readFollowerStockAppearances(stock);
  const forms = new Map<number, typeof registry.entries>();
  const additions: typeof rows = [];
  for (const entry of registry.entries) {
    if (entry.key.shiny) continue;
    const key = entry.key.species * 256 + entry.key.form;
    const group = forms.get(key) ?? [];
    group.push(entry);
    forms.set(key, group);
  }
  const stockKeys = new Set(rows.map(row => (row.species * 256 + row.form) * 3 + row.gender));
  for (const [key, entries] of forms) {
    const hasNeutral = stockKeys.has(key * 3 + 2);
    const hasSexed = stockKeys.has(key * 3) || stockKeys.has(key * 3 + 1);
    if (hasNeutral) continue;
    for (const entry of entries) {
      const { species, form, gender } = entry.key;
      if (stockKeys.has(key * 3 + gender)) continue;
      additions.push({ species, form, gender: entries.length === 1 && !hasSexed ? 2 : gender, code: spriteCode(entry.descriptorRow) });
    }
  }
  const narc = new NARC(stock);
  const original = narc.files[0];
  const out = new Uint8Array(original.length + additions.length * 8);
  out.set(original);
  additions.forEach(({ species, gender, form, code }, index) => {
    const at = original.length + index * 8;
    [species, gender, form, code].forEach((value, field) => writeU16(out, at + field * 2, value));
  });
  narc.files[0] = out;
  return narc.save();
}

function encodeRuntime(game: Game, descriptorCount: number): Uint8Array {
  const profile = profiles[game];
  const count = descriptorCount - FOLLOWING_STOCK_ROWS;
  if (!Number.isInteger(count) || count < 1 || count > FOLLOWING_MAX_ASSETS) throw new Error("The Pokémon overworld sprite bank is outside the native descriptor range.");
  const code = new Uint8Array(0x48);
  const instructions = [
    // Overlay 12 descriptor read: r4 is the object code. Preserve the full
    // byte offset in r2 and the 28-byte read length in r3.
    0x0020, 0xf000, 0xf806, 0x221c, 0x4342, 0x3204, 0x4906, 0x231c, 0x4708,
    // Object code to row, also used by the ARM9 appearance metadata reader.
    // unsigned(code - first) < count, otherwise tail-call the original.
    0x4906, 0x1a42, 0x4906, 0x428a, 0xd202, 0x4805, 0x1880, 0x4770, 0x4b05, 0x4718, 0x46c0,
  ];
  instructions.forEach((word, index) => writeU16(code, index * 2, word));
  [profile.descriptor + 0x13, FOLLOWING_CODE_BASE, count, FOLLOWING_STOCK_ROWS, 0x0200fe35]
    .forEach((word, index) => writeU32(code, 0x28 + index * 4, word));
  // The search returns u16 0xffff on a miss. Test the sign bit of that
  // halfword so the original row-zero fallback works for unmapped forms.
  writeU16(code, 0x3c, 0x0401); // lsls r1, r0, #16
  writeU16(code, 0x3e, 0xd500); // bpl to the original pop
  // The actor stub continues in the middle of the original function. Use
  // a stack-neutral absolute jump to keep that function's frame intact.
  writeU16(code, 0x40, 0x4b00); // ldr r3, [pc, #0]
  writeU16(code, 0x42, 0x4718); // bx r3
  const module: RpmModule = {
    code, bssSize: 0, baseAddress: 0,
    symbols: [
      { name: null, size: 0x12, address: 0, type: "FUNCTION_THM", attributes: 0 },
      { name: null, size: 0x16, address: 0x12, type: "FUNCTION_THM", attributes: 0 },
      { name: null, size: 4, address: 0x3c, type: "SECTION", attributes: 0 },
      { name: null, size: 8, address: 0x40, type: "SECTION", attributes: 0 },
    ],
    relocations: [
      { target: { module: "base", address: 0x44, type: "OFFSET" }, sourceSymbolIndex: 0 },
      { target: { module: "12", address: profile.descriptor, type: "FULL_COPY" }, sourceSymbolIndex: 3 },
      { target: { module: "ARM9", address: (profile.lookup + 0x10) | 1, type: "THUMB_BRANCH_LINK" }, sourceSymbolIndex: 1 },
      { target: { module: "ARM9", address: profile.lookup, type: "FULL_COPY" }, sourceSymbolIndex: 2 },
    ],
    metadata: { PMCGameID: game === "IRDO" ? "W2" : "B2", PMCModulePriority: 2, PMCVersion: 1 },
  };
  return writeRpm(module, { ident: "DLXF" });
}

function matches(data: Uint8Array, start: number, hex: string): boolean {
  return start >= 0 && equalBytes(data.subarray(start, start + hex.length / 2),
    Uint8Array.from(hex.match(/../gu)!, byte => Number.parseInt(byte, 16)));
}

export async function installPokemonOverworldSprites(project: ProjectState): Promise<void> {
  const game = profileGame(project);
  if (!game) throw new Error("Pokémon Overworld Sprites supports US Black 2 and White 2 revision 0.");
  if (pokemonOverworldSpritesStatus(project) === "installed") return;
  await installCodeInjectionPatch(project, async staged => {
    const {
      FOLLOWER_DESCRIPTOR_PATH, FOLLOWER_FIELD_SPRITES_PATH, FOLLOWER_INSTALL_PATH, FOLLOWER_RESOURCE_PATH,
      FOLLOWER_RUNTIME_REGISTRY_PATH, followerModuleHookConflicts, followerRom, loadBundledFollowerSpriteBank,
      readFollowerSpriteBank, readFollowingFile,
    } = await import("./followingPokemonProject");
    const profile = profiles[game];
    const rom = await followerRom(staged);
    if (rom.idCode !== game || rom.revision !== 0) throw new Error("Pokémon Overworld Sprites requires a US revision-0 ROM.");
    const overlay = loadOverlayTable(staged.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
      (_id, fileId) => staged.fileSystem?.replacements?.[fileId] ?? rom.files[fileId], new Set([12])).get(12);
    const lookup = profile.lookup - rom.arm9RamAddress;
    if (!overlay || !matches(staged.overlays[12] ?? overlay.data, profile.descriptor - overlay.ramAddress, profile.descriptorOriginal) ||
        !matches(staged.arm9, lookup, "002800da002008bd") || !matches(staged.arm9, lookup + 0x10, profile.metadataCall)) {
      throw new Error("The ROM’s Pokémon field-sprite routines could not be verified.");
    }
    const hooks = [
      { segment: "12", address: profile.descriptor, patchBytes: 8 },
      { segment: "ARM9", address: profile.lookup, patchBytes: 4 },
      { segment: "ARM9", address: profile.lookup + 0x10, patchBytes: 4 },
    ];
    for (const module of listCodeInjectionDlls(staged)) {
      const bytes = readFollowingFile(staged, rom, module.path);
      if (!bytes || followerModuleHookConflicts(parseRpm(bytes, { allowedMagics: ["DLXF"] }), hooks)) {
        throw new Error(`${module.path} conflicts with the Pokémon field-sprite routines.`);
      }
    }
    const marker = readFollowingFile(staged, rom, FOLLOWER_FIELD_SPRITES_PATH);
    if (marker && !equalBytes(marker, MARKER)) throw new Error("The installed Pokémon overworld sprite bank has an unsupported format.");
    const knownBank = marker || readFollowingFile(staged, rom, FOLLOWER_INSTALL_PATH);
    const bank = knownBank ? readFollowerSpriteBank(staged, rom) : await loadBundledFollowerSpriteBank(staged, rom);
    const appearances = readFollowingFile(staged, rom, APPEARANCE_PATH);
    if (!appearances) throw new Error("The Pokémon field appearance archive is missing.");
    const files = {
      [APPEARANCE_PATH]: marker ? appearances : expandPokemonFieldAppearances(appearances, bank.registry),
      [FOLLOWER_DESCRIPTOR_PATH]: bank.descriptors,
      [FOLLOWER_RESOURCE_PATH]: bank.resources,
      [FOLLOWER_RUNTIME_REGISTRY_PATH]: bank.registryBytes,
      [FOLLOWER_FIELD_SPRITES_PATH]: MARKER,
    };
    writeSpriteFiles(staged, rom, files);
    stageCodeInjectionDll(staged, profile.name, encodeRuntime(game, bank.registry.descriptorCount));
    recordGenericChange(staged, "code_injection", "Installed Pokémon overworld sprites for NPCs and Hidden Grottos.",
      "Pokémon Overworld Sprites", { key: "pokemon-overworld-sprites" });
  });
}

function writeSpriteFiles(project: ProjectState, rom: Pick<NintendoDSRom, "filenames">, files: Record<string, Uint8Array>): void {
  const replacements = { ...project.fileSystem?.replacements };
  const additions = { ...project.fileSystem?.additions };
  const tombstones = { ...project.fileSystem?.tombstones };
  for (const [path, data] of Object.entries(files)) {
    const id = rom.filenames.idOf(path);
    if (id === undefined) additions[path] = data;
    else {
      replacements[id] = data;
      delete additions[path];
      delete tombstones[id];
    }
  }
  project.fileSystem = { ...project.fileSystem, replacements, additions, tombstones };
}

type GrottoTarget = { species: number; form: number };
const pngProfile = "pokemon-asymmetric";

async function editableSpriteBank(project: ProjectState) {
  const game = profileGame(project);
  if (!game || pokemonOverworldSpritesStatus(project) !== "installed") throw new Error("Install Pokémon Overworld Sprites first.");
  const api = await import("./followingPokemonProject");
  const rom = await api.followerRom(project);
  if (api.readFollowingFile(project, rom, api.FOLLOWER_INSTALL_PATH)) throw new Error("This bank is managed by Following Pokémon. Use Edit Follower Graphics there.");
  const marker = api.readFollowingFile(project, rom, api.FOLLOWER_FIELD_SPRITES_PATH);
  if (!marker || !equalBytes(marker, MARKER)) throw new Error("Unknown Pokémon overworld sprite bank.");
  return { game, api, rom, bank: api.readFollowerSpriteBank(project, rom) };
}

function resourceForArtwork(resources: NARC, artwork: Uint8Array): number {
  const existing = resources.files.findIndex(file => equalBytes(file, artwork));
  if (existing >= 0) return existing;
  if (resources.files.length >= 0xffff) throw new Error("The overworld sprite archive is full.");
  resources.files.push(artwork);
  return resources.files.length - 1;
}

function grottoTargets(project: ProjectState, personal: readonly Uint8Array[], entries: Iterable<SpriteEntry>): GrottoTarget[] {
  const speciesIds = new Set(Array.from(entries, entry => entry.key.species));
  const targets: GrottoTarget[] = [];
  personal.forEach((record, species) => {
    if (record.length < 33 || !(speciesIds.has(species) || isAddedSpecies(project, species))) return;
    const count = project.narcs.personal?.records.get(species)?.raw?.num_forms ?? record[32];
    for (let form = 0; form < Math.max(1, Number(count)); form++) targets.push({ species, form });
  });
  return targets;
}

function slotNames(bytes: Uint8Array | undefined, registry: FollowerRegistry): string[] {
  if (!bytes) return [];
  const names: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const first = Array.isArray(names) ? registry.descriptorCount - names.length : -1;
  if (!Array.isArray(names) || first < FOLLOWING_STOCK_ROWS || registry.entries.some(entry => entry.descriptorRow >= first) ||
      !names.every(name => typeof name === "string" && name.length > 0 && name.length <= 100)) {
    throw new Error("Invalid custom overworld sprite catalog.");
  }
  return names;
}

function appearanceArchive(bytes: Uint8Array | undefined): NARC {
  if (!bytes) throw new Error("Missing Pokémon field appearance table.");
  const narc = new NARC(bytes);
  if (narc.files.length !== 1 || narc.files[0].length % 8) throw new Error("Invalid Pokémon field appearance table.");
  return narc;
}

/** Allocate a map object ID, optionally making it the field appearance for every gender of one encounter. */
export async function addOverworldSpriteSlot(project: ProjectState, artwork: Uint8Array, name: string, target?: GrottoTarget): Promise<number> {
  return withProjectMutationLock(project, async () => {
    const { size } = validateFollowerResource(artwork, pngProfile);
    const { game, api, rom, bank } = await editableSpriteBank(project);
    const read = (path: string) => api.readFollowingFile(project, rom, path);
    const registry = bank.registry;
    const row = registry.descriptorCount;
    const code = spriteCode(row);
    const dll = `patches/${profiles[game].name}`;
    const installed = read(dll);
    if (!installed || !equalBytes(installed, encodeRuntime(game, row))) throw new Error("The overworld runtime does not match the sprite bank.");
    const files: Record<string, Uint8Array> = { [dll]: encodeRuntime(game, row + 1) };
    const names = slotNames(read(SLOT_NAMES_PATH), registry);
    if (target) {
      const personal = project.narcs.personal?.rawFiles ?? new NARC(read("a/0/1/6")).files;
      if (!grottoTargets(project, personal, registry.entries).some(t => t.species === target.species && t.form === target.form))
        throw new Error("Select an existing species and form for the Hidden Grotto.");
      const appearance = appearanceArchive(read(APPEARANCE_PATH));
      const rows = appearance.files[0];
      let wildcard = false;
      for (let at = 0; at < rows.length; at += 8) {
        if (readU16(rows, at) !== target.species || readU16(rows, at + 4) !== target.form) continue;
        writeU16(rows, at + 6, code);
        if (readU16(rows, at + 2) === 2) wildcard = true;
      }
      if (!wildcard) {
        const appended = new Uint8Array(rows.length + 8);
        appended.set(rows);
        [target.species, 2, target.form, code].forEach((value, i) => writeU16(appended, rows.length + 2 * i, value));
        appearance.files[0] = appended;
      }
      files[APPEARANCE_PATH] = appearance.save();
    }

    const resources = new NARC(bank.resources);
    const resourceId = resourceForArtwork(resources, artwork);
    const descriptors = new NARC(bank.descriptors);
    const rows = descriptors.files[0];
    const next = new Uint8Array(rows.length + 28);
    next.set(rows);
    // Use the same stock billboard templates as the installer. Retain their native offsets and shadow settings.
    const template = 4 + (size === 64 ? 616 : 377) * 28;
    next.set(rows.subarray(template, template + 28), rows.length);
    writeU16(next, rows.length, code);
    next[rows.length + 7] = followerBillboardDrawMode(size);
    next[rows.length + 9] = followerAnimationSelector(pngProfile);
    writeU16(next, rows.length + 16, resourceId);
    registry.descriptorCount = row + 1;
    writeU32(next, 0, registry.descriptorCount);
    descriptors.files[0] = next;
    registry.resourceCount = resources.files.length;
    names.push(name.trim().slice(0, 100) || `Sprite ${code}`);
    files[SLOT_NAMES_PATH] = new TextEncoder().encode(JSON.stringify(names));
    files[api.FOLLOWER_DESCRIPTOR_PATH] = descriptors.save();
    if (resources.files.length !== bank.resourceFiles.length) files[api.FOLLOWER_RESOURCE_PATH] = resources.save();
    files[api.FOLLOWER_RUNTIME_REGISTRY_PATH] = encodeFollowerAppearanceEdits(registry, bank.registryBytes);
    writeSpriteFiles(project, rom, files);
    recordGenericChange(project, "code_injection", `Added overworld sprite ${code} (${names[names.length - 1]}).`,
      "Pokémon Overworld Sprites", { key: `overworld-sprite-slot-${code}` });
    return code;
  });
}

export async function importPokemonOverworldSprite(project: ProjectState, species: number, form: number, artwork: Uint8Array): Promise<void> {
  await withProjectMutationLock(project, async () => {
    const { api, rom, bank } = await editableSpriteBank(project);
    const { readFollowingFile, FOLLOWER_DESCRIPTOR_PATH, FOLLOWER_RESOURCE_PATH, FOLLOWER_RUNTIME_REGISTRY_PATH } = api;
    const profile = pngProfile;
    const { size } = validateFollowerResource(artwork, profile);
    const targets = bank.registry.entries.filter(e => e.key.species === species && e.key.form === form && !e.key.shiny);
    if (!targets.length) throw new Error("Select a species and form in the installed overworld sprite bank.");
    const resources = new NARC(bank.resources);
    const resourceId = resourceForArtwork(resources, artwork);
    const descriptors = new NARC(bank.descriptors);
    const sideGap = followerSideGap(artwork, profile);
    for (const entry of targets) {
      const row = 4 + entry.descriptorRow * 28, data = descriptors.files[0];
      writeU16(data, row + 16, resourceId);
      data[row + 7] = followerBillboardDrawMode(size);
      data[row + 9] = followerAnimationSelector(profile);
      Object.assign(entry, { resourceId, size, animationProfile: profile, sideGap, placeholder: false, placeholderReason: undefined });
      entry.offsets[1] = (data[row + 14] << 24) >> 24;
    }
    const personal = readFollowingFile(project, rom, "a/0/1/6");
    if (!personal) throw new Error("Missing Pokémon personal archive.");
    deriveFollowerGrounding({ ...bank.registry, entries: targets }, resources.files, new NARC(personal).files);
    bank.registry.resourceCount = resources.files.length;
    const registry = encodeFollowerAppearanceEdits(bank.registry, bank.registryBytes);

    const appearances = appearanceArchive(readFollowingFile(project, rom, APPEARANCE_PATH)), rows = appearances.files[0];
    let mapped = false;
    for (let at = 0; at < rows.length; at += 8) {
      if (readU16(rows, at) !== species || readU16(rows, at + 4) !== form) continue;
      // A native wildcard can precede the added rows. Redirect it too, keeping its priority.
      const entry = targets.find(e => e.key.gender === readU16(rows, at + 2)) ?? targets[0];
      writeU16(rows, at + 6, spriteCode(entry.descriptorRow));
      mapped = true;
    }
    if (!mapped) throw new Error("This form has no installed field appearance mapping.");
    writeSpriteFiles(project, rom, {
      [APPEARANCE_PATH]: appearances.save(), [FOLLOWER_DESCRIPTOR_PATH]: descriptors.save(),
      [FOLLOWER_RESOURCE_PATH]: resources.save(), [FOLLOWER_RUNTIME_REGISTRY_PATH]: registry,
    });
    recordGenericChange(project, "code_injection", `Imported Pokémon overworld artwork for species ${species}, form ${form}.`,
      "Pokémon Overworld Sprites", { key: `pokemon-overworld-sprite-${species}-${form}` });
  });
}

type SpriteEntry = FollowerRegistry["entries"][number];
type SpriteCatalog = {
  entries: Map<number, SpriteEntry>;
  slots: Map<number, { name: string; resourceId: number; animationProfile: typeof pngProfile }>;
  personal: readonly Uint8Array[];
  resources: readonly Uint8Array[];
  previews: Map<string, string>;
  fileSystem: ProjectState["fileSystem"];
  followerOwned: boolean;
};
const catalogs = new WeakMap<ProjectState, SpriteCatalog>();

export async function preparePokemonOverworldSprites(project: ProjectState): Promise<void> {
  const previous = catalogs.get(project);
  if (pokemonOverworldSpritesStatus(project) !== "installed" || (previous && previous.fileSystem === project.fileSystem)) return;
  const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!bytes) return;
  const { readFollowerSpriteBank, readFollowingFile, FOLLOWER_INSTALL_PATH } = await import("./followingPokemonProject");
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  const bank = readFollowerSpriteBank(project, rom);
  const names = slotNames(readFollowingFile(project, rom, SLOT_NAMES_PATH), bank.registry);
  const rows = new NARC(bank.descriptors).files[0];
  const slots: SpriteCatalog["slots"] = new Map();
  names.forEach((name, index) => {
    const row = bank.registry.descriptorCount - names.length + index;
    const at = 4 + 28 * row, id = spriteCode(row), resourceId = readU16(rows, at + 16);
    if (readU16(rows, at) !== id || rows[at + 9] !== followerAnimationSelector(pngProfile) || !bank.resourceFiles[resourceId])
      throw new Error(`Invalid custom overworld sprite ${id}.`);
    slots.set(id, { name, resourceId, animationProfile: pngProfile });
  });
  const personal = project.narcs.personal?.rawFiles ?? new NARC(readFollowingFile(project, rom, "a/0/1/6")).files;
  catalogs.set(project, {
    slots, personal,
    entries: new Map(bank.registry.entries.map(entry => [spriteCode(entry.descriptorRow), entry])),
    followerOwned: !!readFollowingFile(project, rom, FOLLOWER_INSTALL_PATH),
    resources: bank.resourceFiles, previews: new Map(), fileSystem: project.fileSystem,
  });
}

export async function editablePokemonOverworldForms(project: ProjectState) {
  await preparePokemonOverworldSprites(project);
  const catalog = catalogs.get(project);
  if (!catalog) throw new Error("Reload the ROM to edit overworld sprites.");
  if (catalog.followerOwned) throw new Error("This bank is managed by Following Pokémon. Use Edit Follower Graphics there.");
  const forms = new Map<number, { species: number; form: number }>();
  for (const { key } of catalog.entries.values()) {
    if (!key.shiny) forms.set(key.species * 256 + key.form, { species: key.species, form: key.form });
  }
  return [...forms.values()];
}

export function overworldGrottoTargets(project: ProjectState): readonly GrottoTarget[] {
  const catalog = catalogs.get(project);
  return catalog ? grottoTargets(project, project.narcs.personal?.rawFiles ?? catalog.personal, catalog.entries.values()) : [];
}

export function pokemonOverworldSpriteSheet(project: ProjectState, species: number, form: number) {
  const catalog = catalogs.get(project);
  const entry = catalog && [...catalog.entries.values()].find(e => e.key.species === species && e.key.form === form && !e.key.shiny);
  if (!catalog || !entry) throw new Error("Select a species and form.");
  const resource = catalog.resources[entry.resourceId];
  return followerSheetFromFrames(FOLLOWER_DIRECTIONS.flatMap(direction =>
    [0, 10].map(tick => followerPreview(resource, entry.animationProfile, direction, tick))));
}

/** The NPC stores a sprite code, which can vary with the installed bank. */
export function pokemonOverworldSpriteSpecies(project: ProjectState, id: number): number | undefined {
  const entry = catalogs.get(project)?.entries.get(id);
  if (entry && !entry.placeholder && entry.key.form === 0) return entry.key.species;
  return undefined;
}

export function pokemonOverworldSpriteLabels(project: ProjectState): Map<number, string> {
  const labels = new Map<number, string>();
  for (const [id, entry] of catalogs.get(project)?.entries ?? []) {
    const { species, form, gender, shiny } = entry.key;
    const name = project.texts.banks.pokedex?.[species] ?? `Pokémon ${species}`;
    const variant = [form ? `form ${form}` : "", gender === 0 ? "male" : gender === 1 ? "female" : "",
      shiny ? "shiny" : "", entry.placeholder ? "placeholder" : ""].filter(Boolean);
    labels.set(id, variant.length ? `${name} (${variant.join(", ")})` : name);
  }
  for (const [id, slot] of catalogs.get(project)?.slots ?? []) labels.set(id, `${slot.name} (#${id})`);
  return labels;
}

export function pokemonOverworldSpritePreview(project: ProjectState, id: number, direction: number): string | undefined {
  const catalog = catalogs.get(project);
  const sprite = catalog?.entries.get(id) ?? catalog?.slots.get(id);
  if (!catalog || !sprite) return;
  const key = `${id}:${direction}`;
  const previous = catalog.previews.get(key);
  if (previous) return previous;
  const art = followerPreview(catalog.resources[sprite.resourceId], sprite.animationProfile, FOLLOWER_DIRECTIONS[direction] ?? "down", 0, false);
  const canvas = document.createElement("canvas");
  canvas.width = art.width;
  canvas.height = art.height;
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(art.rgba), art.width, art.height), 0, 0);
  const url = canvas.toDataURL();
  catalog.previews.set(key, url);
  return url;
}
