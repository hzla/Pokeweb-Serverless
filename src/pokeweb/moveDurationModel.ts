import blackBindings from "../assets/data/moveRecipeBindingsB1.json";
import whiteBindings from "../assets/data/moveRecipeBindingsW1.json";
import sequelBindings from "../assets/data/moveRecipeBindings.json";
import bindings from "../assets/data/moveDurationBindings.json";
import { equalBytes, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NintendoDSRom } from "../nds/rom";
import { recordFieldChange } from "./actionChangelog";
import { battleBranchTarget, battleRuntimeResolver, BATTLE_RUNTIME_SIGNATURES } from "./battleRuntimeBindings";
import { installCodeInjectionPatch, uninstallCodeInjectionPatch, withProjectMutationLock } from "./codeInjectionInstall";
import { projectEditSession } from "./editSession";
import { getRomFileBytes } from "./fileSystemModel";
import { inspectMoveEffects, MOVE_EFFECTS_DLL_PATH, readMoveBattleSource, supportsMoveRecipes } from "./moveEffectsModel";
import { moveHandlerOverlay, moveRegistryDispatcherSignature, nativeMoveAssignments, readNativeMoveRegistry } from "./nativeMoveRegistry";
import { listCodeInjectionDlls, readCodeInjectionFile, removeOwnedCodeInjectionFiles, stageCodeInjectionDll } from "./pmcModel";
import { decodeRecord, type ProjectState, type RawRecord } from "./projectStore";
import { parseRpm, writeRpm, type RpmModule } from "./rpm";

export type MoveDurationRange = { min: number; max: number };
export type MoveDurationSetting = MoveDurationRange | "permanent";
type NativeDuration = {
  key: number; stock: number; max: number; argument: 0 | 1 | 2;
  label?: string; weather?: number; screen?: boolean; permanent?: "condition" | "zero" | "weather";
};
type DataDuration = { offset: number; max: number; label?: string; permanentStock?: number };
export type MoveDurationInfo = MoveDurationRange & { label: string; limit: number; canBePermanent?: boolean; permanent?: boolean };
const DLL = "MoveDurations.dll";
const PATH = "patches/" + DLL;
const PERMANENT_CONDITION = 1;
const TIMED_CONDITION = 2;
const PERMANENT_WEATHER = 255;
const romViews = new WeakMap<Uint8Array, NintendoDSRom>();

const nativeDurations = new Map<number, NativeDuration>();
function native(ids: readonly number[], stock: number, { max = 30, argument = 0, ...options }: Partial<Omit<NativeDuration, "key" | "stock">> = {}): void {
  for (const id of ids) nativeDurations.set(id, { key: ids[0], stock, max, argument, ...options });
}
// A zero maximum skips the native expiry check while retaining the move or
// battler parameter required by the selection and dependent-condition code.
native([50], 4, { permanent: "zero" });
native([54], 5, { permanent: "condition" });
// Light Clay extends a native screen counter only below eight turns.
native([113], 5, { max: 7, screen: true, permanent: "condition" });
native([115], 5, { max: 7, screen: true, permanent: "condition" });
native([170, 199], 2, { argument: 1, label: "Shared Mind Reader / Lock-On duration", permanent: "zero" });
native([219], 5, { permanent: "condition" });
native([227], 3, { permanent: "zero" });
native([269], 3, { permanent: "condition" });
native([356], 5, { permanent: "condition" });
native([366], 4, { permanent: "condition" });
native([381], 5, { permanent: "condition" });
native([393], 5, { permanent: "condition" });
native([433], 5, { permanent: "condition" });
native([472], 5, { permanent: "condition" });
native([478], 5, { permanent: "condition" });
native([518, 519, 520], 4, { label: "Shared Pledge combo duration", permanent: "condition" });
native([241], 5, { weather: 1, argument: 2, permanent: "weather" });
native([240], 5, { weather: 2, argument: 2, permanent: "weather" });
native([258], 5, { weather: 3, argument: 2, permanent: "weather" });
native([201], 5, { weather: 4, argument: 2, permanent: "weather" });

function dataDuration(moveId: number, raw: RawRecord): DataDuration | undefined {
  if (raw.result_effect === 8 && raw.status === 4) return { offset: 1, max: 7, label: "Binding duration (damage ticks)" };
  if (raw.status === TIMED_CONDITION || raw.status === PERMANENT_CONDITION) {
    if (raw.result_effect === 15 || raw.result_effect === 19) return { offset: 0, max: 30, permanentStock: 5 };
    if (moveId === 477 && raw.result_effect === 65535) return { offset: 0, max: 30, permanentStock: 3 };
  }
  if (raw.status !== TIMED_CONDITION) return undefined;
  if (raw.result_effect === 2) return { offset: 1, max: 6, label: "Sleep duration (move attempts)" };
  if (raw.result_effect === 6) return { offset: 1, max: 30, label: "Confusion duration (move attempts)" };
  if (raw.result_effect === 14) return { offset: 1, max: 30, label: "Delay before sleep (turns)" };
  if (raw.result_effect === 20) return { offset: 1, max: 30, label: "Perish countdown (turns)" };
}

function validateRange(range: MoveDurationRange, limit: number): MoveDurationRange {
  if (!Number.isInteger(range.min) || !Number.isInteger(range.max) || range.min < 1 || range.max > limit || range.min > range.max)
    throw new Error(`Enter a duration from 1 to ${limit}, with the minimum no higher than the maximum.`);
  return { min: range.min, max: range.max };
}

function sourceRom(project: ProjectState): NintendoDSRom | undefined {
  if (!supportsMoveRecipes(project) || !project.originalRomBytes || project.originalRomBytes[0x1e] !== 0 ||
      !["IRBO", "IRAO", "IREO", "IRDO"].includes(project.romInfo?.idCode ?? "")) return undefined;
  let rom = romViews.get(project.originalRomBytes);
  if (!rom) {
    rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
    romViews.set(project.originalRomBytes, rom);
  }
  return rom;
}

function savedDurations(bytes: Uint8Array | undefined): Map<number, MoveDurationSetting> {
  if (!bytes) return new Map();
  const { metadata } = parseRpm(bytes, { allowedMagics: ["DLXF"] });
  if (metadata.PokewebMoveDurations !== 1 || typeof metadata.MoveDurations !== "string") throw new Error("Unrecognized move duration patch.");
  const durations = new Map<number, MoveDurationSetting>();
  for (const row of metadata.MoveDurations.split(";")) {
    if (!/^\d+,(?:permanent|\d+,\d+)$/u.test(row)) throw new Error("Invalid saved move duration.");
    const [key, min, max] = row.split(",");
    const id = Number(key);
    const def = nativeDurations.get(id);
    if (!def || def.key !== id || durations.has(id) || min === "permanent" && !def.permanent)
      throw new Error("Invalid saved move duration assignment.");
    durations.set(id, min === "permanent" ? min : validateRange({ min: Number(min), max: Number(max) }, def.max));
  }
  return durations;
}

// The signatures cover the native caller and its duration service, with
// relocation-dependent branch encodings masked in the battle overlay.
type SiteProfile = { offset: number; event?: number; caller: string; callee: string };
const profiles = bindings as Record<string, SiteProfile>;
const patternCache = new Map<string, (number | undefined)[]>();
function matches(data: Uint8Array, at: number, signature: string): boolean {
  let pattern = patternCache.get(signature);
  if (!pattern) {
    pattern = signature.match(/../gu)!.map(pair => pair === ".." ? undefined : parseInt(pair, 16));
    patternCache.set(signature, pattern);
  }
  return at >= 0 && at + pattern.length <= data.length &&
    pattern.every((byte, i) => byte === undefined || data[at + i] === byte);
}

function context(project: ProjectState, rom: NintendoDSRom) {
  const game = { IRBO: "B", IRAO: "W", IREO: "B2", IRDO: "W2" }[rom.idCode]!;
  const overlayId = game.length === 1 ? 93 : 167;
  const overlay = loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
    (_id, file) => getRomFileBytes(project, rom, file), new Set([overlayId])).get(overlayId);
  if (!overlay) throw new Error("The battle overlay is missing.");
  const { ramAddress: base } = overlay;
  const data = project.overlays[overlayId] ?? overlay.data;
  const { MoveEvent_AddItem } = rom.idCode === "IRBO" ? blackBindings.functions :
    rom.idCode === "IRAO" ? whiteBindings.functions : sequelBindings.functions;
  const BattleRandom = rom.idCode === "IRBO" ? blackBindings.functions.BattleRandom :
    rom.idCode === "IRAO" ? whiteBindings.functions.BattleRandom : BATTLE_RUNTIME_SIGNATURES.BattleRandom;
  const resolver = battleRuntimeResolver(data, base, project.arm9, rom.arm9RamAddress,
    { MoveEvent_AddItem: moveRegistryDispatcherSignature(MoveEvent_AddItem), BattleRandom });
  const registry = readNativeMoveRegistry(data, base, resolver.resolve("MoveEvent_AddItem").code);
  const assignments = nativeMoveAssignments(moveHandlerOverlay(project, data, registry), base, registry,
    project.narcs.moves?.fileCount ?? 65536, rom.arm9RamAddress, project.arm9.length);
  return { game, overlay: String(overlayId), data, base, assignments, resolver };
}

type DurationContext = ReturnType<typeof context>;
type Site = { start: number; end: number; hook: number; target: number };

function handlerAddress(c: DurationContext, moveId: number, event: number): number | undefined {
  const getter = (c.assignments.get(moveId) ?? 0) - c.base;
  const at = getter - 1; // Registry entries are Thumb function pointers.
  if (at < 0 || at + 12 > c.data.length || at % 2 ||
      c.data[at + 1] !== 0x21 || readU16(c.data, at + 2) !== 0x6001 ||
      readU16(c.data, at + 4) !== 0x4800 || readU16(c.data, at + 6) !== 0x4770) return undefined;
  const count = c.data[at], table = readU32(c.data, at + 8) - c.base;
  if (!count || count > 32 || table < 0 || table + count * 8 > c.data.length) return undefined;
  for (let i = 0; i < count; i++)
    if (readU32(c.data, table + i * 8) === event) return readU32(c.data, table + i * 8 + 4) & ~1;
}

function locateSite(c: DurationContext, def: NativeDuration): Site {
  const profile = profiles[def.weather ? "weather" : def.key];
  const sites: Site[] = [];
  function inspect(at: number): void {
    if (!matches(c.data, at, profile.caller)) return;
    const start = c.base + at;
    const hook = start + profile.offset;
    const target = battleBranchTarget(c.data, at + profile.offset, c.base);
    if (matches(c.data, target - c.base, profile.callee))
      sites.push({ start, end: start + profile.caller.length / 2, hook, target });
  }
  if (profile.event !== undefined) {
    const event = profile.event;
    const owner = handlerAddress(c, def.key, event);
    if (owner === undefined) throw new Error("This move does not use the reviewed native duration handler.");
    for (const id of c.assignments.keys()) {
      const alias = nativeDurations.get(id)?.key === def.key;
      if ((handlerAddress(c, id, event) === owner) !== alias)
        throw new Error("This duration handler has a different move assignment.");
    }
    inspect(owner - c.base);
  } else {
    for (let at = 0; at + profile.offset + 4 <= c.data.length; at += 2) inspect(at);
  }
  if (sites.length !== 1) throw new Error("Could not verify the native move duration code.");
  return sites[0];
}

type Selection = { def: NativeDuration; duration: MoveDurationSetting };

/** Wrap one native setup call. Adjust its existing argument and call through with the other arguments unchanged. */
function durationAdapter(site: Site, selections: readonly Selection[], random: number): Uint8Array {
  const instructions: number[] = [];
  const literals: { at: number; register: number; value: number }[] = [];
  const literal = (register: number, value: number) => {
    literals.push({ at: instructions.length, register, value });
    instructions.push(0);
  };
  const callOriginal = () => {
    literal(4, site.target | 1); // ldr r4, native target
    instructions.push(0x47a0, 0xbd10); // blx r4; pop {r4, pc}
  };
  const weather = selections[0].def.weather !== undefined;
  const branches = selections.map(({ def }) => {
    if (!weather) return -1;
    instructions.push(0x2900 | def.weather!, 0); // cmp r1, weather; beq matching case
    return instructions.length - 1;
  });
  if (weather) {
    instructions.push(0xb510); // push {r4, lr}
    callOriginal();
  }
  for (const [i, { def, duration }] of selections.entries()) {
    const branch = branches[i];
    if (branch >= 0) instructions[branch] = 0xd000 | (instructions.length - branch - 2);
    instructions.push(0xb510); // push {r4, lr}
    let skip = -1;
    if (def.screen) {
      // The reviewed screen callbacks keep their event item in r6 at the call site.
      // Its move ID keeps other recipes that reuse this operation at stock duration.
      instructions.push(0x8f34, 0x2c00 | def.key, 0); // ldrh r4, [r6, #56]; cmp r4, move ID; bne
      skip = instructions.length - 1;
    }
    if (duration === "permanent") {
      if (def.permanent === "weather") {
        instructions.push(0x2200 | PERMANENT_WEATHER); // movs r2, native indefinite duration
        callOriginal();
      } else if (def.permanent === "zero") {
        instructions.push(0x2000 | def.argument << 8); // movs duration argument, #0
        callOriginal();
      } else {
        instructions.push(0x2000 | PERMANENT_CONDITION, 0xbd10); // return the native permanent condition
        if (skip >= 0) {
          instructions[skip] = 0xd100 | (instructions.length - skip - 2);
          callOriginal();
        }
      }
      continue;
    }
    instructions.push(0xb40f); // push {r0-r3}
    const span = duration.max - duration.min + 1;
    instructions.push(0x2000 | (span > 1 ? span : 0)); // movs r0, span or zero
    if (span > 1) {
      literal(3, random | 1);
      instructions.push(0x4798); // blx r3
    }
    const delta = duration.min - def.stock;
    if (delta) instructions.push((delta > 0 ? 0x3000 : 0x3800) | Math.abs(delta)); // adds/subs r0, delta
    instructions.push(0x9b00 | def.argument, 0x18c0, 0x9000 | def.argument, 0xbc0f);
    // ldr r3, [sp, argument]; adds r0, r0, r3; str r0, [sp, argument]; pop {r0-r3}
    if (skip >= 0) instructions[skip] = 0xd100 | (instructions.length - skip - 2);
    callOriginal();
  }
  const words = new Map<number, number>();
  const pool = (instructions.length * 2 + 3) & ~3;
  for (const { at, register, value } of literals) {
    if (!words.has(value)) words.set(value, pool + 4 * words.size);
    instructions[at] = 0x4800 | register << 8 | (words.get(value)! - ((at * 2 + 4) & ~3)) / 4;
  }
  const code = new Uint8Array(pool + words.size * 4);
  instructions.forEach((word, i) => writeU16(code, i * 2, word));
  for (const [value, at] of words) writeU32(code, at, value);
  return code;
}

function buildModule(c: DurationContext, durations: ReadonlyMap<number, MoveDurationSetting>): { bytes: Uint8Array; sites: Site[] } {
  const entries = [...durations].sort(([a], [b]) => a - b);
  const groups = new Map<number | "weather", { site: Site; selections: Selection[] }>();
  for (const [key, duration] of entries) {
    const def = nativeDurations.get(key)!;
    const groupKey = def.weather ? "weather" : key;
    let group = groups.get(groupKey);
    if (!group) {
      group = { site: locateSite(c, def), selections: [] };
      groups.set(groupKey, group);
    }
    group.selections.push({ def, duration });
  }
  const random = entries.some(([, r]) => r !== "permanent" && r.min !== r.max) ? c.resolver.resolve("BattleRandom").address : 0;
  const module: RpmModule = { code: new Uint8Array(), bssSize: 0, baseAddress: 0, symbols: [], relocations: [],
    metadata: { PMCGameID: c.game, PMCVersion: "1.0.0", PMCModulePriority: 4, PokewebMoveDurations: 1,
      MoveDurations: entries.map(([key, r]) => r === "permanent" ? `${key},permanent` : `${key},${r.min},${r.max}`).join(";") } };
  const parts: Uint8Array[] = [], sites: Site[] = [];
  let length = 0;
  for (const { site, selections } of groups.values()) {
    const code = durationAdapter(site, selections, random);
    module.relocations.push({ target: { module: c.overlay, address: site.hook, type: "THUMB_BRANCH_LINK" },
      sourceSymbolIndex: module.symbols.length });
    module.symbols.push({ name: null, size: code.length, address: length, type: "FUNCTION_THM", attributes: 0 });
    parts.push(code);
    sites.push(site);
    length += code.length;
  }
  module.code = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { module.code.set(part, offset); offset += part.length; }
  return { bytes: writeRpm(module, { ident: "DLXF" }), sites };
}

/** A recipe can call a native field handler through its verified duration adapter. */
export function isVerifiedMoveDurationCall(c: Pick<DurationContext, "game" | "overlay" | "data" | "base" | "assignments" | "resolver">, bytes: Uint8Array, address: number): boolean {
  try {
    const rebuilt = buildModule(c, savedDurations(bytes));
    return rebuilt.sites.some(site => site.hook === address) && equalBytes(rebuilt.bytes, bytes);
  } catch { return false; }
}

function assertNoConflicts(project: ProjectState, rom: NintendoDSRom, c: DurationContext, sites: readonly Site[]): void {
  for (const { path } of listCodeInjectionDlls(project)) {
    if (path.toLowerCase() === PATH.toLowerCase()) continue;
    const bytes = readCodeInjectionFile(project, rom, path);
    if (!bytes || bytes.length === 4 && /^PW[A-Z]{2}$/u.test(String.fromCharCode(...bytes))) continue;
    const module = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    for (const { target, sourceSymbolIndex } of module.relocations) {
      if (target.module !== c.overlay) continue;
      const first = target.address & ~1;
      const size = target.type === "FULL_COPY" ? module.symbols[sourceSymbolIndex]?.size || 4 :
        target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 8 : 4;
      if (sites.some(site => first < site.end && first + size > site.start))
        throw new Error(`Move duration conflicts with ${path}.`);
    }
  }
}

export function getMoveDuration(project: ProjectState, moveId: number): MoveDurationInfo | undefined {
  if (!supportsMoveRecipes(project)) return undefined;
  const raw = decodeRecord(project, "moves", moveId).raw;
  if (!raw) return undefined;
  const def = nativeDurations.get(moveId);
  if (def) {
    const rom = sourceRom(project);
    const cached = rom ? undefined : readMoveBattleSource(project, PATH);
    if (!rom && (!cached || cached.revision !== 0 || !["IRBO", "IRAO", "IREO", "IRDO"].includes(cached.game))) return undefined;
    const saved = savedDurations(rom ? readCodeInjectionFile(project, rom, PATH) : cached?.bytes).get(def.key);
    const bounds = !saved || saved === "permanent" ? { min: def.stock, max: def.stock } : saved;
    return { ...bounds, label: def.label ?? "Duration (turns)", limit: def.max,
      ...(def.permanent ? { canBePermanent: true, permanent: saved === "permanent" } : {}) };
  }
  const data = dataDuration(moveId, raw);
  if (!data) return undefined;
  if (data.permanentStock && raw.status === PERMANENT_CONDITION)
    return { min: data.permanentStock, max: data.permanentStock, limit: data.max, label: "Duration (turns)", canBePermanent: true, permanent: true };
  const min = Number(raw.min_turns) - data.offset, max = Number(raw.max_turns) - data.offset;
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max || max > data.max) return undefined;
  return { min, max, limit: data.max, label: data.label ?? "Duration (turns)", ...(data.permanentStock ? { canBePermanent: true } : {}) };
}

export async function updateMoveDuration(project: ProjectState, moveId: number, input: MoveDurationSetting): Promise<boolean> {
  const info = getMoveDuration(project, moveId);
  if (!info) throw new Error("This move has no supported native duration.");
  if (input === "permanent" && !info.canBePermanent) throw new Error("This move's native effect requires a finite duration.");
  const duration = input === "permanent" ? input : validateRange(input, info.limit);
  if (duration === "permanent" ? info.permanent : !info.permanent && info.min === duration.min && info.max === duration.max) return false;
  const assertNativeMove = (staged: ProjectState) => {
    const recipes = inspectMoveEffects(staged);
    if (!recipes.editable && listCodeInjectionDlls(staged).some(module => module.path.toLowerCase() === MOVE_EFFECTS_DLL_PATH.toLowerCase()))
      throw new Error(`Could not verify installed move recipes. ${recipes.message}`);
    if (recipes.rules.has(moveId)) throw new Error("Remove the move recipe before editing its native duration.");
  };
  const description = (r: MoveDurationSetting) => r === "permanent" ? "Permanent" : r.min === r.max ? String(r.min) : `${r.min}–${r.max}`;
  const log = (staged: ProjectState) => {
    const name = decodeRecord(staged, "moves", moveId).readable?.name ?? `Move ${moveId}`;
    recordFieldChange(staged, "moves", String(name), info.label, description(info.permanent ? "permanent" : info), description(duration),
      { key: `move:${moveId}:duration` });
  };
  const def = nativeDurations.get(moveId);
  if (!def) return withProjectMutationLock(project, () => {
    assertNativeMove(project);
    const data = dataDuration(moveId, decodeRecord(project, "moves", moveId).raw ?? {});
    if (!data) throw new Error("This move no longer has a supported duration.");
    const fields = duration === "permanent" ? { status: PERMANENT_CONDITION, min_turns: 0, max_turns: 0 } :
      { min_turns: duration.min + data.offset, max_turns: duration.max + data.offset, ...(data.permanentStock ? { status: TIMED_CONDITION } : {}) };
    projectEditSession(project).commit({ result: true, records: [{ name: "moves", id: moveId, raw: fields, readable: fields }] });
    log(project);
    return true;
  });
  const resetting = duration !== "permanent" && duration.min === def.stock && duration.max === def.stock;
  const install = resetting ? uninstallCodeInjectionPatch : installCodeInjectionPatch;
  return install(project, staged => {
    assertNativeMove(staged);
    const rom = sourceRom(staged);
    if (!rom) throw new Error("Native duration patches require US Black, White, Black 2, or White 2 revision 0.");
    const c = context(staged, rom);
    const previous = readCodeInjectionFile(staged, rom, PATH);
    const durations = savedDurations(previous);
    if (previous && !equalBytes(previous, buildModule(c, durations).bytes)) throw new Error("Could not verify the installed move duration DLL.");
    if (resetting) durations.delete(def.key);
    else durations.set(def.key, duration);
    if (durations.size) {
      const result = buildModule(c, durations);
      assertNoConflicts(staged, rom, c, result.sites);
      stageCodeInjectionDll(staged, DLL, result.bytes);
    } else if (previous) removeOwnedCodeInjectionFiles(staged, [PATH], rom);
    log(staged);
    return true;
  });
}
