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

const originPulseV3 = {
  W2: "df23ff6b9390778efda6767cd66df9f2f8bf9c6783fb6afd6421ee05eb183747",
  B2: "aca0dda8a5654995e69ebe74d7c6266a7587c64e920c000d0229be1216e5f243",
};

const previousLayers = {
  W2: { base: "6be3c356dc9fa5b61d01457f9f26f3f673621ea1b40709b41250e9a1487b6a81", shell: "5967d4a59a3c8e4260241806ca7977fce54399ac23b05023dd1fc4a65ef2953e" },
  B2: { base: "bf6aa42442029c45a47e92b46fef06d7aea3a3403ccbbae4def20491d027d063", shell: "36247fbc57efbaa4d6b9b17c579a25b6a4f428895e83726288f64df4cc7d7f5e" },
};

const urls = {
  B2: new URL("../assets/codeinjection/GuidedParticlesB2.dll", import.meta.url),
  W2: new URL("../assets/codeinjection/GuidedParticlesW2.dll", import.meta.url),
};

const shellUrls = {
  B2: new URL("../assets/codeinjection/shell/GuidedParticlesB2.dll", import.meta.url),
  W2: new URL("../assets/codeinjection/shell/GuidedParticlesW2.dll", import.meta.url),
};

export function guidedVersion(project: ProjectState) {
  const version = project.session.baseVersion;
  return project.session.baseRom === "BW2" && (version === "B2" || version === "W2")
    && (!project.originalRomBytes || project.originalRomBytes[0x1e] === 0)
    && project.romInfo?.idCode === profiles[version].idCode ? version : undefined;
}

/** Transformations need the shell controller, which also supports regular move layers. */
export function hasShellParticleRuntime(project: ProjectState, rom?: NintendoDSRom): boolean {
  const version = guidedVersion(project);
  if (!version) return false;
  const profile = profiles[version];
  const bytes = readCodeInjectionFile(project, rom, "patches/" + profile.fileName);
  return Boolean(bytes && sha256Hex(bytes) === profile.shellSha256);
}

/** Run inside the same PMC transaction as the first guided SPA write. */
export async function stageGuidedParticles(project: ProjectState, needsShell = false) {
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
      // A shell-capable controller is a superset. Never downgrade it on
      // a later Orbit or formation edit in this project.
      if (hash === profile.shellSha256 || (!needsShell && hash === profile.sha256)) {
        installed = true;
        continue;
      }
      if (hash === previousLayers[version].shell) {
        needsShell = true;
        continue;
      }
      if (hash === previousLayers[version].base || hash === profile.sha256 || hash === orbitV1[version] || hash === originPulseV1[version] || hash === originPulseV2[version] || hash === originPulseV3[version]) continue;
      throw new Error("The guided particle DLL is different from this build.");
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
  if (installed) return false;
  const response = await fetch((needsShell ? shellUrls : urls)[version]);
  if (!response.ok) throw new Error("Could not load the guided particle runtime.");
  const data = new Uint8Array(await response.arrayBuffer());
  if (sha256Hex(data) !== (needsShell ? profile.shellSha256 : profile.sha256)) throw new Error("Guided particle runtime failed its integrity check.");
  stageCodeInjectionDll(project, profile.fileName, data, "patches", project.originalRomBytes);
  recordGenericChange(project, "code_injection", "Installed guided particle motion.", "Guided particles",
    { key: "code-injection:guided-particles" });
  return true;
}
