import { readU32, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { getRomFileBytes } from "./fileSystemModel";
import { MAP_HEADER_SIZE, MAX_MAP_HEADER_COUNT, stockMapHeaderCount } from "./mapHeaderLayout";
import { listCodeInjectionDlls } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";

type CountSite = { address: number; reader: number; signature: string; overlay?: number };

// These sites initialize the last-header cache and validate IDs in recorded
// battle locations. Other stock uses of the count are no-zone sentinels.
const BW1_REPLAY = "656869018a0d12498a4203d2a3689a0d8a4201d3";
const BW2_REPLAY = "63685801810d1248814203d2a268910d814201d3";
const SITES: Readonly<Record<string, readonly CountSite[]>> = {
  IRBO: [
    { address: 0x02013a44, reader: 0x02013a32, signature: "044920688186" },
    { address: 0x02165c04, reader: 0x02165bb4, signature: BW1_REPLAY, overlay: 10 },
  ],
  IRAO: [
    { address: 0x02013a54, reader: 0x02013a32, signature: "084920688186" },
    { address: 0x02165c24, reader: 0x02165bd4, signature: BW1_REPLAY, overlay: 10 },
  ],
  IREO: [
    { address: 0x02018774, reader: 0x02018762, signature: "044920688186" },
    { address: 0x02013c7c, reader: 0x02013c2c, signature: BW2_REPLAY },
  ],
  IRDO: [
    { address: 0x0201878c, reader: 0x02018762, signature: "0a4920688186" },
    { address: 0x02013c7c, reader: 0x02013c2c, signature: BW2_REPLAY },
  ],
};

/** Plan executable edits without mutating the live session or its source ROM. */
export function planMapHeaderRuntime(project: ProjectState, rom: NintendoDSRom, count: number) {
  const stock = stockMapHeaderCount(rom.idCode);
  const sites = SITES[rom.idCode];
  if (stock === undefined || !sites || rom.data[30] !== 0 || rom.idCode !== project.romInfo.idCode ||
    !Number.isInteger(count) || count < stock || count > MAX_MAP_HEADER_COUNT) {
    throw new Error("New headers require a supported US revision-0 Gen 5 ROM.");
  }
  const headerFile = rom.filenames.idOf("a/0/1/2");
  if (headerFile === undefined) throw new Error("The source ROM has no map header archive.");
  const sourceBytes = new NARC(rom.files[headerFile], { fileData: "view" }).files[0];
  if (!sourceBytes || sourceBytes.length % MAP_HEADER_SIZE) throw new Error("The source map header table is incomplete.");
  const sourceCount = sourceBytes.length / MAP_HEADER_SIZE;

  const modules = listCodeInjectionDlls(project.originalRomBytes === rom.data ? project : { ...project, originalRomBytes: rom.data });
  for (const module of modules) {
    const fileId = rom.filenames.idOf(module.path);
    const bytes = project.fileSystem?.additions?.[module.path] ??
      (fileId === undefined ? undefined : getRomFileBytes(project, rom, fileId));
    if (!bytes) continue;
    const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    const overlaps = rpm.relocations.some(({ target, sourceSymbolIndex }) => {
      const width = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0 :
        target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type.endsWith("BRANCH") ? 8 : 4;
      const touches = (start: number, length: number) => target.address < start + length && target.address + width > start;
      return sites.some(site => target.module === (site.overlay === undefined ? "ARM9" : String(site.overlay)) &&
        (touches(site.reader, site.signature.length / 2) || touches(site.address, 4)));
    });
    if (overlaps) throw new Error(`${module.fileName} already modifies a map header count reader.`);
  }

  const overlays = loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
    (_id, fileId) => getRomFileBytes(project, rom, fileId), new Set(sites.flatMap(site => site.overlay ?? [])));
  let arm9: Uint8Array | undefined;
  const overlayCounts = new Map<number, { data: Uint8Array; offset: number; count: number }>();
  for (const site of sites) {
    const overlay = site.overlay === undefined ? undefined : overlays.get(site.overlay);
    const base = site.overlay === undefined ? rom.arm9RamAddress : overlay?.ramAddress;
    const data = site.overlay === undefined ? arm9 ?? project.arm9 : project.overlays[site.overlay] ?? overlay?.data;
    const location = base === undefined ? -1 : site.address - base;
    const reader = base === undefined ? -1 : site.reader - base;
    const expected = site.signature.match(/../gu)!.map(byte => parseInt(byte, 16));
    const previous = location >= 0 && data ? readU32(data, location) : 0;
    if (!data || reader < 0 || location < 0 || location + 4 > data.length ||
      !expected.every((byte, i) => data[reader + i] === byte) || (previous !== stock && previous !== sourceCount)) {
      throw new Error("The ROM's map header count readers have been modified.");
    }
    if (previous === count) continue;
    if (site.overlay === undefined) {
      arm9 ??= data.slice();
      writeU32(arm9, location, count);
    } else {
      overlayCounts.set(site.overlay, { data, offset: location, count });
    }
  }
  return { arm9, overlayCounts };
}
