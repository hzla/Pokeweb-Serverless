import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readU16, readU32 } from "../nds/binary";
import { abilityRuleEvents } from "../pokeweb/abilityEvents";
import { buildAbilityDll } from "../pokeweb/abilityDllBuilder";
import { NATIVE_ABILITY_PROFILES } from "../pokeweb/abilityNativeRuntime";
import { getAbilityRuntimeContext } from "../pokeweb/abilityRuntimeContext";
import { ABILITY_IMPORT_LIBRARY } from "../pokeweb/abilityLibrary";
import { EMPTY_ABILITY_RULE, validateAbilityRule, type AbilityRuleEffect } from "../pokeweb/abilityRules";
import { CURRENT_ABILITY_RUNTIME_VERSION, ABILITY_EFFECTS_DLL_PATH, buildAbilityRuleModule, inspectAbilityEffects, upgradeAbilityRuntime } from "../pokeweb/abilityEffectsModel";
import { updateRpmCodeImageForBase, writeRpm } from "../pokeweb/rpm";
import { estimateRpmMemory } from "../pokeweb/rpmMemory";
import { makeBw1AbilityProject } from "./fixtures/blackAbilityProject";
import { makeItemEffectsProject } from "./fixtures/itemEffectsProject";

const rule = (...effects: AbilityRuleEffect[]) => validateAbilityRule({ effects, conditions: EMPTY_ABILITY_RULE.conditions });
const events = (...effects: AbilityRuleEffect[]) => abilityRuleEvents(rule(...effects), NATIVE_ABILITY_PROFILES);
describe("filtered ability dispatch", () => {
  it("subscribes a conditioned passive only to its stat events and shares identical tables", () => {
    const { project } = makeItemEffectsProject(0, 0, true, true);
    const passive = { ...rule({ kind: "defense", value: 1.2 }, { kind: "speed", value: .8 }), conditions: { kind: "weather" as const, value: 3 } };
    const rpm = buildAbilityRuleModule(project, new Map([[165, passive], [255, passive]]));
    expect(rpm.metadata.PokewebAbilityDispatchVersion).toBe(2);
    const tables = rpm.symbols.find(s => s.name === "AbilityRuleEventTables")!.address;
    const counts = rpm.symbols.find(s => s.name === "AbilityRuleEventCounts")!.address;
    expect([rpm.code[counts + 165], rpm.code[counts + 255]]).toEqual([2, 2]);
    const table = (id: number) => rpm.relocations.find(r => r.target.module === "base" && r.target.address === tables + id * 4)!;
    expect(table(165).sourceSymbolIndex).toBe(table(255).sourceSymbolIndex);
    const at = rpm.symbols[table(165).sourceSymbolIndex].address;
    expect([readU32(rpm.code, at), readU32(rpm.code, at + 8)]).toEqual([0x13, 0x3c]);
    expect(rpm.relocations.filter(r => r.target.address === at + 4 || r.target.address === at + 12).map(r => rpm.symbols[r.sourceSymbolIndex].name)).toEqual(["AbilityEvent_13", "AbilityEvent_3c"]);
  });
  it("retains observer events and separates parameter-selected triggers", () => {
    expect(events({ kind: "abilityRecipe:statAction", value: 1, parameters: { activation: 2 } })).toEqual([0x4b, 0x81, 0x84]);
    expect(events({ kind: "abilityRecipe:statAction", value: 1, parameters: { activation: 5 } })).toEqual([0x03, 0x04, 0x29]);
    expect(events({ kind: "abilityRecipe:moveUserType", value: 1 })).toEqual([0x03, 0x28, 0x29]);
    expect(events({ kind: "abilityRecipe:fallenPower", value: 10 })).toEqual([0x38, 0x55, 0x8a]);
    expect(events({ kind: "abilityRecipe:knockoutSplash", value: 20 })).toEqual([0x03, 0x4b, 0x83]);
    expect(events({ kind: "abilityRecipe:weatherGuard", value: 1 })).toEqual([0x7f]);
    expect(events({ kind: "abilityRecipe:transferItem", value: 1, parameters: { mode: 1 } })).toEqual([0xa7]);
    expect(events({ kind: "abilityRecipe:auraInvert", value: 1 })).toEqual([0x55,0x8a]);
    expect(abilityRuleEvents(rule({kind:"abilityRecipe:auraInvert",value:1}),NATIVE_ABILITY_PROFILES,false)).toEqual([]);
  });
  it("maps every import and keeps native subscription events", () => {
    for (const p of ABILITY_IMPORT_LIBRARY) expect(() => abilityRuleEvents(p.rule, NATIVE_ABILITY_PROFILES), p.label).not.toThrow();
    expect(events({ kind: "nativeAbility:22", value: -1 })).toEqual([0x55, 0x8a]);
    expect(events({ kind: "nativeAbility:143", value: -1 })).toEqual([0x4b]);
    expect(events({ kind: "nativeAbility:42", value: -1 })).toEqual([0x0c, 0x55, 0x8a]);
  });
  it.each(["BW1", "BW2"])("links and reopens Forecast's weather forms in %s", game => {
    const { project } = game === "BW1" ? makeBw1AbilityProject("B") : makeItemEffectsProject(0, 0, true, true);
    const context = getAbilityRuntimeContext(project);
    const stock = { kind: "nativeAbility:59", value: -1 } as const;
    const forecast = { ...stock, parameters: { sunForm: 2, hailForm: 0, sandstormForm: 4 } };
    expect(events(forecast)).toEqual(events(stock));
    expect(() => rule({ ...stock, parameters: { rainForm: 32 } })).toThrow("Invalid native ability parameter: rainForm");

    const entries = new Map([[59, rule(forecast)]]);
    const dll = buildAbilityDll(context, entries);
    const lookup = Buffer.from("042c00d9002402a10d5d0de0", "hex");
    const lookupAt = Buffer.from(dll.code).indexOf(lookup);
    expect(lookupAt).toBeGreaterThanOrEqual(0);
    expect([...dll.code.slice(lookupAt + 16, lookupAt + 21)]).toEqual([0, 2, 2, 0, 4]);
    project.fileSystem = { additions: { [ABILITY_EFFECTS_DLL_PATH]: writeRpm(dll, { ident: "DLXF" }) }, replacements: {} };
    expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, rules: entries });
  });
  it.each(["BW1", "BW2"])("links and reopens field forms with native and custom conditions in %s", game => {
    const { project } = game === "BW1" ? makeBw1AbilityProject("B") : makeItemEffectsProject(0, 0, true, true);
    const context = getAbilityRuntimeContext(project);
    const fieldForm = (condition: number, targetForm = 2): AbilityRuleEffect => ({
      kind: "abilityRecipe:fieldForm", value: 1, parameters: { species: 479, condition, targetForm },
    });
    expect(events(fieldForm(2))).toContain(0xa4);
    expect(events(fieldForm(12))).toContain(0x7e);
    expect(() => rule(fieldForm(13))).toThrow("Invalid library ability parameter: condition");
    expect(() => rule(fieldForm(2, 0))).toThrow("Choose different starting and target forms.");

    const entries = new Map([[165, rule(fieldForm(2), fieldForm(16, 3), fieldForm(12, 1))]]);
    const dll = buildAbilityDll(context, entries);
    expect(dll.metadata).toMatchObject({ PokewebAbilityFieldForms: 1, PokewebCustomFieldIds: "[16]" });
    const formApi = dll.symbols.find(symbol => symbol.name === "AbilityFormConversionApi")!.address;
    const personal = context.resolver.resolve(game === "BW1" ? "BW1_POKE_TOOL_GetPersonalParam" : "PML_PersonalGetParamSingle");
    expect(readU32(dll.code, formApi + 4)).toBe(personal.address | 1);
    project.fileSystem = { additions: { [ABILITY_EFFECTS_DLL_PATH]: writeRpm(dll, { ident: "DLXF" }) }, replacements: {} };
    expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, rules: entries });
  });
  it.each(["BW1", "BW2"])("links and reopens Flower Gift stat routing and the three counter responses in %s", game => {
    const { project } = game === "BW1" ? makeBw1AbilityProject("B") : makeItemEffectsProject(0, 0, true, true);
    const context = getAbilityRuntimeContext(project);
    const flower = { kind: "nativeAbility:122", value: -1, parameters: { firstBoostedStat: 2, secondBoostedStat: 5 } } as const;
    const counters = [0, 1, 2].map(mode => rule({ kind: "abilityRecipe:intimidateCounter", value: 1, parameters: { mode, stat: 5 } }));
    const stock = events({ kind: "nativeAbility:122", value: -1 });
    expect(events(flower)).toEqual([...stock.filter(event => event !== 0x3b), 0x13].sort((a, b) => a - b));
    expect(() => rule({ ...flower, parameters: { firstBoostedStat: 4 } })).toThrow("Choose two different stats");
    const entries = new Map([[122, rule(flower)], ...counters.map((counter, i) => [165 + i, counter] as const)]);
    const current = buildAbilityDll(context, entries);
    const serviceTable = current.symbols.find(symbol => symbol.name === "AbilityFlowerGiftApi")!.address;
    expect(readU32(current.code, serviceTable)).toBe(context.resolver.resolve("CheckFlowerGiftEnablePokemon").address | 1);
    project.fileSystem = { additions: { [ABILITY_EFFECTS_DLL_PATH]: writeRpm(current, { ident: "DLXF" }) }, replacements: {} };
    expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, runtimeVersion: CURRENT_ABILITY_RUNTIME_VERSION, rules: entries });

    const legacyRules = new Map([[122, rule({kind: "nativeAbility:122", value: -1})], [165, rule(ABILITY_IMPORT_LIBRARY.find(template => template.id === 275)!.rule.effects[0])]]);
    const legacy = buildAbilityDll(context, legacyRules, { editableStatAbilities: false });
    project.fileSystem.additions![ABILITY_EFFECTS_DLL_PATH] = writeRpm(legacy, { ident: "DLXF" });
    expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, runtimeVersion: 25, rules: legacyRules });
  });
  it.each(["BW1", "BW2"])("links one party-menu adapter for Shadow Tag in %s and still verifies v22", (game) => {
    const { project } = game === "BW1" ? makeBw1AbilityProject("B") : makeItemEffectsProject(0, 0, true, true);
    const context = getAbilityRuntimeContext(project);
    const shadowTag = rule({ kind: "nativeAbility:23", value: -1, conditions: { kind: "group", mode: "all", children: [
      { kind: "type", subject: "opponent", value: 0, negate: true },
      { kind: "type", subject: "opponent", value: 7, negate: true },
    ] } });
    const entries = new Map([[23, shadowTag], [165, shadowTag]]);
    const partyMenu = context.resolver.resolve("IsMonTrapped").address;
    const current = buildAbilityDll(context, entries);
    const previous = buildAbilityDll(context, entries, { trapConditions: false });
    const menuLinks = (dll: typeof current) => dll.relocations.filter(r => r.target.module === context.overlayModule && r.target.address === partyMenu);
    expect(menuLinks(current)).toHaveLength(1);
    expect(menuLinks(previous)).toHaveLength(0);
    const counts = (dll: typeof current) => dll.symbols.find(s => s.name === "AbilityRuleEventCounts")!.address;
    expect([23, 165].map(id => current.code[counts(current) + id])).toEqual([3, 3]);
    expect([23, 165].map(id => previous.code[counts(previous) + id])).toEqual([1, 1]);

    for (const [dll, version] of [[current, CURRENT_ABILITY_RUNTIME_VERSION], [previous, 22]] as const) {
      project.fileSystem = { additions: { [ABILITY_EFFECTS_DLL_PATH]: writeRpm(dll, { ident: "DLXF" }) }, replacements: {} };
      expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, rules: entries, runtimeVersion: version });
    }
  });
  it.each(["BW1", "BW2"])("leaves the recipe engine out of trapping DLLs that don't use it in %s and still verifies v24", (game) => {
    const { project } = game === "BW1" ? makeBw1AbilityProject("B") : makeItemEffectsProject(0, 0, true, true);
    const context = getAbilityRuntimeContext(project);
    const partyMenu = context.resolver.resolve("IsMonTrapped").address;
    const usesRecipes = (dll: ReturnType<typeof buildAbilityDll>) => dll.symbols.some(s => s.name === "AbilityRecipeApi");
    const attack = rule({ kind: "attack", value: 1.5 });
    const shadowTag = rule({ kind: "nativeAbility:23", value: -1, conditions: { kind: "type", subject: "opponent", value: 7, negate: true } });
    const magnetPull = rule({ kind: "nativeAbility:42", value: -1, parameters: { trapType: 8 } });
    const flagPower = rule({ kind: "ability:power", value: 1.3, conditions: { kind: "moveFlag", value: 7 } });

    for (const entries of [new Map([[23, attack]]), new Map([[23, shadowTag]]), new Map([[165, magnetPull]]), new Map([[23, shadowTag], [42, magnetPull], [165, flagPower]])]) {
      const current = buildAbilityDll(context, entries), previous = buildAbilityDll(context, entries, { leanTraps: false });
      expect([usesRecipes(current), usesRecipes(previous)]).toEqual([false, true]);
      expect(previous.code.length - current.code.length).toBeGreaterThan(10 * 1024);
      for (const [dll, version] of [[current, CURRENT_ABILITY_RUNTIME_VERSION], [previous, 24]] as const) {
        expect(dll.relocations.filter(r => r.target.module === context.overlayModule && r.target.address === partyMenu)).toHaveLength(1);
        project.fileSystem = { additions: { [ABILITY_EFFECTS_DLL_PATH]: writeRpm(dll, { ident: "DLXF" }) }, replacements: {} };
        expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, rules: entries, runtimeVersion: version });
      }
      delete project.fileSystem;
    }
    // a recipe effect on any ability brings the engine back
    const recipe = rule({ kind: "abilityRecipe:statAction", value: 1 });
    expect(usesRecipes(buildAbilityDll(context, new Map([[23, shadowTag], [165, recipe]])))).toBe(true);
  });
  it("aligns callback table pointers after local event lists and still verifies older DLLs", () => {
    const { project } = makeItemEffectsProject(0, 0, true, true);
    const conditioned = rule({ kind: "attack", value: 1.5, conditions: { kind: "hp", comparison: "lte", percent: 50 } });
    const mixed = rule({ kind: "nativeAbility:22", value: -1 }, { kind: "abilityRecipe:statAction", value: 1 });
    const rules = new Map([[165, conditioned], [166, mixed], [167, mixed]]);
    const old = buildAbilityDll(getAbilityRuntimeContext(project), rules, { alignRuleRecords: false });
    const current = buildAbilityRuleModule(project, rules);

    for (const [dll, version] of [[old, 20], [current, CURRENT_ABILITY_RUNTIME_VERSION]] as const) {
      const ruleDataPointer = dll.symbols.find(s => s.name === "AbilityRuleData")!.address;
      const ruleData = dll.relocations.find(r => r.target.module === "base" && r.target.address === ruleDataPointer)!;
      const base = dll.symbols[ruleData.sourceSymbolIndex].address;
      const offset = readU16(dll.code, base + 166 * 2);
      expect(readU16(dll.code, base + 167 * 2)).toBe(offset);
      const record = base + offset;
      const callbackPointer = record + 4 + dll.code[record + 1] * 4 + 8;
      const callbackTable = dll.relocations.find(r => r.target.module === "base" && r.target.address === callbackPointer)!;
      const table = dll.symbols[callbackTable.sourceSymbolIndex].address;
      expect([readU32(dll.code, table), readU32(dll.code, table + 8)]).toEqual([0x55, 0x8a]);
      expect(callbackPointer % 4).toBe(version === 20 ? 3 : 0);
      project.fileSystem = { additions: { [ABILITY_EFFECTS_DLL_PATH]: writeRpm(dll, { ident: "DLXF" }) }, replacements: {} };
      expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, rules, runtimeVersion: version });
    }
  });
  it("reduces both PMC allocations for a large v21 catalog and verifies the saved recipes", () => {
    const { project } = makeItemEffectsProject(0x1800, 0x3000, true, true);
    const entries = NATIVE_ABILITY_PROFILES.slice(0, 100).map(({ id }) =>
      [id, rule({ kind: `nativeAbility:${id}`, value: -1 }, { kind: "speed", value: 1.25 })] as const);
    const rules = new Map(entries);
    const legacy = buildAbilityDll(getAbilityRuntimeContext(project), rules, { shareNativeHandlers: false });
    const oldBytes = writeRpm(legacy, { ident: "DLXF" });
    const additions = { [ABILITY_EFFECTS_DLL_PATH]: oldBytes };
    project.fileSystem = { additions, replacements: {} };
    const saved = inspectAbilityEffects(project);
    expect(saved).toMatchObject({ editable: true, runtimeVersion: 21, rules });

    const current = buildAbilityRuleModule(project, saved.rules);
    const bytes = writeRpm(current, { ident: "DLXF" });
    const before = estimateRpmMemory(oldBytes), after = estimateRpmMemory(bytes);
    expect(after.loadAllocationBytes).toBeLessThan(before.loadAllocationBytes);
    expect(after.residentAllocationBytes).toBeLessThan(before.residentAllocationBytes);
    expect(after.exports).toEqual(before.exports);
    expect(after.bssBytes).toBe(before.bssBytes);
    additions[ABILITY_EFFECTS_DLL_PATH] = bytes;
    expect(inspectAbilityEffects(project)).toMatchObject({ editable: true, runtimeVersion: CURRENT_ABILITY_RUNTIME_VERSION, rules });
    delete current.metadata.PokewebAbilitySharedHandlers;
    additions[ABILITY_EFFECTS_DLL_PATH] = writeRpm(current, { ident: "DLXF" });
    expect(inspectAbilityEffects(project).editable).toBe(false);
  });
  it("links customized callbacks identically at different PMC load addresses", () => {
    const { project } = makeItemEffectsProject(0x1800, 0x3000, true, true);
    const rules = new Map([
      [165, rule({ kind: "nativeAbility:65", value: -1, parameters: { type: 17, hpThreshold: 50, power: 2.5 } })],
      [166, rule({ kind: "nativeAbility:22", value: -1, stat: 3 })],
      [167, rule({ kind: "nativeAbility:22", value: -1, stat: 7 })],
    ]);
    const legacy = buildAbilityDll(getAbilityRuntimeContext(project), rules, { shareNativeHandlers: false });
    const current = buildAbilityRuleModule(project, rules);
    expect(current.symbols.length).toBeLessThan(legacy.symbols.length);
    expect(current.relocations.length).toBeLessThan(legacy.relocations.length);
    for (const baseAddress of [0x02390000, 0x023b8000]) {
      const expected = updateRpmCodeImageForBase({ ...legacy, baseAddress });
      expect(updateRpmCodeImageForBase({ ...current, baseAddress })).toEqual(expected);
    }
  });
  it.each(["base", "priority", "library", "recipes", "client", "weather", "scoped", "actions"])("recognizes the old %s DLL and produces an optimized replacement", name => {
    const { project } = makeItemEffectsProject(0, 0, true, true);
    const old = new Uint8Array(readFileSync(new URL(`./fixtures/ability-dispatch-legacy/${name}.dll`, import.meta.url)));
    project.fileSystem = { replacements: {}, additions: { [ABILITY_EFFECTS_DLL_PATH]: old } };
    const before = inspectAbilityEffects(project);
    expect(before.editable, before.message).toBe(true); expect(before.runtimeVersion).toBe(1);
    const next = buildAbilityRuleModule(project, before.rules);
    project.fileSystem.additions![ABILITY_EFFECTS_DLL_PATH] = writeRpm(next, { ident: "DLXF" });
    const after = inspectAbilityEffects(project);
    expect(after.editable, after.message).toBe(true); expect(after.runtimeVersion).toBe(CURRENT_ABILITY_RUNTIME_VERSION); expect(after.rules).toEqual(before.rules);
    delete next.metadata.PokewebAbilityDispatchVersion;
    project.fileSystem.additions![ABILITY_EFFECTS_DLL_PATH] = writeRpm(next, { ident: "DLXF" });
    expect(inspectAbilityEffects(project).editable).toBe(false);
  });
  it("leaves a project without an old runtime alone and rejects unverified DLLs", async () => {
    const { project } = makeItemEffectsProject(0, 0, true, true);
    expect(await upgradeAbilityRuntime(project)).toBe(false);
    project.fileSystem = { replacements: {}, additions: { [ABILITY_EFFECTS_DLL_PATH]: new Uint8Array([1, 2, 3]) } };
    await expect(upgradeAbilityRuntime(project)).rejects.toThrow();
    expect(project.fileSystem.additions![ABILITY_EFFECTS_DLL_PATH]).toEqual(new Uint8Array([1, 2, 3]));
  });
});
