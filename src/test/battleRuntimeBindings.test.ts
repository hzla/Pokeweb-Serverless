import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { battleBranchTarget, battleRuntimeResolver, BATTLE_RUNTIME_SIGNATURES } from "../pokeweb/battleRuntimeBindings";
import { buildAbilityRuleModule, inspectAbilityEffects } from "../pokeweb/abilityEffectsModel";
import { getAbilityRuntimeContext } from "../pokeweb/abilityRuntimeContext";
import { ABILITY_RULE_PRESETS } from "../pokeweb/abilityRules";
import { ITEM_NATIVE_FUNCTIONS } from "../pokeweb/itemNativeRuntime";
import { makeItemEffectsProject } from "./fixtures/itemEffectsProject";

const helpers = ["BattleEventVar_MulValue", "BattleEvent_AddItem", "BattleRandom", "DivideMaxHp", "DivideMaxHPZeroCheck"] as const;

describe("battle runtime bindings", () => {
  it.each([[0, 0], [0x1800, 0x3000]])("recognizes relocated ARM helper calls in ability services (%i, %i)", (shift, move) => {
    const { project, base, offsets, rom } = makeItemEffectsProject(shift, move, true, true);
    const overlay = project.overlays[167]!;
    const resolver = battleRuntimeResolver(overlay, base, project.arm9, rom.arm9RamAddress);
    // Model Black 2's changed overlay-to-ARM9 distances independently of the
    // ability catalog, which originally left these BLX operands unrelocated.
    for (const name of helpers) {
      const signature = ITEM_NATIVE_FUNCTIONS[name], offset = offsets.get(name)!;
      for (const call of signature.calls) {
        if ((readU16(Uint8Array.from(Buffer.from(signature.hex, "hex")), call.offset + 2) & 0xf800) !== 0xe800) continue;
        const target = rom.arm9RamAddress + 0xf000;
        const delta = target - ((base + offset + call.offset + 4) & ~3);
        writeU16(overlay, offset + call.offset, 0xf000 | (delta >> 12) & 0x7ff);
        writeU16(overlay, offset + call.offset + 2, 0xe800 | (delta >> 1) & 0x7ff);
        expect(battleBranchTarget(overlay, offset + call.offset, base)).toBe(target);
      }
      expect(resolver.resolve(name).address).toBe(base + offset);
    }
    expect(inspectAbilityEffects(project)).toMatchObject({ editable: true });
    overlay[offsets.get("BattleEventVar_MulValue")!] ^= 1;
    expect(inspectAbilityEffects(project).editable).toBe(false);
  });

  it("preserves an expanded dispatcher while excluding a modified native ability template", () => {
    const { project, base, offsets } = makeItemEffectsProject(0, 0, true, true);
    const original = project.overlays[167]!;
    const dispatcher = offsets.get("AbilityEvent_AddItem")!;
    const stockTable = readU32(original, dispatcher + 100) - base;
    const expandedTable = (original.length + 3) & ~3;
    const overlay = new Uint8Array(expandedTable + 255 * 8);
    overlay.set(original);
    overlay.set(original.subarray(stockTable, stockTable + 158 * 8), expandedTable);
    writeU32(overlay, expandedTable + 254 * 8, 255);
    writeU32(overlay, expandedTable + 254 * 8 + 4, base + offsets.get("HandlerRivalry")! + 1);
    writeU32(overlay, dispatcher + 100, base + expandedTable);
    writeU32(overlay, dispatcher + 104, base + expandedTable + 4);
    writeU16(overlay, dispatcher + 90, 0x2aff);
    project.overlays[167] = overlay;

    expect(getAbilityRuntimeContext(project).availableNative.has(79)).toBe(true);
    const call = BATTLE_RUNTIME_SIGNATURES.HandlerRivalry.calls.find(call => call.target === "BattleEventVar_MulValue")!;
    writeU32(overlay, offsets.get("HandlerRivalry")! + call.offset, 0);

    expect(getAbilityRuntimeContext(project).availableNative.has(79)).toBe(false);
    expect(inspectAbilityEffects(project).editable).toBe(true);
    const rivalry = ABILITY_RULE_PRESETS.find(preset => preset.id === 79)!;
    expect(() => buildAbilityRuleModule(project, new Map([[79, rivalry.rule]]))).toThrow(/Native ability 79 has unrecognized or modified handlers/u);
    const moldBreaker = ABILITY_RULE_PRESETS.find(preset => preset.id === 104)!;
    const module = buildAbilityRuleModule(project, new Map([[104, moldBreaker.rule]]));
    const api = module.symbols.find(symbol => symbol.name === "AbilityRuleApi")!;
    const fallback = module.relocations.find(entry => entry.target.module === "base" && entry.target.address === api.address + 18 * 4)!;
    const copy = module.symbols[fallback.sourceSymbolIndex].address;
    expect(readU16(module.code, copy + 90)).toBe(0x2aff);
    expect(readU32(module.code, copy + 100)).toBe(base + expandedTable);

    project.overlays[167] = overlay.subarray(0, -1);
    expect(inspectAbilityEffects(project).message).toMatch(/Unrecognized native ability assignment table/u);
  });
});
