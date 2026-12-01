import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readAscii, readU16, readU32, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import {
  buildBattleLogAncestryNarc,
  canUninstallBattleLog,
  detectBattleLogCompatibility,
  getBattleLogInstallStatus,
  patchBattleLogWifiListSync,
  restoreBattleLogWifiListSync,
  uninstallBattleLog,
} from "../pokeweb/battleLogModel";
import { parseRpm } from "../pokeweb/rpm";
import { battleLogSaveGuard } from "../pokeweb/battleLogSaveGuard";
import type { ProjectState } from "../pokeweb/projectStore";

const white2BattleLogDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/White2UpgradeBattleLog.dll", import.meta.url)),
);
const white2BattleCountersDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/White2UpgradeBattleCounters.dll", import.meta.url)),
);
const white2BattleLogSummaryDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/White2UpgradeBattleLogSummary.dll", import.meta.url)),
);
const black2BattleLogDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/Black2UpgradeBattleLog.dll", import.meta.url)),
);
const black2BattleCountersDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/Black2UpgradeBattleCounters.dll", import.meta.url)),
);
const black2BattleLogSummaryDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/Black2UpgradeBattleLogSummary.dll", import.meta.url)),
);
const black1BattleLogDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/Black1BattleLog.dll", import.meta.url)),
);
const black1BattleCountersDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/Black1BattleCounters.dll", import.meta.url)),
);
const black1BattleLogSummaryDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/Black1BattleLogSummary.dll", import.meta.url)),
);
const white1BattleLogDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/White1BattleLog.dll", import.meta.url)),
);
const white1BattleCountersDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/White1BattleCounters.dll", import.meta.url)),
);
const white1BattleLogSummaryDll = new Uint8Array(
  readFileSync(new URL("../assets/codeinjection/White1BattleLogSummary.dll", import.meta.url)),
);

describe("trainer battle log", () => {
  it("builds 1,024 ancestry members from vanilla evolution records", () => {
    const evolutions = Array.from({ length: 5 }, () => new Uint8Array(42));
    setEvolution(evolutions[1]!, 0, 4, 2);
    setEvolution(evolutions[2]!, 0, 4, 3);
    setEvolution(evolutions[1]!, 1, 4, 4);

    const archive = new NARC(buildBattleLogAncestryNarc(evolutions));

    expect(archive.files).toHaveLength(1024);
    expect(readAncestryMember(archive.files[3]!)).toEqual([1, 2, 3]);
    expect(readAncestryMember(archive.files[4]!)).toEqual([1, 4]);
    expect(readAncestryMember(archive.files[900]!)).toEqual([900]);
  });

  it("accepts expanded 48-byte evolution records and rejects mixed record sizes", () => {
    expect(() => buildBattleLogAncestryNarc([new Uint8Array(48)])).not.toThrow();
    expect(() => buildBattleLogAncestryNarc([new Uint8Array(42), new Uint8Array(48)])).toThrow(/expected 42/u);
  });

  it("keeps species indexes when an evolution archive has empty members", () => {
    const evolutions = [new Uint8Array(42), new Uint8Array(), new Uint8Array(42)];
    setEvolution(evolutions[2]!, 0, 4, 3);

    const archive = new NARC(buildBattleLogAncestryNarc(evolutions));

    expect(readAncestryMember(archive.files[1]!)).toEqual([1]);
    expect(readAncestryMember(archive.files[3]!)).toEqual([2, 3]);
  });

  it("handles cyclic evolution mappings without duplicating family members", () => {
    const evolutions = [new Uint8Array(42), new Uint8Array(42), new Uint8Array(42)];
    setEvolution(evolutions[1]!, 0, 4, 2);
    setEvolution(evolutions[2]!, 0, 4, 1);
    const archive = new NARC(buildBattleLogAncestryNarc(evolutions));
    expect(readAncestryMember(archive.files[1]!)).toEqual([1, 2]);
    expect(readAncestryMember(archive.files[2]!)).toEqual([1, 2]);
  });

  it("bundles split White 2 battle, counter, and summary DLXF runtimes", () => {
    expect(readAscii(white2BattleLogDll, 0, 4)).toBe("DLXF");
    expect(readAscii(white2BattleCountersDll, 0, 4)).toBe("DLXF");
    expect(readAscii(white2BattleLogSummaryDll, 0, 4)).toBe("DLXF");
    expect(externalHooks(white2BattleLogDll)).toEqual([
      "167:219ca89:THUMB_BRANCH",
      "167:21a8a65:THUMB_BRANCH",
      "167:21ae36d:THUMB_BRANCH",
    ]);
    expect(externalHooks(white2BattleCountersDll)).toEqual([
      "167:21b7ed4:THUMB_BRANCH_LINK",
      "167:21b8144:THUMB_BRANCH_LINK",
      "167:21bb3a9:THUMB_BRANCH",
    ]);
    expect(externalHooks(white2BattleLogSummaryDll)).toEqual([
      "207:21b6f36:THUMB_BRANCH_LINK",
      "207:21b6f4c:THUMB_BRANCH_LINK",
      "207:21b6f66:THUMB_BRANCH_LINK",
    ]);
  });

  it("bundles split relocated Black 2 battle, counter, and summary DLXF runtimes", () => {
    expect(readAscii(black2BattleLogDll, 0, 4)).toBe("DLXF");
    expect(readAscii(black2BattleLogSummaryDll, 0, 4)).toBe("DLXF");
    for (const dll of [black2BattleLogDll, black2BattleCountersDll, black2BattleLogSummaryDll]) {
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      expect(rpm.metadata).toMatchObject({ PMCGameID: "B2", PMCModulePriority: 4 });
    }
    expect(externalHooks(black2BattleLogDll)).toEqual([
      "167:219ca49:THUMB_BRANCH",
      "167:21a8a25:THUMB_BRANCH",
      "167:21ae32d:THUMB_BRANCH",
    ]);
    expect(externalHooks(black2BattleCountersDll)).toEqual([
      "167:21b7e94:THUMB_BRANCH_LINK",
      "167:21b8104:THUMB_BRANCH_LINK",
      "167:21bb369:THUMB_BRANCH",
    ]);
    expect(externalHooks(black2BattleLogSummaryDll)).toEqual([
      "207:21b6ef6:THUMB_BRANCH_LINK",
      "207:21b6f0c:THUMB_BRANCH_LINK",
      "207:21b6f26:THUMB_BRANCH_LINK",
    ]);
  });

  it("bundles versioned Black and White battle-log runtimes for overlays 93 and 131", () => {
    for (const [version, battle, counters, summary, addresses] of [
      ["B", black1BattleLogDll, black1BattleCountersDll, black1BattleLogSummaryDll, ["93:21b916c:THUMB_BRANCH", "93:21c4f64:THUMB_BRANCH", "93:21ca7f4:THUMB_BRANCH", "93:21d5b68:THUMB_BRANCH", "93:21d2a9c:THUMB_BRANCH_LINK", "93:21d2d00:THUMB_BRANCH_LINK", "131:21d80ce:THUMB_BRANCH_LINK", "131:21d80e4:THUMB_BRANCH_LINK", "131:21d80fe:THUMB_BRANCH_LINK"]],
      ["W", white1BattleLogDll, white1BattleCountersDll, white1BattleLogSummaryDll, ["93:21b918c:THUMB_BRANCH", "93:21c4f84:THUMB_BRANCH", "93:21ca814:THUMB_BRANCH", "93:21d5b88:THUMB_BRANCH", "93:21d2abc:THUMB_BRANCH_LINK", "93:21d2d20:THUMB_BRANCH_LINK", "131:21d80ee:THUMB_BRANCH_LINK", "131:21d8104:THUMB_BRANCH_LINK", "131:21d811e:THUMB_BRANCH_LINK"]],
    ] as const) {
      expect(parseRpm(battle, { allowedMagics: ["DLXF"] }).metadata).toMatchObject({ PMCGameID: version, PMCModulePriority: 4 });
      expect(parseRpm(counters, { allowedMagics: ["DLXF"] }).metadata).toMatchObject({ PMCGameID: version, PMCModulePriority: 4 });
      expect(parseRpm(summary, { allowedMagics: ["DLXF"] }).metadata).toMatchObject({ PMCGameID: version, PMCModulePriority: 4 });
      // BW1 profiles use explicit native addresses. An unresolved libc import
      // leaves a self-branch in the Summary draw wrapper at runtime.
      for (const dll of [battle, counters, summary]) {
        expect(parseRpm(dll, { allowedMagics: ["DLXF"] }).symbols.filter(symbol => symbol.attributes & 2)).toEqual([]);
      }
      expect([...externalHooks(battle), ...externalHooks(counters), ...externalHooks(summary)].sort()).toEqual([...addresses].sort());
    }
  });

  it("passes the client's BattleMon from the retail stack to KO move learning", () => {
    for (const [dll, hookAddress, archiveLookup] of [
      [black2BattleCountersDll, 0x021b8104, 0x02070cc9],
      [white2BattleCountersDll, 0x021b8144, 0x02070cf5],
    ] as const) {
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      const hook = rpm.relocations.find((relocation) =>
        relocation.target.module === "167" && relocation.target.address === hookAddress)!;
      const symbol = rpm.symbols[hook.sourceSymbolIndex]!;
      const offset = (symbol.address - rpm.baseAddress) & ~1;
      // push {r4,lr}; ldr r3,[sp,#8]: original caller's [sp,#0].
      expect(rpm.code.subarray(offset, offset + 4)).toEqual(hexBytes("10b5029b"));
      // The intervening BL uses normal PMC relocation; preserve its return.
      expect(readU16(rpm.code, offset + 8)).toBe(0xbd10); // pop {r4,pc}
      expect(countU32Occurrences(dll, archiveLookup)).toBe(1);
    }
  });

  it("keeps the EXP shared state store reachable after learning, without entering a BL suffix", () => {
    for (const [dll, delta, returnAddress] of [
      [black2BattleCountersDll, 0, 0x021b8063],
      [white2BattleCountersDll, 0x40, 0x021b80a3],
    ] as const) {
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      const hooks = rpm.relocations.filter((relocation) => relocation.target.module === "167");
      // Retail wazaOboeSeq completion: movs r0,#1; b shared_state_store.
      // E73D at 0x021B8052 jumps to 0x021B7ED0, not the preceding mov #13.
      const sharedStore = 0x021b8052 + delta + 4 + (((0xe73d & 0x7ff) << 1) - 0x1000);
      expect(sharedStore).toBe(0x021b7ed0 + delta);
      expect(hooks.some((hook) => hook.target.address <= sharedStore
        && sharedStore < hook.target.address + (hook.target.type === "THUMB_BRANCH_LINK" ? 4 : 8))).toBe(false);
      const transition = hooks.find((hook) => hook.target.address === 0x021b7e94 + delta)!;
      const symbol = rpm.symbols[transition.sourceSymbolIndex]!;
      const offset = (symbol.address - rpm.baseAddress) & ~1;
      expect(readU16(rpm.code, offset)).toBe(0x2800); // cmp exp,#0
      expect(readU16(rpm.code, offset + 2) & 0xff00).toBe(0xd100); // bne: preserve nonzero EXP
      expect(countU32Occurrences(dll, returnAddress)).toBe(1); // retail end-of-frame epilogue
    }
  });

  it("bundles only stripped battle-log runtimes", () => {
    for (const dll of [
      white2BattleLogDll,
      white2BattleCountersDll,
      white2BattleLogSummaryDll,
      black2BattleLogDll,
      black2BattleCountersDll,
      black2BattleLogSummaryDll,
      black1BattleLogDll,
      black1BattleCountersDll,
      black1BattleLogSummaryDll,
      white1BattleLogDll,
      white1BattleCountersDll,
      white1BattleLogSummaryDll,
    ]) {
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      expect(rpm.symbols.every((symbol) => symbol.name === null)).toBe(true);
    }
  });

  it("keeps the White 2 battle-time allocation within the observed fragmented-heap slot", () => {
    // cascdev's 160 KiB PMC heap had 7,136 bytes free but only a 2,528-byte
    // contiguous block when overlay 167 loaded.
    expect(readU32(white2BattleLogDll, 4)).toBeLessThanOrEqual(2528);
    expect(readU32(white2BattleCountersDll, 4)).toBeLessThan(readU32(white2BattleLogDll, 4));
    expect(readU32(white2BattleLogSummaryDll, 4)).toBeLessThan(readU32(white2BattleLogDll, 4));
  });

  it("does not recursively import the three retail functions replaced by entry hooks", () => {
    for (const dll of [white2BattleLogDll, black2BattleLogDll]) {
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      const imports = rpm.symbols
        .filter((symbol) => (symbol.attributes & 2) !== 0)
        .map((symbol) => symbol.name);

      expect(imports).not.toContain("ServerControl_RegisterTargets");
      expect(imports).not.toContain("ServerControl_CheckFainted");
      expect(imports).not.toContain("MainModule_NotifyBattleResult");
    }
  });

  it("resumes retail entry hooks after the complete eight-byte branch stub", () => {
    // RegisterTargets advances another four bytes so its live r3 moveParam is
    // copied to r7 before the trampoline uses r3 for the absolute branch.
    expect(countU32Occurrences(white2BattleLogDll, 0x021ae379)).toBe(1);
    expect(countU32Occurrences(white2BattleLogDll, 0x021a8a6d)).toBe(1);
    expect(countU32Occurrences(black2BattleLogDll, 0x021ae339)).toBe(1);
    expect(countU32Occurrences(black2BattleLogDll, 0x021a8a2d)).toBe(1);
    expect(countU32Occurrences(white1BattleLogDll, 0x021ca821)).toBe(1);
    expect(countU32Occurrences(white1BattleLogDll, 0x021c4f8d)).toBe(1);
    expect(countU32Occurrences(black1BattleLogDll, 0x021ca801)).toBe(1);
    expect(countU32Occurrences(black1BattleLogDll, 0x021c4f6d)).toBe(1);
    expect(countU32Occurrences(white2BattleLogDll, 0x021ae375)).toBe(0);
    expect(countU32Occurrences(white2BattleLogDll, 0x021ae371)).toBe(0);
    expect(countU32Occurrences(white2BattleLogDll, 0x021a8a69)).toBe(0);
    expect(countU32Occurrences(black2BattleLogDll, 0x021ae335)).toBe(0);
    expect(countU32Occurrences(black2BattleLogDll, 0x021ae331)).toBe(0);
    expect(countU32Occurrences(black2BattleLogDll, 0x021a8a29)).toBe(0);
  });

  it("does not call the invalid BW1 position-to-slot symbol", () => {
    // PW1Code resolves these supposed Thumb entry points to the literal-pool
    // word 0x00000271. The BW1 runtimes must invert the verified
    // Handler_PokeIDToPokePos mapping instead of branching into that data.
    expect(countU32Occurrences(black1BattleLogDll, 0x021ce8e9)).toBe(0);
    expect(countU32Occurrences(white1BattleLogDll, 0x021ce909)).toBe(0);
    expect(countU32Occurrences(black1BattleLogDll, 0x021c8011)).toBe(1);
    expect(countU32Occurrences(white1BattleLogDll, 0x021c8031)).toBe(1);
  });

  it("uses the BW1 per-block save-data accessor only in the history runtime", () => {
    // 0x020071C1 is GetSaveAsyncMain_WritingSize and ignores its second
    // argument. SaveControl_DataPtrGet starts at the following Thumb wrapper.
    for (const dll of [black1BattleLogDll, white1BattleLogDll]) {
      expect(countU32Occurrences(dll, 0x020071c1)).toBe(0);
      expect(countU32Occurrences(dll, 0x020071cd)).toBe(1);
    }
    // The summary now reads the selected Pokemon's own PK5 counters and no
    // longer scans or repairs the Wi-Fi history blocks.
    for (const dll of [black1BattleLogSummaryDll, white1BattleLogSummaryDll]) {
      expect(countU32Occurrences(dll, 0x020071c1)).toBe(0);
      expect(countU32Occurrences(dll, 0x020071cd)).toBe(0);
    }
  });

  it("reads the summary counters through each game's PK5 crypto and block helpers", () => {
    for (const [dll, addresses] of [
      [black1BattleLogSummaryDll, [0x02017dbd, 0x02017de5, 0x02019a51, 0x02019c39]],
      [white1BattleLogSummaryDll, [0x02017dd9, 0x02017e01, 0x02019a6d, 0x02019c55]],
      [black2BattleLogSummaryDll, [0x0201cc99, 0x0201ccc1, 0x0201ecdd, 0x0201eec5]],
      [white2BattleLogSummaryDll, [0x0201ccc5, 0x0201cced, 0x0201ed09, 0x0201eef1]],
    ] as const) {
      for (const address of addresses) {
        expect(countU32Occurrences(dll, address)).toBe(1);
      }
    }
  });

  it("draws the three summary counter fields through each retail summary renderer", () => {
    for (const [dll, drawAddress] of [
      [black1BattleLogSummaryDll, 0x021d6215],
      [white1BattleLogSummaryDll, 0x021d6235],
      [black2BattleLogSummaryDll, 0x021b4fa1],
      [white2BattleLogSummaryDll, 0x021b4fe1],
    ] as const) {
      expect(countU32Occurrences(dll, drawAddress)).toBe(1);
    }
  });

  it("accepts Black 2 and defers byte checks until a ROM is available", () => {
    const project = makeProject("B2");
    expect(detectBattleLogCompatibility(project)).toMatchObject({ supported: true, compatible: true, checked: false });
  });

  it("accepts Black and White and defers byte checks until a ROM is available", () => {
    expect(detectBattleLogCompatibility(makeProject("B"))).toMatchObject({ supported: true, compatible: true, checked: false });
    expect(detectBattleLogCompatibility(makeProject("W"))).toMatchObject({ supported: true, compatible: true, checked: false });
  });

  it("statically retires the Wi-Fi List shadow copy and is idempotent", () => {
    const arm9 = hexBytes("014a024b1847c046c40700004c890702");
    const once = patchBattleLogWifiListSync(arm9, 0x02009f0c);
    const twice = patchBattleLogWifiListSync(once, 0x02009f0c);

    expect([...once]).toEqual([...hexBytes("7047024b1847c046c40700004c890702")]);
    expect([...twice]).toEqual([...once]);
    expect([...arm9]).toEqual([...hexBytes("014a024b1847c046c40700004c890702")]);
  });

  it("retires Black 2's relocated memcpy target without changing its source", () => {
    const arm9 = hexBytes("014a024b1847c046c407000020890702");
    const patched = patchBattleLogWifiListSync(arm9, 0x02009f0c, "B2");

    expect([...patched]).toEqual([...hexBytes("7047024b1847c046c407000020890702")]);
    expect([...arm9]).toEqual([...hexBytes("014a024b1847c046c407000020890702")]);
  });

  it("retires the versioned Black and White Wi-Fi shadow copies", () => {
    const black = hexBytes("014a024b1847c046c4070000442d0802");
    const white = hexBytes("014a024b1847c046c40700005c2d0802");
    expect(patchBattleLogWifiListSync(black, 0x020097f0, "B")).toEqual(hexBytes("7047024b1847c046c4070000442d0802"));
    expect(patchBattleLogWifiListSync(white, 0x020097f0, "W")).toEqual(hexBytes("7047024b1847c046c40700005c2d0802"));
  });

  it("restores the Wi-Fi List routine when staged battle-log DLLs are uninstalled", () => {
    const project = makeProject("W2");
    const guardOffset = 0x02009f0c - 0x02004000;
    project.arm9 = new Uint8Array(guardOffset + 16);
    project.arm9.set(hexBytes("7047024b1847c046c40700004c890702"), guardOffset);
    project.fileSystem = {
      replacements: {},
      additions: {
        "patches/White2UpgradeBattleLog.dll": white2BattleLogDll,
        "patches/White2UpgradeBattleCounters.dll": white2BattleCountersDll,
        "patches/White2UpgradeBattleLogSummary.dll": white2BattleLogSummaryDll,
        "battlelog/ancestry.narc": new Uint8Array([1]),
      },
    };
    project.codeInjection = {
      battleLog: { ancestryPath: "battlelog/ancestry.narc" },
      modules: [
        { path: "patches/White2UpgradeBattleLog.dll", target: "patches", fileName: "White2UpgradeBattleLog.dll" },
        { path: "patches/White2UpgradeBattleCounters.dll", target: "patches", fileName: "White2UpgradeBattleCounters.dll" },
        { path: "patches/White2UpgradeBattleLogSummary.dll", target: "patches", fileName: "White2UpgradeBattleLogSummary.dll" },
      ],
    };

    uninstallBattleLog(project);

    expect(project.arm9.subarray(guardOffset, guardOffset + 16)).toEqual(hexBytes("014a024b1847c046c40700004c890702"));
    expect(project.fileSystem.additions).toEqual({});
    expect(project.codeInjection.modules).toEqual([]);
    expect(project.codeInjection.battleLog).toBeUndefined();
    expect(getBattleLogInstallStatus(project).installed).toBe(false);
  });

  it("keeps both ARM9 protections and the DLL when Item Expansion still owns the save guard", () => {
    const project = makeProject("W2");
    installStatusFixtures(project, "White2UpgradeBattleLog.dll", white2BattleLogDll,
      "White2UpgradeBattleCounters.dll", white2BattleCountersDll,
      "White2UpgradeBattleLogSummary.dll", white2BattleLogSummaryDll);
    const guard = battleLogSaveGuard("W2");
    project.fileSystem!.additions!["patches/PokewebItemsCoreW2.dll"] = new Uint8Array([1]);
    const arm9 = project.arm9.slice();

    uninstallBattleLog(project);

    expect(getBattleLogInstallStatus(project).installed).toBe(false);
    expect(project.fileSystem!.additions![guard.path]).toBeDefined();
    expect(project.arm9).toEqual(arm9);
  });

  it.each(["B", "W", "B2", "W2"] as const)("keeps %s counters while an Enhanced Party Menu companion is present", (game) => {
    const project = makeProject(game);
    const path = `patches/MenuEvolution${game}.dll`;
    project.codeInjection = {
      modules: [{ path, target: "patches", fileName: `MenuEvolution${game}.dll` }],
    };
    const before = structuredClone(project);

    expect(canUninstallBattleLog(project)).toBe(false);
    expect(() => uninstallBattleLog(project)).toThrow(/Uninstall Enhanced Party Menu/u);
    expect(project).toEqual(before);
  });

  it("restores a disabled Wi-Fi List routine idempotently", () => {
    const disabled = hexBytes("7047024b1847c046c40700004c890702");
    const restored = restoreBattleLogWifiListSync(disabled, 0x02009f0c);
    expect(restored).toEqual(hexBytes("014a024b1847c046c40700004c890702"));
    expect(restoreBattleLogWifiListSync(restored, 0x02009f0c)).toEqual(restored);
  });

  it("recognizes an installed split runtime after persistence releases the source ROM bytes", () => {
    const project = makeProject("W2");
    const guardOffset = 0x02009f0c - 0x02004000;
    project.arm9 = new Uint8Array(guardOffset + 16);
    project.arm9.set(hexBytes("7047024b1847c046c40700004c890702"), guardOffset);
    project.fileSystem = {
      // Existing modified ROMs replace the ancestry file by numeric file ID.
      // Once persistence releases originalRomBytes, the path can only be
      // recovered from the explicit battle-log install marker.
      replacements: { 123: new Uint8Array([1]) },
    };
    project.codeInjection = {
      pmc: { overlayId: 344, overlayPath: "overlay/overlay_0344.bin" },
      battleLog: { ancestryPath: "battlelog/ancestry.narc", runtimeVersion: 2 },
      modules: [
        { path: "patches/White2UpgradeBattleLog.dll", target: "patches", fileName: "White2UpgradeBattleLog.dll" },
        { path: "patches/White2UpgradeBattleCounters.dll", target: "patches", fileName: "White2UpgradeBattleCounters.dll" },
        { path: "patches/White2UpgradeBattleLogSummary.dll", target: "patches", fileName: "White2UpgradeBattleLogSummary.dll" },
      ],
    };
    expect(getBattleLogInstallStatus(project)).toMatchObject({
      installed: true,
      upToDate: false,
      updateAvailable: true,
      dllInstalled: true,
      counterDllInstalled: true,
      summaryDllInstalled: true,
      saveGuardInstalled: false,
    });

    // v5 used server/client pointers; v6 overwrote a shared EXP tail; v7
    // replayed level moves on KO-only checks; v8 lacked isolation; v9 used
    // target history even when the engine recorded a direct damage source;
    // v10 read the attacker's transient field position as a persistent slot.
    // when persistence has released the original DLL bytes.
    for (const oldVersion of [5, 6, 7, 8, 9, 10, 11]) {
      project.codeInjection.battleLog!.runtimeVersion = oldVersion;
      expect(getBattleLogInstallStatus(project)).toMatchObject({
        installed: true, upToDate: false, updateAvailable: true,
      });
    }
    project.codeInjection.battleLog!.runtimeVersion = 12;
    project.codeInjection.battleLog!.saveGuardVersion = 1;
    const guard = battleLogSaveGuard("W2");
    project.arm9.set(hexBytes(guard.daily.disabledHex), guard.daily.address - 0x02004000);
    project.codeInjection.modules!.push({path: guard.path, target: "patches", fileName: guard.filename});
    expect(getBattleLogInstallStatus(project)).toMatchObject({
      installed: true,
      upToDate: true,
      updateAvailable: false,
      runtimeVersion: 12,
    });
  });

  it("recognizes every current bundled runtime from its DLL bytes without relying on project metadata", () => {
    for (const [version, battleName, battle, counterName, counters, summaryName, summary] of [
      ["W2", "White2UpgradeBattleLog.dll", white2BattleLogDll, "White2UpgradeBattleCounters.dll", white2BattleCountersDll, "White2UpgradeBattleLogSummary.dll", white2BattleLogSummaryDll],
      ["B2", "Black2UpgradeBattleLog.dll", black2BattleLogDll, "Black2UpgradeBattleCounters.dll", black2BattleCountersDll, "Black2UpgradeBattleLogSummary.dll", black2BattleLogSummaryDll],
      ["W", "White1BattleLog.dll", white1BattleLogDll, "White1BattleCounters.dll", white1BattleCountersDll, "White1BattleLogSummary.dll", white1BattleLogSummaryDll],
      ["B", "Black1BattleLog.dll", black1BattleLogDll, "Black1BattleCounters.dll", black1BattleCountersDll, "Black1BattleLogSummary.dll", black1BattleLogSummaryDll],
    ] as const) {
      const project = makeProject(version);
      installStatusFixtures(project, battleName, battle, counterName, counters, summaryName, summary);
      expect(getBattleLogInstallStatus(project)).toMatchObject({
        installed: true,
        upToDate: true,
        updateAvailable: false,
        runtimeVersion: version.endsWith("2") ? 12 : 9,
      });
    }
  });

  it("offers an in-place update for the older PK5 counter-layout runtime", () => {
    const project = makeProject("W2");
    installStatusFixtures(
      project,
      "White2UpgradeBattleLog.dll",
      white2BattleLogDll,
      "White2UpgradeBattleCounters.dll",
      white2BattleCountersDll.subarray(0, white2BattleCountersDll.length - 16),
      "White2UpgradeBattleLogSummary.dll",
      white2BattleLogSummaryDll.subarray(0, white2BattleLogSummaryDll.length - 16),
    );

    expect(getBattleLogInstallStatus(project)).toMatchObject({
      installed: true,
      upToDate: false,
      updateAvailable: true,
      bundledRuntimeVersion: 12,
    });
  });

  it("offers repair when current DLLs lack either save ownership protection", () => {
    const project = makeProject("W2");
    installStatusFixtures(project, "White2UpgradeBattleLog.dll", white2BattleLogDll,
      "White2UpgradeBattleCounters.dll", white2BattleCountersDll,
      "White2UpgradeBattleLogSummary.dll", white2BattleLogSummaryDll);
    const guard = battleLogSaveGuard("W2");
    delete project.fileSystem!.additions![guard.path];
    expect(getBattleLogInstallStatus(project)).toMatchObject({installed:true,upToDate:false,updateAvailable:true,saveGuardInstalled:false});
    project.fileSystem!.additions![guard.path] = new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${guard.filename}`, import.meta.url)));
    project.arm9.set(hexBytes(guard.daily.expectedHex),guard.daily.address-0x02004000);
    expect(getBattleLogInstallStatus(project)).toMatchObject({installed:true,upToDate:false,updateAvailable:true,saveGuardInstalled:false});
  });
});

function externalHooks(bytes: Uint8Array): string[] {
  return parseRpm(bytes, { allowedMagics: ["DLXF"] }).relocations
    .filter((relocation) => relocation.target.module !== "base")
    .map((relocation) => `${relocation.target.module}:${relocation.target.address.toString(16)}:${relocation.target.type}`)
    .sort();
}

function setEvolution(member: Uint8Array, slot: number, method: number, target: number): void {
  const offset = slot * 6;
  writeU16(member, offset, method);
  writeU16(member, offset + 4, target);
}

function readAncestryMember(member: Uint8Array): number[] {
  expect(member[0]).toBe(1);
  return Array.from({ length: member[1] ?? 0 }, (_value, index) => readU16(member, 2 + index * 2));
}

function countU32Occurrences(bytes: Uint8Array, value: number): number {
  let count = 0;
  for (let offset = 0; offset + 4 <= bytes.length; offset += 1) {
    if (readU32(bytes, offset) === value) count += 1;
  }
  return count;
}

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from({ length: hex.length / 2 }, (_value, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

function installStatusFixtures(
  project: ProjectState,
  battleName: string,
  battle: Uint8Array,
  counterName: string,
  counters: Uint8Array,
  summaryName: string,
  summary: Uint8Array,
): void {
  const isBw1 = project.session.baseRom === "BW";
  const guardAddress = isBw1 ? 0x020097f0 : 0x02009f0c;
  const guardOffset = guardAddress - 0x02004000;
  const disabledGuard = project.session.baseVersion === "W2"
    ? "7047024b1847c046c40700004c890702"
    : project.session.baseVersion === "B2"
      ? "7047024b1847c046c407000020890702"
      : project.session.baseVersion === "W"
        ? "7047024b1847c046c40700005c2d0802"
        : "7047024b1847c046c4070000442d0802";
  project.arm9 = new Uint8Array(guardOffset + 16);
  project.arm9.set(hexBytes(disabledGuard), guardOffset);
  const guard = battleLogSaveGuard(project.session.baseVersion as "B" | "W" | "B2" | "W2");
  project.arm9.set(hexBytes(guard.daily.disabledHex), guard.daily.address - 0x02004000);
  project.fileSystem = {
    replacements: {},
    additions: {
      [`patches/${battleName}`]: battle,
      [`patches/${counterName}`]: counters,
      [`patches/${summaryName}`]: summary,
      [guard.path]: new Uint8Array(readFileSync(new URL(`../assets/codeinjection/${guard.filename}`, import.meta.url))),
      "battlelog/ancestry.narc": new Uint8Array([1]),
    },
  };
  project.codeInjection = {
    battleLog: { ancestryPath: "battlelog/ancestry.narc" },
  };
}

function makeProject(baseVersion: "B" | "W" | "B2" | "W2"): ProjectState {
  return {
    session: {
      romName: "test",
      baseVersion,
      baseRom: baseVersion === "B" || baseVersion === "W" ? "BW" : "BW2",
      fairy: false,
      fileIds: {},
      blacklist: [],
    },
    romInfo: { title: "test", idCode: baseVersion === "W2" ? "IRDO" : "IREO", fileName: "test.nds", size: 0 },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {},
    texts: { banks: {} },
    formats: {},
    trpokInfo: [],
  };
}
