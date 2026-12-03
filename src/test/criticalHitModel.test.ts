import { describe, expect, it } from "vitest";
import bindings from "../assets/data/moveRecipeBindings.json";
import { readU16, writeU32 } from "../nds/binary";
import { configureCriticalHits, getCriticalHitPatchStatus, validateCriticalHitSettings } from "../pokeweb/criticalHitModel";
import { parseRpm, writeRelocationDataByType, writeRpm } from "../pokeweb/rpm";
import { makeItemEffectsProject } from "./fixtures/itemEffectsProject";

const path = "patches/CriticalHits.dll";
const modern = { multiplier: 1.5, denominators: [24, 8, 2, 1, 1] };

function fixture() {
  const { project, base, offsets } = makeItemEffectsProject(0x1800, 0x3000, true, true);
  const original = project.overlays[167]!;
  const damageStart = (original.length + 3) & ~3;
  const damage = Uint8Array.from(Buffer.from(bindings.functions.ServerEvent_CalcDamage.hex, "hex"));
  const rates = damageStart + damage.length;
  const overlay = new Uint8Array(rates + 8);
  overlay.set(original);
  overlay.set(damage, damageStart);
  overlay.set([16, 8, 4, 3, 2], rates);
  writeU32(overlay, offsets.get("BtlCalc_RollCritical")! + 24, base + rates);
  project.overlays[167] = overlay;
  project.codeInjection = { pmc: { overlayId: 344, overlayPath: "overlay/overlay_0344.bin", symbolPath: "codeinjection/RPMSYM-PMC.rpm" } };
  return { project, base, overlay, damageSite: damageStart + 0xfa, rates };
}

describe("Critical Hits patch", () => {
  it("reads the recognized manual edit and rejects unknown native bytes", () => {
    const { project, overlay, damageSite, rates } = fixture();
    expect(getCriticalHitPatchStatus(project)).toEqual({ state: "ready", settings: { multiplier: 2, denominators: [16, 8, 4, 3, 2] } });
    overlay.set([0x78, 0x08, 0x70, 0x43, 0xc7, 0x19], damageSite);
    overlay.set(modern.denominators, rates);
    expect(getCriticalHitPatchStatus(project)).toEqual({ state: "ready", settings: modern });
    overlay[rates] = 0;
    expect(getCriticalHitPatchStatus(project)).toMatchObject({ state: "incompatible", message: expect.stringContaining("rate table") });
  });

  it("applies both settings on a relocated overlay and refuses an overlapping module", async () => {
    const { project, base, overlay, damageSite, rates } = fixture();
    const settings = { multiplier: 2.75, denominators: [255, 8, 4, 3, 1] };
    expect(await configureCriticalHits(project, settings)).toBe(true);
    expect(getCriticalHitPatchStatus(project)).toEqual({ state: "installed", settings });
    expect(await configureCriticalHits(project, settings)).toBe(false);
    const initial = project.fileSystem!.additions![path];
    const rpm = parseRpm(initial, { allowedMagics: ["DLXF"] });
    rpm.baseAddress = 0x02210000;
    const relocated = overlay.slice();
    for (const relocation of rpm.relocations) writeRelocationDataByType(rpm, relocation, relocated, relocation.target.address, base);
    expect(readU16(relocated, damageSite) & 0xf800).toBe(0xf000);
    expect(readU16(relocated, damageSite + 4)).toBe(0x46c0);
    expect([...relocated.subarray(rates, rates + 5)]).toEqual(settings.denominators);
    expect([...project.overlays[167]!.subarray(rates, rates + 5)]).toEqual([16, 8, 4, 3, 2]);
    project.fileSystem!.additions!["patches/Conflicting.dll"] = writeRpm(rpm, { ident: "DLXF" });
    await expect(configureCriticalHits(project, modern)).rejects.toThrow("conflicts with patches/Conflicting.dll");
    expect(project.fileSystem!.additions![path]).toEqual(initial);
  });

  it("validates the input before a build can start", () => {
    expect(validateCriticalHitSettings({ multiplier: 1.63, denominators: [255, 24, 8, 2, 1] }))
      .toEqual({ multiplier: 1.63, denominators: [255, 24, 8, 2, 1] });
    for (const multiplier of [0, 1.234, Infinity, 10.01]) expect(() => validateCriticalHitSettings({ ...modern, multiplier })).toThrow(/multiplier/u);
    for (const denominators of [[1], [0, 1, 1, 1, 1], [256, 1, 1, 1, 1]]) expect(() => validateCriticalHitSettings({ ...modern, denominators })).toThrow(/denominator/u);
  });
});
