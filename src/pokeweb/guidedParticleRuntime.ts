import profiles from "../assets/codeinjection/guidedParticles.json";
import { requireAnimationAccess } from "./aiFeatureAccess";
import { decompressCode } from "../nds/codeCompression";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { recordGenericChange } from "./actionChangelog";
import { listCodeInjectionDlls, readCodeInjectionFile, stageCodeInjectionDll } from "./pmcModel";
import { parseRpm } from "./rpm";
import type { ProjectState } from "./projectStore";

// Permit upgrades only from these specific published runtime binaries.
const orbitV1 = {
  W2: "b816087cb0191ad60f2cbd3a909fda435e59c9c542dace9beaf1d117639fc3d9",
  B2: "e15bcfaa85b9529a72b0ac76cefdc8fc1be2f0a9eb3a0fd9d30ec9caa976e0d2",
};

const originPulseV1 = {
  W2: "92d0a096b3b40dc596d02644ae2155c67b358ce039764c788c69e97ed64aa0e6",
  B2: "6c50c8a3b3cd29083df37978c7142fb9e7d208a494738424c982a5ae655b242e",
};

const originPulseV2 = {
  W2: "65bde94ae4bcbdf5d002b98d19906e1f03686b22a70375f8b6957278d1dc9f4b",
  B2: "f8c2b120001123438aeb656348641b339011cfe48f29f4acbf471e05d956c8e2",
};

const urls = {
  B2: new URL("../assets/codeinjection/GuidedParticlesB2.dll", import.meta.url),
  W2: new URL("../assets/codeinjection/GuidedParticlesW2.dll", import.meta.url),
};

export function guidedVersion(project: ProjectState) {
  const version = project.session.baseVersion;
  return project.session.baseRom === "BW2" && (version === "B2" || version === "W2")
    && (!project.originalRomBytes || project.originalRomBytes[0x1e] === 0)
    && project.romInfo?.idCode === profiles[version].idCode ? version : undefined;
}

/** Run inside the same PMC transaction as the first guided SPA write. */
export async function stageGuidedParticles(project: ProjectState) {
  requireAnimationAccess();
  const version = guidedVersion(project);
  if (!version || !project.originalRomBytes || project.originalRomBytes[0x1e] !== 0)
    throw new Error("Guided particles require US Black 2 or White 2 revision 0.");
  const rom = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  const profile = profiles[version];
  if (rom.idCode !== profile.idCode) throw new Error("Guided particle ROM version mismatch.");
  const offset = profile.site - 0x02004000;
  const arm9 = project.arm9.length ? project.arm9 : decompressCode(rom.arm9);
  const bytes = Array.from(arm9.slice(offset, offset + 4), b => b.toString(16).padStart(2, "0")).join("");
  if (bytes !== profile.bytes) throw new Error("The SPL draw call has already been modified.");
  let installed = false;
  for (const file of listCodeInjectionDlls(project)) {
    const data = readCodeInjectionFile(project, rom, file.path);
    if (!data) continue;
    if (file.path.toLowerCase() === ("patches/" + profile.fileName).toLowerCase()) {
      const hash = sha256Hex(data);
      if (hash === orbitV1[version] || hash === originPulseV1[version] || hash === originPulseV2[version]) continue;
      if (hash !== profile.sha256) throw new Error("The guided particle DLL is different from this build.");
      installed = true;
      continue;
    }
    const rpm = parseRpm(data, { allowedMagics: ["DLXF"] });
    for (const { target, sourceSymbolIndex } of rpm.relocations) {
      if (target.module !== "ARM9") continue;
      const size = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
        : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" || target.type === "ARM_BRANCH" ? 12 : 4;
      const start = target.address & ~1;
      if (start < profile.site + 4 && start + size > profile.site)
        throw new Error(file.fileName + " already hooks the SPL draw call.");
    }
  }
  if (installed) return;
  const response = await fetch(urls[version]);
  if (!response.ok) throw new Error("Could not load the guided particle runtime.");
  const data = new Uint8Array(await response.arrayBuffer());
  if (sha256Hex(data) !== profile.sha256) throw new Error("Guided particle runtime failed its integrity check.");
  stageCodeInjectionDll(project, profile.fileName, data, "patches", project.originalRomBytes);
  recordGenericChange(project, "code_injection", "Installed guided particle motion.", "Guided particles",
    { key: "code-injection:guided-particles" });
}
