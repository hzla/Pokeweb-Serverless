import {decodeAbilityRecipeBook} from "../pokeweb/abilityRecipeBook";
import { describe,it,expect } from "vitest";
import { validateAbilityRule,encodeAbilityRules,EMPTY_ABILITY_RULE,ABILITY_RULE_PRESETS } from "../pokeweb/abilityRules";
import { buildAbilityRuleModule,inspectAbilityEffects,nextCustomAbilityId,clearAbilityRules,ABILITY_EFFECTS_DLL_PATH,CURRENT_ABILITY_RUNTIME_VERSION } from "../pokeweb/abilityEffectsModel";
import { NATIVE_ABILITY_PROFILES } from "../pokeweb/abilityNativeRuntime";
import { readU16, readU32, writeU32 } from "../nds/binary";
import { writeRpm } from "../pokeweb/rpm";
import { renderItemRuleForm } from "../ui/itemRuleEditor";
import { ABILITY_RULE_EFFECTS,ABILITY_NATIVE_EFFECTS } from "../pokeweb/abilityRules";
import { validateItemRule, EMPTY_ITEM_RULE, type ItemRuleCondition } from "../pokeweb/itemRules";
import { makeItemEffectsProject } from "./fixtures/itemEffectsProject";
import { makeBw1AbilityProject } from "./fixtures/blackAbilityProject";
import { buildAbilityDll } from "../pokeweb/abilityDllBuilder";
import { getAbilityRuntimeContext } from "../pokeweb/abilityRuntimeContext";

describe("composable ability rules",()=>{
 it("keeps ID zero reserved and encodes both ID boundaries",()=>{
  const bytes=encodeAbilityRules(new Map([[1,EMPTY_ABILITY_RULE],[255,{effects:[{kind:"healFlat",value:11}],conditions:{kind:"hp",comparison:"lte",percent:50}}]]));
  expect(readU16(bytes,0)).toBe(0);expect(readU16(bytes,2)).toBe(512);const at=readU16(bytes,510);expect(bytes[at]).toBe(1);expect(readU16(bytes,at+10)).toBe(11);
  for(const id of [0,256,-1,1.5])expect(()=>encodeAbilityRules(new Map([[id,EMPTY_ABILITY_RULE]]))).toThrow();
 });
 it("preserves nested conditions and individual bypass flags",()=>{
  const rule=validateAbilityRule({effects:[{kind:"defense",value:2},{kind:"healFlat",value:5},{kind:"specialDefense",value:1.5,bypassable:false}],conditions:{kind:"group",mode:"all",children:[{kind:"hp",comparison:"lt",percent:50},{kind:"group",mode:"any",children:[{kind:"type",value:17},{kind:"weather",value:3}]}]}});
  expect(rule.effects.map(e=>e.bypassable)).toEqual([true,false,false]);expect(rule.conditions.kind).toBe("group");
  const bytes=encodeAbilityRules(new Map([[255,rule]])),at=readU16(bytes,510),effects=at+4+bytes[at+1]*4;expect([bytes[effects+7],bytes[effects+23],bytes[effects+39]]).toEqual([1,0,0]);
 });
 it("encodes and reloads separate effect trees with shared-opponent matching", () => {
  const condition: ItemRuleCondition = {kind:"group",mode:"all",scope:"anyOpponent",children:[
   {kind:"type",value:10,subject:"anyOpponent"},
   {kind:"knowsMove",value:57,subject:"anyOpponent"},
  ]};
  const rules = validateAbilityRule({ ...EMPTY_ABILITY_RULE, effects: [
   { kind:"attack",value:1.5,conditions:condition },
   { kind:"attack",value:1.5,conditions:{kind:"hp",comparison:"lte",percent:50} },
   { kind:"defense",value:2 },
  ] });
  const bytes = encodeAbilityRules(new Map([[165,rules]]), true, { effectEvents: () => [0x3b] });
  const record = readU16(bytes,165 * 2), effectIndex = record + 4 + bytes[record+1] * 4 + 48;
  const conditionAt = record + readU16(bytes,effectIndex);
  expect(bytes[record+2]).toBe(1);
  expect(readU16(bytes,effectIndex+4)).toBe(0);
  expect([...bytes.slice(conditionAt,conditionAt+17)]).toEqual([0,3,1,0,10,4,10,0,11,4,57,0,130,2,0,0,0x3b]);

  const {project} = makeItemEffectsProject(0,0,true,true);
  const module = buildAbilityRuleModule(project,new Map([[165,rules]]));
  const baseline = buildAbilityRuleModule(project,new Map([[165,EMPTY_ABILITY_RULE]]));
  const hooks = (dll: typeof module) => dll.relocations.filter(r => r.target.module !== "base").map(r => r.target);
  expect(hooks(module)).toEqual(hooks(baseline));
  project.fileSystem={additions:{[ABILITY_EFFECTS_DLL_PATH]:writeRpm(module,{ident:"DLXF"})},replacements:{}};
  expect(inspectAbilityEffects(project).rules.get(165)).toEqual(rules);
  const html = renderItemRuleForm(project,{...rules,consumable:false},{ability:true,definitions:ABILITY_RULE_EFFECTS});
  for (const label of ["Effect conditions", "Same active opponent", "Opponent involved", "Knows move"])
   expect(html).toContain(label);
  expect(() => validateAbilityRule({...rules,conditions:{kind:"knowsMove",value:0}})).toThrow(/Pokémon condition/u);
  expect(() => validateItemRule({...EMPTY_ITEM_RULE,conditions:condition})).toThrow(/opponent/u);
 });
 it("encodes a holder stage comparison and renders its signed threshold", () => {
  const condition = {kind:"statStage",stat:5,comparison:"gte",stages:2} as const;
  const rule = validateAbilityRule({...EMPTY_ABILITY_RULE,conditions:condition});
  const encoded = encodeAbilityRules(new Map([[165,rule]]));
  expect([...encoded.slice(516,520)]).toEqual([12,5,56,0]);
  const negative = encodeAbilityRules(new Map([[165,{...rule,conditions:{...condition,comparison:"eq",stages:-6}}]]));
  expect([...negative.slice(516,520)]).toEqual([12,5,64,0]);
  const {project} = makeItemEffectsProject();
  const html = renderItemRuleForm(project,{...rule,consumable:false},{ability:true,definitions:ABILITY_RULE_EFFECTS});
  for (const label of ["Holder stat stage","Stat to check","At least (≥)","+2"]) expect(html).toContain(label);
  for (const invalid of [{...condition,stat:0},{...condition,stat:8},{...condition,stages:-7},{...condition,stages:7},{...condition,stages:1.5}])
   expect(() => validateAbilityRule({...rule,conditions:invalid})).toThrow(/ability stat stage/u);
  expect(() => validateItemRule({...EMPTY_ITEM_RULE,conditions:condition})).toThrow(/ability stat stage/u);
 });
 it.each(["B","W","B2","W2"] as const)("links and reopens holder stage checks on %s", (version) => {
  const {project} = version === "B" || version === "W" ? makeBw1AbilityProject(version,0x1800,0x3000) : makeItemEffectsProject(0x1800,0x3000,true,true);
  if (version === "B2" || version === "W2") project.session.baseVersion = version;
  const local: ItemRuleCondition = {kind:"group",mode:"any",children:[
   {kind:"statStage",stat:5,comparison:"gte",stages:2},
   {kind:"statStage",stat:1,comparison:"lt",stages:0},
  ]};
  const rule = validateAbilityRule({...EMPTY_ABILITY_RULE,effects:[{kind:"attack",value:1.5,conditions:local}]});
  const entries = new Map([[165,rule]]);
  const context = getAbilityRuntimeContext(project);
  const module = buildAbilityRuleModule(project,entries);
  const reader = module.symbols.find(symbol => symbol.name === "AbilityStatStageRead");
  expect(reader).toBeDefined();
  expect(readU32(module.code,reader!.address)).toBe(context.resolver.resolve("BattleMon_GetStatStagePtr").address | 1);
  expect(() => buildAbilityDll(context,entries,{statStageConditions:false})).toThrow(/stat stage conditions/iu);
  project.fileSystem={replacements:{},additions:{[ABILITY_EFFECTS_DLL_PATH]:writeRpm(module,{ident:"DLXF"})}};
  expect(inspectAbilityEffects(project)).toMatchObject({editable:true,rules:entries,runtimeVersion:CURRENT_ABILITY_RUNTIME_VERSION});
 });
 it("reopens a version 19 per-effect recipe and keeps the original code bundle", () => {
  const {project} = makeItemEffectsProject(0,0,true,true);
  const entries = new Map([[165,validateAbilityRule({...EMPTY_ABILITY_RULE,effects:[{kind:"attack",value:1.5,conditions:{kind:"hp",comparison:"lte",percent:50}}]})]]);
  const module = buildAbilityDll(getAbilityRuntimeContext(project),entries,{statStageConditions:false});
  expect(module.symbols.some(symbol=>symbol.name==="AbilityStatStageRead")).toBe(false);
  project.fileSystem={replacements:{},additions:{[ABILITY_EFFECTS_DLL_PATH]:writeRpm(module,{ident:"DLXF"})}};
  expect(inspectAbilityEffects(project)).toMatchObject({editable:true,rules:entries,runtimeVersion:19});
 });
 it("shares field and side predicates between the ability and item forms", () => {
  const conditions: ItemRuleCondition = {kind:"group",mode:"any",children:[
   {kind:"fieldEffect",value:1},
   {kind:"sideEffect",value:6,side:"opposing",layers:2,negate:true},
  ]};
  const rule = validateAbilityRule({...EMPTY_ABILITY_RULE,conditions});
  const bytes = encodeAbilityRules(new Map([[1,rule]]));
  expect([...bytes.slice(516,528)]).toEqual([8,0,1,0,9,1,6,5,129,2,0,0]);
  const {project} = makeItemEffectsProject();
  const abilityForm = renderItemRuleForm(project,{...rule,consumable:false},{ability:true,definitions:ABILITY_RULE_EFFECTS});
  for (const label of ["Trick Room","Tailwind","Spikes","Opposing side","2 layers","Fewer than"])
   expect(abilityForm).toContain(label);
  const itemRule = validateItemRule({...EMPTY_ITEM_RULE,conditions});
  expect(itemRule.conditions).toEqual(rule.conditions);
  expect(renderItemRuleForm(project,itemRule)).toContain("2 layers");
 });
 it("rejects invalid field IDs and side layer counts", () => {
  const invalid: ItemRuleCondition[] = [
   {kind:"fieldEffect",value:3},
   {kind:"sideEffect",value:9,side:"own"},
   {kind:"sideEffect",value:4,side:"own",layers:2},
   {kind:"sideEffect",value:6,side:"own",layers:0},
   {kind:"sideEffect",value:7,side:"opposing",layers:3},
  ];
  for (const conditions of invalid)
   expect(() => validateAbilityRule({...EMPTY_ABILITY_RULE,conditions})).toThrow(/activation condition/u);
 });
 it("uses checked native field readers without adding battle hooks", () => {
  const {project, offsets} = makeItemEffectsProject(0,0,true,true);
  const rule = validateAbilityRule({...EMPTY_ABILITY_RULE,conditions:{kind:"group",mode:"all",children:[
   {kind:"fieldEffect",value:1}, {kind:"sideEffect",value:4,side:"own"},
  ]}});
  const runtime = buildAbilityRuleModule(project,new Map([[165,rule]]));
  const baseline = buildAbilityRuleModule(project,new Map([[165,EMPTY_ABILITY_RULE]]));
  const hookTargets = (dll: typeof runtime) => dll.relocations.filter(r => r.target.module !== "base").map(r => r.target);
  expect(hookTargets(runtime)).toEqual(hookTargets(baseline));
  project.fileSystem={additions:{[ABILITY_EFFECTS_DLL_PATH]:writeRpm(runtime,{ident:"DLXF"})},replacements:{}};
  expect(inspectAbilityEffects(project).rules.get(165)).toEqual(rule);
  project.overlays[167]![offsets.get("AbilityReadFieldEffect")!] ^= 1;
  expect(inspectAbilityEffects(project).message).toMatch(/native field-state read/u);
 });
 it("validates native weather/multiplier/chance edits against the actual operands",()=>{
  expect(validateAbilityRule({effects:[{kind:"nativeAbility:146",value:2.5,weather:3}],conditions:EMPTY_ABILITY_RULE.conditions}).effects[0]).toMatchObject({weather:3,value:2.5});
  expect(validateAbilityRule({effects:[{kind:"nativeAbility:49",value:-1,chance:100}],conditions:EMPTY_ABILITY_RULE.conditions}).effects[0].chance).toBe(100);
  for(const effect of [{kind:"nativeAbility:49" as const,value:-1,weather:3},{kind:"nativeAbility:146" as const,value:-1,chance:50},{kind:"nativeAbility:146" as const,value:2.3},{kind:"nativeAbility:999" as const,value:-1},{kind:"native:234" as const,value:-1}])expect(()=>validateAbilityRule({effects:[effect],conditions:EMPTY_ABILITY_RULE.conditions})).toThrow();
 });
 it("rejects unsafe, duplicate or unsupported compositions",()=>{
  for(const effects of [[],Array.from({length:17},()=>({kind:"attack" as const,value:2})),[{kind:"attack" as const,value:2},{kind:"attack" as const,value:2}],[{kind:"moveLock" as const,value:1}],[{kind:"healDivisor" as const,value:0}],[{kind:"attack" as const,value:NaN}]])expect(()=>validateAbilityRule({effects,conditions:EMPTY_ABILITY_RULE.conditions})).toThrow();
 });
 it("validates and preserves the copied Intimidate stat selector",()=>{
  const rule=validateAbilityRule({effects:[{kind:"nativeAbility:22",value:-1,stat:3}],conditions:EMPTY_ABILITY_RULE.conditions});
  expect(rule.effects[0]).toEqual({kind:"nativeAbility:22",value:-1,stat:3,bypassable:true});
  for(const stat of [0,8,1.5,NaN])expect(()=>validateAbilityRule({...rule,effects:[{...rule.effects[0],stat}]})).toThrow(/stat/u);
  expect(()=>validateAbilityRule({...rule,effects:[{kind:"nativeAbility:146",value:-1,stat:3}]})).toThrow(/stat/u);
 });
 it.each(ABILITY_RULE_PRESETS)("validates the $label starting composition",p=>expect(validateAbilityRule(p.rule).effects.length).toBeGreaterThan(0));
 it("stops creating IDs after 255 and recognizes named custom entries",()=>{
  const {project}=makeItemEffectsProject();project.texts.banks.abilities=Array.from({length:165},(_,i)=>`Ability ${i}`);expect(nextCustomAbilityId(project)).toBe(165);project.texts.banks.abilities[255]="Last";expect(nextCustomAbilityId(project)).toBeUndefined();
 });
 it.each([[0,0],[0x1800,0x3000]])("builds native copies at shifted layouts (%i,%i)",(shift,move)=>{
  const {project,base,offsets}=makeItemEffectsProject(shift,move,true,true),before=project.overlays[167]!.slice();
  const rule=validateAbilityRule({effects:[{kind:"nativeAbility:146",value:2.5,weather:3}],conditions:EMPTY_ABILITY_RULE.conditions}),rpm=buildAbilityRuleModule(project,new Map([[255,rule]]));
  expect(rpm.relocations.filter(r=>r.target.module==="167")).toHaveLength(3);expect(rpm.relocations.filter(r=>r.target.module==="167"&&r.target.type==="THUMB_BRANCH_SAFESTACK")).toHaveLength(1);expect(rpm.metadata.PokewebAbilityWorkSlots).toBe(4);expect(rpm.bssSize).toBeLessThan(5000);
  const p=NATIVE_ABILITY_PROFILES.find(p=>p.id===146)!,source=offsets.get("HandlerSandRush")!,copy=rpm.symbols.find(s=>s.type==="FUNCTION_THM"&&!(s.attributes&4)&&s.size===38&&rpm.code[s.address+24]===3)!;
  expect(copy).toBeDefined();expect(rpm.code[copy.address+8]*2**(readU16(rpm.code,copy.address+30)>>6&31)).toBe(10240);expect(project.overlays[167]).toEqual(before);expect(before[source+24]).toBe(4);expect(p.events).toHaveLength(2);
  project.fileSystem={replacements:{},additions:{[ABILITY_EFFECTS_DLL_PATH]:writeRpm(rpm,{ident:"DLXF"})}};
  expect(inspectAbilityEffects(project).rules.get(255)).toEqual(rule);clearAbilityRules(project,255);expect(inspectAbilityEffects(project).rules.size).toBe(0);
  const bad=structuredClone(rpm);bad.code[0]^=1;project.fileSystem.additions![ABILITY_EFFECTS_DLL_PATH]=writeRpm(bad,{ident:"DLXF"});expect(inspectAbilityEffects(project).editable).toBe(false);
  writeU32(project.overlays[167]!,source,0);expect(()=>buildAbilityRuleModule(project,new Map([[255,rule]]))).toThrow();expect(base).toBeGreaterThan(0);
 });
 it("fits 255 simple edited abilities in one bounded module",()=>{
  const {project}=makeItemEffectsProject(0,0,true,true),rules=new Map(Array.from({length:255},(_,i)=>[i+1,validateAbilityRule(EMPTY_ABILITY_RULE)]));
  // The set includes Shadow Tag, so the client trap hook joins the dispatch, bypass and popup hooks.
  const rpm=buildAbilityRuleModule(project,rules);expect(rpm.relocations.filter(r=>r.target.module==="167")).toHaveLength(4);expect(rpm.code.length+rpm.bssSize).toBeLessThanOrEqual(65536);expect(writeRpm(rpm,{ident:"DLXF"}).length+rpm.code.length+rpm.bssSize).toBeLessThanOrEqual(160*1024);
  expect(decodeAbilityRecipeBook(String(rpm.metadata.PokewebAbilityRules))).toHaveLength(255);
 });
 it("allows a combined estimate above 112 KiB while retaining the code and working-memory bound",()=>{
  const {project}=makeItemEffectsProject(0,0,true,true);
  const rule=validateAbilityRule({effects:Array.from({length:16},(_,i)=>({kind:"attack",value:1+i*.125})),conditions:EMPTY_ABILITY_RULE.conditions});
  const rules=(count:number)=>new Map(Array.from({length:count},(_,i)=>[i+1,{...rule,conditions:{kind:"species" as const,value:i+1}}]));
  const rpm=buildAbilityRuleModule(project,rules(140)),estimate=writeRpm(rpm,{ident:"DLXF"}).length+rpm.code.length+rpm.bssSize;
  expect(estimate).toBeGreaterThan(112*1024);expect(estimate).toBeLessThanOrEqual(160*1024);
  expect(rpm.code.length+rpm.bssSize).toBeLessThanOrEqual(65536);
  expect(()=>buildAbilityRuleModule(project,rules(165))).toThrow(/memory budget/u);
 });
 it.each([[0,0],[0x1800,0x3000]])("isolates copied Intimidate's stat from its drop and flag (%i,%i)",(shift,move)=>{
  const {project,offsets}=makeItemEffectsProject(shift,move,true,true),before=project.overlays[167]!.slice();
  const rules=new Map([3,1,7].map((stat,i)=>[165+i,validateAbilityRule({effects:[{kind:"nativeAbility:22",value:-1,stat}],conditions:EMPTY_ABILITY_RULE.conditions})]));
  const rpm=buildAbilityRuleModule(project,rules),helpers=rpm.symbols.filter(s=>s.type==="FUNCTION_THM"&&s.size===8&&readU16(rpm.code,s.address+6)===0x4770);
  expect(helpers.map(s=>Array.from(rpm.code.slice(s.address,s.address+8)))).toEqual([[3,0x20,0x48,0x60,0x90,0x1e,0x70,0x47],[7,0x20,0x48,0x60,0x90,0x1e,0x70,0x47]]);
  const copies=rpm.symbols.filter(s=>s.type==="FUNCTION_THM"&&!(s.attributes&4)&&s.size===130);expect(copies).toHaveLength(3);
  for(const s of copies){expect(readU16(rpm.code,s.address+0x52)).toBe(0x2201);expect(readU16(rpm.code,s.address+0x58)).toBe(0x7308);expect(readU16(rpm.code,s.address+0x5a)).toBe(0x738a);}
  expect(copies.filter(s=>readU16(rpm.code,s.address+0x54)===0x604a)).toHaveLength(1);
  expect(rpm.relocations.filter(r=>helpers.some(s=>rpm.symbols[r.sourceSymbolIndex]===s))).toHaveLength(2);
  expect(project.overlays[167]).toEqual(before);expect(readU16(before,offsets.get("HandlerIntimidateMemberIn")!+0x54)).toBe(0x604a);
  project.fileSystem={replacements:{},additions:{[ABILITY_EFFECTS_DLL_PATH]:writeRpm(rpm,{ident:"DLXF"})}};
  expect(inspectAbilityEffects(project).rules).toEqual(rules);
  project.overlays[167]![offsets.get("HandlerIntimidateMemberIn")!+0x52]^=1;
  expect(inspectAbilityEffects(project).editable).toBe(false);expect(()=>buildAbilityRuleModule(project,rules)).toThrow(/unrecognized|modified/u);
 });
 it("renders native weather edits, bypass controls and ability presets without consumption",()=>{
  const {project}=makeItemEffectsProject();const html=renderItemRuleForm(project,{effects:[{kind:"nativeAbility:146",value:2.5,weather:3}],conditions:EMPTY_ABILITY_RULE.conditions,consumable:false},{ability:true,definitions:[...ABILITY_RULE_EFFECTS,...ABILITY_NATIVE_EFFECTS],presets:ABILITY_RULE_PRESETS});
  expect(html).toContain('data-rule-native-weather');expect(html).toContain('value="3" selected');expect(html).toContain('data-rule-bypass');expect(html).not.toContain('data-rule-consumable');
 });
 it("shows the copied Intimidate stat without damage-event targeting controls",()=>{
  const {project}=makeItemEffectsProject();const html=renderItemRuleForm(project,{effects:[{kind:"nativeAbility:22",value:-1,stat:3}],conditions:EMPTY_ABILITY_RULE.conditions,consumable:false},{ability:true,definitions:[...ABILITY_RULE_EFFECTS,...ABILITY_NATIVE_EFFECTS]});
  expect(html).toContain("Stat lowered");expect(html).toContain('value="3" selected>Sp. Atk');expect(html).not.toContain("data-rule-trigger");expect(html).not.toContain("data-rule-target");
 });
});
