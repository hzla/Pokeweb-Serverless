import { NintendoDSRom } from "../nds/rom";
import manifest from "../assets/codeinjection/megaEvolutionManifest.json";
import { recordGenericChange } from "./actionChangelog";
import { setRomFileReplacement } from "./fileSystemModel";
import { canOpenMapStudio } from "./mapStudioAccess";
import { canRemoveStagedCodeInjectionDll, detectBlack2UpgradeDlls, detectWhite2UpgradeDlls, listCodeInjectionDlls, readCodeInjectionFile, removeStagedCodeInjectionDll, stageCodeInjectionDll, type RomFileLookup } from "./pmcModel";
import { isRemovedPokemonForm, pokemonSpeciesLabel } from "./pokemonLabels";
import { decodeRecord, type ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";

/**
 * Mega Evolution (Black 2 / White 2 and Black / White): one PMC DLL on the battle overlay, 167 in Black 2 / White 2
 * and 93 in Black / White (runtime/mega-evolution).
 *
 * A Pokémon holding its route's trigger item (or knowing its trigger move) changes into the route's target form
 * once per side per battle: the player arms it on the move screen (START or the touch button), opposing trainers
 * do it automatically. Megas happen before the first move of the turn and the turn order is then recalculated
 * (Generation 7). The form, its ability and stats last until the battle ends, then the party gets its own back.
 *
 * Universal stones (Megite, Megite X, Y, Z and G, five consecutive item IDs from `universalStones`) also trigger
 * every route whose Mega form is named that way: "-Mega", "-Mega-X", "-Mega-Y", "-Mega-Z" or "-Mega-G". The class is
 * derived from the form's name for new routes. Imported routes keep the class encoded in the ROM.
 *
 * Credits: Dararo (original Mega Evolution implementation), Hibiki (Battle UI and transformation animation), both
 * from White2Upgrade.
 */

export type MegaEvolutionVersion = "B2" | "W2" | "B" | "W";

export type MegaRoute = {
  species: number;
  /** A held item, or a move with `moveTrigger` (Mega Rayquaza). */
  trigger: number;
  sourceForm: number;
  targetForm: number;
  moveTrigger?: boolean;
  /** The universal stone class of the Mega form (1 Megite ... 5 Megite G; 0 none), kept from the last table write. */
  megaClass?: number;
};

export type MegaEvolutionConfig = {
  version: number;
  routes: MegaRoute[];
  /** Battle std message IDs (0: no message). */
  messages: { reacting: number; evolved: number; wish: number };
  /** The animation BtlvScu_StartMoveEffect plays for the transformation (0: the native form change). */
  animationMove: number;
  revealFrame: number;
  /** Editor-only selection history. The runtime reads just animationMove and revealFrame. */
  bw2Animation?: { effectId: number; revision?: number; previous?: { animationMove: number; revealFrame: number } };
  autoFoes: boolean;
  /** The key item the player needs in the bag to Mega Evolve (the Mega Ring); 0 or absent: none needed. */
  ringItem?: number;
  /** The first of the five universal stones (Megite, Megite X, Y, Z, G); 0 or absent: none. */
  universalStones?: number;
  /** Set by the Mega content package (megaContentModel). */
  content?: {
    version: number;
    forms: Array<{ key: string; name: string; species: number; form: number; credits?: { front: string; back: string } }>;
    stones: number[];
  };
};

export const MEGA_ROUTE_CAPACITY = 192;
export const MEGA_CREDITS = [
  { name: "Dararo", role: "Original Mega Evolution implementation" },
  { name: "Hibiki", role: "Battle UI and transformation animation" },
] as const;

const DLL_URLS: Record<MegaEvolutionVersion, URL> = {
  W2: new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/PokewebMegaB2.dll", import.meta.url),
  W: new URL("../assets/codeinjection/PokewebMegaW.dll", import.meta.url),
  B: new URL("../assets/codeinjection/PokewebMegaB.dll", import.meta.url),
};

type GameManifest = {
  runtimeVersion?: number;
  fileName: string; sha256: string; size: number; tableOffset: number;
  targets: Array<{ kind: string; segment: string; address: string }>;
};
const games = manifest.games as Partial<Record<MegaEvolutionVersion, GameManifest>>;
const TABLE_MAGIC = 0x474d5750; // "PWMG"
// Version 1 (24-byte header) is still read so a project whose staged DLL predates the update keeps exporting; version 2
// adds the ring item and moves the routes to +28.
const TABLE_VERSIONS = [1, 2];
const headerSize = (version: number) => (version >= 2 ? 28 : 24);
const DEFAULT_CONFIG: Omit<MegaEvolutionConfig, "version" | "routes"> = {
  messages: { reacting: 0, evolved: 0, wish: 0 }, animationMove: 0, revealFrame: 244, autoFoes: true,
};

export type MegaEvolutionStatus = {
  supported: boolean;
  installed: boolean;
  updateAvailable: boolean;
  compatible: boolean;
  canUninstall: boolean;
  routes: number;
  message: string;
};

export function megaEvolutionVersion(project: ProjectState): MegaEvolutionVersion | undefined {
  const version = project.session.baseVersion;
  return (version === "W2" || version === "B2" || version === "W" || version === "B") && games[version] ? version : undefined;
}

function dllPath(version: MegaEvolutionVersion): string {
  return `patches/${games[version]!.fileName}`;
}

function stagedPath(project: ProjectState, version: MegaEvolutionVersion): string | undefined {
  const wanted = dllPath(version).toLowerCase();
  return Object.keys(project.fileSystem?.additions ?? {}).find((path) => path.toLowerCase() === wanted);
}

export function isMegaEvolutionInstalled(project: ProjectState): boolean {
  const version = megaEvolutionVersion(project);
  return Boolean(version && project.codeInjection?.megaEvolution && (stagedPath(project, version) ||
    project.codeInjection.modules?.some(module => module.path === dllPath(version))));
}

/** Patch ranges of the runtime's hooks: a branch over a function entry takes 12 bytes, a call-site hook 4. */
function hookRanges(version: MegaEvolutionVersion): Array<{ segment: string; start: number; end: number }> {
  return games[version]!.targets.map((target) => {
    const start = Number(target.address);
    return { segment: target.segment, start, end: start + (target.kind === "THUMB_BRANCH_LINK" ? 4 : 12) };
  });
}

/** Other staged DLLs that patch code the runtime hooks. */
export function megaEvolutionConflicts(project: ProjectState): string[] {
  const version = megaEvolutionVersion(project);
  if (!version) return [];
  const ranges = hookRanges(version);
  const own = dllPath(version).toLowerCase();
  const conflicts: string[] = [];
  for (const [path, bytes] of Object.entries(project.fileSystem?.additions ?? {})) {
    if (!path.toLowerCase().endsWith(".dll") || path.toLowerCase() === own) continue;
    let relocations;
    try { relocations = parseRpm(bytes, { allowedMagics: ["DLXF", "RPM0"] }).relocations; } catch { continue; }
    const hits = relocations.some(({ target }) => target.module !== "base" && ranges.some((range) =>
      range.segment === target.module && (target.address & ~1) < range.end && (target.address & ~1) + 4 > range.start));
    if (hits) conflicts.push(path.split("/").pop()!);
  }
  return conflicts;
}

/** The Mega Evolution card is experimental: like Map Studio, it is shown only locally or once unlocked (aiFeatureAccess.ts). */
export function canUseMegaEvolutionInstaller(hostname = typeof location === "undefined" ? "" : location.hostname): boolean {
  return canOpenMapStudio(hostname);
}

export function getMegaEvolutionStatus(project: ProjectState): MegaEvolutionStatus {
  const version = megaEvolutionVersion(project);
  const status: MegaEvolutionStatus = { supported: false, installed: false, updateAvailable: false, compatible: false, canUninstall: false, routes: 0, message: "" };
  if (!version) return { ...status, message: "Mega Evolution supports US Black, White, Black 2 and White 2." };
  status.supported = true;
  status.installed = isMegaEvolutionInstalled(project);
  status.routes = project.codeInjection?.megaEvolution?.routes.length ?? 0;
  status.updateAvailable = status.installed && project.codeInjection?.megaEvolution?.version !== (games[version]!.runtimeVersion ?? manifest.version);
  status.canUninstall = status.installed && canRemoveStagedCodeInjectionDll(project, dllPath(version));
  if (detectWhite2UpgradeDlls(project) || detectBlack2UpgradeDlls(project)) {
    return { ...status, message: "This ROM already includes a Mega Evolution runtime." };
  }
  const conflicts = megaEvolutionConflicts(project);
  if (conflicts.length) return { ...status, message: `${conflicts.join(", ")} patches the same battle code.` };
  status.compatible = true;
  status.message = status.installed ? "Mega Evolution is installed." : "Ready to install.";
  return status;
}

/** Problems with a route list, for the editor and before writing the table. */
export function validateMegaRoutes(project: ProjectState, routes: MegaRoute[]): string[] {
  const problems: string[] = [];
  if (routes.length > MEGA_ROUTE_CAPACITY) problems.push(`At most ${MEGA_ROUTE_CAPACITY} routes fit the runtime.`);
  const seen = new Set<string>();
  routes.forEach((route, index) => {
    const name = `Route ${index + 1}`;
    const bounded = (value: number, max: number) => Number.isInteger(value) && value >= 0 && value <= max;
    if (!bounded(route.species, 0xffff) || route.species === 0) problems.push(`${name}: choose a species.`);
    if (!bounded(route.trigger, 0xffff) || route.trigger === 0) problems.push(`${name}: choose a ${route.moveTrigger ? "move" : "held item"}.`);
    if (!bounded(route.sourceForm, 31) || !bounded(route.targetForm, 31) || route.targetForm === route.sourceForm || route.targetForm === 0) {
      problems.push(`${name}: the Mega form must be another form, 1-31.`);
    }
    let formCount = NaN;
    try { formCount = Number(decodeRecord(project, "personal", route.species).raw?.num_forms ?? NaN); } catch { /* not loaded */ }
    if (Number.isFinite(formCount) && route.targetForm >= Math.max(1, formCount)) {
      problems.push(`${name}: species ${route.species} has no form ${route.targetForm}; add the Mega form first.`);
    }
    const key = `${route.species}:${route.sourceForm}:${route.moveTrigger ? "m" : "i"}${route.trigger}`;
    if (seen.has(key)) problems.push(`${name}: duplicates an earlier route.`);
    seen.add(key);
  });
  return problems;
}

function findTable(bytes: Uint8Array, writable = false): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 8 <= bytes.length; i += 4) {
    if (view.getUint32(i, true) !== TABLE_MAGIC) continue;
    const version = view.getUint16(i + 4, true);
    const count = view.getUint16(i + 6, true);
    const slots = writable ? MEGA_ROUTE_CAPACITY : count;
    if (TABLE_VERSIONS.includes(version) && count <= MEGA_ROUTE_CAPACITY && i + headerSize(version) + slots * 8 <= bytes.length) return i;
  }
  return -1;
}

function readMegaTable(bytes: Uint8Array, writable = false): Omit<MegaEvolutionConfig, "version"> | undefined {
  const at = findTable(bytes, writable);
  if (at < 0) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, bytes.length - at);
  const word = (offset: number) => view.getUint16(offset, true);
  const header = headerSize(word(4));
  return {
    messages: { reacting: word(8), evolved: word(10), wish: word(12) },
    animationMove: word(14), revealFrame: word(20), autoFoes: Boolean(word(22) & 1),
    ...(header >= 28 ? { ringItem: word(24), universalStones: word(26) } : {}),
    routes: Array.from({ length: word(6) }, (_, index) => {
      const offset = header + index * 8;
      return {
        species: word(offset), trigger: word(offset + 2),
        sourceForm: view.getUint8(offset + 4), targetForm: view.getUint8(offset + 5),
        ...(view.getUint8(offset + 6) & 1 ? { moveTrigger: true } : {}),
        megaClass: view.getUint8(offset + 7),
      };
    }),
  };
}

/** Restore the editor's configuration from the runtime already in the ROM. */
export function hydrateMegaEvolutionFromRom(project: ProjectState, rom: NintendoDSRom): void {
  const version = megaEvolutionVersion(project);
  const injection = project.codeInjection;
  if (!version || !injection?.pmc || injection.megaEvolution) return;
  const module = injection.modules?.find(entry => entry.path === dllPath(version));
  if (module?.gameId !== version || !module.version) return;
  const runtimeVersion = Number(module.version);
  if (!Number.isSafeInteger(runtimeVersion) || runtimeVersion < 1) return;
  const bytes = readCodeInjectionFile(project, rom, module.path);
  const table = bytes && readMegaTable(bytes, true);
  if (table) injection.megaEvolution = { version: runtimeVersion, ...table };
}

/** Animation effect ID from the current project or the runtime in an imported ROM. Zero uses the native form change. */
export function megaEvolutionAnimationEffectId(project: ProjectState, rom?: NintendoDSRom): number | undefined {
  if (isMegaEvolutionInstalled(project)) return project.codeInjection!.megaEvolution!.animationMove;
  const version = megaEvolutionVersion(project);
  const bytes = version && readCodeInjectionFile(project, rom, dllPath(version));
  const at = bytes ? findTable(bytes) : -1;
  return bytes && at >= 0 ? new DataView(bytes.buffer, bytes.byteOffset + at + 14, 2).getUint16(0, true) : undefined;
}

export function megaEvolutionRoutes(project: ProjectState, rom?: RomFileLookup): MegaRoute[] {
  const routes = project.codeInjection?.megaEvolution?.routes;
  if (routes) return routes;
  const version = megaEvolutionVersion(project);
  const bytes = version && readCodeInjectionFile(project, rom, dllPath(version));
  return (bytes && readMegaTable(bytes)?.routes) ?? [];
}

/** The DLL with the project's routes and settings written into its PWMG table. */
export function writeMegaEvolutionTable(bytes: Uint8Array, config: MegaEvolutionConfig): Uint8Array {
  const out = bytes.slice();
  const at = findTable(out, true);
  if (at < 0) throw new Error("The Mega Evolution DLL has no route table.");
  if (config.routes.length > MEGA_ROUTE_CAPACITY) throw new Error(`At most ${MEGA_ROUTE_CAPACITY} Mega routes fit the runtime.`);
  const header = headerSize(new DataView(out.buffer, out.byteOffset + at, 8).getUint16(4, true));
  const view = new DataView(out.buffer, out.byteOffset + at, header + MEGA_ROUTE_CAPACITY * 8);
  view.setUint16(6, config.routes.length, true);
  view.setUint16(8, config.messages.reacting, true);
  view.setUint16(10, config.messages.evolved, true);
  view.setUint16(12, config.messages.wish, true);
  view.setUint16(14, config.animationMove, true);
  view.setUint16(20, config.revealFrame, true);
  view.setUint16(22, (view.getUint16(22, true) & ~1) | Number(config.autoFoes), true);
  if (header >= 28) {
    view.setUint16(24, config.ringItem ?? 0, true);
    view.setUint16(26, config.universalStones ?? 0, true);
  }
  for (let index = 0; index < MEGA_ROUTE_CAPACITY; index++) {
    const route = config.routes[index];
    const o = header + index * 8;
    view.setUint16(o, route?.species ?? 0, true);
    view.setUint16(o + 2, route?.trigger ?? 0, true);
    view.setUint8(o + 4, route?.sourceForm ?? 0);
    view.setUint8(o + 5, route?.targetForm ?? 0);
    view.setUint8(o + 6, route?.moveTrigger ? 1 : 0);
    view.setUint8(o + 7, config.universalStones ? route?.megaClass ?? 0 : 0);
  }
  return out;
}

export const UNIVERSAL_STONE_CLASSES = ["", "X", "Y", "Z", "G"] as const;

/** The universal stone class of a Mega form's name: "Charizard-Mega-X" or "Mega Charizard X" → 2; 0 if not a Mega. */
export function megaClassOf(label: string): number {
  const match = /-Mega(?:-([XYZG]))?$/iu.exec(label.trim()) ?? /^Mega\s.+?(?:\s([XYZG]))?$/iu.exec(label.trim());
  return match ? UNIVERSAL_STONE_CLASSES.indexOf((match[1] ?? "").toUpperCase() as (typeof UNIVERSAL_STONE_CLASSES)[number]) + 1 : 0;
}

/** A route's class from its Mega form's name (the name bank, else the Mega package's name); undefined if unreadable. */
function routeClass(project: ProjectState, route: MegaRoute): number | undefined {
  try {
    const first = Number(decodeRecord(project, "personal", route.species).raw?.form_id ?? 0);
    const label = first > 0 ? pokemonSpeciesLabel(project, first + route.targetForm - 1) : "";
    const packaged = project.codeInjection?.megaEvolution?.content?.forms.find((form) => form.species === route.species && form.form === route.targetForm)?.name;
    return megaClassOf(label) || megaClassOf(packaged ?? "");
  } catch {
    return undefined;
  }
}

/** Drops references to alternate forms removed in the project, including older deletions. */
export function pruneRemovedMegaForms(project: ProjectState): void {
  const config = project.codeInjection?.megaEvolution;
  if (!config) return;
  config.routes = config.routes.filter((route) =>
    !isRemovedPokemonForm(project, route.species, route.sourceForm) && !isRemovedPokemonForm(project, route.species, route.targetForm));
  if (config.content) config.content.forms = config.content.forms.filter((form) => !isRemovedPokemonForm(project, form.species, form.form));
}

/** Write into the effective DLL. After autosave releases the ROM bytes, export supplies the base ROM. */
export function materializeMegaEvolutionTable(project: ProjectState, rom?: NintendoDSRom): void {
  const version = megaEvolutionVersion(project);
  const config = project.codeInjection?.megaEvolution;
  if (!version || !config) return;
  const path = dllPath(version);
  const staged = stagedPath(project, version);
  if (!staged && !rom && project.originalRomBytes) rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const bytes = readCodeInjectionFile(project, rom, path);
  if (!bytes) return;
  pruneRemovedMegaForms(project);
  if (config.universalStones && project.narcs.personal) {
    for (const route of config.routes) {
      // An imported ROM can assign a class independently of the form's display name.
      if (staged || route.megaClass === undefined) route.megaClass = routeClass(project, route) ?? route.megaClass;
    }
  }
  const next = writeMegaEvolutionTable(bytes, config);
  if (staged) project.fileSystem!.additions![staged] = next;
  else {
    const fileId = rom?.filenames.idOf(path);
    if (fileId !== undefined && next.some((byte, index) => byte !== bytes[index])) setRomFileReplacement(project, fileId, next);
  }
}

async function fetchBytes(url: URL): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url.pathname.split("/").pop()}.`);
  return new Uint8Array(await response.arrayBuffer());
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Install (or update) on a staged project; use through installCodeInjectionPatch. Keeps existing routes. */
export async function stageMegaEvolution(project: ProjectState): Promise<{ dll: string }> {
  const version = megaEvolutionVersion(project);
  if (!version) throw new Error("Mega Evolution supports US Black, White, Black 2 and White 2.");
  const status = getMegaEvolutionStatus(project);
  if (!status.compatible) throw new Error(status.message);
  const game = games[version]!;
  const bytes = await fetchBytes(DLL_URLS[version]);
  if ((await sha256Hex(bytes)) !== game.sha256) throw new Error(`Bundled ${game.fileName} is invalid; reload Pokeweb.`);
  stageCodeInjectionDll(project, game.fileName, bytes, "patches", project.originalRomBytes);
  project.codeInjection ??= {};
  const previous = project.codeInjection.megaEvolution;
  project.codeInjection.megaEvolution = { ...DEFAULT_CONFIG, ...previous, routes: previous?.routes ?? [], version: game.runtimeVersion ?? manifest.version };
  materializeMegaEvolutionTable(project);
  recordGenericChange(project, "code_injection",
    `Mega Evolution v${project.codeInjection.megaEvolution.version} (by Dararo; battle UI and animation by Hibiki): ${project.codeInjection.megaEvolution.routes.length} routes, Generation 7 turn order.`,
    "Mega Evolution", { key: "code-injection:mega-evolution" });
  return { dll: game.fileName };
}

/** Replaces the route list (and optionally the messages / animation); the DLL table is rewritten at once. */
export function setMegaEvolutionConfig(project: ProjectState, change: Partial<Omit<MegaEvolutionConfig, "version">>): void {
  const config = project.codeInjection?.megaEvolution;
  if (!config) throw new Error("Install Mega Evolution first.");
  const next = { ...config, ...change };
  const problems = validateMegaRoutes(project, next.routes);
  if (problems.length) throw new Error(problems[0]);
  project.codeInjection!.megaEvolution = next;
  materializeMegaEvolutionTable(project);
  recordGenericChange(project, "code_injection", `Mega Evolution: ${next.routes.length} routes.`, "Mega Evolution", { key: "code-injection:mega-evolution" });
}

export function uninstallMegaEvolution(project: ProjectState): void {
  const version = megaEvolutionVersion(project);
  if (!version) return;
  if (isMegaEvolutionInstalled(project)) removeStagedCodeInjectionDll(project, dllPath(version));
  // The Mega content's forms and stones stay in the ROM; keep its routes for a reinstall.
  if (project.codeInjection && !project.codeInjection.megaEvolution?.content) delete project.codeInjection.megaEvolution;
  recordGenericChange(project, "code_injection", "Mega Evolution removed.", "Mega Evolution", { key: "code-injection:mega-evolution" });
}

export function listedMegaEvolutionDll(project: ProjectState): boolean {
  const version = megaEvolutionVersion(project);
  return Boolean(version && listCodeInjectionDlls(project).some((module) => module.path.toLowerCase() === dllPath(version).toLowerCase()));
}
