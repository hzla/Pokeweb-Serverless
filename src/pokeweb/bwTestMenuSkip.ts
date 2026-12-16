import { readAscii, readU32, writeU16, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NintendoDSRom } from "../nds/rom";
import { getRomFileBytes } from "./fileSystemModel";
import type { ProjectState } from "./projectStore";

const boot = {
  B: { id: "IRBO", offset: 0x2ba18, logo: 0x021bd8e8, resume: 0x021bd824, init: 0x021bc3b9 },
  W: { id: "IRAO", offset: 0x2ba30, logo: 0x021bd93c, resume: 0x021bd878, init: 0x021bc40d },
};

/** Change only the first process queued by the BW startup driver in a disposable test project. */
export function prepareBwTestMenuSkip(project: ProjectState, source: Uint8Array): boolean {
  const version = project.session.baseVersion;
  if (project.session.baseRom !== "BW" || (version !== "B" && version !== "W")) return false;
  const { id, offset, logo, resume, init } = boot[version];
  const arm9 = project.arm9;
  if (source.length < 0x4000 || arm9.length < offset + 0x80 || project.romInfo.idCode !== id
    || readAscii(source, 12, 4) !== id || source[0x1e] !== 0 || readU32(source, 0x28) !== 0x02004000
    || ![0x1d,0x48,0x1e,0x49,0x1e,0x4a,0x01,0xf0,0x56,0xec].every((byte, i) => arm9[offset + i] === byte)
    || readU32(arm9, offset + 0x78) !== 88 || readU32(arm9, offset + 0x7c) !== logo) return false;

  const rom = new NintendoDSRom(source, { fileData: "view" });
  const menu = loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
    (_, fileId) => getRomFileBytes(project, rom, fileId), new Set([88])).get(88);
  if (!menu) return false;
  const data = project.overlays[88] ?? menu.data;
  const at = resume - menu.ramAddress;
  if (at < 0 || at + 12 > data.length || ![init, init + 0x2c, init + 0x78].every((fn, i) => readU32(data, at + i * 4) === fn)) return false;

  // Keep the original overlay load and PushGlobal call. Pass Continue's mode 1
  // instead of the logo work pointer and let the game reload the save normally.
  project.arm9 = new Uint8Array(arm9);
  writeU16(project.arm9, offset + 4, 0x2201); // movs r2, #1
  writeU32(project.arm9, offset + 0x7c, resume);
  project.arm9Dirty = true;
  return true;
}
