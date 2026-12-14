import { getBattleTypeHudStatus, getMoveEffectivenessStatus } from "./battleTypeHudModel";
import { getCGearQuickActionsStatus } from "./cgearQuickActionsModel";
import { getNuzlockeEncountersStatus } from "./nuzlockeEncountersModel";
import { getPartyQuickActionsStatus } from "./partyQuickActionsModel";
import { getPokenavStatus, POKENAV_ARCHIVE } from "./pokenavModel";
import { readOptionalNativeData } from "./nativeRomData";
import type { ProjectState } from "./projectStore";
import type { RevisionChange } from "./revisionChanges";
import { detectDustCloudGemPatch, detectDustCloudItemPatch, detectForgettableHmPatch } from "./romPatchModel";

// Group companion libraries by feature. Only match bundled filenames, leaving
// third-party names intact. Versions come from the two images, never the catalog.
const groups: [RegExp, string][] = [
  [/^TypeIcons(?:Border)?(?:Chips|Circular|Solid)?(?:Redux)?$/, "Type Icons"],
  [/^MoveEffectiveness$/, "Move Effectiveness Preview"],
  [/^PokewebItems(?:Bag|Battle|BattleBag|Core|Field)$/, "Item Expansion"],
  [/^Pokeweb(?:Pwan(?:Battle|Misc|Summary|Trainer|LegacyRetired)?|AnimStreams)$/, "PWAN GIF Support"],
  [/^(?:(?:White|Black)(?:1|2Upgrade)Battle(?:Log|LogSummary|Counters)|BattleLogSaveGuard)$/, "Trainer Battle Log"],
  [/^CGearQuickActions(?:Field)?$/, "C-Gear Quick Actions"],
  [/^PartyQuickActions(?:Field)?$/, "Party Quick Actions"],
  [/^NuzlockeStyleEncounters$/, "Nuzlocke Encounters"],
  [/^Learnset(?:Viewer|Menu)$/, "Learnset Viewer"],
  [/^FormEvolution(?:Core)?$/, "Form Evolution"],
  [/^SpeciesExpansion(?:Box|DexInfo|DexList|DexSearch|Summary)?$/, "Species Expansion"],
  [/^QuickPokeBall(?:Session)?$/, "Quick Poké Ball"],
  [/^Nature(?:Palettes|Pwan)(?:Battle|Summary)$/, "Nature Palettes"],
  [/^MenuEvolution$/, "Enhanced Party Menu"],
  [/^BgmToggle$/, "Background Music Toggle"],
  [/^IntroSkip$/, "Skip Intro"],
  [/^TrainerNature$/, "Trainer Natures"],
  [/^PokewebMega$/, "Mega Evolution Runtime"],
  [/^PokewebTrainingItems$/, "Training Items"],
  [/^PortaPC$/, "Porta PC"],
  [/^AutoHmFieldUsage$/, "Auto HM Field Usage"],
  [/^Autorun$|^DoubleBattleFix$|^FlyDestinations$|^HardLevelCaps$|^InfiniteCandy$|^SummaryStatViewer$|^TrainerCustomization$|^TrainerFieldConditions$|^TrainerLevelCaps$/, ""],
];

type Feature = { paths: string[]; versions: Set<string>; enabled?: boolean; heap?: number };
function inventory(project: ProjectState) {
  const features = new Map<string, Feature>();
  function add(title: string, path?: string, version?: string): Feature {
    const feature: Feature = features.get(title) ?? { paths: [], versions: new Set<string>() };
    if (version) feature.versions.add(version);
    if (path) feature.paths.push(path);
    features.set(title, feature);
    return feature;
  }
  const pmc = project.codeInjection?.pmc;
  if (pmc) add("PMC", pmc.symbolPath, pmc.version).heap = pmc.workHeapKiB;
  const modules = project.codeInjection?.modules ?? [];
  const recognized = new Map<string, string>();
  if (modules.some(m => /TypeIcons|BattleTypeHud|MoveEffectiveness/iu.test(m.fileName))) {
    for (const [title, detect] of [["Type Icons", getBattleTypeHudStatus], ["Move Effectiveness Preview", getMoveEffectivenessStatus]] as const) {
      const status = readOptionalNativeData(() => detect(project));
      if (status?.installed && status.dllPath) recognized.set(status.dllPath, title);
    }
  }
  for (const module of modules) {
    const stem = module.fileName.replace(/(?:B2?|W2?)?(?:\.debug)?\.dll$/u, "");
    const match = groups.find(([pattern]) => pattern.test(stem));
    const title = recognized.get(module.path) ?? (match ? match[1] || stem.replace(/([a-z])([A-Z])/gu, "$1 $2") : module.path);
    add(title, module.path, module.version);
  }
  const runtime = project.codeInjection?.battleLog?.runtimeVersion;
  if (runtime && features.has("Trainer Battle Log")) {
    features.get("Trainer Battle Log")!.versions = new Set([String(runtime)]);
  }
  if (project.customUi?.installation) add("Custom UI").enabled = project.customUi.installation.enabled;
  for (const [name, detect] of [
    ["C-Gear Quick Actions", getCGearQuickActionsStatus], ["Party Quick Actions", getPartyQuickActionsStatus],
    ["Nuzlocke Encounters", getNuzlockeEncountersStatus], ["Pokenav", getPokenavStatus],
  ] as const) {
    if (!features.has(name === "Pokenav" ? "Learnset Viewer" : name)) continue;
    const status = readOptionalNativeData(() => detect(project));
    if (status?.installed) add(name, name === "Pokenav" ? POKENAV_ARCHIVE : undefined).enabled = status.enabled;
  }
  return features;
}

function version(feature: Feature): string {
  if (feature.versions.size !== 1) return "";
  return [...feature.versions][0].replace(/^v?(?=\d)/u, "v");
}

export function comparePatches(before: ProjectState, after: ProjectState, changed: Set<string>): RevisionChange[] {
  const entries: RevisionChange[] = [];
  const a = inventory(before), b = inventory(after);
  for (const subject of new Set([...a.keys(), ...b.keys()])) {
    const from = a.get(subject), to = b.get(subject);
    const push = (text: string) => entries.push({ domain: "code_injection", subject, text });
    const paths = [...(from?.paths ?? []), ...(to?.paths ?? [])];
    const modified = paths.some(path => changed.has(path));
    if (!from || !to) {
      const feature = (from ?? to)!;
      const suffix = [version(feature), feature.enabled === false ? "(disabled)" : ""].filter(Boolean).join(" ");
      push(`${to ? "Installed" : "Removed"} ${subject}${suffix ? " " + suffix : ""}.`);
    } else {
      const previous = version(from), current = version(to);
      if (previous && current && previous !== current) push(`Updated ${subject} ${previous} → ${current}.`);
      else if (modified && from.heap === to.heap) push(`Updated ${subject}.`);
      if (from.heap !== undefined && to.heap !== undefined && from.heap !== to.heap)
        push(`PMC bookkeeping heap ${from.heap} → ${to.heap} KiB.`);
      if (from.enabled !== undefined && to.enabled !== undefined && from.enabled !== to.enabled)
        push(`${to.enabled ? "Enabled" : "Disabled"} ${subject}.`);
    }
    for (const path of paths) changed.delete(path);
  }
  for (const [subject, detect] of [
    ["Forgettable HMs", detectForgettableHmPatch], ["Remove Dust Cloud Gems", detectDustCloudGemPatch],
    ["Remove Dust Cloud Items", detectDustCloudItemPatch],
  ] as const) {
    const from = readOptionalNativeData(() => detect(before)), to = readOptionalNativeData(() => detect(after));
    if ((from === "patched" && to === "unpatched") || (from === "unpatched" && to === "patched"))
      entries.push({ domain: "patches", subject, text: `${to === "patched" ? "Installed" : "Removed"} ${subject}.` });
  }
  return entries;
}
