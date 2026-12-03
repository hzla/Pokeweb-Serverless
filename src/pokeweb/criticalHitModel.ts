import blackBindings from "../assets/data/abilityBindingsB1.json";
import whiteBindings from "../assets/data/abilityBindingsW1.json";
import damageBindings from "../assets/data/moveRecipeBindings.json";
import { equalBytes, readU32, writeU16, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { battleBranchTarget, battleRuntimeResolver, BATTLE_RUNTIME_SIGNATURES } from "./battleRuntimeBindings";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { getRomFileBytes } from "./fileSystemModel";
import { listCodeInjectionDlls, readCodeInjectionFile, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm, writeRpm, type RpmModule } from "./rpm";

export type CriticalHitSettings = { multiplier: number; denominators: readonly number[] };

const STOCK_RATES = [16, 8, 4, 3, 2];
const MODERN_RATES = [24, 8, 2, 1, 1];
const PATH = "patches/CriticalHits.dll";
const gameCodes = { B: "IRBO", W: "IRAO", B2: "IREO", W2: "IRDO" } as const;
const stockDamage = Uint8Array.of(0x00, 0x2e, 0x00, 0xd0, 0x7f, 0x00);
const modernDamage = Uint8Array.of(0x78, 0x08, 0x70, 0x43, 0xc7, 0x19);

type Layout = { game: keyof typeof gameCodes; overlay: string; damageSite: number; rateTable: number };
type Status =
    | { state: "unsupported" | "incompatible"; message: string }
    | { state: "ready" | "installed"; settings: CriticalHitSettings };

export function validateCriticalHitSettings(settings: CriticalHitSettings): CriticalHitSettings {
    const hundredths = Math.round(settings.multiplier * 100);
    if (!Number.isInteger(hundredths) || hundredths < 1 || hundredths > 1000 ||
        Math.abs(settings.multiplier * 100 - hundredths) > 1e-7) {
        throw new Error("Choose a critical damage multiplier from 0.01 to 10.00 with up to two decimal places.");
    }
    if (!Array.isArray(settings.denominators) || settings.denominators.length !== 5 ||
        [...settings.denominators].some(value => !Number.isInteger(value) || value < 1 || value > 255)) {
        throw new Error("Enter a whole-number denominator from 1 to 255 for each critical-hit stage.");
    }
    return { multiplier: hundredths / 100, denominators: [...settings.denominators] };
}

function gameOf(project: ProjectState): keyof typeof gameCodes | undefined {
    const game = project.session.baseVersion;
    if ((game === "B" || game === "W") && project.session.baseRom === "BW") return game;
    if ((game === "B2" || game === "W2") && project.session.baseRom === "BW2") return game;
}

function locateLayout(project: ProjectState, rom: NintendoDSRom, game: Layout["game"]): { layout: Layout; native: CriticalHitSettings } {
    const bw1 = game === "B" || game === "W";
    const overlay = bw1 ? 93 : 167;
    const table = project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable;
    const entry = loadOverlayTable(table, (_id, file) => getRomFileBytes(project, rom, file), new Set([overlay])).get(overlay);
    if (!entry) throw new Error("The battle overlay is missing.");
    const data = project.overlays[overlay] ?? entry.data;
    const base = entry.ramAddress;
    const signatures = bw1 ? (game === "B" ? blackBindings : whiteBindings).functions
        : { ...BATTLE_RUNTIME_SIGNATURES, ServerEvent_CalcDamage: damageBindings.functions.ServerEvent_CalcDamage };
    const resolver = battleRuntimeResolver(data, base, project.arm9, rom.arm9RamAddress, signatures);
    const damage = resolver.resolve(bw1 ? "BW1_BTL_SERVER_FLOW_CalcMoveDamage" : "ServerEvent_CalcDamage");
    const damageAt = 0xfa;
    const damageCode = damage.code.subarray(damageAt, damageAt + 6);
    const multiplier = equalBytes(damageCode, stockDamage) ? 2 : equalBytes(damageCode, modernDamage) ? 1.5 : undefined;
    if (multiplier === undefined) throw new Error("Unrecognized critical-hit damage instructions.");

    const roll = resolver.resolve("BtlCalc_RollCritical");
    const caller = resolver.resolve("ServerEvent_CheckCritical");
    const random = battleBranchTarget(roll.code, 6, roll.address);
    if (battleBranchTarget(caller.code, 142, caller.address) !== roll.address || !resolver.matches("BattleRandom", random))
        throw new Error("Unrecognized critical-hit roll path.");
    const rateTable = readU32(roll.code, 24);
    const rateOffset = rateTable - base;
    const rates = data.subarray(Math.max(rateOffset, 0), Math.max(rateOffset, 0) + 5);
    if (rateOffset < 0 || !(equalBytes(rates, Uint8Array.from(STOCK_RATES)) || equalBytes(rates, Uint8Array.from(MODERN_RATES))))
        throw new Error("Unrecognized native critical-hit rate table.");
    return { layout: { game, overlay: String(overlay), damageSite: damage.address + damageAt, rateTable },
        native: { multiplier, denominators: [...rates] } };
}

/** The call site passes the critical flag in r6 and damage in r7. */
function damageAdapter(multiplier: number): Uint8Array {
    const code = new Uint8Array(76);
    writeU16(code, 0, 0x4778); // bx pc (enter ARM mode at +4)
    writeU16(code, 2, 0x46c0); // nop
    // Split damage into d/100 and d%100 before scaling so d*multiplier
    // cannot overflow before division. UMULL followed by >>37 divides by 100.
    const instructions = [
        0xe3560000, // cmp r6, #0
        0x012fff1e, // bxeq lr
        0xe92d000e, // push {r1-r3}
        0xe59f302c, // ldr r3, reciprocal
        0xe0810397, // umull r0, r1, r7, r3
        0xe1a002a1, // mov r0, r1, lsr #5
        0xe3a01064, // mov r1, #100
        0xe0010190, // mul r1, r0, r1
        0xe0471001, // sub r1, r7, r1
        0xe59f2018, // ldr r2, percent
        0xe0070290, // mul r7, r0, r2
        0xe0010192, // mul r1, r2, r1
        0xe0820391, // umull r0, r2, r1, r3
        0xe08772a2, // add r7, r7, r2, lsr #5
        0xe8bd000e, // pop {r1-r3}
        0xe12fff1e, // bx lr
        0x51eb851f, // reciprocal of 100
        Math.round(multiplier * 100),
    ];
    instructions.forEach((instruction, index) => writeU32(code, 4 + index * 4, instruction));
    return code;
}

function buildModule({ game, overlay, damageSite, rateTable }: Layout, settings: CriticalHitSettings): Uint8Array {
    const adapter = damageAdapter(settings.multiplier);
    const nop = adapter.length, rates = nop + 4;
    const code = new Uint8Array(rates + settings.denominators.length);
    code.set(adapter);
    writeU16(code, nop, 0x46c0);
    code.set(settings.denominators, rates);
    const module: RpmModule = {
        code, bssSize: 0, baseAddress: 0,
        metadata: { PMCGameID: game, PMCVersion: "1.0.0", PMCModulePriority: 4, PokewebCriticalHits: 1,
            CriticalMultiplier: Math.round(settings.multiplier * 100), CriticalRates: settings.denominators.join(",") },
        symbols: [
            { name: null, address: 0, size: adapter.length, type: "FUNCTION_THM", attributes: 0 },
            { name: null, address: nop, size: 2, type: "SECTION", attributes: 0 },
            { name: null, address: rates, size: settings.denominators.length, type: "SECTION", attributes: 0 },
        ],
        relocations: [
            { target: { module: overlay, address: damageSite, type: "THUMB_BRANCH_LINK" }, sourceSymbolIndex: 0 },
            { target: { module: overlay, address: damageSite + 4, type: "FULL_COPY" }, sourceSymbolIndex: 1 },
            { target: { module: overlay, address: rateTable, type: "FULL_COPY" }, sourceSymbolIndex: 2 },
        ],
    };
    return writeRpm(module, { ident: "DLXF" });
}

function overlap(module: RpmModule, { overlay, damageSite, rateTable }: Layout): boolean {
    return module.relocations.some(({ target, sourceSymbolIndex }) => {
        if (target.module !== overlay) return false;
        const at = target.address & ~1;
        const width = target.type === "FULL_COPY" ? module.symbols[sourceSymbolIndex]?.size || 4
            : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 8 : 4;
        return (at < damageSite + 6 && at + width > damageSite) || (at < rateTable + 5 && at + width > rateTable);
    });
}

function inspect(project: ProjectState, rom: NintendoDSRom, game: Layout["game"]) {
    const { layout, native } = locateLayout(project, rom, game);
    const installed = readCodeInjectionFile(project, rom, PATH);
    let settings = native;
    if (installed) {
        const { metadata } = parseRpm(installed, { allowedMagics: ["DLXF"] });
        const saved = validateCriticalHitSettings({ multiplier: Number(metadata.CriticalMultiplier) / 100,
            denominators: String(metadata.CriticalRates).split(",").map(Number) });
        if (!equalBytes(installed, buildModule(layout, saved))) throw new Error("Unrecognized Critical Hits DLL.");
        settings = saved;
    }
    for (const { path } of listCodeInjectionDlls(project)) {
        if (path.toLowerCase() === PATH.toLowerCase()) continue;
        const bytes = readCodeInjectionFile(project, rom, path);
        if (!bytes) continue;
        // Retired shared editor patches use four-byte markers in their file slots.
        if (bytes.length === 4 && /^PW[A-Z]{2}$/u.test(String.fromCharCode(...bytes))) continue;
        if (overlap(parseRpm(bytes, { allowedMagics: ["DLXF"] }), layout))
            throw new Error(`Critical Hits conflicts with ${path}.`);
    }
    return { layout, installed, settings };
}

export function getCriticalHitPatchStatus(project: ProjectState): Status {
    const game = gameOf(project);
    const source = project.originalRomBytes;
    if (!game || project.romInfo?.idCode !== gameCodes[game] || (source && source[0x1e] !== 0))
        return { state: "unsupported", message: "Requires US Black, White, Black 2, or White 2 revision 0." };
    if (!source) return { state: "incompatible", message: "Reload the ROM to check its critical-hit settings." };
    try {
        const { installed, settings } = inspect(project, new NintendoDSRom(source, { fileData: "view" }), game);
        return { state: installed ? "installed" : "ready", settings };
    } catch (error) {
        return { state: "incompatible", message: error instanceof Error ? error.message : String(error) };
    }
}

export function configureCriticalHits(project: ProjectState, input: CriticalHitSettings): Promise<boolean> {
    const settings = validateCriticalHitSettings(input);
    return installCodeInjectionPatch(project, staged => {
        const rom = new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" });
        const game = gameOf(staged);
        if (!game || rom.idCode !== gameCodes[game] || rom.data[0x1e] !== 0)
            throw new Error("Requires US Black, White, Black 2, or White 2 revision 0.");
        const { layout, installed } = inspect(staged, rom, game);
        const bytes = buildModule(layout, settings);
        if (installed && equalBytes(installed, bytes)) return false;
        stageCodeInjectionDll(staged, "CriticalHits.dll", bytes);
        recordGenericChange(staged, "patches",
            `Set critical damage to ${settings.multiplier}× and stage rates to ${settings.denominators.map(value => `1/${value}`).join(", ")}.`,
            "Critical Hits", { key: "code-injection:critical-hits" });
        return true;
    });
}
