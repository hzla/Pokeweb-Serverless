import scoped from "../assets/data/abilityScopedBindings.json";
import recipe from "../assets/data/abilityRecipeBindings.json";
import native from "../assets/data/itemNativeBindings.json";
import item from "../assets/data/itemRuleBindings.json";
import ability from "../assets/data/abilityBindings.json";
import client from "../assets/data/abilityClientBindings.json";
import { readU16, readU32 } from "../nds/binary";
export type BattleRuntimeSignature = {
    thumb?: boolean;
    variants?:Array<{hex:string;mask:string}>;
    hex: string;
    mask: string;
    module: string;
    calls: Array<{
        offset: number;
        target: string;
    }>;
    tails?: Array<{offset: number; target: string}>;
};
// The BW2 getter is reached from IsStatChangeValid and matches the checked BW1 body.
const STAT_STAGE_GETTER = "18b4002414700c221a70072925d849187944c988090409148f443e000e0014001a00200026002e003600fc3018bc7047fd3018bc7047fe3018bc7047ff3018bc7047f432801818bc7047f532801818bc7047f632801818bc7047002018bc7047";
export const BATTLE_RUNTIME_SIGNATURES: Record<string, BattleRuntimeSignature> = {
    BattleMon_GetStatStagePtr: { hex: STAT_STAGE_GETTER, mask: "ff".repeat(STAT_STAGE_GETTER.length / 2), module: "167", calls: [] },
    ...native.functions, ...item.functions, ...ability.functions, ...recipe.functions, ...client.functions, ...scoped.functions,
};
const hex = (s: string) => Uint8Array.from(s.match(/../gu) ?? [], v => Number.parseInt(v, 16));

function battleServicePatterns(name: string, signature: BattleRuntimeSignature) {
    const patterns = [signature, ...(signature.variants ?? [])];
    if (name === "ServerEvent_CalcDamage" || name === "BW1_BTL_SERVER_FLOW_CalcMoveDamage") {
        // The common 1.5x crit edit replaces three Thumb instructions. The
        // weather call and the rest of the damage routine still need to match.
        const offset = 0xfa * 2;
        const end = offset + 12;
        for (const pattern of [...patterns]) {
            if (pattern.hex.slice(offset, end) === "002e00d07f00" &&
                pattern.mask.slice(offset, end) === "ffffffffffff") {
                patterns.push({
                    hex: pattern.hex.slice(0, offset) + "78087043c719" + pattern.hex.slice(end),
                    mask: pattern.mask,
                });
            }
        }
    }
    return patterns.map(pattern => ({bytes: hex(pattern.hex), mask: hex(pattern.mask)}));
}

export function optionalBattleBranchTarget(code: Uint8Array, at: number, base: number): number | undefined {
    const hi = readU16(code, at), lo = readU16(code, at + 2);
    if ((hi & 0xf800) !== 0xf000 || ![0xf800, 0xe800].includes(lo & 0xf800)) return undefined;
    let delta = (hi & 0x7ff) << 12 | (lo & 0x7ff) << 1;
    if (delta & 0x400000)
        delta -= 0x800000;
    const target = base + at + 4 + delta;
    return (lo & 0xf800) === 0xe800 ? target & ~3 : target;
}

export function battleBranchTarget(code: Uint8Array, at: number, base: number): number {
    const target = optionalBattleBranchTarget(code, at, base);
    if (target === undefined) throw new Error("Unrecognized battle service call.");
    return target;
}
/** Resolve moved code through signatures and calls from verified callers. */
export function battleRuntimeResolver(overlay: Uint8Array, overlayBase: number, arm9: Uint8Array, armBase: number, signatures: Record<string, BattleRuntimeSignature> = BATTLE_RUNTIME_SIGNATURES) {
    const patterns = new Map(Object.entries(signatures).map(([name, signature]) => [name, battleServicePatterns(name, signature)]));
    const found = new Map<string, number>(), scanned = new Map<string, number[]>();
    const source = (name: string) => signatures[name]?.module === "ARM9" ? { bytes: arm9, base: armBase } : { bytes: overlay, base: overlayBase };
    function matches(name: string, address: number): boolean {
        const p = patterns.get(name);
        if (!p)
            return false;
        const { bytes, base } = source(name), at = address - base;
        return at >= 0 &&
            p.some(p => at + p.bytes.length <= bytes.length && p.bytes.every((v, i) => (bytes[at + i] & p.mask[i]) === (v & p.mask[i]))) &&
            signatures[name].calls.every(call => optionalBattleBranchTarget(bytes, at + call.offset, base) !== undefined);
    }
    function candidates(name: string): number[] {
        if (scanned.has(name))
            return scanned.get(name)!;
        const p = patterns.get(name);
        if (!p)
            throw new Error(`Missing battle service signature: ${name}`);
        const { bytes, base } = source(name), result: number[] = [];
        for (let at = 0; at + p[0].bytes.length <= bytes.length; at += 2)
            if (matches(name, base + at))
                result.push(base + at);
        scanned.set(name, result);
        return result;
    }
    function seed(name: string, address: number, depth = 0): void {
        if (!matches(name, address))
            throw new Error(`Unrecognized battle service: ${name}`);
        if (found.has(name) || depth > 8)
            return;
        found.set(name, address);
        const { bytes, base } = source(name);
        for (const call of signatures[name].calls)
            if (patterns.has(call.target)) {
                const target = battleBranchTarget(bytes, address - base + call.offset, base);
                if (matches(call.target, target))
                    seed(call.target, target, depth + 1);
            }
        for (const tail of signatures[name].tails ?? []) {
            const target = readU32(bytes, address - base + tail.offset) & ~1;
            if (matches(tail.target, target)) seed(tail.target, target, depth + 1);
        }
    }
    function resolve(name: string): {
        address: number;
        code: Uint8Array;
    } {
        if (!found.has(name)) {
            const all = candidates(name);
            if (all.length === 1)
                seed(name, all[0]);
            else {
                for (const [caller, s] of Object.entries(signatures))
                    if (s.calls.some(call => call.target === name)) {
                        const options = candidates(caller);
                        if (options.length === 1)
                            seed(caller, options[0]);
                        if (found.has(name))
                            break;
                    }
            }
        }
        const address = found.get(name);
        if (address === undefined)
            throw new Error(`Battle service is missing or ambiguous: ${name}`);
        const { bytes, base } = source(name);
        return { address, code: bytes.slice(address - base, address - base + patterns.get(name)![0].bytes.length) };
    }
    return { resolve, matches, seed };
}
