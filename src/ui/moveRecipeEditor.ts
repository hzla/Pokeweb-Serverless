import {fieldConditionChoices, installFieldSetter} from "./fieldSetter";
import { BATTLE_SIDE_EFFECTS, maxSideEffectLayers } from "../pokeweb/battleFieldEffects";
import { frostbiteSnowLabel } from "../pokeweb/frostbiteSnowModel";
import { moveEffectAllowsChance, MOVE_EFFECT_VALUE_FLAGS, MOVE_STAT_LABELS, MOVE_EFFECT_VALUE_LABELS, moveEffectTargets } from "../pokeweb/moveRules";
import "../styles/moveRecipes.css";
import { clearMoveRules, configureMoveRuleSets, inspectMoveEffects, supportsMoveRecipes } from "../pokeweb/moveEffectsModel";
import { appendMoveRuleTemplate } from "../pokeweb/appendRuleTemplate";
import {MOVE_STAGE2A_ENABLED} from "../pokeweb/moveRecipeLibrary2A";
import {MOVE_STAGE2B_ENABLED} from "../pokeweb/moveRecipeLibrary2B";
import { filterMovePrimitiveReference, movePrimitiveReference } from "../pokeweb/movePrimitiveReference";
import { MOVE_RECIPE_LIBRARY, moveRecipeTemplate } from "../pokeweb/moveRecipeLibrary";
import { EMPTY_MOVE_RULE, MOVE_ALWAYS, MOVE_PRIMITIVES, movePhaseMatchesCategory, newMoveEffect, validateMoveRule, type MoveCondition,type MoveEffect,type MoveParameter, type MoveRuleSet } from "../pokeweb/moveRules";
import { typeNamesForProject } from "../pokeweb/constants";
import { decodeRecord,type ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";

const option = (value: string | number, label: string, selected: string | number,disabled=false) => `<option value="${value}" ${String(value) === String(selected) ? "selected" : ""} ${disabled?"disabled":""}>${escapeHtml(label)}</option>`;
function parameterForm(param:MoveParameter,e:MoveEffect,index:number,types:readonly string[], climate: (label: string) => string, fields: Record<number,string>):string {
 const value=e.parameters?.[param.key]??param.original;
 const labels=e.kind==="setCustomField"?(Object.hasOwn(fields,value)?fields:{...fields,[value]:`Field condition #${value}`}):e.kind==="damageWeather"&&param.key==="moveType"?{...Object.fromEntries(types.map((name,id)=>[id,name])),255:"Any type"}:param.labels;
 if(param.flags)return `<fieldset class="move-flag-options"><legend>${escapeHtml(param.label)}</legend>${Object.entries(param.flags).map(([bit,label])=>`<label><input type="checkbox" data-move-input="parameter-flag" data-parameter="${param.key}" data-flag="${bit}" ${value&Number(bit)?"checked":""}>${escapeHtml(climate(label))}</label>`).join("")}</fieldset>`;
 return `<label>${escapeHtml(param.label)}${labels?`<select data-move-input="parameter" data-parameter="${param.key}" aria-label="Effect ${index+1} ${param.label}">${Object.entries(labels).map(([v,label])=>option(v,climate(label),value)).join("")}</select>`:`<input type="number" data-move-input="parameter" data-parameter="${param.key}" min="${param.min}" max="${param.max}" value="${value}" aria-label="Effect ${index+1} ${param.label}">`}</label>`;
}
const availablePrimitives=MOVE_PRIMITIVES.filter(p=>p.code<=12||p.code<=33&&MOVE_STAGE2A_ENABLED.length>0||p.code<=60&&MOVE_STAGE2B_ENABLED.length>0);
const phaseLabels = { power: "Power calculation", damage: "Damage modifier", accuracy: "Accuracy check", check: "Use check", hit: "After each successful hit", afterMove: "After the whole move", status: "Status move effect", knockout: "After a knockout", hitSide: "After each hit (native side effects)", afterRealHits: "After the move (direct hits only)",execute:"When the attack is attempted",beforeDamage:"Before damage calculation",sequenceStart:"At the start of the move",sequenceEnd:"After the move sequence, including misses",selection:"When choosing a move" };
const effectTimingLabels:Record<string,string>={typeMatchup:"Type effectiveness",damageWeather:"Damage-weather calculation",attackStat:"Attacking-stat calculation",moveUserType:"Move-type calculation",ignoreRedirection:"Target redirection",allyHealInstead:"Damage or recovery",thawTargets:"After hitting targets",drainEachHit:"After damage to all recipients",bypassSubstitute:"Substitute check"};
const targets = { user: "User", target: "Move recipients", allies: "User and allies", opponents: "Opponents", all: "All active Pokémon" };
const conditionLabels: Record<string, string> = { hp: "HP", type: "Type", weather: "Weather", status: "Condition", species: "Species", ability: "Ability", field: "Field effect", sideEffect: "Side condition", effectiveness: "Type effectiveness", targetActed: "Has acted", firstTurn: "First turn on field", grounded: "Grounded", ally: "Ally of user", pendingPriority: "Pending attack priority", sameMon: "Same Pokémon as user", stage:"Stat stage",heldItem:"Held item ID",hasItem:"Holding an item",berry:"Holding a Berry",hidden:"Semi-invulnerable",ateBerry:"Ate a Berry this battle",moveFailed:"Move failed last turn",hitsTaken:"Hits received at least",partyFaints:"Party faints at least",statRaised:"Stat rose this turn",statLowered:"Stat fell this turn",selectedMove:"Move selected last turn (0 = this move)",persistentFromMove:"Recurring effect from move (0 = this move)",adjacent:"Adjacent to user" };
const availableConditions=Object.keys(conditionLabels).filter(k=>MOVE_STAGE2A_ENABLED.length>0||!["stage","heldItem","hasItem","berry","hidden"].includes(k));
const referenceRows=movePrimitiveReference(availablePrimitives,availableConditions);
function referenceBody(query:string):string {
  return filterMovePrimitiveReference(referenceRows,query).map(row=>`<tr><th scope="row">${escapeHtml(row.label)} <small>${row.category}</small></th><td>${escapeHtml(row.description)}</td><td>${escapeHtml(row.templates.join(", ") || "Custom recipes")}</td></tr>`).join("") || `<tr><td colspan="3">No matching primitives.</td></tr>`;
}
function conditionForm(node: MoveCondition, path: string, label: string, types: string[], climate: (label: string) => string, fields:Readonly<Record<number,string>>, depth = 0): string {
  if (node.kind === "group") return `<fieldset class="item-rule-group" data-move-condition-path="${path}"><legend>${label}</legend><div class="item-rule-group-tools"><select data-move-input="mode" data-path="${path}" aria-label="${label} logic">${option("all", "All (AND)", node.mode)}${option("any", "Any (OR)", node.mode)}</select><button type="button" class="btn -default" data-move-action="condition" data-path="${path}" ${depth >= 3 || node.children.length >= 8 ? "disabled" : ""}>+ Condition</button><button type="button" class="btn -default" data-move-action="group" data-path="${path}" ${depth >= 2 || node.children.length >= 8 ? "disabled" : ""}>+ Group</button></div>${node.children.map((c, i) => conditionForm(c, `${path}.${i}`, "Group", types, climate, fields, depth + 1)).join("") || `<span class="item-native-hint">Always</span>`}${depth ? `<button class="btn -default" type="button" data-move-action="remove-condition" data-path="${path}">Remove group</button>` : ""}</fieldset>`;
  const value = node.kind === "hp" ? node.percent : node.kind==="stage"?node.value-6:node.value;
  const fieldCondition = node.kind === "field" || node.kind === "sideEffect";
  const maxLayers = node.kind === "sideEffect" ? maxSideEffectLayers(node.value) : 1;
  const kindSelect = `<select data-move-input="condition-kind" data-path="${path}" aria-label="Condition type">${Object.entries(conditionLabels).filter(([k]) => availableConditions.includes(k)).map(([k, text]) => option(k, text, node.kind)).join("")}</select>`;
  if (fieldCondition) {
    const labels = node.kind === "field" ? fields : BATTLE_SIDE_EFFECTS;
    const choices = Object.hasOwn(labels, node.value) ? labels : { ...labels, [node.value]: `Field effect #${node.value}` };
    return `<div class="item-rule-condition">${kindSelect}
      <select data-move-input="condition-value" data-path="${path}" aria-label="Battle condition">${Object.entries(choices).map(([v, text]) => option(v, text, value)).join("")}</select>
      ${node.kind === "sideEffect" ? `<select data-move-input="condition-side" data-path="${path}" aria-label="Battle side">${option("own", "User’s side", node.side)}${option("opposing", "Opposing side", node.side)}</select>` : ""}
      <select data-move-input="negate" data-path="${path}" aria-label="Condition comparison">${option(0, maxLayers > 1 ? "At least" : "Is active", Number(Boolean(node.negate)))}${option(1, maxLayers > 1 ? "Fewer than" : "Is inactive", Number(Boolean(node.negate)))}</select>
      ${node.kind === "sideEffect" && maxLayers > 1 ? `<select data-move-input="condition-layers" data-path="${path}" aria-label="Hazard layers">${Array.from({length:maxLayers}, (_, i) => option(i + 1, i === 0 ? "1 layer" : `${i + 1} layers`, node.layers ?? 1)).join("")}</select>` : ""}
      <button type="button" class="btn -default" data-move-action="remove-condition" data-path="${path}" aria-label="Remove condition">×</button>
    </div>`;
  }
  const labels = node.kind === "type" ? Object.fromEntries(types.map((t, i) => [i, t])) : node.kind === "weather" ? { 0: "Clear", 1: "Sun", 2: "Rain", 3: "Hail", 4: "Sandstorm" } : node.kind === "status" ? { 0: "No major status", 1: "Paralysis", 2: "Sleep", 3: "Freeze", 4: "Burn", 5: "Poison", 6: "Confusion" } : ["targetActed", "firstTurn", "grounded", "ally", "sameMon","hasItem","berry","hidden","ateBerry","moveFailed","statRaised","statLowered","adjacent"].includes(node.kind) ? { 0: "No", 1: "Yes" } : undefined;
  return `<div class="item-rule-condition">${kindSelect}${!["weather", "field"].includes(node.kind) ? `<select data-move-input="subject" data-path="${path}" aria-label="Condition subject">${option("user", "User", node.subject ?? "target")}${option("target", "Recipient", node.subject ?? "target")}</select>` : ""}${node.kind==="stage"?`<select data-move-input="condition-stat" data-path="${path}" aria-label="Condition stat">${Object.entries(MOVE_STAT_LABELS).map(([v,label])=>option(v,label,node.stat)).join("")}</select>`:""}${node.kind === "hp" || node.kind==="stage" ? `<select data-move-input="comparison" data-path="${path}" aria-label="Condition comparison">${[["lt", "Below"], ["lte", "At most"], ["gt", "Above"], ["gte", "At least"]].map(([v, text]) => option(v, text, node.comparison)).join("")}</select>` : `<select data-move-input="negate" data-path="${path}" aria-label="Condition comparison">${option(0, "Is", Number(Boolean(node.negate)))}${option(1, "Is not", Number(Boolean(node.negate)))}</select>`}${labels ? `<select data-move-input="condition-value" data-path="${path}" aria-label="Condition value">${Object.entries(labels).map(([v, text]) => option(v, text, value)).join("")}</select>` : `<input data-move-input="condition-value" data-path="${path}" type="number" value="${value}" aria-label="Condition value">`}<button type="button" class="btn -default" data-move-action="remove-condition" data-path="${path}" aria-label="Remove condition">×</button></div>`;
}
function alwaysGroup(condition: MoveCondition): MoveCondition { return condition.kind === "group" ? condition : { kind: "group", mode: "all", children: [condition] }; }
export function installMoveRecipeButtons(root: HTMLElement, project: ProjectState, onDirty?: () => void): void {
  if (!supportsMoveRecipes(project)) return;
  root.addEventListener("click", event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-open-move-recipe]"); if (!button) return;
    event.stopPropagation();
    const card = button.closest<HTMLElement>("[data-move-index]")!, id = Number(card.dataset.moveIndex);
    let panel = card.querySelector<HTMLElement>("[data-move-recipe-panel]");
    if (panel) { panel.hidden = !panel.hidden; return; }
    panel = document.createElement("section"); panel.dataset.moveRecipePanel = ""; panel.className = "expanded-card-content move-recipe-panel"; card.append(panel);
    installMoveRecipeEditor(project, panel, id, onDirty);
  });
}
export function installMoveRecipeEditor(project: ProjectState, root: HTMLElement, id: number, onDirty?: () => void): void {
  const state = inspectMoveEffects(project);
  const issue = state.unavailableMoves?.get(id);
  if (!state.editable || issue && !state.rules.has(id)) {
    root.innerHTML = `<p role="status">${escapeHtml(issue ?? state.message)}</p>`;
    return;
  }
  let applied = state.rules.has(id), draft = structuredClone(state.rules.get(id) ?? EMPTY_MOVE_RULE), feedback = "";
  let draftDirty=!applied, referenceQuery="";
  const category=decodeRecord(project,"moves",id).raw!.category;
  const makeEffect=(kind=category===0?"statStage":"power")=>{const effect=newMoveEffect(kind);effect.phase=MOVE_PRIMITIVES.find(p=>p.kind===kind)!.phases.find(phase=>movePhaseMatchesCategory(phase,category))??effect.phase;if(kind==="setCustomField") effect.parameters={field:1};if(effect.phase!=="hit")effect.secondary=false;return effect;};
  if(!applied)draft.effects=[];
  const types = typeNamesForProject(project);
  const climate = (label: string) => frostbiteSnowLabel(project, label);
  function at(path: string): MoveCondition {
    const parts = path.split(".");
    let node = parts[0] === "effects" ? draft.effects[Number(parts[1])].conditions : parts[0] === "requirements" ? draft.prerequisites : draft.conditions;
    for (const index of parts.slice(parts[0] === "effects" ? 2 : 1)) { if (node.kind !== "group") throw Error("Invalid condition path."); node = node.children[Number(index)]; }
    return node;
  }
  function assign(path: string, node: MoveCondition) {
    const parts = path.split(".");
    if (parts.length === 1) { if (parts[0] === "requirements") draft.prerequisites = node; else draft.conditions = node; }
    else if (parts[0] === "effects" && parts.length === 2) draft.effects[Number(parts[1])].conditions = node;
    else { const parent = at(parts.slice(0, -1).join(".")); if (parent.kind === "group") parent.children[Number(parts.at(-1))] = node; }
  }
  const fieldNames = fieldConditionChoices(project);
  function render() {
    draft.conditions = alwaysGroup(draft.conditions); draft.prerequisites = alwaysGroup(draft.prerequisites);
    draft.effects.forEach(e => e.conditions = alwaysGroup(e.conditions));
    root.innerHTML = `<div class="move-recipe-layout"><main><div class="move-recipe-intro"><div class="ability-page-heading"><h3>Battle effects</h3><span class="ability-state">${applied ? draftDirty ? "Unsaved draft" : "Custom effects · Shared DLL" : "Custom draft"}</span></div><p>Applying custom effects replaces the move’s original effect.</p></div><div class="item-rule-preset"><select data-move-template aria-label="Import move effect template"><option value="">Import effects…</option>${MOVE_RECIPE_LIBRARY.map(t => option(t.sourceId, t.label, "")).join("")}</select><button class="btn -default" type="button" data-move-action="import">Import Effect Template</button></div><section class="move-recipe-effects" aria-label="Move effects"><div class="item-rule-effects-heading"><div class="move-recipe-effects-title"><strong>Effects</strong><p>Import a specific effect primitive</p></div><button type="button" class="btn -default" data-move-action="add" ${draft.effects.length >= 16 ? "disabled" : ""}>+ Effect</button></div>${draft.nativeBase?`<div class="item-rule-effect"><div class="item-rule-effect-heading"><strong>${draft.nativeBase===280?"Remove opposing screens":"Break protection"}</strong><button type="button" class="btn -default" data-move-action="remove-native" aria-label="Remove native effect">×</button></div></div>`:""}${draft.effects.map((e, i) => {
      const p = MOVE_PRIMITIVES.find(p => p.kind === e.kind)!;
      const labels=["changeType","typeMatchup"].includes(e.kind)?Object.fromEntries(types.map((name,id)=>[id,name])):MOVE_EFFECT_VALUE_LABELS[e.kind];
      const valueLabels=e.kind==="native"&&!MOVE_STAGE2A_ENABLED.length?Object.fromEntries(Object.entries(labels).filter(([id])=>Number(id)!==229)):labels;
      return `<div class="item-rule-effect" data-move-effect="${i}"><div class="item-rule-effect-heading"><select data-move-input="kind" aria-label="Effect ${i + 1}">${availablePrimitives.map(d => option(d.kind, d.label, e.kind)).join("")}</select><button type="button" class="btn -default" data-move-action="up" data-index="${i}" aria-label="Move effect ${i + 1} up" ${i===0?"disabled":""}>↑</button><button type="button" class="btn -default" data-move-action="down" data-index="${i}" aria-label="Move effect ${i + 1} down" ${i===draft.effects.length-1?"disabled":""}>↓</button><button type="button" class="btn -default" data-move-action="remove" data-index="${i}" aria-label="Remove effect ${i + 1}">×</button></div><div class="item-rule-effect-fields">${p.min === p.max || e.kind === "stages" ? "" : MOVE_EFFECT_VALUE_FLAGS[e.kind]?`<fieldset class="move-flag-options"><legend>Possible conditions</legend>${Object.entries(MOVE_EFFECT_VALUE_FLAGS[e.kind]).map(([v,label])=>`<label><input type="checkbox" data-move-input="value-flag" data-flag="${v}" ${e.value&Number(v)?"checked":""}>${escapeHtml(climate(label))}</label>`).join("")}</fieldset>`:valueLabels ? `<label>Condition / operation<select data-move-input="value" aria-label="Effect ${i + 1} value">${Object.entries(valueLabels).map(([v,label])=>option(v,climate(label),e.value)).join("")}</select></label>` : `<label>${escapeHtml(p.unit === "×" ? "Multiplier" : p.unit || "Value")}<input type="number" min="${p.min}" max="${p.max}" step="${p.step}" data-move-input="value" value="${e.value}" aria-label="Effect ${i + 1} value"></label>`}<label>Timing<select data-move-input="phase" aria-label="Effect ${i + 1} timing">${p.phases.map(v => option(v, effectTimingLabels[e.kind]??phaseLabels[v], e.phase,!movePhaseMatchesCategory(v,category))).join("")}</select></label><label>Recipients<select data-move-input="target" aria-label="Effect ${i + 1} recipients">${moveEffectTargets(e.kind).map(v => option(v, targets[v], e.target)).join("")}</select></label>${p.parameters.filter(param=>MOVE_STAGE2A_ENABLED.length>0||e.kind!=="heal"||param.key!=="immunityType").map(param => parameterForm(param,e,i,types,climate,fieldNames)).join("")}${moveEffectAllowsChance(e.kind) ? `<label>Chance (%)<input type="number" min="1" max="100" data-move-input="chance" value="${e.chance}" aria-label="Effect ${i + 1} chance"></label>` : ""}${(e.phase === "hit"||e.kind==="hazard"||e.kind==="sourceCondition"&&e.phase==="afterRealHits") && e.kind !== "flinch" && !["damageDrain","drainEachHit"].includes(e.kind) ? `<label class="move-recipe-checkbox"><input type="checkbox" data-move-input="secondary" ${e.secondary ? "checked" : ""}>Secondary effect</label>` : ""}</div>${e.kind==="damageDrain"?"":`<details><summary>Effect conditions</summary>${conditionForm(e.conditions, `effects.${i}`, "Conditions", types, climate, fieldNames)}</details>`}</div>`;
    }).join("")}${draft.effects.length || draft.nativeBase ? "" : `<label class="move-recipe-checkbox"><input type="checkbox" data-move-input="remove-original" ${draft.removeOriginal ? "checked" : ""}>Remove original effect</label>`}</section><div class="move-recipe-conditions">${conditionForm(draft.conditions, "conditions", "Activation conditions", types, climate, fieldNames)}${conditionForm(draft.prerequisites, "requirements", "Use prerequisites", types, climate, fieldNames)}</div><div class="move-recipe-actions"><button class="btn -default" type="button" data-move-action="apply">Apply move effects</button>${applied ? `<button class="btn -default" type="button" data-move-action="restore">Restore native behavior</button>` : ""}</div><span role="status" data-move-feedback>${escapeHtml(feedback)}</span></main><aside class="ability-reference move-primitive-reference" aria-label="Move primitive reference"><h3>Primitive reference</h3><input type="search" data-move-reference-search aria-label="Search move primitive reference" placeholder="Find primitive or move template" value="${escapeHtml(referenceQuery)}"><div class="ability-reference-scroll"><table><thead><tr><th scope="col">Primitive</th><th scope="col">What it does</th><th scope="col">Used by templates</th></tr></thead><tbody data-move-reference-rows>${referenceBody(referenceQuery)}</tbody></table></div><span class="ability-reference-count" data-move-reference-count role="status">${filterMovePrimitiveReference(referenceRows,referenceQuery).length} of ${referenceRows.length} primitives</span></aside></div>`;
    installFieldSetter(root.querySelector("main")!,project,"moves",id,onDirty);
  }
  const updateInput = (event: Event) => {
    const input = event.target as HTMLInputElement, field = input.dataset.moveInput; if (!field) return;
    draftDirty=true;feedback="";
    const badge=root.querySelector<HTMLElement>(".ability-state");if(badge)badge.textContent=applied?"Unsaved draft":"Custom draft";
    const message=root.querySelector<HTMLElement>("[data-move-feedback]");if(message)message.textContent="";
    if (field === "remove-original") {
      if (input.checked) draft.removeOriginal = true;
      else delete draft.removeOriginal;
      return;
    }
    const index = Number(input.closest<HTMLElement>("[data-move-effect]")?.dataset.moveEffect), e = draft.effects[index], path = input.dataset.path;
    if (path) {
      const c = at(path);
      if (field === "condition-kind") {
        const kind = input.value as Exclude<MoveCondition["kind"], "group">;
        assign(path, kind === "sideEffect" ? {kind, value:4, side:"own", layers:1} : kind==="stage"?{kind,subject:"target",comparison:"gt",stat:1,value:6}:kind === "hp" ? { kind, subject: "user", comparison: "lte", percent: 50 } : { kind, subject: ["ateBerry","moveFailed","hitsTaken","partyFaints","statLowered","selectedMove"].includes(kind)?"user":"target", value: ["species", "ability", "field", "type","heldItem","hasItem","berry","ateBerry","moveFailed","hitsTaken","partyFaints","statRaised","statLowered","adjacent"].includes(kind) ? 1 : 0 } as MoveCondition);
        const openDetails = input.closest("details")?.open;
        render();
        if (openDetails) root.querySelector<HTMLDetailsElement>(`[data-move-effect="${index}"] details`)!.open = true;
      } else if (field === "mode" && c.kind === "group") c.mode = input.value as "all" | "any";
      else if (c.kind === "sideEffect") {
        if (field === "condition-value") {
          c.value = Number(input.value);
          c.layers = 1;
          const openDetails = input.closest("details")?.open;
          render();
          if (openDetails) root.querySelector<HTMLDetailsElement>(`[data-move-effect="${index}"] details`)!.open = true;
        } else if (field === "condition-side") c.side = input.value as "own" | "opposing";
        else if (field === "condition-layers") c.layers = Number(input.value);
        else if (field === "negate") c.negate = input.value === "1";
      } else if (c.kind !== "group") {
        if (field === "subject") c.subject = input.value as "user" | "target";
        else if (field === "comparison" && (c.kind === "hp"||c.kind==="stage")) c.comparison = input.value as "lte";
        else if(field==="condition-stat"&&c.kind==="stage")c.stat=Number(input.value);
        else if (field === "condition-value") { if (c.kind === "hp") c.percent = input.value.trim()?Number(input.value):Number.NaN; else c.value = input.value.trim()?Number(input.value)+(c.kind==="stage"?6:0):Number.NaN; }
        else if (field === "negate" && c.kind !== "hp" && c.kind!=="stage") c.negate = input.value === "1";
      }
    } else if (e) {
      if (field === "kind") { draft.effects[index] = makeEffect(input.value); render(); }
      else if (field === "value" || field === "chance") e[field] = input.value.trim() ? Number(input.value) : Number.NaN;
      else if (field === "phase") { e.phase = input.value as typeof e.phase; if (e.phase !== "hit") { e.secondary = false; e.chance = 100; } render(); }
      else if (field === "target") e.target = input.value as typeof e.target;
      else if (field === "secondary") e.secondary = input.checked;
      else if(field==="value-flag"){const bit=Number(input.dataset.flag);e.value=input.checked?e.value|bit:e.value&~bit;}
      else if(field==="parameter-flag"){const key=input.dataset.parameter!,bit=Number(input.dataset.flag),current=e.parameters?.[key]??MOVE_PRIMITIVES.find(p=>p.kind===e.kind)!.parameters.find(p=>p.key===key)!.original;(e.parameters??={})[key]=input.checked?current|bit:current&~bit;}
      else if (field === "parameter") (e.parameters ??= {})[input.dataset.parameter!] = input.value.trim()?Number(input.value):Number.NaN;
    }
  };
  root.addEventListener("change", updateInput);
  root.addEventListener("input", event => {
    const input=event.target;
    if(!(input instanceof HTMLInputElement))return;
    if(input.matches("[data-move-reference-search]")){
      referenceQuery=input.value;
      root.querySelector<HTMLElement>("[data-move-reference-rows]")!.innerHTML=referenceBody(referenceQuery);
      root.querySelector<HTMLElement>("[data-move-reference-count]")!.textContent=`${filterMovePrimitiveReference(referenceRows,referenceQuery).length} of ${referenceRows.length} primitives`;
    }else if(input.type==="number")updateInput(event);
  });
  root.addEventListener("click", async event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-move-action]"); if (!button) return;
    event.stopPropagation(); const action = button.dataset.moveAction, path = button.dataset.path;
    try {
      if(action!=="apply"&&action!=="restore"&&action!=="import")draftDirty=true;
      if (action === "import") { const source = Number(root.querySelector<HTMLSelectElement>("[data-move-template]")!.value), imported = moveRecipeTemplate(source); if (!imported) return; draft = appendMoveRuleTemplate(draft, imported.rule); draftDirty=true; feedback = `${imported.label} template added`; }
      else if (action === "remove-native") delete draft.nativeBase;
      else if (action === "add") draft.effects.push(makeEffect());
      else if (action === "remove") draft.effects.splice(Number(button.dataset.index), 1);
      else if (action === "up" || action === "down") { const from=Number(button.dataset.index),to=from+(action==="up"?-1:1); if(to>=0&&to<draft.effects.length)[draft.effects[from],draft.effects[to]]=[draft.effects[to],draft.effects[from]]; }
      else if ((action === "condition" || action === "group") && path) { const c = at(path); if (c.kind === "group") c.children.push(action === "group" ? { kind: "group", mode: "all", children: [] } : { kind: "hp", subject: "user", comparison: "lte", percent: 50 }); }
      else if (action === "remove-condition" && path) { const parts = path.split("."), parent = at(parts.slice(0, -1).join(".")); if (parent.kind === "group") parent.children.splice(Number(parts.at(-1)), 1); }
      else if (action === "apply") { button.disabled = true; await configureMoveRuleSets(project, [{ moveId: id, rules: validateMoveRule(draft) }]); applied = true;draftDirty=false; root.closest("[data-move-index]")?.querySelector(".expanded-move")?.remove(); feedback = "Applied"; onDirty?.(); }
      else if (action === "restore") { button.disabled = true; await clearMoveRules(project, id); applied = false;draftDirty=false;root.closest("[data-move-index]")?.querySelector(".expanded-move")?.remove(); draft = {...structuredClone(EMPTY_MOVE_RULE),effects:[]}; feedback = "Native behavior restored"; onDirty?.(); }
      render();
    } catch (error) { button.disabled = false; root.querySelector<HTMLElement>("[data-move-feedback]")!.textContent = error instanceof Error ? error.message : String(error); }
  });
  render();
}
