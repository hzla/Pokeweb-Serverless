import bw2Template from "../assets/data/bw2MastersheetTemplate.md?raw";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { resolveBw2ScriptOverlay } from "./bw2ScriptOverlayContext";
import { getRomFileBytes } from "./fileSystemModel";
import { resolveBw2GiftOperands } from "./gen5ScriptPokemonScanner";
import { parseHeaders } from "./headerModel";
import { printBlock, readBlock, sourceLines } from "./mastersheetEdits";
import { parseMastersheetMarkdown, type MastersheetSourceRange } from "./mastersheetModel";
import { createNarcStore, decodeRecord, type ProjectState } from "./projectStore";
import { cleanDisplayText } from "./text";

// Native zone and overworld object IDs in both BW2 versions. The lab is an
// interior zone of Route 6. Read the actor's current script entry from its event.
const GIFT_SOURCES = {
  "Aspertia City": { zone: 427, actor: 2 },
  "Driftveil City": { zone: 104, actor: 0 },
  "Route 6": { zone: 332, actor: 8 },
} satisfies Record<string, { zone: number; actor: number }>;

type GiftArea = keyof typeof GIFT_SOURCES;

// The Aspertia selection script writes the chosen slot here. Hugh's battle
// scripts read the same work variable to choose his party.
const BW2_STARTER_CHOICE_WORK = 0x4030;

export async function buildBw2MastersheetTemplate(project: ProjectState): Promise<{ markdown: string; unresolvedGifts: number }> {
  if (project.session.baseRom !== "BW2") throw new Error("The bundled mastersheet template requires Black 2 or White 2.");
  const source = await withGiftArchives(project);
  const lines = sourceLines(bw2Template);
  const { masterData, sourceRanges } = parseMastersheetMarkdown(bw2Template);
  const replacements: Array<{ range: MastersheetSourceRange; lines: string[] }> = [];
  let area = "";
  let unresolvedGifts = 0;
  let starterNames: Map<string, string> | undefined;

  for (const [index, element] of masterData.entries()) {
    const range = sourceRanges[index]!;
    if (element.tag === "h1") area = "";
    if (element.tag === "h2") area = lines[range.start]!.replace(/^##\s+/u, "").trim();
    if (element.tag !== "gifts") continue;
    const draft = readBlock(lines.slice(range.start, range.end));
    if (draft?.kind !== "gifts") continue;
    const giftArea = Object.hasOwn(GIFT_SOURCES, area) ? area as GiftArea : undefined;
    const gift = giftArea && readGift(source, giftArea);
    const isStarterGift = giftArea === "Aspertia City";
    if (isStarterGift) {
      starterNames = new Map(draft.entries.map((entry, slot) => [entry.name, gift?.orderedStarters ? gift.names[slot]! : `starter ${slot + 1}`]));
    }
    if (!gift) {
      unresolvedGifts += 1;
      draft.description = [draft.description, "Gift Pokémon could not be verified from this ROM."].filter(Boolean).join(" ");
      draft.entries = [];
    } else {
      draft.entries = gift.names.map((name) => ({
        name,
        note: isStarterGift ? "" : draft.entries[0]?.note ?? "",
      }));
    }
    replacements.push({ range, lines: printBlock(draft) });
  }

  for (const { range, lines: replacement } of replacements.reverse()) {
    lines.splice(range.start, range.end - range.start, ...replacement);
  }
  const markdown = lines.map((line) => line.replace(/(^!trm \d+ If you chose )(.+)$/u, (match, prefix: string, name: string) => {
    const detectedName = starterNames?.get(name);
    return detectedName ? prefix + detectedName : match;
  })).join("\n");
  return { markdown, unresolvedGifts };
}

function readGift(project: ProjectState, area: GiftArea): { names: string[]; orderedStarters: boolean } | undefined {
  const { zone, actor } = GIFT_SOURCES[area];
  const header = (project.headers ?? parseHeaders(project)).rows[zone + 1];
  if (!header) return undefined;
  const fileId = Number(header.script_id);
  const script = project.narcs.scripts?.rawFiles[fileId];
  if (!script) return undefined;
  const events = decodeRecord(project, "overworlds", Number(header.overworlds_id ?? header.map_id)).raw;
  const actorField = Object.keys(events ?? {}).find((key) => /^npc_\d+_overworld_id$/u.test(key) && events?.[key] === actor);
  if (!actorField) return undefined;
  const entryIndex = Number(events?.[actorField.replace(/overworld_id$/u, "script_id")]) - 1;
  if (!Number.isInteger(entryIndex) || entryIndex < 0) return undefined;
  const { overlayId } = resolveBw2ScriptOverlay(project, fileId);
  const captureWork = area === "Aspertia City" ? BW2_STARTER_CHOICE_WORK : undefined;
  const gifts = resolveBw2GiftOperands(script, { entryIndices: [entryIndex], overlayId, captureWork });
  if (!gifts?.length) return undefined;

  const starterSlots = captureWork === undefined ? [] : [0, 1, 2].map((slot) => (
    [...new Set(gifts.filter((gift) => gift.workValue === slot).flatMap((gift) => gift.values))]
  ));
  const orderedStarters = starterSlots.length > 0 && starterSlots.every((slot) => slot.length === 1);
  const species = orderedStarters ? starterSlots.flat() : [...new Set(gifts.flatMap((gift) => gift.values))];
  const names = species.map((id) => {
    if (id <= 0 || id >= (project.narcs.personal?.fileCount ?? 0)) return "";
    return cleanDisplayText(project.texts.banks.pokedex?.[id] ?? "");
  });
  return names.every(Boolean) ? { names, orderedStarters } : undefined;
}

async function withGiftArchives(project: ProjectState): Promise<ProjectState> {
  if (project.narcs.scripts && project.narcs.overworlds) return project;
  let bytes = project.originalRomBytes;
  if (!bytes) {
    const { activeRomMatchesProject, loadActiveRomBytes } = await import("./persistence");
    if (await activeRomMatchesProject(project)) bytes = await loadActiveRomBytes();
  }
  if (!bytes) throw new Error("Reconnect the source ROM to read the template’s Pokémon gifts.");
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  if (rom.idCode !== project.romInfo.idCode || bytes.length !== project.romInfo.size) throw new Error("The source ROM does not match this project.");
  const narcs = { ...project.narcs };
  for (const [name, path] of [["scripts", "a/0/5/6"], ["overworlds", "a/1/2/6"]] as const) {
    if (narcs[name]) continue;
    const fileId = rom.fileId(path);
    narcs[name] = createNarcStore(name, path, fileId, new NARC(getRomFileBytes(project, rom, fileId)));
  }
  return { ...project, originalRomBytes: bytes, narcs };
}
