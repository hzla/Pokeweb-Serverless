import runtime from "../assets/data/fieldRecipeRuntime.json";
import legacyRuntime from "../assets/data/fieldRecipeRuntimeV1.json";
import { equalBytes, readU32, writeU16, writeU32 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { BATTLE_FIELD_EFFECTS } from "./battleFieldEffects";
import { battleBranchTarget } from "./battleRuntimeBindings";
import { installCodeInjectionPatch, uninstallCodeInjectionPatch, loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { typeNamesForProject } from "./constants";
import { isCustomField } from "./customFieldReader";
import { fieldRecipeBattleContext, readMoveBattleSource } from "./moveEffectsModel";
import { moveHistoryInitCall } from "./moveHistoryBindings";
import { getOverlayWorkingBytes } from "./overlayEditModel";
import { readCodeInjectionFile, removeOwnedCodeInjectionFiles, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm, writeRpm, type RpmModule } from "./rpm";
import { addTextEntries, commitTextBank, getTextBank, parseTextEntryId } from "./textModel";
import { trainerCustomFieldReferences } from "./trainerFieldConditionsModel";
const path = "patches/FieldRecipes.dll";
export const nativeFieldNames: Record<number, string> = { ...BATTLE_FIELD_EFFECTS, 9: "Sun", 10: "Rain", 11: "Hail", 12: "Sandstorm" };
export const actions = ["Move-type damage multiplier", "Attacker-type damage multiplier", "End-of-turn damage", "End-of-turn healing", "Move type never misses", "Stat boost by Pokémon type"] as const;
export const fieldStats = ["Attack", "Defense", "Special Attack", "Special Defense", "Speed"] as const;
export interface FieldRule {
    stat?: number; // Index into fieldStats for a percentage boost.
    action: number;
    type: number;
    value: number;
}
export interface FieldRecipe {
    id: number;
    name: string;
    duration: number;
    animation: number;
    moves: number[];
    abilities: number[];
    start: string;
    end: string;
    rules: FieldRule[];
}
export function newField(id: number): FieldRecipe {
    return { id, name: nativeFieldNames[id] ?? "New field", duration: 5, animation: 0, moves: [], abilities: [], start: "", end: "", rules: [] };
}
export function readFieldRecipes(project: ProjectState): FieldRecipe[] {
    const source = readMoveBattleSource(project, path);
    const bytes = source ? source.bytes : project.originalRomBytes && readCodeInjectionFile(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), path);
    if (!bytes?.length)
        return [];
    const { metadata } = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    if ((metadata.FieldRecipeVersion !== 1 && metadata.FieldRecipeVersion !== 2) || typeof metadata.FieldRecipes !== "string")
        throw Error("Unrecognized field recipe runtime.");
    const fields: FieldRecipe[] = JSON.parse(metadata.FieldRecipes);
    validate(project, fields);
    return fields;
}
function integer(value: number, min: number, max: number, label: string) {
    if (!Number.isInteger(value) || value < min || value > max)
        throw Error(`${label} must be between ${min} and ${max}.`);
}
function validate(project: ProjectState, fields: FieldRecipe[]) {
    const ids = new Set<number>(), moves = new Set<number>(), abilities = new Set<number>();
    if (!Array.isArray(fields) || fields.length > 79)
        throw Error("Invalid field recipe list.");
    const maxMove = (project.narcs.moves?.fileCount ?? 65536) - 1;
    let rules = 0;
    for (const f of fields) {
        integer(f.id, 1, 79, "Field ID");
        if ((!nativeFieldNames[f.id] && f.id < 16) || ids.has(f.id))
            throw Error("Invalid or duplicate field ID.");
        ids.add(f.id);
        if (!f.name.trim() || f.name.length > 64 || f.start.length > 180 || f.end.length > 180)
            throw Error("Enter a field name of up to 64 characters and messages of up to 180 characters.");
        integer(f.duration, 0, 63, "Duration");
        integer(f.animation, 0, maxMove, "Animation move ID");
        if (f.id < 16 && (f.moves.length || f.abilities.length || f.start || f.end || f.animation))
            throw Error("Native fields use their original setters and presentation.");
        for (const [list, seen, limit] of [[f.moves, moves, maxMove], [f.abilities, abilities, 255]] as const) {
            for (const id of list) {
                integer(id, 1, limit, "Setter ID");
                if (seen.has(id))
                    throw Error("Each move or ability can start only one custom field.");
                seen.add(id);
            }
        }
        for (const rule of f.rules) {
            integer(rule.action, 1, 6, "Action");
            if (rule.type !== 255)
                integer(rule.type, 0, typeNamesForProject(project).length - 1, "Type");
            if (rule.action <= 2) {
                if (!Number.isFinite(rule.value) || rule.value < 0.125 || rule.value > 8)
                    throw Error("Enter a damage multiplier from 0.125 to 8.");
            }
            else if (rule.action === 6) {
                integer(rule.stat ?? -1, 0, fieldStats.length - 1, "Stat");
                integer(rule.value, 1, 700, "Stat boost (%)");
            } else if (rule.action === 5) {
                integer(rule.value, 1, 1, "Always hit");
            } else integer(rule.value, 1, 255, "HP divisor");
            rules++;
        }
    }
    if (rules > 256 || moves.size + abilities.size > 256)
        throw Error("The field runtime supports 256 effect cards and 256 setters.");
}
type Messages = Record<number, [
    number,
    number
]>;
function build(project: ProjectState, fields: FieldRecipe[], messages: Messages, version = 2) {
    const c = fieldRecipeBattleContext(project);
    const template = version === 1 ? legacyRuntime : runtime;
    const rpm = structuredClone(template) as unknown as RpmModule;
    rpm.code = Uint8Array.from(template.code);
    const symbol = (name: string) => {
        const s = rpm.symbols.find(s => s.name === name);
        if (!s)
            throw Error("Missing field runtime symbol " + name);
        return s;
    };
    const book = symbol("FieldBook").address, api = symbol("FieldApi").address;
    const word = (at: number, v: number) => writeU16(rpm.code, at, v);
    let ruleIndex = 0, mask = 0;
    for (const f of fields) {
        const at = book + 8 + 12 * f.id;
        [ruleIndex, f.rules.length, f.duration, f.animation, ...(messages[f.id] ?? [0, 0])].forEach((v, i) => word(at + 2 * i, v));
        if (f.id < 8 && f.rules.length)
            mask |= 1 << f.id;
        for (const rule of f.rules) {
            const row = book + 8 + 80 * 12 + 256 * 4 + 4 * ruleIndex++;
            const opcode = rule.action === 6 ? 6 + rule.stat! : rule.action;
            rpm.code[row] = opcode;
            if (version === 2 && f.id >= 9 && f.id <= 12 && opcode >= 5) {
                const maskAt = symbol("FieldWeatherTypes").address + (opcode - 5) * 4;
                const types = rule.type === 255 ? 0xffffffff : 1 << rule.type;
                writeU32(rpm.code, maskAt, readU32(rpm.code, maskAt) | types);
            }
            rpm.code[row + 1] = rule.type;
            word(row + 2, rule.action <= 2 ? Math.round(rule.value * 4096) : rule.action === 6 ? Math.round((100 + rule.value) * 4096 / 100) : rule.value);
        }
    }
    let setter = 0;
    for (const [index, key] of (["moves", "abilities"] as const).entries()) {
        const rows = fields.flatMap(f => f[key].map(id => ({ id, field: f.id }))).sort((a, b) => a.id - b.id);
        word(book + index * 2, rows.length);
        for (const row of rows) {
            const at = book + 8 + 80 * 12 + 4 * setter++;
            word(at, row.id);
            word(at + 2, row.field);
        }
    }
    word(book + 6, mask);
    const events: Array<[
        number,
        string
    ]> = [];
    const any = (predicate: (f: FieldRecipe) => boolean) => fields.some(predicate);
    if (any(f => f.moves.length > 0))
        events.push([0x25, "FieldMove"]);
    if (any(f => f.abilities.length > 0))
        events.push([0x55, "FieldAbility"], [0x8a, "FieldAbility"]);
    if (any(f => f.rules.some(r => r.action <= 2)))
        events.push([0x47, "FieldDamage"]);
    if (any(f => (f.id < 8 || f.id >= 16) && f.rules.some(r => r.action === 3 || r.action === 4)))
        events.push([0x77, "FieldResidual"]);
    if (any(f => f.id >= 9 && f.id <= 12 && f.rules.some(r => r.action === 3 || r.action === 4)))
        events.push([0x7f, "FieldWeatherResidual"]);
    if (any(f => f.id >= 16 && (f.duration > 0 || version >= 2)))
        events.push([0x78, "FieldTurn"]);
    const accuracy = any(f => f.rules.some(r => r.action === 5));
    const usesStat = (...stats: number[]) => any(f => f.rules.some(r => r.action === 6 && stats.includes(r.stat!)));
    if (accuracy) events.push([0x32, "FieldAccuracy"]);
    if (usesStat(0, 2)) events.push([0x3b, "FieldAttack"]);
    if (usesStat(1, 3)) events.push([0x3c, "FieldDefense"]);
    if (usesStat(4)) events.push([0x13, "FieldSpeed"]);
    word(book + 4, events.length);
    const table = (rpm.code.length + rpm.bssSize + 3) & ~3;
    const code = new Uint8Array(table + Math.max(4, 8 * events.length));
    code.set(rpm.code);
    rpm.code = code;
    rpm.bssSize = 0;
    const tableIndex = rpm.symbols.push({ name: null, type: "SECTION", address: table, size: 8 * events.length, attributes: 0 }) - 1;
    rpm.relocations.push({ target: { module: "base", address: symbol("FieldEvents").address, type: "OFFSET" }, sourceSymbolIndex: tableIndex });
    events.forEach(([event, name], i) => {
        writeU32(code, table + 8 * i, event);
        rpm.relocations.push({ target: { module: "base", address: table + 8 * i + 4, type: "OFFSET" }, sourceSymbolIndex: rpm.symbols.indexOf(symbol(name)) });
    });
    const hook = (site: number, name: string) => {
        for (const [owner, bytes] of c.files) {
            if (owner === path || bytes.length <= 4 || !owner.endsWith(".dll"))
                continue;
            const other = parseRpm(bytes, { allowedMagics: ["DLXF"] });
            for (const { target, sourceSymbolIndex } of other.relocations) {
                const size = target.type === "FULL_COPY" ? other.symbols[sourceSymbolIndex].size : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 8 : 4;
                if (target.module === c.overlayModule && target.address < site + 4 && target.address + size > site)
                    throw Error("Field recipe hook already used by " + owner);
            }
        }
        rpm.relocations.push({ target: { module: c.overlayModule, address: site, type: "THUMB_BRANCH_LINK" }, sourceSymbolIndex: rpm.symbols.indexOf(symbol(name)) });
    };
    const service = (name: string) => c.resolver.resolve(name).address;
    const init = moveHistoryInitCall(c.overlay, c.base, service("BattleEvent_Init")) + 16;
    const target = (site: number) => battleBranchTarget(c.overlay, site - c.base, c.base);
    const verify = (address: number, hex: string) => {
        if (!equalBytes(c.overlay.slice(address - c.base, address - c.base + hex.length / 2), Uint8Array.from(hex.match(/../g)!, s => parseInt(s, 16))))
            throw Error("Unrecognized field recipe battle hook.");
    };
    verify(target(init), "7847c04600c09fe51cff2fe1" + (c.overlayModule === "93" ? "f1cf8906" : "79d18906"));
    hook(init, "FieldInit");
    writeU32(code, api, target(init) | 1);
    const services = ["BattleEvent_AddItem", "BattleEventVar_GetValue", "BattleEventVar_MulValue", "GetBattleMon", "GetBattleMonStat", "GetPokeType", "PokeTypePair_IsMatch", "IsFieldEffectActive", "BtlServerFlow_IsSimulating", "BtlServerFlow_CheckMatchup", "BattleHandler_PushWork", "BattleHandler_PopWork", "BattleHandler_StrSetup", "sub_21ABB90", "BtlServerCmdQueue_Put"];
    services.forEach((name, i) => writeU32(code, api + 4 * (i + 1), service(name) | 1));
    if (any(f => f.id >= 9 && f.id <= 12 && f.rules.some(r => r.action <= 2))) {
        const site = service("ServerEvent_CalcDamage") + 0xe4;
        verify(target(site), "012802d002280ad013e0092902d1062080027047");
        writeU32(code, api + 16 * 4, target(site) | 1);
        hook(site, "FieldWeatherRatio");
    }
    if (accuracy) {
        // This verified caller loads flow->moveParamOriginal. The current and
        // original pointers are adjacent on all supported revisions.
        const site = service("MoveParamSite0");
        const literal = ((site + 6 + 4) & ~3) + 0x9d * 4;
        if (readU32(c.overlay, literal - c.base) !== 0x1ab4)
            throw Error("Unrecognized current move parameter layout.");
        writeU32(code, api + 22 * 4, 0x1ab0);
        writeU32(code, api + 17 * 4, service("BattleEventVar_RewriteValue") | 1);
    }
    if (any(f => f.id >= 9 && f.id <= 12 && f.rules.some(r => r.action >= 5)))
        writeU32(code, api + 18 * 4, service("ServerEvent_GetWeather") | 1);
    if (usesStat(0, 2)) writeU32(code, api + 19 * 4, service("PML_MoveGetCategory") | 1);
    if (usesStat(0, 1, 2, 3, 4)) {
        writeU32(code, api + 20 * 4, service("PokeTypePair_GetType1") | 1);
        writeU32(code, api + 21 * 4, service("PokeTypePair_GetType2") | 1);
    }
    rpm.metadata = { PMCGameID: project.session.baseVersion, PMCVersion: "1.0.0", PMCModulePriority: 4, FieldRecipeVersion: version, FieldRecipes: JSON.stringify(fields), FieldMessages: JSON.stringify(messages) };
    return writeRpm(rpm, { ident: "DLXF" });
}
function battleMessages(project: ProjectState, fields: FieldRecipe[]): Messages {
    const bank = project.session.baseRom === "BW" ? 14 : 18;
    const ids: Messages = {};
    function message(value: string) {
        if (!value)
            return 0;
        let rows = getTextBank(project, "message_texts", bank);
        const match = rows.find(([key, text]) => parseTextEntryId(key).block === 0 && text === value);
        if (match)
            return parseTextEntryId(match[0]).entry;
        const next = Math.max(...rows.map(([key]) => parseTextEntryId(key).entry)) + 1;
        if (next >= 65535)
            throw Error("Battle message bank is full.");
        addTextEntries(project, "message_texts", bank, 1);
        rows = getTextBank(project, "message_texts", bank);
        for (const row of rows)
            if (parseTextEntryId(row[0]).entry === next)
                row[1] = value;
        commitTextBank(project, "message_texts", bank);
        return next;
    }
    for (const f of fields)
        ids[f.id] = [message(f.start), message(f.end)];
    return ids;
}
export async function applyFieldRecipes(project: ProjectState, fields: FieldRecipe[], expected: FieldRecipe[]) {
    const stage = fields.length ? installCodeInjectionPatch : uninstallCodeInjectionPatch;
    await stage(project, staged => stageFieldRecipes(staged, fields, expected));
}
function loadFieldRecipeSources(project: ProjectState, rom: NintendoDSRom): void {
    loadCodeInjectionNarcs(project, rom, ["moves", "message_texts"]);
    const overlay = project.session.baseRom === "BW" ? 93 : 167;
    project.overlays[overlay] = getOverlayWorkingBytes(project, rom, overlay);
}
function stageFieldRecipes(staged: ProjectState, fields: FieldRecipe[], expected: FieldRecipe[]) {
    const rom = new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" });
    loadFieldRecipeSources(staged, rom);
    validate(staged, fields);
    const old = readCodeInjectionFile(staged, rom, path);
    const current = readFieldRecipes(staged);
    if (JSON.stringify(current) !== JSON.stringify(expected))
        throw Error("Field recipes changed. Reopen the editor.");
    const removed = current.filter(f => f.id >= 16 && !fields.some(next => next.id === f.id));
    if (removed.length) {
        const trainerReferences = trainerCustomFieldReferences(staged);
        for (const field of removed) {
            const trainer = trainerReferences.get(field.id);
            if (trainer !== undefined)
                throw Error(`Remove ${field.name} from trainer #${trainer}'s opening field conditions first.`);
        }
        for (const owner of ["AbilityEffects", "MoveEffects"]) {
            const bytes = readCodeInjectionFile(staged, rom, `patches/${owner}.dll`);
            if (!bytes || bytes.length <= 4)
                continue;
            const metadata = parseRpm(bytes, { allowedMagics: ["DLXF"] }).metadata;
            const references: number[] = JSON.parse(String(metadata.PokewebCustomFieldIds ?? "[]"));
            const used = removed.find(f => references.includes(f.id));
            if (used)
                throw Error(`Remove references to ${used.name} in the ${owner === "AbilityEffects" ? "ability" : "move"} editor first.`);
        }
    }
    if (old?.length) verifyFieldRuntime(staged, old, current);
    if (fields.length)
        stageCodeInjectionDll(staged, "FieldRecipes.dll", build(staged, fields, battleMessages(staged, fields)));
    else if (old?.length)
        removeOwnedCodeInjectionFiles(staged, [path], rom);
    recordGenericChange(staged, "code_injection", "Updated battle field recipes.", "Field conditions", { key: "field-recipes" });
}

function verifyFieldRuntime(project: ProjectState, bytes: Uint8Array, fields: FieldRecipe[]) {
    const {metadata} = parseRpm(bytes, {allowedMagics:["DLXF"]});
    const version = Number(metadata.FieldRecipeVersion);
    const expected = build(project, fields, JSON.parse(String(metadata.FieldMessages)), version);
    if (!equalBytes(expected, bytes)) throw Error("The installed field runtime could not be verified.");
    return version;
}

/** Prepare the shared battle-local activation callback for a trainer opening field. */
export function prepareTrainerCustomField(project: ProjectState, id: number): void {
    const rom = new NintendoDSRom(project.originalRomBytes!, { fileData: "view" });
    loadFieldRecipeSources(project, rom);
    const fields = readFieldRecipes(project);
    if (!isCustomField(id) || !fields.some(field => field.id === id))
        throw Error("Choose a custom field already saved in this ROM.");
    const source = readCodeInjectionFile(project, rom, path);
    if (!source) throw Error("The custom field runtime is missing.");
    if (parseRpm(source, { allowedMagics: ["DLXF"] }).metadata.FieldRecipeVersion === 1)
        stageFieldRecipes(project, fields, fields);
    else
        verifyFieldRuntime(project, source, fields);
}

// Called inside the recipe editor's install transaction. Explicit setters
// replace legacy assignments on the same move or ability.
export function prepareCustomFieldSetters(project: ProjectState, key: "moves" | "abilities", setters: {id:number; fields:number[]}[]) {
    const assigned = setters.filter(s => s.fields.length);
    if (!assigned.length) return;
    const rom = new NintendoDSRom(project.originalRomBytes!, {fileData:"view"});
    const custom = assigned.flatMap(setter => setter.fields.filter(isCustomField));
    const source = readCodeInjectionFile(project, rom, path);
    if (!source?.length) {
        if (custom.length) throw Error("Choose a custom field already saved in this ROM.");
        return;
    }
    loadCodeInjectionNarcs(project, rom, ["moves", "message_texts"]);
    const current = readFieldRecipes(project);
    const available = new Set(current.filter(f=>f.id>=16).map(f=>f.id));
    for (const id of custom)
        if (!available.has(id)) throw Error("Choose a custom field already saved in this ROM.");
    const owners = new Set(assigned.map(s=>s.id));
    const next = current.map(f => ({...f,[key]:f[key].filter(id=>!owners.has(id))}));
    const hasLegacyAssignments = current.some(f => f[key].some(id => owners.has(id)));
    if (hasLegacyAssignments || custom.length && parseRpm(source, {allowedMagics:["DLXF"]}).metadata.FieldRecipeVersion !== 2) {
        stageFieldRecipes(project, next, current);
    } else if (custom.length) {
        verifyFieldRuntime(project, source, current);
    }
}
