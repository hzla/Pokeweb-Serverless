import { customMoveFlagId } from "./customMoveFlags";
import { encodeAbilityMoveFilter } from "./abilityMoveFilters";
import {RECIPE_ABILITY_EFFECTS,recipeAbilityEffect,recipeAbilityParameter,RECIPE_PARAMETER_BYTES,ABILITY_GROUP_STAGE_KEYS} from "./abilityRecipeEffects";
import { flowerGiftStatMask, NATIVE_ABILITY_PROFILES, nativeAbilityProfile } from "./abilityNativeRuntime";
import abilityNames from "../assets/data/vanilla_abilities.txt?raw";
import { LIBRARY_ABILITY_EFFECTS, libraryAbilityEffect, libraryAbilityParameter } from "./abilityLibraryEffects";
import { ITEM_RULE_TRIGGERS, ITEM_RULE_TARGETS, ITEM_RULE_EFFECTS, validateItemRule, validateRuleConditions, emitRuleCondition, type ItemRuleEffect, type ItemRuleSet } from "./itemRules";
export type AbilityRuleEffect = Omit<ItemRuleEffect, "kind"> & {
    kind: ItemRuleEffect["kind"] | `nativeAbility:${number}`;
    bypassable?: boolean;
    weather?: number;
};
export type AbilityRuleSet = {
    effects: AbilityRuleEffect[];
    conditions: ItemRuleSet["conditions"];
};
const supported = new Set(["attack", "specialAttack", "defense", "specialDefense", "speed", "damage", "healPercent", "healFlat", "healDivisor", "status", "statStage", "recoil", "critical", "accuracy", "incomingAccuracy"]);
export const ABILITY_RULE_EFFECTS = [...ITEM_RULE_EFFECTS.filter(d => supported.has(d.kind)).map(d => ["attack", "specialAttack", "defense", "specialDefense", "speed"].includes(d.kind) ? {...d, step: .001} : d), ...LIBRARY_ABILITY_EFFECTS,...RECIPE_ABILITY_EFFECTS];
export const EMPTY_ABILITY_RULE: AbilityRuleSet = { effects: [{ kind: "attack", value: 1.5 }], conditions: { kind: "group", mode: "all", children: [] } };
export const ABILITY_NATIVE_EFFECTS = NATIVE_ABILITY_PROFILES.map(p => ({ kind: `nativeAbility:${p.id}` as const, label: `Native ability ${p.id}`, value: -1, min: -1, max: 8, step: .125, unit: "×", nativeItem: p.id, parameterLabel: p.multipliers ? "Multiplier" : undefined }));
const checksInvolvedOpponent = (node?: AbilityRuleSet["conditions"]): boolean =>
    node?.kind === "group" ? node.children.some(checksInvolvedOpponent)
        : (node?.kind === "type" || node?.kind === "knowsMove") && node.subject === "opponent";
export function validateAbilityRule(input: AbilityRuleSet): AbilityRuleSet {
    if (!input || !Array.isArray(input.effects) || input.effects.length < 1 || input.effects.length > 16)
        throw new Error("Choose one to sixteen ability effects.");
    if(input.effects.filter(effect=>effect?.kind==="abilityRecipe:zenMode").length>1)throw Error("Choose at most one HP-triggered form change.");
    if(input.effects.filter(effect=>effect?.kind==="abilityRecipe:additionalStrike").length>1)throw Error("Choose at most one additional strike effect.");
    const conditions = validateRuleConditions(input.conditions, true);
    const effects = input.effects.map(effect => {
        if (!effect || effect.bypassable !== undefined && typeof effect.bypassable !== "boolean")
            throw new Error("Invalid ability effect.");
        const predicate = effect.conditions === undefined ? undefined : validateRuleConditions(effect.conditions, true, effect.kind === "ability:power");
        const local = predicate && (predicate.kind !== "group" || predicate.children.length) ? { conditions: predicate } : {};
        // The native Protect/Detect bypass query carries only the attacker.
        if (effect.kind === "abilityRecipe:protectBypass" && (checksInvolvedOpponent(conditions) || checksInvolvedOpponent(predicate)))
            throw Error("Protection bypass can check the holder or any active opponent. Its native check does not identify the opponent involved.");
        const profile = nativeAbilityProfile(effect.kind);
        const library = libraryAbilityEffect(effect.kind)??recipeAbilityEffect(effect.kind);
        if (library) {
            if("fixedBypass"in library&&library.fixedBypass&&effect.bypassable)throw new Error("Field-wide modifiers do not use Mold Breaker bypass.");
            if(!Number.isFinite(effect.value)||effect.value<library.min||effect.value>library.max||Math.abs(effect.value/library.step-Math.round(effect.value/library.step))>1e-7||(library.code===133||"nonzero"in library&&library.nonzero)&&!effect.value||effect.weather!==undefined||effect.trigger!==undefined||effect.chance!==undefined||effect.stat!==undefined||effect.target!==undefined||effect.move!==undefined)throw new Error("Invalid library ability effect.");
            if(library.code===147&&![.25,.5,1,2,4].includes(effect.value))throw new Error("Choose a native type effectiveness multiplier.");
            const parameters:Record<string,number>={};
            if(effect.parameters!==undefined){
                if(!effect.parameters||typeof effect.parameters!=="object"||Array.isArray(effect.parameters))throw new Error("Invalid library ability parameters.");
                for(const[key,value]of Object.entries(effect.parameters).sort(([a],[b])=>a.localeCompare(b))){
                    const p=library.parameters.find(p=>p.key===key);
                    const customField=(library.code===168||library.code===179)&&key==="condition"&&value>=16&&value<80;
                    if(!p||!Number.isFinite(value)||value<p.min||value>p.max||Math.abs(value/p.step-Math.round(value/p.step))>1e-7||p.choices&&!p.choices.includes(value)&&!customField&&!(key==="moveClass"&&customMoveFlagId(value)!==undefined))throw new Error(`Invalid library ability parameter: ${key}`);
                    parameters[key]=value;
                }
            }
            if(parameters.types!==undefined&&(parameters.moveClass??0)!==9)throw Error("Type sets require the move-type filter.");
            if(library.code===167){
                if(!ABILITY_GROUP_STAGE_KEYS.some(key=>parameters[key]))throw Error("Choose at least one stat change.");
                let order=parameters.statOrder??0;const seen=new Set<number>();
                for(let n=0;n<7;n++,order>>>=3){const stat=order&7;if(stat&&seen.has(stat))throw Error("Duplicate stat in grouped order.");if(stat)seen.add(stat);}
            }
            if((library.code===178||library.code===179)&&(parameters.sourceForm??0)===(parameters.targetForm??1))throw Error("Choose different starting and target forms.");
            if(library.code===175&&(parameters.minTurns??2)>(parameters.maxTurns??5))throw Error("Minimum duration must not exceed maximum duration.");
            if(library.code===144&&(parameters.format??0)===1&&(!Number.isInteger(effect.value)||effect.value<1))throw new Error("Choose a positive whole healing divisor.");
            return {...local,kind:effect.kind,value:effect.value,bypassable:effect.bypassable??library.bypassable,...(Object.keys(parameters).length?{parameters}:{})};
        }
        if (profile) {
            if (effect.value !== -1 && (!profile.multipliers || !Number.isFinite(effect.value) || effect.value < .125 || effect.value > 8 || !Number.isInteger(effect.value * 8)))
                throw new Error("Invalid native ability multiplier.");
            if (effect.weather !== undefined && (!profile.weather || !Number.isInteger(effect.weather) || effect.weather < 0 || effect.weather > 4))
                throw new Error("Invalid native weather edit.");
            if (effect.chance !== undefined && (!profile.chances || !Number.isInteger(effect.chance) || effect.chance < 1 || effect.chance > 100))
                throw new Error("Invalid native chance edit.");
            if (effect.stat !== undefined && (!profile.stats || !Number.isInteger(effect.stat) || effect.stat < 1 || effect.stat > 7))
                throw new Error("Invalid native stat edit.");
            const parameters: Record<string, number> = {};
            if (effect.parameters !== undefined) {
                if (!effect.parameters || typeof effect.parameters !== "object" || Array.isArray(effect.parameters)) throw new Error("Invalid native ability parameters.");
                for (const [key, value] of Object.entries(effect.parameters).sort(([a], [b]) => a.localeCompare(b))) {
                    const control = profile.parameters?.find(p => p.key === key);
                    if (!control || !Number.isFinite(value) || value < control.min || value > control.max || Math.abs(value / control.step - Math.round(value / control.step)) > 1e-7 || control.choices && !control.choices.includes(value) || control.nonzero && value === 0) throw new Error(`Invalid native ability parameter: ${key}`);
                    parameters[key] = value;
                }
            }
            flowerGiftStatMask({ ...effect, parameters });
            return { ...local, kind: effect.kind, value: effect.value, bypassable: effect.bypassable ?? true, ...(effect.weather !== undefined ? { weather: effect.weather } : {}), ...(effect.chance !== undefined ? { chance: effect.chance } : {}), ...(effect.stat !== undefined ? { stat: effect.stat } : {}), ...(Object.keys(parameters).length ? {parameters} : {}) };
        }
        if (!supported.has(effect.kind) || effect.weather !== undefined || effect.parameters !== undefined)
            throw new Error("Choose a supported ability effect.");
        const canonical = validateItemRule({ effects: [{...effect, conditions: undefined} as ItemRuleEffect], conditions: EMPTY_ABILITY_RULE.conditions, consumable: false }, ABILITY_RULE_EFFECTS).effects[0];
        return { ...canonical, ...local, bypassable: effect.bypassable ?? ["defense", "specialDefense", "incomingAccuracy"].includes(effect.kind) };
    });
    const seen = new Set<string>();
    for (const e of effects) {
        const key = JSON.stringify(e);
        if (seen.has(key))
            throw new Error("Remove duplicate ability effects.");
        seen.add(key);
    }
    return { conditions, effects };
}

export function referencedAbilityCustomFlags(rule: AbilityRuleSet): Set<number> {
    const ids = new Set<number>();
    function addFilter(filter: number): void {
        const id = customMoveFlagId(filter);
        if (id !== undefined) ids.add(id);
    }
    function visit(node: AbilityRuleSet["conditions"]): void {
        if (node.kind === "group") node.children.forEach(visit);
        else if (node.kind === "moveFlag") addFilter(node.value);
    }
    for (const effect of rule.effects) {
        if (effect.parameters?.moveClass !== undefined) addFilter(effect.parameters.moveClass);
        if (effect.conditions) visit(effect.conditions);
    }
    return ids;
}
/** A 256-entry offset index followed by bounded conditions and fixed effect records. */
export function encodeAbilityRules(entries: ReadonlyMap<number, AbilityRuleSet>, deduplicate = false, {
    effectEvents,
    alignRecords = true,
}: {
    effectEvents?: (effect: AbilityRuleEffect) => readonly number[];
    alignRecords?: boolean;
} = {}): Uint8Array {
    const bytes: number[] = Array(512).fill(0);
    const records = new Map<string, number>();
    const emit = (op: number, arg: number, value: number) => bytes.push(op, arg, value & 255, value >>> 8 & 255);
    for (const [id, input] of [...entries].sort(([a], [b]) => a - b)) {
        if (!Number.isInteger(id) || id < 1 || id > 255)
            throw new Error("Ability IDs must be between 1 and 255.");
        const rule = validateAbilityRule(input), key = JSON.stringify(rule), shared = deduplicate ? records.get(key) : undefined;
        // Local condition event lists can end at any byte. The loader writes
        // native callback pointers as ARM words, so the next record must align.
        if (alignRecords && shared === undefined) {
            const padding = (4 - bytes.length % 4) % 4;
            bytes.push(...Array<number>(padding).fill(0));
        }
        const at = shared ?? bytes.length;
        bytes[id * 2] = at & 255;
        bytes[id * 2 + 1] = at >>> 8;
        if(shared !== undefined) continue;
        records.set(key, at);
        const local = rule.effects.some(e => e.conditions);
        bytes.push(rule.effects.length, 0, Number(local), 1);
        const condition = (op: number, arg: number, value: number) => {
            emit(op, arg, value);
            bytes[at + 1]++;
        };
        emitRuleCondition(rule.conditions, condition);
        for (const e of rule.effects) {
            const recipe=recipeAbilityEffect(e.kind);
            if(recipe){
                const row=Array(16).fill(0),value=Math.round(e.value*recipe.scale);row[0]=recipe.code;row[2]=value&255;row[3]=value>>>8&255;row[7]=Number(e.bypassable);
                if(recipe.code===178||recipe.code===179){
                    const species=recipeAbilityParameter(e,"species");
                    row[1]=species&255;
                    row[4]=species>>>8;
                    row[5]=recipeAbilityParameter(e,"sourceForm");
                    row[6]=recipeAbilityParameter(e,"targetForm");
                    if(recipe.code===179)row[8]=recipeAbilityParameter(e,"condition");
                    bytes.push(...row);continue;
                }
                if(recipe.code===166){const p=(key:string)=>recipeAbilityParameter(e,key),mask=p("conditionMask");row[1]=mask&255;row[4]=mask>>>8;row[5]=p("scope");row[6]=p("protectedType");row[8]=p("cure");row[9]=p("excludeSelf");bytes.push(...row);continue;}
                if(recipe.code===167){
                    const p=(key:string)=>recipeAbilityParameter(e,key);let stages=0;ABILITY_GROUP_STAGE_KEYS.forEach((key,index)=>stages|=(p(key)&15)<<(index*4));
                    row[1]=p("activation")|p("once")<<3|p("adjacent")<<4;
                    for(let n=0;n<4;n++)row[2+n]=stages>>>(n*8)&255;
                    const filter=encodeAbilityMoveFilter(p("moveClass"));row[7]|=filter.tag;
                    row[6]=p("activationChance");row[8]=p("threshold");row[9]=filter.filter;row[10]=p("type");row[11]=p("category")|p("scope")<<2;
                    for(let n=0;n<3;n++)row[12+n]=p("statOrder")>>>(n*8)&255;
                    bytes.push(...row);continue;
                }
                if(recipe.code===170){const mask=recipeAbilityParameter(e,"sources");row[1]=mask&255;row[4]=mask>>>8;bytes.push(...row);continue;}
                recipe.parameters.forEach((p,i)=>{const value=recipeAbilityParameter(e,p.key);if(p.key==="moveClass"){const filter=encodeAbilityMoveFilter(value);row[RECIPE_PARAMETER_BYTES[i]]=filter.filter;row[7]|=filter.tag;}else row[RECIPE_PARAMETER_BYTES[i]]=value;});bytes.push(...row);continue;
            }
            const library=libraryAbilityEffect(e.kind);
            if(library){
                const value=Math.round(e.value*(library.code<=131?4096:1));
                const filter=encodeAbilityMoveFilter(libraryAbilityParameter(e,"moveClass"));
                emit(library.code,filter.filter,value);
                const types=e.parameters?.types??0;
                bytes.push(libraryAbilityParameter(e,"type"),libraryAbilityParameter(e,"category"),library.code===133?libraryAbilityParameter(e,"activationChance"):100,Number(e.bypassable)|filter.tag,library.code===133?libraryAbilityParameter(e,"stat"):0,library.code===133?libraryAbilityParameter(e,"target"):0,types&255,types>>>8&255,types>>>16&255,0,0,0);
                continue;
            }
            const profile = nativeAbilityProfile(e.kind), index = ITEM_RULE_EFFECTS.findIndex(d => d.kind === e.kind);
            const value = profile ? 0 : Math.round(e.value * (["healPercent", "recoil"].includes(e.kind) ? 100 : ["healFlat", "healDivisor", "status", "statStage", "critical"].includes(e.kind) ? 1 : 4096));
            emit(profile ? 128 : index + 1, e.kind === "statStage" ? e.stat! : flowerGiftStatMask(e), value);
            bytes.push(e.trigger ? ITEM_RULE_TRIGGERS.indexOf(e.trigger) : 0, e.target ? ITEM_RULE_TARGETS.indexOf(e.target) : 0, e.chance ?? 100, Number(e.bypassable), 0, 0, 0, 0, profile?.id ?? 0, 0, 0, profile?.priority ?? 0);
        }
        if (local) {
            const index = bytes.length;
            bytes.push(...Array(rule.effects.length * 2).fill(0));
            rule.effects.forEach((effect, n) => {
                if (!effect.conditions) return;
                const start = bytes.length, offset = start - at;
                bytes[index + n * 2] = offset & 255;
                bytes[index + n * 2 + 1] = offset >>> 8;
                const events = effectEvents?.(effect) ?? [];
                bytes.push(0, 0, events.length, 0);
                emitRuleCondition(effect.conditions, (op, arg, value) => { emit(op, arg, value); bytes[start + 1]++; });
                bytes.push(...events);
            });
        }
    }
    if (bytes.length > 65535)
        throw new Error("Ability configuration exceeds 64 KiB.");
    return Uint8Array.from(bytes);
}
export const ABILITY_RULE_PRESETS: Array<{
    id: number;
    label: string;
    rule: AbilityRuleSet;
}> = [
    { id: 161, label: "Zen Mode", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "abilityRecipe:zenMode", value: 50 }] } },
    { id: 98, label: "Magic Guard", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "abilityRecipe:damageGuard", value: 1, parameters: {sources:16383} }] } },
    { id: 37, label: "Huge Power", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "attack", value: 2 }] } },
    { id: 3, label: "Speed Boost", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "statStage", stat: 5, value: 1, trigger: "turnEnd", target: "holder", chance: 100 }] } },
    { id: 33, label: "Swift Swim", rule: { effects: [{ kind: "speed", value: 2 }], conditions: { kind: "weather", value: 2 } } },
    { id: 34, label: "Chlorophyll", rule: { effects: [{ kind: "speed", value: 2 }], conditions: { kind: "weather", value: 1 } } },
    { id: 44, label: "Rain Dish", rule: { effects: [{ kind: "healDivisor", value: 16 }], conditions: { kind: "weather", value: 2 } } },
    { id: 49, label: "Flame Body", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "status", value: 4, trigger: "afterContact", target: "attacker", chance: 30 }] } },
    { id: 24, label: "Rough Skin", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "recoil", value: 12.5, trigger: "afterContact", target: "attacker", chance: 100 }] } },
    { id: 105, label: "Super Luck", rule: { ...EMPTY_ABILITY_RULE, effects: [{ kind: "critical", value: 1 }] } },
];
const presetIds=new Set(ABILITY_RULE_PRESETS.map(p=>p.id)), nativeNames=abilityNames.split(/\r?\n/u);
ABILITY_RULE_PRESETS.push(...NATIVE_ABILITY_PROFILES.filter(p=>!presetIds.has(p.id)).map(p=>({id:p.id,label:nativeNames[p.id]??`Ability ${p.id}`,rule:{effects:[{kind:`nativeAbility:${p.id}` as const,value:-1}],conditions:EMPTY_ABILITY_RULE.conditions}})));
ABILITY_RULE_PRESETS.sort((a,b)=>a.label.localeCompare(b.label));
