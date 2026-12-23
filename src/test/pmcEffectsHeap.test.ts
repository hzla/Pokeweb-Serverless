import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import layout from "../assets/data/pmcEffectsHeap.json";
import { readU32 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { assertEffectsHeapDllCompatible, hasEffectsHeap, patchEffectsHeap } from "../pokeweb/pmcEffectsHeap";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { detectPmcInstallFromRom, expandPmcHeapAllocation, installBundledPmc, setEffectsGameHeap } from "../pokeweb/pmcModel";
import { parseRpm, writeRpm } from "../pokeweb/rpm";
import { romFixtureExists } from "./romFixtures";

afterEach(() => vi.unstubAllGlobals());

describe.each(["B2", "W2"] as const)("%s game heap effect images", game => {
  const id = game === "B2" ? "IREO" : "IRDO";
  const base = game === "B2" ? 0x021fd680 : 0x021fd0c0;
  it.each(["", "_200", "_220"])("hooks the bundled %s loader without moving existing code", suffix => {
    const rpm = parseRpm(new Uint8Array(readFileSync(new URL(`../assets/codeinjection/PMC_${game}${suffix}.rpm`, import.meta.url))));
    const original = new Uint8Array(0x3000);
    original.set(rpm.code, 32);
    const patched = patchEffectsHeap(original, base, id);
    expect(hasEffectsHeap(patched, base, id)).toBe(true);
    expect(hasEffectsHeap(patched, base + 32, id)).toBe(false);
    expect(hasEffectsHeap(patched, base, id === "IREO" ? "IRDO" : "IREO")).toBe(false);
    expect(hasEffectsHeap(original, base, id)).toBe(false);
    expect(readU32(patched, 0x2000 + layout.services + 4)).toBe(game === "B2" ? 0x02039d9d : 0x02039dc9);
    expect(readU32(patched, 0x2000 + layout.services + 12)).toBe(base + 0xb03);
    for (const at of [0x9c, 0x12b6, 0x12e0, 0x1312, 0x14fe, 0x2000, 0x2000 + layout.slots]) {
      const damaged = original.slice();
      damaged[at] ^= 1;
      expect(() => patchEffectsHeap(damaged, base, id)).toThrow(/hooks/);
      const corrupted = patched.slice();
      corrupted[at] ^= 1;
      expect(hasEffectsHeap(corrupted, base, id)).toBe(false);
    }
  });

  it("rejects replacement DLLs targeting the allocator or using a reserved name", () => {
    const bytes = writeRpm({ code: new Uint8Array(16), baseAddress: 0, bssSize: 0, metadata: {},
      symbols: [{ name: "hook", attributes: 1, size: 4, address: 0, type: "FUNCTION_THM" }],
      relocations: [{ target: { address: base + 0x2000 + layout.slots, module: "344", type: "OFFSET" }, sourceSymbolIndex: 0 }],
    }, { ident: "DLXF" });
    expect(() => assertEffectsHeapDllCompatible(bytes, "patches/Other.dll", base, id)).toThrow(/conflict/);
    expect(() => assertEffectsHeapDllCompatible(bytes, "patches/ItemEffects.dll", base, id)).toThrow(/Unrecognized/);
  });

  const url = new URL(game === "B2" ? "../../../cleanblack2.nds" : "../../../cleanwhite2.nds", import.meta.url);
  it.runIf(romFixtureExists(url))("keeps the setting through expansion and reload, then removes it", async () => {
    vi.stubGlobal("fetch", async (url: URL) => new Response(new Uint8Array(readFileSync(url))));
    const source = new Uint8Array(readFileSync(url));
    const project = await loadProjectFromRomBytes(source, "test.nds", { selectedNarcs: [] });
    project.originalRomBytes = source;
    await installBundledPmc(project);
    const at = (game === "B2" ? 0x02039d9c : 0x02039dc8) - 0x02004000;
    project.arm9[at] ^= 1;
    await expect(setEffectsGameHeap(project, true)).rejects.toThrow(/game heap/);
    expect(project.codeInjection?.pmc?.effectsGameHeap).toBeFalsy();
    project.arm9[at] ^= 1;
    await setEffectsGameHeap(project, true);
    await expandPmcHeapAllocation(project);
    const out = await exportModifiedRom(project);
    const reopened = await loadProjectFromRomBytes(out, "test.nds", { selectedNarcs: [] });
    reopened.originalRomBytes = out;
    expect(reopened.codeInjection?.pmc).toMatchObject({ effectsGameHeap: true, workHeapKiB: 6, version: "13.2.4-heap220" });
    await setEffectsGameHeap(reopened, false);
    const restored = new NintendoDSRom(await exportModifiedRom(reopened), { fileData: "view" });
    expect(detectPmcInstallFromRom(restored)?.pmc).toMatchObject({ effectsGameHeap: false, version: "13.2.4-heap220" });
  }, 60000);
});
