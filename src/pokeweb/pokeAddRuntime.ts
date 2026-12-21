import { readU32 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { getRomFileBytes } from "./fileSystemModel";
import { getOverlayInfo, getOverlayWorkingBytes } from "./overlayEditModel";
import { listCodeInjectionDlls, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";

const profiles = {
  IREO: { name: "PokewebPokeAddB2.dll", url: new URL("../assets/codeinjection/PokewebPokeAddB2.dll", import.meta.url), dispatch: 0x0216c0e4, permissions: 0x0216b4d8 },
  IRDO: { name: "PokewebPokeAddW2.dll", url: new URL("../assets/codeinjection/PokewebPokeAddW2.dll", import.meta.url), dispatch: 0x0216c124, permissions: 0x0216b518 },
};
type Profile = (typeof profiles)[keyof typeof profiles];
const UNSUPPORTED = "poke_add requires US Black 2 or White 2 revision 0.";

function profileFor(project: ProjectState): Profile | undefined {
  if (project.session.baseRom !== "BW2" || (project.originalRomBytes && project.originalRomBytes[0x1e] !== 0)) return;
  const code = project.romInfo.idCode;
  return code === "IREO" || code === "IRDO" ? profiles[code] : undefined;
}

export function supportsPokeAdd(project: ProjectState): boolean {
  return profileFor(project) !== undefined;
}

export function hasPokeAddRuntime(project: ProjectState): boolean {
  const profile = profileFor(project);
  return !!profile && listCodeInjectionDlls(project).some(module => module.path === `patches/${profile.name}` && module.version === "1.0.0");
}

export async function installPokeAddRuntime<T>(project: ProjectState, apply: (staged: ProjectState) => T): Promise<T> {
  const profile = profileFor(project);
  if (!profile) throw new Error(UNSUPPORTED);
  const response = await fetch(profile.url);
  if (!response.ok) throw new Error("Could not load the poke_add runtime.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  return installCodeInjectionPatch(project, staged => {
    const rom = new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" });
    if (rom.idCode !== project.romInfo.idCode || rom.data[0x1e] !== 0) throw new Error(UNSUPPORTED);
    const overlay = getOverlayInfo(staged, rom, 12);
    if (!overlay) throw new Error("Field overlay 12 is missing.");
    const raw = getOverlayWorkingBytes(staged, rom, 12);
    const sites = [profile.dispatch, profile.permissions];
    const expected = [0, 0x00010101];
    for (const [index, site] of sites.entries()) {
      const offset = site - overlay.ramAddress;
      if (offset < 0 || offset + 4 > raw.length || readU32(raw, offset) !== expected[index]) {
        throw new Error("A native patch changed the field command slot required by poke_add.");
      }
    }
    const path = `patches/${profile.name}`;
    for (const module of listCodeInjectionDlls(staged)) {
      if (module.path.toLowerCase() === path.toLowerCase()) {
        if (hasPokeAddRuntime(staged)) return apply(staged);
        throw new Error("The poke_add runtime path is already in use.");
      }
      const member = rom.filenames.idOf(module.path);
      const binary = staged.fileSystem?.additions?.[module.path] ?? (member === undefined ? undefined : getRomFileBytes(staged, rom, member));
      if (!binary) continue;
      const rpm = parseRpm(binary, { allowedMagics: ["DLXF"] });
      if (rpm.relocations.some(({ target, sourceSymbolIndex }) => {
        if (target.module !== "12") return false;
        const length = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
          : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 12 : 4;
        const start = target.address & ~1;
        return sites.some(site => start < site + 4 && site < start + length);
      })) throw new Error(`The poke_add runtime conflicts with ${module.fileName}.`);
    }
    stageCodeInjectionDll(staged, profile.name, bytes);
    recordGenericChange(staged, "code_injection", "Installed the poke_add runtime.", "Custom Pokémon gifts", { key: "poke-add-runtime" });
    return apply(staged);
  });
}
