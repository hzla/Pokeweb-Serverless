import { deepStrictEqual } from "node:assert";
import borderManifest from "../assets/codeinjection/typeIconBorderManifest.json";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../assets/codeinjection/battleTypeHudManifest.json";
import reduxManifest from "../assets/codeinjection/battleTypeHudReduxManifest.json";
import { writeU32 } from "../nds/binary";
import { Folder } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { getBattleTypeHudStatus, installBattleTypeHud, uninstallBattleTypeHud, getMoveEffectivenessStatus, installMoveEffectiveness, uninstallMoveEffectiveness, moveHighlightRgb555, DEFAULT_MOVE_HIGHLIGHT_COLORS, type TypeIconVariant } from "../pokeweb/battleTypeHudModel";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { detectPmcInstallFromRom, getPmcInstallStatus, stageCodeInjectionDll } from "../pokeweb/pmcModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { parseRpm, writeRpm } from "../pokeweb/rpm";

vi.mock("../assets/codeinjection/battleTypeHudManifest.json", async (original) => {
  const value = await original<{ default: typeof manifest }>();
  const copy = structuredClone(value.default);
  // Small synthetic resource, so tests exercise hash rejection without a ROM.
  const { createHash } = await import("node:crypto");
  for (const [name, game] of Object.entries(copy.games)) if (name.endsWith("2")) game.resources = { "430": createHash("sha256").update("PLTT").digest("hex") } as typeof game.resources;
  return { default: copy };
});
vi.mock("../assets/codeinjection/battleTypeHudReduxManifest.json", async original => {
  const value = await original<{ default: typeof reduxManifest }>(), copy = structuredClone(value.default);
  const { createHash } = await import("node:crypto");
  const raw = new TextEncoder().encode("REDUX_PLTT");
  let fingerprint = 0x811c9dc5;
  for (const byte of raw) fingerprint = Math.imul(fingerprint ^ byte, 0x01000193) >>> 0;
  copy.resources = { "430": { nativeSha256: createHash("sha256").update(raw).digest("hex"), nativeFingerprint: fingerprint.toString(16).padStart(8, "0") } } as typeof copy.resources;
  copy.panelExpansion = {} as typeof copy.panelExpansion;
  return { default: copy };
});
const acceptance = { B: manifest.games.B.dsAccepted, W: manifest.games.W.dsAccepted };
const moveAcceptance = { B: manifest.moveGames.B.dsAccepted, W: manifest.moveGames.W.dsAccepted };
afterEach(() => {
  vi.unstubAllGlobals(); manifest.games.B.dsAccepted = acceptance.B; manifest.games.W.dsAccepted = acceptance.W;
  manifest.moveGames.B.dsAccepted = moveAcceptance.B; manifest.moveGames.W.dsAccepted = moveAcceptance.W;
});
const variantSuffix: Record<TypeIconVariant, string> = { letters: "", circular: "Circular", solid: "Solid", chips: "Chips" };
const dll = (v: string, variant: TypeIconVariant = "letters") => new Uint8Array(readFileSync(new URL(
  `../assets/codeinjection/TypeIcons${variantSuffix[variant]}${v}.dll`, import.meta.url)));
function assets() {
  vi.stubGlobal("fetch", vi.fn(async (url: URL) => new Response(new Uint8Array(readFileSync(url)))));
}
describe("Battle HUD bundled installer", () => {
  it("selects Redux DLLs automatically, switches styles in place and recognizes exports", async () => {
    const p = project("W2"); assets();
    const archive = new NARC(new NintendoDSRom(p.originalRomBytes!).getFileByName("a/0/1/1"));
    archive.files[430] = new TextEncoder().encode("REDUX_PLTT");
    p.fileSystem = { replacements: { 344: archive.save() } };
    for (const [variant, suffix] of [["letters", ""], ["circular", "Circular"], ["solid", "Solid"], ["chips", "Chips"]] as const) {
      await installBattleTypeHud(p, variant);
      expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true, graphicsProfile: "redux", iconVariant: variant, updateAvailable: false });
      const exported = new NintendoDSRom(await exportModifiedRom(p));
      deepStrictEqual(exported.getFileByName("patches/TypeIconsW2.dll"), new Uint8Array(readFileSync(new URL(`../assets/codeinjection/TypeIcons${suffix}ReduxW2.dll`, import.meta.url))));
      expect(getBattleTypeHudStatus(project("W2", exported.data))).toMatchObject({ graphicsProfile: "redux", installed: true, iconVariant: variant, updateAvailable: false });
      deepStrictEqual(Object.keys(p.fileSystem!.additions!).filter(path => path.endsWith(".dll")), ["patches/TypeIconsW2.dll"]);
    }
    uninstallBattleTypeHud(p);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: false, graphicsProfile: "redux" });
  });
  it("updates a retail DLL to Redux when the matching panel profile is present", async () => {
    const p = project("W2"); assets(); await installBattleTypeHud(p);
    const archive = new NARC(new NintendoDSRom(p.originalRomBytes!).getFileByName("a/0/1/1"));
    archive.files[430] = new TextEncoder().encode("REDUX_PLTT");
    p.fileSystem!.replacements![344] = archive.save();
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, graphicsProfile: "redux", updateAvailable: true });
    await installBattleTypeHud(p);
    expect(getBattleTypeHudStatus(p).updateAvailable).toBe(false);
  });
  it("rejects altered Redux resources before staging PMC or a DLL", async () => {
    const p = project("W2"); assets();
    const archive = new NARC(new NintendoDSRom(p.originalRomBytes!).getFileByName("a/0/1/1"));
    archive.files[430] = new TextEncoder().encode("REDUX_PLTT!");
    p.fileSystem = { replacements: { 344: archive.save() } };
    const before = structuredClone(p);
    await expect(installBattleTypeHud(p)).rejects.toThrow(/member 430/u);
    deepStrictEqual(p, before);
  });
  it("blocks Redux updates and removal if the installed artwork has changed", async () => {
    const p = project("W2"); assets();
    const archive = new NARC(new NintendoDSRom(p.originalRomBytes!).getFileByName("a/0/1/1"));
    archive.files[430] = new TextEncoder().encode("REDUX_PLTT");
    p.fileSystem = { replacements: { 344: archive.save() } };
    await installBattleTypeHud(p);
    archive.files[430] = new TextEncoder().encode("ALTERED"); p.fileSystem!.replacements![344] = archive.save();
    const before = structuredClone(p);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ compatible: false, canUninstall: false, installed: true });
    expect(() => uninstallBattleTypeHud(p)).toThrow();
    await expect(installBattleTypeHud(p)).rejects.toThrow(/verified graphics/u);
    deepStrictEqual(p, before);
  });
  it.each(["B2", "W2"] as const)("installs, exports, reimports and recognizes %s without duplicate hooks", async v => {
    const p = project(v); assets();
    expect(getBattleTypeHudStatus(p)).toMatchObject({ compatible: true, checked: true, installed: false });
    await installBattleTypeHud(p);
    expect(getPmcInstallStatus(p).installed).toBe(true);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, canUninstall: true, updateAvailable: false });
    const exported = new NintendoDSRom(await exportModifiedRom(p));
    deepStrictEqual(exported.getFileByName(`patches/TypeIcons${v}.dll`), dll(v));
    const reimported = project(v, exported.data);
    expect(getBattleTypeHudStatus(reimported)).toMatchObject({ installed: true, compatible: true, canUninstall: true });
    await installBattleTypeHud(reimported);
    expect(reimported.fileSystem?.additions?.[`patches/TypeIcons${v}.dll`]).toBeUndefined();
    uninstallBattleTypeHud(reimported);
    const stripped = new NintendoDSRom(await exportModifiedRom(reimported));
    expect(stripped.filenames.idOf(`patches/TypeIcons${v}.dll`)).toBeUndefined();
    uninstallBattleTypeHud(p);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: false, pmcInstalled: true });
  });
  it.each(["B2", "W2"] as const)("checks the distributed %s code and overlay-only imports", v => {
    const bytes = dll(v); const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest.games[v].dllSha256);
    expect(rpm.bssSize).toBeLessThanOrEqual(384);
    expect(rpm.symbols.some(s => s.attributes & 2)).toBe(false);
    expect(rpm.relocations.filter(r => r.target.module !== "base").every(r => r.target.module === "168")).toBe(true);
  });
  it.each(["B2", "W2"] as const)("installs, detects and switches all %s icon variants in place", async v => {
    const p = project(v); assets();
    await installBattleTypeHud(p, "circular");
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true, updateAvailable: false, iconVariant: "circular" });
    deepStrictEqual(p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], dll(v, "circular"));
    deepStrictEqual(Object.keys(p.fileSystem!.additions!).filter(path => path.endsWith(".dll")), [`patches/TypeIcons${v}.dll`]);
    const exported = new NintendoDSRom(await exportModifiedRom(p));
    expect(getBattleTypeHudStatus(project(v, exported.data))).toMatchObject({ installed: true, iconVariant: "circular", updateAvailable: false });
    await installBattleTypeHud(p, "solid");
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true, updateAvailable: false, iconVariant: "solid" });
    deepStrictEqual(p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], dll(v, "solid"));
    deepStrictEqual(Object.keys(p.fileSystem!.additions!).filter(path => path.endsWith(".dll")), [`patches/TypeIcons${v}.dll`]);
    await installBattleTypeHud(p, "chips", "#ff0000");
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true, updateAvailable: false, iconVariant: "chips",
      iconVariants: ["letters", "circular", "solid", "chips"] });
    expect(getBattleTypeHudStatus(p).borderColor).toBeUndefined();
    deepStrictEqual(p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], dll(v, "chips"));
    const reopened = new NintendoDSRom(await exportModifiedRom(p));
    expect(getBattleTypeHudStatus(project(v, reopened.data))).toMatchObject({ installed: true, iconVariant: "chips", updateAvailable: false });
    await installBattleTypeHud(p, "letters");
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true, updateAvailable: false, iconVariant: "letters" });
    deepStrictEqual(p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], dll(v, "letters"));
    deepStrictEqual(Object.keys(p.fileSystem!.additions!).filter(path => path.endsWith(".dll")), [`patches/TypeIcons${v}.dll`]);
  });
  it.each((["B2", "W2"] as const).flatMap(v => (["circular", "solid", "chips"] as const).map(variant => [v, variant] as const)))("verifies the distributed %s %s DLL against its manifest", (v, variant) => {
    const bytes = dll(v, variant); const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    const entry = (manifest.games[v].variants as Record<string, { dllSha256: string; version: string }>)[variant]!;
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.dllSha256);
    expect(rpm.metadata.PMCVersion).toBe(entry.version);
    expect(rpm.bssSize).toBe(364);
    expect(rpm.relocations.filter(r => r.target.module !== "base").every(r => r.target.module === "168")).toBe(true);
  });
  it("rejects a raw native hook change even if an unchanged overlay is cached", async () => {
    const p = project("W2"); const rom = new NintendoDSRom(p.originalRomBytes!); const ov = rom.loadArm9Overlays([168]).get(168)!;
    p.overlays[168] = ov.data.slice(); const changed = ov.data.slice(); changed[manifest.games.W2.hooks[0]!.address - ov.ramAddress] ^= 1;
    p.fileSystem = { replacements: { [ov.fileId]: changed } };
    await expect(installBattleTypeHud(p)).rejects.toThrow(/compatibility failed/);
    expect(p.codeInjection).toBeUndefined();
  });
  it("updates the previous enemy-only build in place, including a renamed DLL", async () => {
    const p = project("W2"); assets();
    await installBattleTypeHud(p); uninstallBattleTypeHud(p);
    const old = new Uint8Array(readFileSync(new URL("./fixtures/battle-type-hud/BattleTypeHudW2-0.1.0.dll", import.meta.url)));
    stageCodeInjectionDll(p, "MyHud.dll", old);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, updateAvailable: true, dllPath: "patches/MyHud.dll" });
    await installBattleTypeHud(p);
    deepStrictEqual(p.fileSystem?.additions?.["patches/MyHud.dll"], dll("W2"));
    expect(p.fileSystem?.additions?.["patches/TypeIconsW2.dll"]).toBeUndefined();
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, updateAvailable: false });
  });
  it.each(["B2", "W2"] as const)("updates the previous %s angular-wedge DLL without changing its style or path", async v => {
    const p = project(v); assets();
    await installBattleTypeHud(p, "solid"); uninstallBattleTypeHud(p);
    const old = new Uint8Array(readFileSync(new URL(`./fixtures/battle-type-hud/TypeIconsSolid${v}-0.3.23.dll`, import.meta.url)));
    stageCodeInjectionDll(p, "MyTypeIcons.dll", old);
    const imported = project(v, await exportModifiedRom(p));
    expect(getBattleTypeHudStatus(imported)).toMatchObject({ installed: true, compatible: true, updateAvailable: true,
      iconVariant: "solid", dllPath: "patches/MyTypeIcons.dll" });
    await installBattleTypeHud(imported, getBattleTypeHudStatus(imported).iconVariant);
    const updated = new NintendoDSRom(await exportModifiedRom(imported));
    deepStrictEqual(updated.getFileByName("patches/MyTypeIcons.dll"), dll(v, "solid"));
    expect(updated.filenames.idOf(`patches/TypeIcons${v}.dll`)).toBeUndefined();
    expect(getBattleTypeHudStatus(project(v, updated.data))).toMatchObject({ installed: true, updateAvailable: false, iconVariant: "solid" });
  });
  it.each(["B2", "W2"] as const)("rejects an unrecognized %s native DS/DSi mode getter before staging", async v => {
    const p = project(v); assets();
    const signature = manifest.games[v].signatures.find(s => s.name === "IsDsi")!;
    p.arm9[signature.address - new NintendoDSRom(p.originalRomBytes!).arm9RamAddress] ^= 1;
    await expect(installBattleTypeHud(p, "solid")).rejects.toThrow(/IsDsi/);
    expect(p.codeInjection).toBeUndefined();
  });
  it("rejects incompatible resources and fetch failures before staging PMC", async () => {
    const p = project("W2"); const a = new NARC(); a.files = Array.from({ length: 431 }, () => new Uint8Array([0]));
    p.fileSystem = { replacements: { 344: a.save() } };
    await expect(installBattleTypeHud(p)).rejects.toThrow(/member 430/);
    expect(p.codeInjection).toBeUndefined();
    p.fileSystem = undefined;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    await expect(installBattleTypeHud(p)).rejects.toThrow(/404/);
    expect(p.codeInjection).toBeUndefined();
  });
  it("recognizes renamed copies, blocks duplicates and overlapping veneers", async () => {
    const p = project("W2"); assets(); await installBattleTypeHud(p); uninstallBattleTypeHud(p);
    stageCodeInjectionDll(p, "Renamed.dll", dll("W2"));
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, dllPath: "patches/Renamed.dll" });
    stageCodeInjectionDll(p, "Copy.dll", dll("W2"));
    expect(getBattleTypeHudStatus(p).compatible).toBe(false);
    delete p.fileSystem!.additions!["patches/Copy.dll"]; p.codeInjection!.modules = p.codeInjection!.modules!.filter(m => m.fileName !== "Copy.dll");
    uninstallBattleTypeHud(p);
    const foreign = parseRpm(dll("W2"), { allowedMagics: ["DLXF"] }); foreign.code[0] ^= 1;
    foreign.relocations = [{ sourceSymbolIndex: 0, target: { module: "168", address: manifest.games.W2.hooks[0]!.address - 8, type: "THUMB_BRANCH_SAFESTACK" } }];
    stageCodeInjectionDll(p, "Foreign.dll", writeRpm(foreign, { ident: "DLXF" }));
    await expect(installBattleTypeHud(p)).rejects.toThrow(/Foreign.dll/);
  });
  it.each(["B2", "W2"] as const)("installs %s components independently and removes either without touching the other", async v => {
    const p = project(v); assets();
    await installMoveEffectiveness(p);
    expect(getBattleTypeHudStatus(p).installed).toBe(false);
    expect(getMoveEffectivenessStatus(p).installed).toBe(true);
    await installBattleTypeHud(p);
    expect(getMoveEffectivenessStatus(p).compatible).toBe(true);
    uninstallBattleTypeHud(p);
    expect(getMoveEffectivenessStatus(p).installed).toBe(true);
    await installBattleTypeHud(p); uninstallMoveEffectiveness(p);
    expect(getBattleTypeHudStatus(p).installed).toBe(true);
    expect(getMoveEffectivenessStatus(p).installed).toBe(false);
  });
  it.each(["B2", "W2"] as const)("removes the exported %s preview and preserves Type Icons and its graphics", async v => {
    const p = project(v); assets();
    await installMoveEffectiveness(p);
    await installBattleTypeHud(p);
    const exported = new NintendoDSRom(await exportModifiedRom(p));
    const reopened = project(v, exported.data);
    const previewPath = `patches/MoveEffectiveness${v}.dll`;
    const iconsPath = `patches/TypeIcons${v}.dll`;
    const previewId = exported.fileId(previewPath);
    const iconsId = exported.fileId(iconsPath);
    expect(getMoveEffectivenessStatus(reopened)).toMatchObject({ installed: true, canUninstall: true });

    uninstallMoveEffectiveness(reopened);
    expect(getMoveEffectivenessStatus(reopened)).toMatchObject({ installed: false, compatible: true });
    const stripped = new NintendoDSRom(await exportModifiedRom(reopened));
    expect(stripped.filenames.idOf(previewPath)).toBeUndefined();
    expect(stripped.files[previewId]).toHaveLength(0);
    expect(stripped.filenames.idOf(iconsPath)).toBe(iconsId);
    deepStrictEqual(stripped.files[iconsId], exported.files[iconsId]);
    deepStrictEqual(stripped.getFileByName("a/0/1/1"), exported.getFileByName("a/0/1/1"));

    const reimported = project(v, stripped.data);
    expect(getBattleTypeHudStatus(reimported).installed).toBe(true);
    expect(getMoveEffectivenessStatus(reimported)).toMatchObject({ installed: false, pmcInstalled: true });
    await installMoveEffectiveness(reimported);
    const reinstalled = new NintendoDSRom(await exportModifiedRom(reimported));
    expect(getMoveEffectivenessStatus(project(v, reinstalled.data)).installed).toBe(true);
  });
  it("keeps custom move hooks and type-chart changes independent from icons", async () => {
    const p = project("W2"); assets();
    const rom = new NintendoDSRom(p.originalRomBytes!); const ov = rom.loadArm9Overlays([167]).get(167)!;
    const data = ov.data.slice(); const check = manifest.moveGames.W2.signatures.find(s => s.name === "TypeAffinity")!;
    data[check.address - ov.ramAddress] ^= 1; p.fileSystem = { replacements: { [ov.fileId]: data } };
    expect(getMoveEffectivenessStatus(p).compatible).toBe(false);
    await installBattleTypeHud(p);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true });
  });
  it.each(["icons", "moves"])("replaces the old combined module with %s only, then can install its companion", async kind => {
    const p = project("W2"); assets(); await installBattleTypeHud(p); uninstallBattleTypeHud(p);
    const old = new Uint8Array(readFileSync(new URL("./fixtures/battle-type-hud/BattleTypeHudW2-0.2.0.dll", import.meta.url)));
    stageCodeInjectionDll(p, "MyCombined.dll", old);
    expect(getBattleTypeHudStatus(p).legacyCombined).toBe(true);
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ legacyCombined: true, canUninstall: false });
    const selected = kind === "icons" ? installBattleTypeHud : installMoveEffectiveness;
    const companion = kind === "icons" ? installMoveEffectiveness : installBattleTypeHud;
    await selected(p);
    expect(kind === "icons" ? getMoveEffectivenessStatus(p).installed : getBattleTypeHudStatus(p).installed).toBe(false);
    deepStrictEqual(Object.keys(p.fileSystem!.additions!).filter(p => p.endsWith(".dll")), ["patches/MyCombined.dll"]);
    await companion(p);
    const rom = new NintendoDSRom(await exportModifiedRom(p)); const reimport = project("W2", rom.data);
    expect(getBattleTypeHudStatus(reimport)).toMatchObject({ installed: true, compatible: true, legacyCombined: false });
    expect(getMoveEffectivenessStatus(reimport)).toMatchObject({ installed: true, compatible: true, legacyCombined: false });
  });
  it("rejects other games and regions", async () => {
    const p = project("W2"); p.session.baseVersion = "W"; p.session.baseRom = "BW";
    await expect(installBattleTypeHud(p)).rejects.toThrow(/US Black, White, Black 2, and White 2/u);
    const q = project("B2"); q.originalRomBytes!.set(new TextEncoder().encode("IREJ"), 12);
    await expect(installBattleTypeHud(q)).rejects.toThrow(/US Black, White, Black 2, and White 2/u);
  });
  it.each(["B2", "W2"] as const)("edits only the six %s color bytes, preserving custom colors across export, reimport and reinstall", async v => {
    const p = project(v); assets();
    const colors = { superEffective: "#00ff00", notVeryEffective: "#0000ff", immune: "#ff00ff" };
    const original = new Uint8Array(readFileSync(new URL(`../assets/codeinjection/MoveEffectiveness${v}.dll`, import.meta.url)));
    await installMoveEffectiveness(p, colors);
    const customized = p.fileSystem!.additions![`patches/MoveEffectiveness${v}.dll`]!;
    expect(customized.length).toBe(original.length);
    const rpm = parseRpm(customized, { allowedMagics: ["DLXF"] });
    const base = parseRpm(original, { allowedMagics: ["DLXF"] });
    const offset = manifest.moveGames[v].builds["0.4.7"].colorOffset;
    const changed = [...rpm.code.keys()].filter(i => rpm.code[i] !== base.code[i]);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every(i => i >= offset && i < offset + 6)).toBe(true);
    expect(rpm.relocations).toEqual(base.relocations); expect(rpm.symbols).toEqual(base.symbols);
    deepStrictEqual([...rpm.code.slice(offset, offset + 6)], [0xe0, 3, 0, 0x7c, 0x1f, 0x7c]);
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ installed: true, updateAvailable: false, colors });
    const rom = new NintendoDSRom(await exportModifiedRom(p)); const reimport = project(v, rom.data);
    expect(getMoveEffectivenessStatus(reimport)).toMatchObject({ installed: true, compatible: true, colors });
    await installMoveEffectiveness(reimport);
    const again = new NintendoDSRom(await exportModifiedRom(reimport));
    deepStrictEqual(again.getFileByName(`patches/MoveEffectiveness${v}.dll`), customized);
    await installBattleTypeHud(reimport);
    expect(getMoveEffectivenessStatus(reimport).colors).toEqual(colors);
  });
  it("rejects invalid colors before staging and round-trips RGB555 at DS precision", async () => {
    const p = project("W2"); assets();
    await expect(installMoveEffectiveness(p, { ...DEFAULT_MOVE_HIGHLIGHT_COLORS, immune: "red" })).rejects.toThrow(/valid six-digit/);
    expect(p.codeInjection).toBeUndefined();
    expect(moveHighlightRgb555("#ffffff")).toBe(0x7fff);
    expect(moveHighlightRgb555("#000000")).toBe(0);
    expect(moveHighlightRgb555(DEFAULT_MOVE_HIGHLIGHT_COLORS.immune)).toBe(0x211f);
    expect(moveHighlightRgb555(DEFAULT_MOVE_HIGHLIGHT_COLORS.superEffective)).toBe(0x2b5e);
    expect(moveHighlightRgb555(DEFAULT_MOVE_HIGHLIGHT_COLORS.notVeryEffective)).toBe(0x62b3);
  });
  it.each(["code", "color high bit", "state size"])("rejects a customized DLL with invalid %s", async mutation => {
    const p = project("W2"); assets(); await installMoveEffectiveness(p); uninstallMoveEffectiveness(p);
    const original = new Uint8Array(readFileSync(new URL("../assets/codeinjection/MoveEffectivenessW2.dll", import.meta.url)));
    const rpm = parseRpm(original, { allowedMagics: ["DLXF"] });
    if (mutation === "code") rpm.code[0] ^= 1;
    else if (mutation === "color high bit") rpm.code[manifest.moveGames.W2.builds["0.4.7"].colorOffset + 1] |= 0x80;
    else rpm.bssSize = 0;
    stageCodeInjectionDll(p, "CustomPreview.dll", writeRpm(rpm, { ident: "DLXF" }));
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ compatible: false, canUninstall: false });
  });
  it("updates the previous standalone move module without changing icons", async () => {
    const p = project("W2"); assets(); await installBattleTypeHud(p);
    const icons = p.fileSystem!.additions!["patches/TypeIconsW2.dll"]!.slice();
    stageCodeInjectionDll(p, "OldPreview.dll", new Uint8Array(readFileSync(new URL("./fixtures/battle-type-hud/MoveEffectivenessW2-0.3.0.dll", import.meta.url))));
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ installed: true, updateAvailable: true });
    await installMoveEffectiveness(p, { superEffective: "#00ff00", notVeryEffective: "#0000ff", immune: "#ff00ff" });
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ installed: true, updateAvailable: false, dllPath: "patches/OldPreview.dll" });
    deepStrictEqual(p.fileSystem!.additions!["patches/TypeIconsW2.dll"], icons);
  });
  // Group by external relocation targets, retaining all four native hook layouts.
  it.each([
    ["0.3.0"], ["0.3.1"], ["0.3.2", "0.3.3", "0.3.7"],
    ["0.3.8", "0.3.9", "0.3.10", "0.3.11", "0.3.12", "0.3.13", "0.3.14", "0.3.15", "0.3.16"],
  ].map(versions => ({ versions })))("updates imported $versions icons without touching customized move colors", async ({ versions }) => {
    const p = project("W2"); assets();
    const colors = { superEffective: "#00ff00", notVeryEffective: "#0000ff", immune: "#ff00ff" };
    await installMoveEffectiveness(p, colors);
    const moves = p.fileSystem!.additions!["patches/MoveEffectivenessW2.dll"]!.slice();
    for (const version of versions) {
      stageCodeInjectionDll(p, "MyIcons.dll", new Uint8Array(readFileSync(new URL(`./fixtures/battle-type-hud/TypeIconsW2-${version}.dll`, import.meta.url))));
      expect(getBattleTypeHudStatus(p), version).toMatchObject({ installed: true, compatible: true, updateAvailable: true });
    }
    const imported = project("W2", await exportModifiedRom(p));
    expect(getBattleTypeHudStatus(imported)).toMatchObject({ installed: true, updateAvailable: true });
    expect(getMoveEffectivenessStatus(imported)).toMatchObject({ updateAvailable: false, colors });
    await installBattleTypeHud(imported);
    const exported = new NintendoDSRom(await exportModifiedRom(imported));
    deepStrictEqual(exported.getFileByName("patches/MyIcons.dll"), dll("W2"));
    deepStrictEqual(exported.getFileByName("patches/MoveEffectivenessW2.dll"), moves);
    expect(getBattleTypeHudStatus(imported)).toMatchObject({ installed: true, updateAvailable: false });
  });
});
describe.each(["B", "W"] as const)("BW1 Type Icons candidate %s", { timeout: 20000 }, v => {
  beforeEach(() => { manifest.games.B.dsAccepted = manifest.games.W.dsAccepted = true; });
  it("requires acceptance in both games and rejects later revisions", async () => {
    const p = project(v); assets();
    expect(acceptance).toEqual({ B: true, W: true });
    const moveSupported = getMoveEffectivenessStatus(project(v)).supported;
    for (const [b, w] of [[false, false], [true, false], [false, true]]) {
      manifest.games.B.dsAccepted = b; manifest.games.W.dsAccepted = w;
      const before = structuredClone(p);
      await expect(installBattleTypeHud(p)).rejects.toThrow(/awaiting DS gameplay/u);
      deepStrictEqual(p, before);
    }
    manifest.games.B.dsAccepted = manifest.games.W.dsAccepted = true;
    p.originalRomBytes![0x1e] = 1;
    await expect(installBattleTypeHud(p)).rejects.toThrow(/revision 0/u);
    expect(getMoveEffectivenessStatus(project(v)).supported).toBe(moveSupported);
  });
  it("does not offer italic chips, which are Black 2/White 2 only", async () => {
    manifest.games.B.dsAccepted = manifest.games.W.dsAccepted = true;
    const p = project(v); assets();
    expect(getBattleTypeHudStatus(p).iconVariants).toEqual(["letters", "circular", "solid"]);
    await expect(installBattleTypeHud(p, "chips")).rejects.toThrow(/no chips style/u);
  });
  it.each(["letters", "circular", "solid"] as const)("installs %s with native BW1 resources and preserves it after reopening", async variant => {
    const p = project(v); assets(); const original = new NintendoDSRom(p.originalRomBytes!);
    await installBattleTypeHud(p, variant);
    expect(getBattleTypeHudStatus(p)).toMatchObject({ installed: true, compatible: true, iconVariant: variant, canUninstall: true });
    const exported = new NintendoDSRom(await exportModifiedRom(p)), id = exported.fileId(`patches/TypeIcons${v}.dll`);
    const oldGraphics = new NARC(original.getFileByName("a/0/1/1")), graphics = new NARC(exported.getFileByName("a/0/1/1"));
    const changed = oldGraphics.files.flatMap((file, n) => Buffer.from(file).equals(Buffer.from(graphics.files[n])) ? [] : [n]);
    expect(changed).toEqual([165, 166, 168, 169, 171, 172, 174, 175]);
    expect(exported.loadArm9Overlays([94]).get(94)!.data).toEqual(original.loadArm9Overlays([94]).get(94)!.data);
    const reopened = project(v, exported.data);
    expect(getBattleTypeHudStatus(reopened)).toMatchObject({ installed: true, compatible: true, iconVariant: variant, canUninstall: true });
    await installBattleTypeHud(reopened, variant);
    deepStrictEqual(reopened.fileSystem?.replacements[id], dll(v, variant));
    expect(reopened.fileSystem?.additions?.[`patches/TypeIcons${v}.dll`]).toBeUndefined();
    uninstallBattleTypeHud(p);
    const removed = new NintendoDSRom(await exportModifiedRom(p));
    deepStrictEqual(new NARC(removed.getFileByName("a/0/1/1")).files, oldGraphics.files);
  });
  it("switches styles in place, recognizes renamed copies and rejects duplicates or overlaps", async () => {
    const p = project(v); assets(); await installBattleTypeHud(p, "circular");
    await installBattleTypeHud(p, "solid"); await installBattleTypeHud(p, "letters");
    deepStrictEqual(Object.keys(p.fileSystem!.additions!).filter(path => path.endsWith(".dll")), [`patches/TypeIcons${v}.dll`]);
    uninstallBattleTypeHud(p); stageCodeInjectionDll(p, "Mine.dll", dll(v, "solid"));
    expect((await installBattleTypeHud(p, "solid")).path).toBe("patches/Mine.dll");
    stageCodeInjectionDll(p, "Copy.dll", dll(v));
    await expect(installBattleTypeHud(p)).rejects.toThrow(/Multiple/u);
    const q = project(v), rpm = parseRpm(dll(v), { allowedMagics: ["DLXF"] });
    await installBattleTypeHud(q); uninstallBattleTypeHud(q);
    rpm.code[0] ^= 1; stageCodeInjectionDll(q, "Foreign.dll", writeRpm(rpm, { ident: "DLXF" }));
    await expect(installBattleTypeHud(q)).rejects.toThrow(/Foreign.dll/u);
  });
  it("rolls back failed PMC installation, altered hooks/resources and failed downloads", async () => {
    const p = project(v), original = structuredClone(p);
    assets(); vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      if (url.pathname.includes("PMC_")) throw new Error("PMC failed");
      return new Response(new Uint8Array(readFileSync(url)));
    }));
    await expect(installBattleTypeHud(p)).rejects.toThrow(/PMC failed/u); deepStrictEqual(p, original);
    assets(); const rom = new NintendoDSRom(p.originalRomBytes!);
    rom.arm9OverlayTable = rom.arm9OverlayTable.slice(0, 236 * 32); p.originalRomBytes = rom.save();
    const before = structuredClone(p);
    await expect(installBattleTypeHud(p)).rejects.toThrow(/overlay 237/u); deepStrictEqual(p, before);
    const q = project(v), r = new NintendoDSRom(q.originalRomBytes!), ov = r.loadArm9Overlays([94]).get(94)!;
    q.overlays[94] = ov.data.slice(); q.overlays[94]![manifest.games[v].hooks[0].address - ov.ramAddress] ^= 1;
    await expect(installBattleTypeHud(q)).rejects.toThrow(/compatibility failed/u);
    const damaged = project(v), archive = new NARC(r.getFileByName("a/0/1/1")); archive.files[168][80] ^= 1;
    damaged.fileSystem = { replacements: { [r.fileId("a/0/1/1")]: archive.save() } };
    const untouched = structuredClone(damaged);
    await expect(installBattleTypeHud(damaged)).rejects.toThrow(/member 168/u); deepStrictEqual(damaged, untouched);
  });
});
describe.each(["B", "W"] as const)("BW1 Move Effectiveness candidate %s", { timeout: 20000 }, v => {
  beforeEach(() => { manifest.moveGames.B.dsAccepted = manifest.moveGames.W.dsAccepted = true; assets(); });
  it("requires DS acceptance in both games without affecting icon availability", async () => {
    expect(moveAcceptance).toEqual({ B: true, W: true });
    const p = project(v), before = structuredClone(p);
    const iconsSupported = getBattleTypeHudStatus(p).supported;
    for (const [b, w] of [[false, false], [true, false], [false, true]]) {
      manifest.moveGames.B.dsAccepted = b; manifest.moveGames.W.dsAccepted = w;
      await expect(installMoveEffectiveness(p)).rejects.toThrow(/awaiting DS gameplay/u);
      deepStrictEqual(p, before);
    }
    expect(getBattleTypeHudStatus(p).supported).toBe(iconsSupported);
  });
  it("installs independently, preserves customized colors on reopen/reinstall and leaves native graphics intact", async () => {
    const p = project(v), original = new NintendoDSRom(p.originalRomBytes!);
    const colors = { superEffective: "#00ff00", notVeryEffective: "#0000ff", immune: "#ff00ff" };
    await installMoveEffectiveness(p, colors);
    expect(getPmcInstallStatus(p).installed).toBe(true);
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ compatible: true, installed: true, colors, canUninstall: true });
    const exported = new NintendoDSRom(await exportModifiedRom(p)), path = `patches/MoveEffectiveness${v}.dll`;
    const configured = exported.getFileByName(path), reopened = project(v, exported.data);
    deepStrictEqual(new NARC(exported.getFileByName("a/0/1/1")).files, new NARC(original.getFileByName("a/0/1/1")).files);
    expect(getMoveEffectivenessStatus(reopened)).toMatchObject({ installed: true, compatible: true, colors, canUninstall: true });
    await installMoveEffectiveness(reopened);
    deepStrictEqual(reopened.fileSystem?.replacements[exported.fileId(path)], configured);
    expect(reopened.fileSystem?.additions?.[path]).toBeUndefined();
    expect(getMoveEffectivenessStatus(reopened).colors).toEqual(colors);
    uninstallMoveEffectiveness(reopened);
    const stripped = new NintendoDSRom(await exportModifiedRom(reopened));
    expect(stripped.filenames.idOf(path)).toBeUndefined();
    expect(getMoveEffectivenessStatus(project(v, stripped.data))).toMatchObject({ installed: false, pmcInstalled: true });
    uninstallMoveEffectiveness(p);
    expect(getMoveEffectivenessStatus(p)).toMatchObject({ installed: false, pmcInstalled: true });
  });
  it.each(["letters", "circular", "solid"] as const)("coexists with %s icons in either installation order", async variant => {
    manifest.games.B.dsAccepted = manifest.games.W.dsAccepted = true;
    for (const movesFirst of [false, true]) {
      const p = project(v);
      if (movesFirst) await installMoveEffectiveness(p);
      await installBattleTypeHud(p, variant);
      if (!movesFirst) await installMoveEffectiveness(p);
      expect(getBattleTypeHudStatus(p)).toMatchObject({ compatible: true, installed: true, iconVariant: variant });
      expect(getMoveEffectivenessStatus(p)).toMatchObject({ compatible: true, installed: true });
      uninstallBattleTypeHud(p);
      expect(getMoveEffectivenessStatus(p)).toMatchObject({ compatible: true, installed: true });
      uninstallMoveEffectiveness(p);
    }
  });
  it("rejects modified readers, foreign or duplicate hooks, invalid settings and failures atomically", async () => {
    const p = project(v), original = structuredClone(p);
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      if (url.pathname.includes("PMC_")) throw new Error("PMC failed");
      return new Response(new Uint8Array(readFileSync(url)));
    }));
    await expect(installMoveEffectiveness(p)).rejects.toThrow(/PMC failed/u); deepStrictEqual(p, original);
    assets();
    await expect(installMoveEffectiveness(p, { ...DEFAULT_MOVE_HIGHLIGHT_COLORS, immune: "red" })).rejects.toThrow(/valid/u);
    deepStrictEqual(p, original);
    const sig = manifest.moveGames[v].signatures.find(s => s.name === "IsDsi")!;
    p.arm9[sig.address - new NintendoDSRom(p.originalRomBytes!).arm9RamAddress] ^= 1;
    await expect(installMoveEffectiveness(p)).rejects.toThrow(/IsDsi/u);
    const q = project(v); await installMoveEffectiveness(q);
    const data = new Uint8Array(readFileSync(new URL(`../assets/codeinjection/MoveEffectiveness${v}.dll`, import.meta.url)));
    stageCodeInjectionDll(q, "Copy.dll", data);
    await expect(installMoveEffectiveness(q)).rejects.toThrow(/Multiple/u);
    const r = project(v); await installMoveEffectiveness(r); uninstallMoveEffectiveness(r);
    const rpm = parseRpm(data, { allowedMagics: ["DLXF"] }); rpm.code[0] ^= 1;
    stageCodeInjectionDll(r, "Other.dll", writeRpm(rpm, { ident: "DLXF" }));
    await expect(installMoveEffectiveness(r)).rejects.toThrow(/Other.dll/u);
  });
});
describe("custom type icon borders", () => {
  it.each(["B2", "W2"] as const)("keeps the standard %s renderer for the native border color", async v => {
    const p = project(v); assets(); await installBattleTypeHud(p, "letters", "#101010");
    deepStrictEqual(p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], dll(v));
  });
  it.each(["B", "W", "B2", "W2"] as const)("retains the %s border through export, reimport, reinstall and style changes", async v => {
    const p = project(v); assets();
    await installBattleTypeHud(p, "circular", "#ff0000");
    expect(getBattleTypeHudStatus(p)).toMatchObject({ compatible: true, installed: true, iconVariant: "circular", borderColor: "#ff0000", updateAvailable: false });
    const data = p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], rpm = parseRpm(data, { allowedMagics: ["DLXF"] });
    const build = v === "B" || v === "W" ? manifest.games[v].builds[manifest.games[v].variants.circular.version as keyof typeof manifest.games.B.builds]
      : borderManifest.games[v].variants.circular.build;
    const at = v === "B" || v === "W" ? borderManifest.bw1[v][rpm.metadata.PMCVersion as keyof typeof borderManifest.bw1.B] : borderManifest.games[v].variants.circular.build.borderColorOffset;
    expect(Buffer.from(rpm.code.subarray(0, at)).toString("hex")).toBe(build.codeHex.slice(0, at * 2));
    expect(Buffer.from(rpm.code.subarray(at + 4)).toString("hex")).toBe(build.codeHex.slice((at + 4) * 2));
    const reopened = project(v, await exportModifiedRom(p));
    expect(getBattleTypeHudStatus(reopened)).toMatchObject({ compatible: true, borderColor: "#ff0000", iconVariant: "circular" });
    await installBattleTypeHud(reopened, "circular");
    expect(getBattleTypeHudStatus(reopened).borderColor).toBe("#ff0000");
    await installBattleTypeHud(reopened, "letters");
    expect(getBattleTypeHudStatus(reopened)).toMatchObject({ compatible: true, borderColor: "#ff0000", iconVariant: "letters" });
    await installBattleTypeHud(p, "solid", "#ff0000");
    deepStrictEqual(p.fileSystem!.additions![`patches/TypeIcons${v}.dll`], dll(v, "solid"));
  });
  it("retains a custom border with the Redux profile", async () => {
    const p = project("W2"); assets();
    const archive = new NARC(new NintendoDSRom(p.originalRomBytes!).getFileByName("a/0/1/1"));
    archive.files[430] = new TextEncoder().encode("REDUX_PLTT"); p.fileSystem = { replacements: { 344: archive.save() } };
    await installBattleTypeHud(p, "letters", "#00ff00");
    expect(getBattleTypeHudStatus(p)).toMatchObject({ graphicsProfile: "redux", compatible: true, borderColor: "#00ff00", updateAvailable: false });
    const reopened = project("W2", await exportModifiedRom(p));
    await installBattleTypeHud(reopened, "circular");
    expect(getBattleTypeHudStatus(reopened)).toMatchObject({ graphicsProfile: "redux", compatible: true, borderColor: "#00ff00", iconVariant: "circular" });
  });
  it("rejects invalid colors, altered code and an invalid RGB555 high bit", async () => {
    const p = project("W2"); assets(); const before = structuredClone(p);
    await expect(installBattleTypeHud(p, "letters", "red")).rejects.toThrow(/border color/u); deepStrictEqual(p, before);
    await installBattleTypeHud(p, "letters", "#d6d6d6");
    const path = "patches/TypeIconsW2.dll", original = p.fileSystem!.additions![path];
    for (const offset of [0, borderManifest.games.W2.variants.letters.build.borderColorOffset + 1]) {
      const rpm = parseRpm(original, { allowedMagics: ["DLXF"] }); rpm.code[offset]! ^= 0x80;
      p.fileSystem!.additions![path] = writeRpm(rpm, { ident: "DLXF" });
      expect(getBattleTypeHudStatus(p).compatible).toBe(false);
    }
  });
});

function project(v: "B" | "W" | "B2" | "W2", bytes?: Uint8Array): ProjectState {
  const profile = manifest.games[v];
  const bw1 = v === "B" || v === "W";
  if (!bytes) {
    const rom = new NintendoDSRom(new Uint8Array(0x200)); rom.data.set(new TextEncoder().encode(profile.rom_code), 12);
    rom.arm9 = new Uint8Array(0xa0000); rom.arm9RamAddress = 0x02000000; writeU32(rom.data, 0x28, rom.arm9RamAddress); rom.arm7 = new Uint8Array(4);
    rom.arm9OverlayTable = new Uint8Array((bw1 ? 237 : 344) * 32); rom.files = Array.from({ length: 345 }, () => new Uint8Array(4));
    const archive = new NARC(); archive.files = Array.from({ length: 431 }, () => new Uint8Array([0])); archive.files[430] = new TextEncoder().encode("PLTT"); rom.files[344] = bw1
      ? new Uint8Array(readFileSync(new URL("./fixtures/battle-type-hud/bw1-graphics.narc", import.meta.url))) : archive.save();
    rom.filenames = new Folder({ folders: [["a", new Folder({ folders: [["0", new Folder({ folders: [["1", new Folder({ files: ["1"], firstId: 344 })]] })]] })]] });
    for (let id = 0; id < (bw1 ? 237 : 344); id++) { writeU32(rom.arm9OverlayTable, id * 32, id); writeU32(rom.arm9OverlayTable, id * 32 + 24, id); }
    const overlay = bw1 ? 94 : 168, logic = bw1 ? 93 : 167, logicBase = bw1 ? 0x021b0000 : 0x02199000;
    for (const id of [logic, overlay]) { rom.files[id] = new Uint8Array(0x40000); writeU32(rom.arm9OverlayTable, id * 32 + 4, id === overlay ? profile.overlay_base : logicBase); writeU32(rom.arm9OverlayTable, id * 32 + 8, 0x40000); }
    const moves = manifest.moveGames[v];
    for (const s of [...(!bw1 ? borderManifest.games[v as "B2" | "W2"].signatures : []), ...profile.signatures, ...(moves?.signatures ?? []), ...profile.hooks.map(h => ({ ...h, segment: overlay })), ...(moves?.hooks.map(h => ({ ...h, segment: overlay })) ?? [])]) {
      const base = s.segment === 0 ? 0x02000000 : s.segment === overlay ? profile.overlay_base : logicBase;
      (s.segment === 0 ? rom.arm9 : rom.files[s.segment]!).set(Buffer.from(s.bytes, "hex"), s.address - base);
    }
    if (bw1) {
      const delta = v === "B" ? -0x18 : 0;
      for (const [address, value] of [[0x0200512a, "00f097f9"], [0x02034b94 + delta, "b81101eb"],
        [0x02034a68 + delta, "181201eb"], [0x02078ec0 + delta, "ed000000"]] as const)
        rom.arm9.set(Buffer.from(value, "hex"), address - rom.arm9RamAddress);
      rom.arm9[0x02078d8f + delta - rom.arm9RamAddress] = 0x0a;
    }
    bytes = rom.save({ filenames: rom.filenames });
  }
  const rom = new NintendoDSRom(bytes);
  return { originalRomBytes: bytes, session: { romName: "fixture", baseRom: bw1 ? "BW" : "BW2", baseVersion: v, fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { idCode: rom.idCode, title: "fixture", fileName: "fixture.nds", size: bytes.length }, arm9: rom.arm9,
    overlays: {}, narcs: {}, texts: { banks: {} }, formats: {}, trpokInfo: [], codeInjection: detectPmcInstallFromRom(rom) };
}
