import bindings from "../assets/data/abilityBindings.json";
import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { battleBranchTarget, BATTLE_RUNTIME_SIGNATURES, type BattleRuntimeSignature } from "./battleRuntimeBindings";
import type { AbilityRuleEffect, AbilityRuleSet } from "./abilityRules";
import type { RpmModule } from "./rpm";
import {
    abilityArgumentAdapter, abilityHpPercentAdapter, abilityHpAtLeastAdapter, abilityResultMapAdapter,
    applyAbilityImmediate, applyForecastFormLookup, forecastFormParameters, type NativeAbilityParameter,
} from "./abilityNativeParameters";
export type NativeAbilityProfile = {
    priority?: number;
    factoryCalls?: Array<{offset:number;target:string}>;
    parameters?: NativeAbilityParameter[];
    eventGates?: Array<{handler:string;anyOf:Array<{key:string;original:number;equals:number}>}>;
    id: number;
    factorySize: number;
    tableRefOffset: number;
    factoryHex: string;
    factoryMask: string;
    events: Array<{
        event: number;
        handler: string;
    }>;
    weather?: Array<{
        handler: string;
        offset: number;
        original: number;
    }>;
    multipliers?: Array<{
        handler: string;
        mov: number;
        shift: number;
        original: number;
    }>;
    chances?: Array<{
        handler: string;
        offset: number;
        original: number;
    }>;
    stats?: Array<{
        handler: string;
        offset: number;
        original: number;
    }>;
};
const FORECAST_ID = 59;
const FLOWER_GIFT_ID = 122;
const FLOWER_GIFT_BOOSTS = [
    { key: "firstBoostedStat", label: "First boosted stat", original: 1 },
    { key: "secondBoostedStat", label: "Second boosted stat", original: 4 },
] as const;
const FLOWER_GIFT_STAT_LABELS = { 1: "Attack", 2: "Defense", 3: "Sp. Atk", 4: "Sp. Def", 5: "Speed" };
const flowerGiftParameters: NativeAbilityParameter[] = FLOWER_GIFT_BOOSTS.map(field => ({
    ...field, kind: "stat", min: 1, max: 5, step: 1, labels: FLOWER_GIFT_STAT_LABELS, sites: [],
}));

export const NATIVE_ABILITY_PROFILES = (bindings.profiles as NativeAbilityProfile[]).map(profile => {
    if (profile.id === FORECAST_ID) return { ...profile, parameters: forecastFormParameters };
    if (profile.id === FLOWER_GIFT_ID) return { ...profile, parameters: flowerGiftParameters };
    return profile;
});
export function nativeAbilityProfile(kind: string): NativeAbilityProfile | undefined { return kind.startsWith("nativeAbility:") ? NATIVE_ABILITY_PROFILES.find(p => p.id === Number(kind.slice(14))) : undefined; }

/** An empty mask keeps the native stat callbacks in use. */
export function flowerGiftStatMask(effect: AbilityRuleEffect): number {
    if (effect.kind !== "nativeAbility:122") return 0;
    const [first, second] = FLOWER_GIFT_BOOSTS.map(field => effect.parameters?.[field.key] ?? field.original);
    if (first === second) throw Error("Choose two different stats for Flower Gift.");
    const mask = (1 << first) | (1 << second);
    return mask === ((1 << 1) | (1 << 4)) ? 0 : mask;
}

/** This ability's stock callbacks with their stock settings. */
export function isVanillaAbilityRule(id: number, rule: AbilityRuleSet): boolean {
    const [effect] = rule.effects;
    if (rule.effects.length !== 1 || effect.kind !== `nativeAbility:${id}` || effect.bypassable === false)
        return false;
    const always = (condition?: AbilityRuleSet["conditions"]) =>
        !condition || condition.kind === "group" && !condition.scope && !condition.children.length;
    if (!always(rule.conditions) || !always(effect.conditions)) return false;

    const profile = nativeAbilityProfile(effect.kind);
    if (!profile) return false;
    const usesOriginal = (value: number | undefined, sites?: ReadonlyArray<{original: number}>) =>
        value === undefined || Boolean(sites?.length && sites.every(site => site.original === value));
    // All four supported games share these parameter defaults. Their bindings
    // store separate offsets for the callbacks.
    return usesOriginal(effect.value === -1 ? undefined : effect.value, profile.multipliers)
        && usesOriginal(effect.weather, profile.weather)
        && usesOriginal(effect.chance, profile.chances)
        && usesOriginal(effect.stat, profile.stats)
        && Object.entries(effect.parameters ?? {}).every(([key, value]) =>
            profile.parameters?.some(parameter => parameter.key === key && parameter.original === value));
}

export function nativeAbilityEvents(profile: NativeAbilityProfile, effect: AbilityRuleEffect) {
    const changedFlowerGift = flowerGiftStatMask(effect);
    return profile.events.filter(e =>
        !(changedFlowerGift && (e.handler === "HandlerFlowerGiftPower" || e.handler === "HandlerFlowerGiftSpecialDefense"))
        && (profile.eventGates ?? []).filter(g => g.handler === e.handler).every(g => g.anyOf.some(c => (effect.parameters?.[c.key] ?? c.original) === c.equals)));
}
export function linkNativeAbilities(
    rpm: RpmModule,
    rules: ReadonlyMap<number, AbilityRuleSet>,
    dataOffset: number,
    resolve: (name: string) => { address: number; code: Uint8Array },
    check: (name: string, address: number, size: number, copied?: boolean) => void,
    profiles: NativeAbilityProfile[] = NATIVE_ABILITY_PROFILES,
    signatures: Record<string, BattleRuntimeSignature> = BATTLE_RUNTIME_SIGNATURES,
    { deduplicate = false, shareNativeHandlers = false }: { deduplicate?: boolean; shareNativeHandlers?: boolean } = {},
): void {
    const append = (bytes: Uint8Array, type: "FUNCTION_THM" | "SECTION") => { const at = (rpm.code.length + 3) & ~3, next = new Uint8Array(at + bytes.length); next.set(rpm.code); next.set(bytes, at); rpm.code = next; rpm.symbols.push({ name: null, address: at, size: bytes.length, type, attributes: 0 }); return rpm.symbols.length - 1; };
    const handlers = new Map<string, number>();
    function nativeFunction(address: number, thumb: boolean): number {
        const type = thumb ? "FUNCTION_THM" : "FUNCTION_ARM";
        return rpm.symbols.push({ name: null, address, size: 0, type, attributes: 4 }) - 1;
    }
    function editedSites(effect: AbilityRuleEffect, profile: NativeAbilityProfile) {
        const overrides = effect.parameters;
        if (!overrides) return [];
        const parameters = profile.id === FORECAST_ID ? forecastFormParameters : profile.parameters ?? [];
        const usesResultMap = parameters.some(parameter =>
            overrides[parameter.key] !== undefined && parameter.sites.some(site => site.mode === "resultMap"));
        return parameters.flatMap(parameter => {
            const override = overrides[parameter.key];
            return parameter.sites
                .filter(site => override !== undefined || usesResultMap && site.mode === "resultMap")
                .map(site => ({ site, value: override ?? parameter.original }));
        });
    }
    function needsCopy(name: string, effect: AbilityRuleEffect, profile: NativeAbilityProfile, seen = new Set<string>()): boolean {
        if (seen.has(name)) return false;
        seen.add(name);
        return editedSites(effect, profile).some(e => e.site.handler === name) || [...(signatures[name]?.calls ?? []), ...(signatures[name]?.tails ?? [])].some(c => needsCopy(c.target, effect, profile, seen));
    }
    function linkHandler(name: string, effect: AbilityRuleEffect, profile: NativeAbilityProfile): number {
        const key = JSON.stringify([name, effect.value, effect.weather ?? -1, effect.chance ?? -1, effect.stat ?? -1, effect.parameters ?? {}]);
        const existing = handlers.get(key);
        if (existing !== undefined) return existing;
        const source = resolve(name);
        check(name, source.address, source.code.length, true);
        const code = source.code.slice(), s = signatures[name];
        const edits = editedSites(effect, profile).filter(e => e.site.handler === name);
        // A relative branch outside the copied function needs a dedicated adapter.
        let end = code.length;
        for (let at = 0; at + 2 <= code.length; at += 2) {
            const ins = readU16(code, at);
            if ((ins & 0xf800) === 0x4800) {
                const literal = ((source.address + at + 4) & ~3) + (ins & 255) * 4 - source.address;
                if (literal > at && literal < end)
                    end = literal;
            }
        }
        for (let at = 0; at + 2 <= end; at += 2) {
            const ins = readU16(code, at);
            if ((ins & 0xf800) !== 0xe000)
                continue;
            let d = (ins & 0x7ff) << 1;
            if (d & 0x800)
                d -= 0x1000;
            if (at + 4 + d < 0 || at + 4 + d >= code.length)
                throw new Error(`Native handler needs a branch adapter: ${name}`);
        }
        for (let at = 0; at + 4 <= end; at += 2) {
            const hi = readU16(code, at), lo = readU16(code, at + 2);
            if ((hi & 0xf800) === 0xf000 && [0xf800, 0xe800].includes(lo & 0xf800) && !s.calls.some(call => call.offset === at))
                throw new Error(`Native handler needs a call adapter: ${name}`);
        }
        for (const control of profile.weather ?? [])
            if (control.handler === name && effect.weather !== undefined)
                code[control.offset] = effect.weather;
        for (const control of profile.chances ?? [])
            if (control.handler === name && effect.chance !== undefined)
                code[control.offset] = effect.chance;
        for (const control of profile.multipliers ?? [])
            if (control.handler === name && effect.value !== -1) {
                const ratio = Math.round(effect.value * 4096);
                let shift = 0;
                while (ratio / 2 ** shift > 255 || !Number.isInteger(ratio / 2 ** shift)) {
                    if (++shift > 15)
                        throw new Error("Native multiplier cannot be encoded.");
                }
                code[control.mov] = ratio / 2 ** shift;
                writeU16(code, control.shift, (readU16(code, control.shift) & ~0x7c0) | shift << 6);
            }
        for (const {site, value} of edits) if (["immediate", "smallImmediate", "shiftMultiplier"].includes(site.mode)) applyAbilityImmediate(code, site, value);
        const forecastEdits = edits.filter(({ site }) => site.mode === "forecastForm");
        if (forecastEdits.length) applyForecastFormLookup(code, forecastEdits);
        // The dispatcher supplies the conditions and per-owner work. A stock callback
        // can run in its battle overlay for the entire lifetime of the event table.
        const direct = shareNativeHandlers && effect.value === -1 && effect.weather === undefined
            && effect.chance === undefined && effect.stat === undefined && !effect.parameters;
        const symbol = direct ? nativeFunction(source.address, s.thumb !== false) : append(code, "FUNCTION_THM");
        handlers.set(key, symbol);
        for (const control of profile.stats ?? []) {
            if (control.handler !== name || effect.stat === undefined || effect.stat === control.original)
                continue;
            // Intimidate's r2=1 also supplies the drop and its native flag. Replace
            // only the stat store and the following -1 calculation with a helper.
            if (control.original !== 1 || readU16(code, control.offset - 2) !== 0x2201
                || readU16(code, control.offset) !== 0x604a || readU16(code, control.offset + 2) !== 0x1e90)
                throw new Error("Unrecognized native ability stat assignment.");
            const helper = new Uint8Array(8);
            [0x2000 | effect.stat, 0x6048, 0x1e90, 0x4770].forEach((ins, i) => writeU16(helper, i * 2, ins));
            const helperSymbol = append(helper, "FUNCTION_THM");
            writeU16(rpm.code, rpm.symbols[symbol].address + control.offset, 0xf000);
            writeU16(rpm.code, rpm.symbols[symbol].address + control.offset + 2, 0xf800);
            rpm.relocations.push({ target: { module: "base", address: rpm.symbols[symbol].address + control.offset, type: "THUMB_BRANCH_LINK" }, sourceSymbolIndex: helperSymbol });
        }
        for (const call of [...s.calls.map(c => ({...c, tail:false})), ...(s.tails ?? []).map(c => ({...c, tail:true}))]) {
            const callEdits = edits.filter(e => e.site.offset === call.offset && ["argument", "store", "hpPercent", "hpAtLeast", "resultMap"].includes(e.site.mode));
            const ownDependency = needsCopy(call.target, effect, profile);
            if (call.tail && !callEdits.length && !ownDependency) continue; // Preserve earlier canonical exports exactly.
            const target = call.tail ? readU32(source.code, call.offset) & ~1 : battleBranchTarget(source.code, call.offset, source.address), dependency = resolve(call.target);
            if (target !== dependency.address)
                throw new Error(`Changed native ability call: ${call.target}`);
            check(call.target, target, dependency.code.length, ownDependency);
            // Direct calls still undergo the same dependency and hook checks.
            if (direct) continue;
            let dependencySymbol = ownDependency
                ? linkHandler(call.target, effect, profile)
                : nativeFunction(target, signatures[call.target].thumb !== false);
            const percentage = callEdits.find(e => e.site.mode === "hpPercent");
            if (percentage) dependencySymbol = append(abilityHpPercentAdapter(percentage.value, percentage.site.minimum ?? 0), "FUNCTION_THM");
            else if(callEdits.some(e=>e.site.mode==="hpAtLeast"))dependencySymbol=append(abilityHpAtLeastAdapter(callEdits[0].value),"FUNCTION_THM");
            else if(callEdits.some(e=>e.site.mode==="resultMap"))dependencySymbol=append(abilityResultMapAdapter(rpm,callEdits,dependencySymbol),"FUNCTION_THM");
            else if (callEdits.length) dependencySymbol = append(abilityArgumentAdapter(rpm, callEdits, dependencySymbol), "FUNCTION_THM");
            rpm.relocations.push({ target: { module: "base", address: rpm.symbols[symbol].address + call.offset, type: call.tail ? "OFFSET" : "THUMB_BRANCH_LINK" }, sourceSymbolIndex: dependencySymbol });
        }
        return symbol;
    }
    const patchedRecords = new Set<number>(), eventTables = new Map<string, number>();
    for (const [id, rule] of [...rules].sort(([a], [b]) => a - b)) {
        const at = dataOffset + (rpm.code[dataOffset + id * 2] | rpm.code[dataOffset + id * 2 + 1] << 8), start = at + 4 + rpm.code[at + 1] * 4;
        if(deduplicate && patchedRecords.has(at))continue;
        patchedRecords.add(at);
        rule.effects.forEach((effect, index) => {
            const profile = effect.kind.startsWith("nativeAbility:") ? profiles.find(p => p.id === Number(effect.kind.slice(14))) : undefined;
            if (!profile)
                return;
            const events = nativeAbilityEvents(profile, effect);
            // Flower Gift's selectors only change the stat callbacks. The
            // retained native callbacks can be shared directly.
            const nativeEffect = flowerGiftStatMask(effect) ? { ...effect, parameters: undefined } : effect;
            const callbacks = events.map(e => linkHandler(e.handler, nativeEffect, profile)), table = new Uint8Array(events.length * 8);
            events.forEach((e, i) => writeU32(table, i * 8, e.event));
            const key=JSON.stringify(events.map((e,i)=>[e.event,callbacks[i]]));
            let symbol = deduplicate ? eventTables.get(key) : undefined;
            if(symbol===undefined){symbol=append(table,"SECTION");eventTables.set(key,symbol);events.forEach((_, i) => rpm.relocations.push({ target: { module: "base", address: rpm.symbols[symbol!].address + i * 8 + 4, type: "OFFSET" }, sourceSymbolIndex: callbacks[i] }));}
            rpm.relocations.push({ target: { module: "base", address: start + index * 16 + 8, type: "OFFSET" }, sourceSymbolIndex: symbol });
            rpm.code[start + index * 16 + 14] = events.length;
        });
    }
}
