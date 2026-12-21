import { NintendoDSRom } from "../nds/rom";
import { installCodeInjectionPatch, loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { listCodeInjectionDlls, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { writeRpm } from "./rpm";
import { commitTextBank, getTextBank } from "./textModel";
import { verifyPwtHooks } from "./pwtSixPokemonRuntime";
import { matchmakingDll, matchmakingSites, type RankQuotas } from "./pwtMatchmaking";
import { champions, dialogue } from "./pwtHooks";

export const pwtPatches = {
  ExpandedChampions: { name: "Expanded PWT Champions Roster", description: "Draw seven different opponents from the full Champions roster each run.",
    module: 135, address: 0x21ef11c, signature: [112,181,13,28,6,28,40,28,0,33,16,34,0,36] },
  PwtMatchmaking: { name: "Custom PWT Matchmaking", description: "Choose how many trainers of each rank enter each tournament in World Tournament." },
  PwtDialogue: { name: "PWT Trainer Dialogue", description: "Give trainers #78 and up individual dialogue in World Tournament.",
    module: 134, address: 0x21f0838, signature: [78,44,0,211,0,36,11,74,0,32,2,33,51,28] },
};
export type PwtPatch = keyof typeof pwtPatches;
export const pwtPatchKeys = Object.keys(pwtPatches) as PwtPatch[];
export const dialogueStart = (id: number) => id < 78 ? [53,54].includes(id) ? 1000 : id * 8 : 1008 + (id - 78) * 8;
export const dialogueSize = dialogueStart(255);

export function pwtPatchStatus(project: ProjectState, key: PwtPatch) {
  const version = project.session.baseVersion;
  if (project.session.baseRom !== "BW2" || (version !== "B2" && version !== "W2")
    || project.romInfo.idCode !== (version === "B2" ? "IREO" : "IRDO") || (project.originalRomBytes?.[30] ?? 0) !== 0) return "unsupported";
  return listCodeInjectionDlls(project).some(d => d.path.toLowerCase() === `patches/${key}${version}.dll`.toLowerCase()
    && d.gameId === version && d.version === "1.0.0") ? "installed" : "ready";
}

export function installPwtPatch(project: ProjectState, key: PwtPatch, overrides: RankQuotas = {}) {
  return installCodeInjectionPatch(project, staged => {
    const bytes = staged.originalRomBytes!;
    if (pwtPatchStatus(staged, key) === "unsupported") throw Error("Requires US Black 2 or White 2 revision 0.");
    const rom = new NintendoDSRom(bytes, { fileData: "view" });
    if (rom.idCode !== staged.romInfo.idCode) throw Error("Reload the matching ROM.");
    const version = staged.session.baseVersion;
    if (key === "PwtMatchmaking") {
      const file = `${key}${version}.dll`;
      const previous = staged.codeInjection?.pwtQuotas;
      if (pwtPatchStatus(staged, key) === "installed" && !previous) throw Error("Unrecognized PWT matchmaking module.");
      const dll = matchmakingDll(version, overrides);
      verifyPwtHooks(staged, rom, matchmakingSites(version), file, previous ? matchmakingDll(version, previous) : dll);
      const result = stageCodeInjectionDll(staged, file, dll, "patches", bytes);
      staged.codeInjection!.pwtQuotas = structuredClone(overrides);
      return result;
    }
    const patch = pwtPatches[key];
    const address = patch.address - (version === "B2" ? 64 : 0);
    const code = key === "ExpandedChampions" ? champions : dialogue;
    const dll = writeRpm({
      code, baseAddress: 0, bssSize: 0,
      symbols: [{ name: null, address: 0, size: code.length, type: "FUNCTION_THM", attributes: 0 }],
      relocations: [{ target: { module: String(patch.module), address: (address + (key === "PwtDialogue" ? 2 : 0)) | 1,
        type: key === "PwtDialogue" ? "THUMB_BRANCH_LINK" : "THUMB_BRANCH" }, sourceSymbolIndex: 0 }],
      metadata: { PMCGameID: version, PMCModulePriority: 4, PMCVersion: "1.0.0" },
    }, { ident: "DLXF" });
    const file = `${key}${version}.dll`;
    verifyPwtHooks(staged, rom, [{ module: patch.module, address, bytes: new Uint8Array(patch.signature) }], file, dll);
    if (key === "PwtDialogue") {
      loadCodeInjectionNarcs(staged, rom, ["message_texts"]);
      const bank = getTextBank(staged, "message_texts", 407);
      if (bank.length === 1008) {
        const next = bank.slice();
        for (let i = bank.length; i < dialogueSize; i++) next.push([`0_${i}`, "…", 0]);
        commitTextBank(staged, "message_texts", 407, next);
      } else if (bank.length !== dialogueSize) throw Error("Unexpected PWT dialogue bank size.");
    }
    return stageCodeInjectionDll(staged, file, dll, "patches", bytes);
  });
}
