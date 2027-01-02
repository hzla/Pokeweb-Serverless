import {fieldConditionChoices} from "./fieldSetter";
import { frostbiteSnowLabel } from "../pokeweb/frostbiteSnowModel";
import { displayAbilityName } from "../pokeweb/abilityTextModel";
import { inspectCustomMoveFlags } from "../pokeweb/abilityEffectsModel";
import { customMoveFlagFilter, customMoveFlagId, type CustomMoveFlag } from "../pokeweb/customMoveFlags";
import {recipeAbilityEffect,ABILITY_PROTECTED_CONDITION_LABELS,ABILITY_DAMAGE_SOURCE_LABELS} from "../pokeweb/abilityRecipeEffects";
import { nativeAbilityProfile } from "../pokeweb/abilityNativeRuntime";
import { ITEM_RULE_EFFECTS, ITEM_RULE_WEATHER, ITEM_RULE_STATUS_LABELS, ITEM_RULE_STAT_LABELS, ITEM_RULE_TRIGGERS, ITEM_RULE_TARGETS, ITEM_RULE_TRIGGER_LABELS, STAT_STAGE_COMPARISONS, validateItemRule, type StatStageComparison, type AbilityConditionSubject, type ItemRuleCondition, type ItemRuleSet, type ItemRuleEffect, type ItemRuleEffectDefinition } from "../pokeweb/itemRules";
import { configureItemRuleSets } from "../pokeweb/itemEffectsModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { typeNamesForProject } from "../pokeweb/constants";
import { ITEM_RULE_PRESETS, itemRulePreset } from "../pokeweb/itemRulePresets";
import { getItemRecord, getMoveCount } from "../pokeweb/moveItemModel";
import { escapeHtml } from "./dom";
import { BATTLE_WEATHER_FIELDS } from "../pokeweb/battleFieldEffects";
import { libraryAbilityEffect } from "../pokeweb/abilityLibraryEffects";
import { MOVE_FLAG_CONDITION_LABELS } from "../pokeweb/abilityMoveFilters";
import { appendItemRuleTemplate } from "../pokeweb/appendRuleTemplate";
import { AFTER_MOVE_STAT, itemRecipeEffect } from "../pokeweb/itemRecipeEffects";
import { BATTLE_FIELD_EFFECTS, BATTLE_SIDE_EFFECTS, maxSideEffectLayers } from "../pokeweb/battleFieldEffects";

export type RuleFormOptions = {
  definitions?: readonly ItemRuleEffectDefinition[];
  presets?: readonly { id: number; label: string; group?: string }[];
  ability?: boolean;
  apply?: (rule: ItemRuleSet) => Promise<void>;
  preset?: (id: number) => ItemRuleSet;
  imported?: (id:number) => void;
};

const option = (value: string | number, label: string, selected: string | number) => `<option value="${value}" ${value === selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
const always = (): Extract<ItemRuleCondition, {kind: "group"}> => ({ kind: "group", mode: "all", children: [] });
const conditionRoot = (node?: ItemRuleCondition): Extract<ItemRuleCondition, {kind: "group"}> =>
  !node ? always() : node.kind === "group" ? node : { ...always(), children: [node] };
function group(node: ItemRuleCondition, types: string[], climate: (label: string) => string, path: string, ability: boolean, fields:Readonly<Record<number,string>>, moveFlags?: ReadonlyMap<number, string>, depth = 0, scoped = false): string {
  if (node.kind === "group") return `<fieldset data-rule-group data-rule-path="${path}" class="item-rule-group">
    <legend>${depth ? "Group" : path === "global" ? "Activation conditions" : "Conditions"}</legend>
    <div class="item-rule-group-tools"><select data-rule-mode aria-label="${depth ? "Group" : "Activation"} condition logic">${option("all", "All (AND)", node.mode)}${option("any", "Any (OR)", node.mode)}</select>
      ${ability && node.children.length ? `<select data-rule-scope aria-label="Group scope">${option("", "Standard group", node.scope ?? "")}${option("anyOpponent", "Same active opponent", node.scope ?? "")}</select>` : ""}
      <button type="button" class="btn -default" data-rule-action="add-condition" data-rule-path="${path}" ${node.children.length >= 8 ? "disabled" : ""}>+ Condition</button>
      <button type="button" class="btn -default" data-rule-action="add-group" data-rule-path="${path}" ${depth >= 3 || node.children.length >= 8 ? "disabled" : ""}>+ Group</button>
      ${depth ? `<button type="button" class="btn -default" data-rule-action="remove-condition" data-rule-path="${path}" aria-label="Remove condition group">Remove</button>` : ""}</div>
    <div data-rule-children>${node.children.length ? node.children.map((child, index) => group(child, types, climate, `${path}.${index}`, ability, fields, moveFlags, depth + 1, scoped || Boolean(node.scope))).join("") : `<span class="item-native-hint">${depth ? "Add a condition" : "Always active"}</span>`}</div>
  </fieldset>`;
  const field = node.kind === "fieldEffect" || node.kind === "sideEffect";
  const maxLayers = node.kind === "sideEffect" ? maxSideEffectLayers(node.value) : 1;
  const fieldControls = field ? `
    <select data-rule-condition-value aria-label="Battle condition">${Object.entries(node.kind === "fieldEffect" ? fields : BATTLE_SIDE_EFFECTS).map(([id, label]) => option(Number(id), label, node.value)).join("")}</select>
    ${node.kind === "sideEffect" ? `<select data-rule-condition-side aria-label="Battle side">${option("own", "Holder’s side", node.side)}${option("opposing", "Opposing side", node.side)}</select>` : ""}
    <select data-rule-negate aria-label="Condition comparison">${option(0, maxLayers > 1 ? "At least" : "Is active", Number(Boolean(node.negate)))}${option(1, maxLayers > 1 ? "Fewer than" : "Is inactive", Number(Boolean(node.negate)))}</select>
    ${maxLayers > 1 && node.kind === "sideEffect" ? `<select data-rule-condition-layers aria-label="Hazard layers">${Array.from({length: maxLayers}, (_, i) => option(i + 1, i === 0 ? "1 layer" : `${i + 1} layers`, node.layers ?? 1)).join("")}</select>` : ""}` : "";
  const statStageControls = node.kind === "statStage" ? `
    <select data-rule-condition-stat aria-label="Stat to check">${ITEM_RULE_STAT_LABELS.map((label, index) => option(index + 1, label, node.stat)).join("")}</select>
    <select data-rule-comparison aria-label="Stat stage comparison">${STAT_STAGE_COMPARISONS.map((value, index) => option(value,
      ["Below (<)", "At most (≤)", "Above (>)", "At least (≥)", "Exactly (=)"][index], node.comparison)).join("")}</select>
    <select data-rule-condition-value aria-label="Stat stage">${Array.from({length:13}, (_, index) => {
      const stage = index - 6;
      return option(stage, stage > 0 ? "+" + stage : stage === 0 ? "0 (neutral)" : String(stage), node.stages);
    }).join("")}</select>` : "";
  const moveFlagControls = node.kind === "moveFlag" ? `
    <select data-rule-negate aria-label="Condition comparison">${option(0, "Has flag", Number(Boolean(node.negate)))}${option(1, "Does not have flag", Number(Boolean(node.negate)))}</select>
    <select data-rule-condition-value aria-label="Move flag">${moveFlags?.has(node.value) ? "" : option(node.value, moveFlags ? `Unavailable flag (${node.value})` : "Move power multiplier only", node.value)}${[...(moveFlags ?? [])].map(([id, label]) => option(id, label, node.value)).join("")}</select>` : "";
  return `<div class="item-rule-condition" data-rule-condition data-rule-kind="${node.kind}" data-rule-path="${path}">
    <select data-rule-condition-kind aria-label="Condition type">${option("hp", "Holder HP", node.kind)}${option("type", ability ? "Pokémon type" : "Holder type", node.kind)}${ability ? option("knowsMove", "Knows move", node.kind) + option("statStage", "Holder stat stage", node.kind) : ""}${option("weather", "Weather", node.kind)}${option("species", "Holder species", node.kind)}${option("status", "Holder status", node.kind)}${option("moveType", "Move type", node.kind)}${option("category", "Move category", node.kind)}${moveFlags || node.kind === "moveFlag" ? option("moveFlag", "Move flag", node.kind) : ""}${option("fieldEffect", "Field effect", node.kind)}${option("sideEffect", "Side condition", node.kind)}</select>
    ${ability && (node.kind === "type" || node.kind === "knowsMove") ? `<select data-rule-subject aria-label="Pokémon to check">${option("holder", "Holder", node.subject ?? "holder")}${option("opponent", "Opponent involved", node.subject ?? "holder")}${option("anyOpponent", scoped ? "Same active opponent" : "Any active opponent", node.subject ?? "holder")}</select>` : ""}
    ${field ? fieldControls : node.kind === "moveFlag" ? moveFlagControls : node.kind === "statStage" ? statStageControls : node.kind === "hp" ? `<select data-rule-comparison aria-label="HP comparison">${[["lt", "Below (<)"], ["lte", "At most (≤)"], ["gt", "Above (>)"], ["gte", "At least (≥)"]].map(([v, label]) => option(v, label, node.comparison)).join("")}</select><label class="item-rule-value"><input data-rule-condition-value aria-label="HP percent" type="number" min="0" max="100" step="1" value="${node.percent}"><span>%</span></label>`
      : `<select data-rule-negate aria-label="Condition comparison">${option(0, node.kind === "knowsMove" ? "Knows" : "Is", Number(Boolean(node.negate)))}${option(1, node.kind === "knowsMove" ? "Does not know" : "Is not", Number(Boolean(node.negate)))}</select>${node.kind === "species" ? `<input data-rule-condition-value aria-label="Species ID" type="number" min="1" max="1023" value="${node.value}">` : node.kind === "knowsMove" ? `<input data-rule-condition-value aria-label="Move name or ID" type="text" list="ability-condition-moves" value="${node.value}">` : `<select data-rule-condition-value aria-label="Condition value">${(node.kind === "type" || node.kind === "moveType" ? types : node.kind === "weather" ? ITEM_RULE_WEATHER : node.kind === "category" ? ["Status", "Physical", "Special"] : ["None", ...ITEM_RULE_STATUS_LABELS.slice(0, 6)]).map((label, id) => option(id, climate(label), node.value)).join("")}</select>`}`}
    <button type="button" class="btn -default" data-rule-action="remove-condition" data-rule-path="${path}" aria-label="Remove condition">×</button>
  </div>`;
}
function effectFields(effect: ItemRuleEffect, index: number, types: string[], climate: (label: string) => string, options: RuleFormOptions, abilityNames: string[] = [], customFlags: readonly CustomMoveFlag[] = [], fieldsById: Readonly<Record<number,string>> = BATTLE_FIELD_EFFECTS): string {
  const definition = (options.definitions ?? ITEM_RULE_EFFECTS).find(d => d.kind === effect.kind)!;
  const select = (attribute: string, label: string, labels: readonly string[], selected: number, first = 0) => `<label><span>${label}</span><select ${attribute} aria-label="Effect ${index + 1} ${label.toLowerCase()}">${labels.map((text, i) => option(i + first, climate(text), selected)).join("")}</select></label>`;
  const number = `<label class="item-rule-value"><input data-rule-effect-value aria-label="Effect ${index + 1} value" type="number" min="${effect.kind.startsWith("native:") ? 1 : effect.kind.startsWith("nativeAbility:") ? .125 : definition.min}" max="${definition.max}" step="${definition.step}" value="${effect.value}"><span>${definition.unit}</span></label>`;
  const native = effect.kind.startsWith("native:") || effect.kind.startsWith("nativeAbility:");
  const blockOnly = effect.kind === "abilityRecipe:intimidateCounter" && effect.parameters?.mode === 1;
  let fields = blockOnly ? `<input data-rule-effect-value type="hidden" value="${effect.value}">`
    : effect.kind === "status" ? select("data-rule-effect-value", "Status", ITEM_RULE_STATUS_LABELS, effect.value, 1)
    : effect.kind === "moveType" ? select("data-rule-effect-value", "Type", types, effect.value)
    : definition.valueChoices ? `<label><span>Effectiveness</span><select data-rule-effect-value aria-label="Effect ${index+1} value">${definition.valueChoices.map(v=>option(v,definition.valueLabels?.[v]??String(v),effect.value)).join("")}</select></label>`
    : definition.min===definition.max ? `<input data-rule-effect-value type="hidden" value="1">`
    : native ? definition.parameterLabel ? `<label><span>${escapeHtml(definition.parameterLabel)}</span><select data-rule-native-original aria-label="Native parameter mode">${option(1, "Original", Number(effect.value === -1))}${option(0, "Custom", Number(effect.value === -1))}</select></label>${effect.value === -1 ? `<input data-rule-effect-value type="hidden" value="-1">` : number}` : `<input data-rule-effect-value type="hidden" value="${effect.value}">` : number;
  if (effect.kind === "statStage") fields = select("data-rule-stat", "Stat", ITEM_RULE_STAT_LABELS, effect.stat ?? 1, 1) + fields;
  if (["status", "statStage", "recoil"].includes(effect.kind)) {
    const timing = effect.trigger ?? (effect.kind === "statStage" ? "entry" : effect.kind === "status" ? "turnEnd" : "afterAttack");
    fields += select("data-rule-trigger", "Trigger", ITEM_RULE_TRIGGER_LABELS, ITEM_RULE_TRIGGERS.indexOf(timing));
    fields += select("data-rule-target", "Target", ["Holder", "Attacker", "Defender"], ITEM_RULE_TARGETS.indexOf(effect.target ?? "holder"));
    fields += `<label><span>Chance (%)</span><input data-rule-chance aria-label="Effect ${index + 1} chance" type="number" min="1" max="100" value="${effect.chance ?? 100}"></label>`;
  }
  if (effect.kind === "moveType") fields += `<label><span>Move ID (0 = any)</span><input data-rule-move aria-label="Move type filter" type="number" min="0" max="1023" value="${effect.move ?? 0}"></label>`;
  const profile = nativeAbilityProfile(effect.kind), library=libraryAbilityEffect(effect.kind)??recipeAbilityEffect(effect.kind)??itemRecipeEffect(effect.kind);
  if (profile?.stats) fields += select("data-rule-stat", "Stat lowered", ITEM_RULE_STAT_LABELS, effect.stat ?? profile.stats[0].original, 1);
  if (profile?.weather) fields += `<label><span>Weather check</span><select data-rule-native-weather aria-label="Native weather check">${option(-1, "Original", effect.weather ?? -1)}${ITEM_RULE_WEATHER.map((text, id) => option(id, climate(text), effect.weather ?? -1)).join("")}</select></label>`;
  if (profile?.chances) fields += `<label><span>Activation chance (%)</span><input type="number" data-rule-native-chance aria-label="Native activation chance" min="1" max="100" placeholder="Original" value="${effect.chance ?? ""}"></label>`;
  for (const control of profile?.parameters ?? library?.parameters ?? []) {
    if (blockOnly && control.key === "stat") {
      if (effect.parameters?.stat !== undefined) fields += `<input type="hidden" data-rule-native-parameter="stat" value="${effect.parameters.stat}">`;
      continue;
    }
    if (effect.kind==="abilityRecipe:fieldEntry") {
      if (control.key==="condition") {
        fields+=`<label>Field condition<select data-rule-native-parameter="condition">${Object.entries(fieldsById).map(([id,label])=>option(Number(id),label,effect.parameters?.condition??1)).join("")}</select></label>`;
        continue;
      }
      if ((effect.parameters?.condition??1)>=16) continue;
    }
    if (effect.kind === "abilityRecipe:fieldForm" && control.key === "condition") {
      const selected = effect.parameters?.condition ?? control.original;
      const choices = { ...fieldsById, ...BATTLE_WEATHER_FIELDS } as Record<number, string>;
      choices[selected] ??= `Missing field ${selected}`;
      fields += `<label>Field condition<select data-rule-native-parameter="condition">${Object.entries(choices).map(([id, label]) => option(Number(id), climate(label), selected)).join("")}</select></label>`;
      continue;
    }
    if(control.when){const current=effect.parameters?.[control.when.key]??library?.parameters.find(p=>p.key===control.when!.key)?.original;if(Array.isArray(control.when.value)?!control.when.value.includes(current!):current!==control.when.value)continue;}
    if(control.hidden){fields+=`<input type="hidden" data-rule-native-parameter="${control.key}" value="${effect.parameters?.[control.key]??control.original}">`;continue;}
    if(libraryAbilityEffect(effect.kind)&&control.key==="type")continue;
    if(control.kind==="conditionSet"||control.kind==="typeSet"||control.kind==="damageSet"){
      const labels=control.kind==="conditionSet"?ABILITY_PROTECTED_CONDITION_LABELS:control.kind==="damageSet"?ABILITY_DAMAGE_SOURCE_LABELS:types;
      const mask=effect.parameters?.[control.key]??(control.kind==="typeSet"?1<<(effect.parameters?.type??0):control.original);
      fields+=`<fieldset class="ability-rule-set"><legend>${escapeHtml(control.label)}</legend>${labels.map((label,bit)=>`<label><input type="checkbox" data-rule-set="${control.key}" value="${1<<bit}" ${mask&(1<<bit)?"checked":""}>${escapeHtml(climate(label))}</label>`).join("")}</fieldset>`;continue;
    }
    if(effect.kind==="abilityRecipe:statGroup"&&control.key==="attackStages"||effect.kind==="itemRecipe:hitStats"&&control.key==="attack")fields+='<fieldset class="ability-rule-stats"><legend>Stat changes</legend>';
    const value=effect.parameters?.[control.key], labels=control.kind==="ability"?abilityNames:control.kind==="type"?types:control.kind==="weather"?ITEM_RULE_WEATHER:control.kind==="category"?["Status","Physical","Special"]:control.kind==="stat"?["",...ITEM_RULE_STAT_LABELS,"All stats"]:control.kind==="status"||control.kind==="majorStatus"?["","Paralysis","Sleep","Freeze","Burn","Poison","Confusion","Infatuation"]:undefined;
    const custom=(options.ability&&library||effect.kind===AFTER_MOVE_STAT)&&control.key==="moveClass"?new Map(customFlags.map(flag=>[customMoveFlagFilter(flag.id),`Custom: ${flag.name}`])):new Map<number,string>();
    if(control.key==="moveClass"&&value!==undefined&&customMoveFlagId(value)!==undefined&&!custom.has(value))custom.set(value,`Missing custom flag ${value-13}`);
    const text = (id: number) => custom.get(id) ?? (control.kind === "ability"
      ? `${id} · ${labels?.[id] || `Ability ${id}`}`
      : climate(control.labels?.[id] ?? (control.kind === "type" && id === 17 && id >= types.length
        ? "Fairy (unavailable)" : id === 14 && control.kind === "status" ? "Yawn" : labels?.[id] ?? String(id))));
    const values=[...(control.choices??Array.from({length:control.max-control.min+1},(_,i)=>control.min+i)),...custom.keys()].filter(id=>control.kind!=="type"||id<types.length||control.labels?.[id]!==undefined);
    if(control.kind==="type"&&value!==undefined&&!values.includes(value))values.push(value);
    const original=`Original (${labels||control.choices?text(control.original):Number(control.original.toFixed(3))})`;
    const current=value===undefined?"":labels||control.choices?text(value):String(value);
    const width=Math.max(18,Math.ceil(Math.max(original.length,current.length)*1.1));
    fields+=`<label class="item-rule-native-parameter" style="--rule-control-ch:${width}"><span>${escapeHtml(control.label)}</span>${labels||control.choices?`<select data-rule-native-parameter="${control.key}" aria-label="Effect ${index+1} ${escapeHtml(control.label.toLowerCase())}">${option("",original,value??"")}${values.map(id=>option(id,text(id),value??"")).join("")}</select>`:`<input type="number" data-rule-native-parameter="${control.key}" aria-label="Effect ${index+1} ${escapeHtml(control.label.toLowerCase())}" min="${control.min}" max="${control.max}" step="${control.step}" placeholder="${escapeHtml(original)}" value="${value??""}">`}</label>`;
    if(effect.kind==="abilityRecipe:statGroup"&&control.key==="evasionStages"||effect.kind==="itemRecipe:hitStats"&&control.key==="evasion")fields+='</fieldset>';
  }
  if (options.ability&&!(library&&"fixedBypass"in library&&library.fixedBypass)) fields += `<label class="ability-rule-bypass"><input type="checkbox" data-rule-bypass ${((effect as ItemRuleEffect & { bypassable?: boolean }).bypassable ?? (profile ? true : library?.bypassable ?? ["defense", "specialDefense", "incomingAccuracy"].includes(effect.kind))) ? "checked" : ""}>${profile ? "Use native Mold Breaker rules" : "Mold Breaker can bypass"}</label>`;
  return fields;
}
function portableItemOptions(project:ProjectState,options:RuleFormOptions):RuleFormOptions {
  if(options.ability||project.session.baseRom!=="BW")return options;
  return {...options,definitions:options.definitions??ITEM_RULE_EFFECTS.filter(e=>!e.nativeItem&&!["moveLock","moveType","escapeTrap"].includes(e.kind)),presets:options.presets??ITEM_RULE_PRESETS.filter(p=>p.id>=10001||p.id>=184&&p.id<=200)};
}
export function renderItemRuleForm(project: ProjectState, rule: ItemRuleSet, options: RuleFormOptions = {}): string {
  options=portableItemOptions(project,options);
  const fieldNames = options.ability ? fieldConditionChoices(project) : BATTLE_FIELD_EFFECTS;
  const climate = (label: string) => frostbiteSnowLabel(project, label);
  const customFlags=options.ability||rule.effects.some(effect=>effect.kind===AFTER_MOVE_STAT)?inspectCustomMoveFlags(project).registry.flags:[];
  const moveFlagChoices = new Map([
    ...Object.entries(MOVE_FLAG_CONDITION_LABELS).map(([id, label]) => [Number(id), label] as const),
    ...customFlags.map(flag => [customMoveFlagFilter(flag.id), `Custom: ${flag.name}`] as const),
  ]);
  const root = conditionRoot(rule.conditions);
  const hasMove = (node?: ItemRuleCondition): boolean => node?.kind === "knowsMove" || node?.kind === "group" && node.children.some(hasMove);
  const moves = options.ability && (hasMove(root) || rule.effects.some(effect => hasMove(effect.conditions)))
    ? `<datalist id="ability-condition-moves">${(project.texts.banks.moves ?? []).slice(0, getMoveCount(project) || undefined).map((name, id) => id && name ? `<option value="${id} · ${escapeHtml(name)}"></option>` : "").join("")}</datalist>` : "";
  const presets=options.presets??ITEM_RULE_PRESETS,groups=[...new Set(presets.map(p=>"group"in p?p.group:undefined))];
  const choices=groups.map(name=>`${name?`<optgroup label="${escapeHtml(name)}">`:""}${presets.filter(p=>("group"in p?p.group:undefined)===name).map(p=>option(p.id,climate(p.label),"")).join("")}${name?"</optgroup>":""}`).join("");
  return `<div class="item-rule-form" data-item-rule-form>
    ${options.ability ? `
      <p class="ability-effects-help">Abilities are made up of “effects”. You can import an effect template from an existing ability below, or click “+ Effect” to manually add a custom effect or the effect of an existing ability. Once an effect is added, you can further adjust its parameters.</p>
      <p class="ability-effects-help">Conditions are what's needed to be true for the ability effects to trigger. You can tie individual effects to condition(s), or tie an entire ability's effects to condition(s)</p>` : ""}
    <div class="item-rule-preset"><select data-rule-preset aria-label="${options.ability ? "Import ability effects" : "Import item effects"}"><option value="">Import effects…</option>${choices}</select><button type="button" class="btn -default" data-rule-action="preset">Import Effect Template</button></div>
    <div class="item-rule-effects-heading"><strong>Effects</strong><button type="button" class="btn -default" data-rule-action="add-effect" ${rule.effects.length >= 16 ? "disabled" : ""}>+ Effect</button></div>
    <div data-rule-effects>${rule.effects.map((effect, index) => `<div class="item-rule-effect" data-rule-effect data-rule-effect-kind="${effect.kind}" data-rule-index="${index}">
      <div class="item-rule-effect-heading"><select data-rule-effect-kind aria-label="Effect ${index + 1}">${[false, true].map(native => `<optgroup label="${native ? options.ability ? "Copied ability handlers" : "Native item behaviors" : "Adjustable primitives"}">${(options.definitions ?? ITEM_RULE_EFFECTS).filter(d => Boolean(d.nativeItem) === native).map(d => option(d.kind, d.label, effect.kind)).join("")}</optgroup>`).join("")}</select>
      <button type="button" class="btn -default" data-rule-action="remove-effect" data-rule-index="${index}" aria-label="Remove effect ${index + 1}" ${rule.effects.length === 1 ? "disabled" : ""}>×</button></div>
      <div class="item-rule-effect-fields">${effectFields(effect, index, typeNamesForProject(project), climate, options, (project.texts.banks.abilities??[]).map((name,id)=>displayAbilityName(id,name)),customFlags,fieldNames)}</div>
      ${options.ability ? `<details data-effect-conditions="${index}" ${effect.conditions ? "open" : ""}><summary>Effect conditions</summary>${group(conditionRoot(effect.conditions), typeNamesForProject(project), climate, String(index), true, fieldNames, effect.kind === "ability:power" ? moveFlagChoices : undefined)}</details>` : ""}</div>`).join("")}</div>
    ${group(root, typeNamesForProject(project), climate, "global", Boolean(options.ability), fieldNames)}
    ${moves}
    ${options.ability ? "" : `<label class="item-rule-consumable"><input type="checkbox" data-rule-consumable ${rule.consumable ? "checked" : ""}>Consume on first successful effect</label>`}
    <button type="button" class="btn -default" data-rule-action="apply">${options.ability?"Apply ability":"Apply custom effects"}</button>
    <span data-rule-feedback class="item-native-feedback" role="status" aria-live="polite"></span>
  </div>`;
}
export function readItemRuleForm(container: HTMLElement): ItemRuleSet {
  function read(node: HTMLElement): ItemRuleCondition {
    if (node.hasAttribute("data-rule-group")) return { kind: "group",
      ...(node.querySelector<HTMLSelectElement>(":scope > .item-rule-group-tools [data-rule-scope]")?.value === "anyOpponent" ? { scope: "anyOpponent" as const } : {}), mode: node.querySelector<HTMLSelectElement>(":scope > .item-rule-group-tools [data-rule-mode]")!.value as "all" | "any",
      children: Array.from(node.querySelector<HTMLElement>(":scope > [data-rule-children]")!.children).filter((child): child is HTMLElement => child instanceof HTMLElement && (child.hasAttribute("data-rule-group") || child.hasAttribute("data-rule-condition"))).map(read) };
    const field = node.querySelector<HTMLInputElement>("[data-rule-condition-value]")!;
    const text = field.value.trim();
    const moveId = node.dataset.ruleKind === "knowsMove" ? /^(\d+)(?: · .+)?$/u.exec(text)?.[1] : undefined;
    const value = text ? Number(moveId ?? text) : Number.NaN;
    if (node.dataset.ruleKind === "statStage") return {
      kind: "statStage",
      stat: Number(node.querySelector<HTMLSelectElement>("[data-rule-condition-stat]")!.value),
      comparison: node.querySelector<HTMLSelectElement>("[data-rule-comparison]")!.value as StatStageComparison,
      stages: value,
    };
    if (node.dataset.ruleKind === "hp") return { kind: "hp", comparison: node.querySelector<HTMLSelectElement>("[data-rule-comparison]")!.value as "lt", percent: value };
    const negate = node.querySelector<HTMLSelectElement>("[data-rule-negate]")!.value === "1";
    if (node.dataset.ruleKind === "sideEffect") return {
      kind: "sideEffect", value, negate,
      side: node.querySelector<HTMLSelectElement>("[data-rule-condition-side]")!.value as "own" | "opposing",
      layers: Number(node.querySelector<HTMLSelectElement>("[data-rule-condition-layers]")?.value ?? 1),
    };
    if (node.dataset.ruleKind === "type" || node.dataset.ruleKind === "knowsMove") {
      const subject = node.querySelector<HTMLSelectElement>("[data-rule-subject]")?.value as AbilityConditionSubject | undefined;
      return { kind: node.dataset.ruleKind, value, negate, ...(subject && subject !== "holder" ? { subject } : {}) };
    }
    return { kind: node.dataset.ruleKind as "type" | "weather" | "fieldEffect" | "species" | "moveType" | "category" | "status" | "moveFlag", value, negate };
  }
  const numeric = (field: HTMLInputElement) => field.value.trim() ? Number(field.value) : Number.NaN;
  return { effects: Array.from(container.querySelectorAll<HTMLElement>("[data-rule-effect]")).map(row => {
      const effect: ItemRuleEffect = { kind: row.dataset.ruleEffectKind as ItemRuleEffect["kind"], value: numeric(row.querySelector<HTMLInputElement>("[data-rule-effect-value]")!) };
      if (row.querySelector("[data-rule-trigger]")) {
        effect.trigger = ITEM_RULE_TRIGGERS[Number(row.querySelector<HTMLSelectElement>("[data-rule-trigger]")!.value)];
        effect.target = ITEM_RULE_TARGETS[Number(row.querySelector<HTMLSelectElement>("[data-rule-target]")!.value)];
        effect.chance = numeric(row.querySelector<HTMLInputElement>("[data-rule-chance]")!);
      }
      if (row.querySelector("[data-rule-stat]")) effect.stat = Number(row.querySelector<HTMLSelectElement>("[data-rule-stat]")!.value);
      if (row.querySelector("[data-rule-move]")) effect.move = numeric(row.querySelector<HTMLInputElement>("[data-rule-move]")!);
      const weather = row.querySelector<HTMLSelectElement>("[data-rule-native-weather]");
      if (weather && weather.value !== "-1") effect.weather = Number(weather.value);
      const chance = row.querySelector<HTMLInputElement>("[data-rule-native-chance]");
      if (chance?.value.trim()) effect.chance = numeric(chance);
      const parameters=Object.fromEntries(Array.from(row.querySelectorAll<HTMLInputElement|HTMLSelectElement>("[data-rule-native-parameter]")).filter(field=>field.value.trim()!=="").map(field=>[field.dataset.ruleNativeParameter!,Number(field.value)]));
      for(const key of new Set(Array.from(row.querySelectorAll<HTMLInputElement>("[data-rule-set]")).map(field=>field.dataset.ruleSet!)))parameters[key]=Array.from(row.querySelectorAll<HTMLInputElement>(`[data-rule-set="${key}"]:checked`)).reduce((mask,field)=>mask|Number(field.value),0);
      if(Object.keys(parameters).length)effect.parameters=parameters;
      if (row.querySelector("[data-rule-bypass]")) Object.assign(effect, { bypassable: row.querySelector<HTMLInputElement>("[data-rule-bypass]")!.checked });
      const local = row.querySelector<HTMLElement>("[data-rule-group]");
      if (local) {
        const conditions = read(local);
        if (conditions.kind !== "group" || conditions.children.length) effect.conditions = conditions;
      }
      return effect;
    }),
    conditions: read(container.querySelector<HTMLElement>('[data-rule-group][data-rule-path="global"]')!), consumable: container.querySelector<HTMLInputElement>("[data-rule-consumable]")?.checked ?? false };
}
export function installItemRuleEditor(container: HTMLElement, project: ProjectState, itemId: number, applied: () => void, changed: () => void, options: RuleFormOptions = {}): void {
  options=portableItemOptions(project,options);
  const replace = (rule: ItemRuleSet) => {
    const open = [...container.querySelectorAll<HTMLDetailsElement>("[data-effect-conditions][open]")].map(node => node.dataset.effectConditions);
    container.innerHTML = renderItemRuleForm(project, rule, options);
    for (const node of container.querySelectorAll<HTMLDetailsElement>("[data-effect-conditions]")) if (open.includes(node.dataset.effectConditions)) node.open = true;
  };
  const feedback = (message: string) => { const node = container.querySelector<HTMLElement>("[data-rule-feedback]")!; node.textContent = message; node.classList.add("-error"); };
  function at(rule: ItemRuleSet, path: string): ItemRuleCondition {
    const [root, ...rest] = path.split(".");
    const effect = root === "global" ? undefined : rule.effects[Number(root)];
    let node = effect ? effect.conditions ??= always() : rule.conditions;
    for (const index of rest.map(Number)) {
      if (node.kind !== "group") throw new Error("Invalid condition group.");
      node = node.children[index];
    }
    return node;
  }
  function parent(rule: ItemRuleSet, path: string): { node: Extract<ItemRuleCondition, { kind: "group" }>; index: number } {
    const parts = path.split("."), index = Number(parts.pop()), node = at(rule, parts.join("."));
    if (node.kind !== "group") throw new Error("Invalid condition group.");
    return { node, index };
  }
  container.addEventListener("input", () => changed());
  container.addEventListener("change", event => {
    const target = event.target as HTMLElement;
    changed();
    if(target.matches('[data-rule-native-parameter="condition"],[data-rule-native-parameter="moveClass"],[data-rule-native-parameter="activation"],[data-rule-native-parameter="operation"],[data-rule-native-parameter="stat"],[data-rule-effect-kind="abilityRecipe:intimidateCounter"] [data-rule-native-parameter="mode"]')&&(libraryAbilityEffect(target.closest<HTMLElement>("[data-rule-effect]")!.dataset.ruleEffectKind!)||recipeAbilityEffect(target.closest<HTMLElement>("[data-rule-effect]")!.dataset.ruleEffectKind!))){replace(readItemRuleForm(container));return;}
    const sideEffect = target.matches('[data-rule-kind="sideEffect"] [data-rule-condition-value]');
    if (!sideEffect && !target.matches("[data-rule-effect-kind], [data-rule-condition-kind], [data-rule-native-original], [data-rule-scope]")) return;
    try {
      const rule = readItemRuleForm(container);
      if (target.matches("[data-rule-scope]")) {
        replace(rule); return;
      }
      if (sideEffect) {
        const node = at(rule, target.closest<HTMLElement>("[data-rule-condition]")!.dataset.rulePath!);
        if (node.kind === "sideEffect") node.layers = 1;
      } else if (target.matches("[data-rule-native-original]")) {
        const index = Number(target.closest<HTMLElement>("[data-rule-effect]")!.dataset.ruleIndex);
        rule.effects[index].value = (target as HTMLSelectElement).value === "1" ? -1 : options.ability ? 2 : 20;
      } else if (target.matches("[data-rule-effect-kind]")) {
        const index = Number(target.closest<HTMLElement>("[data-rule-effect]")!.dataset.ruleIndex), kind = (target as HTMLSelectElement).value;
        const definition = (options.definitions ?? ITEM_RULE_EFFECTS).find(d => d.kind === kind)!;
        rule.effects[index] = { kind: definition.kind, value: definition.value, conditions: rule.effects[index].conditions };
      } else {
        const path = target.closest<HTMLElement>("[data-rule-condition]")!.dataset.rulePath!, location = parent(rule, path), kind = (target as HTMLSelectElement).value;
        if (kind === "hp") location.node.children[location.index] = { kind, comparison: "lt", percent: 50 };
        else if (kind === "statStage") location.node.children[location.index] = { kind, stat: 5, comparison: "gte", stages: 2 };
        else if (kind === "moveFlag") location.node.children[location.index] = { kind, value: 1 };
        else if (kind === "sideEffect") location.node.children[location.index] = { kind, value: 4, side: "own", layers: 1 };
        else location.node.children[location.index] = { kind: kind as Exclude<ItemRuleCondition["kind"], "group" | "hp" | "sideEffect" | "statStage">,
          value: kind === "fieldEffect" || kind === "species" || kind === "knowsMove" ? 1 : kind === "type" ? 5 : kind === "weather" ? 2 : 0 };
      }
      replace(rule);
    } catch (error) { feedback(error instanceof Error ? error.message : String(error)); }
  });
  container.addEventListener("click", async event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-rule-action]");
    if (!button || button.disabled) return;
    try {
      const rule = readItemRuleForm(container), action = button.dataset.ruleAction, path = button.dataset.rulePath ?? "";
      if (action === "preset") {
        const selected = container.querySelector<HTMLSelectElement>("[data-rule-preset]")!.value;
        if (!selected) return;
        const imported = options.preset ? options.preset(Number(selected)) : itemRulePreset(Number(selected), Number(selected)<640&&Boolean(Number(getItemRecord(project, Number(selected)).raw.consumable_flag)),Boolean(project.session.fairy));
        const combined = appendItemRuleTemplate(rule, imported);
        if(!options.ability&&!rule.effects.length)combined.consumable=imported.consumable;
        replace(combined); options.imported?.(Number(selected)); changed(); return;
      }
      if (action === "apply") {
        button.disabled = true;
        if (options.apply) await options.apply(rule);
        else await configureItemRuleSets(project, [{ itemId, rules: validateItemRule(rule) }]);
        applied(); return;
      }
      if (action === "add-effect") {
        const definitions = options.definitions ?? ITEM_RULE_EFFECTS;
        const next = definitions.find(d => !rule.effects.some(effect => effect.kind === d.kind)) ?? definitions[0];
        if (next) rule.effects.push({ kind: next.kind, value: next.value });
      } else if (action === "remove-effect") rule.effects.splice(Number(button.dataset.ruleIndex), 1);
      else if (action === "remove-condition") { const location = parent(rule, path); location.node.children.splice(location.index, 1); if (!location.node.children.length) delete location.node.scope; }
      else {
        const node = at(rule, path);
        if (node.kind !== "group") throw new Error("Invalid condition group.");
        node.children.push(action === "add-group" ? { kind: "group", mode: "any", children: [{ kind: "hp", comparison: "lt", percent: 50 }] } : { kind: "hp", comparison: "lt", percent: 50 });
      }
      changed(); replace(rule);
    } catch (error) { button.disabled = false; feedback(error instanceof Error ? error.message : String(error)); }
  });
}
