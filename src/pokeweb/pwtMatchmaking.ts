import { equalBytes, readU32, writeU32 } from "../nds/binary";
import type { NintendoDSRom } from "../nds/rom";
import { matchmaking } from "./pwtHooks";
import type { ProjectState } from "./projectStore";
import { parseRpm, writeRpm } from "./rpm";

export type RankQuotas = Record<number, number[]>;
const defaults: RankQuotas = {
  4: [4, 1, 2], 11: [4, 0, 1, 1, 1], 12: [3, 2, 2], 14: [3, 2, 2],
};

export function quotaIndex(id: number, type?: number) {
  if (id === 2 && type !== undefined && Number.isInteger(type) && type >= 0 && type < 17) return 16 + type;
  if (id === 1 || (Number.isInteger(id) && id >= 4 && id <= 15)) return id;
  throw Error("Choose a built-in tournament or a Type Expert type.");
}

export function defaultRanks(index: number): number[] | undefined {
  if (index === 1 || index >= 16) return undefined;
  const counts = defaults[index] ?? [0, 0, 7];
  return Array.from({length: 7}, (_, i) => counts[i] ?? 0);
}

export function rankQuotas(project: ProjectState, id: number, type?: number) {
  if (id === 3 || (id === 2 && type === undefined)) return undefined;
  const index = quotaIndex(id, type);
  return project.codeInjection?.pwtQuotas?.[index] ?? defaultRanks(index);
}

export function checkRanks(counts: number[]) {
  if (counts.length !== 7 || counts.some(n => !Number.isInteger(n) || n < 0 || n > 7)
    || counts.reduce((a,b) => a+b, 0) !== 7) throw Error("Choose exactly seven opponents.");
  if (counts[0] > 4) throw Error("Keep at least three opponents above rank 1.");
}

// Overlay 135 dispatches by cup. Leave the Download call intact.
export function matchmakingSites(version: string) {
  return [0x38,0xf6,0xa6,0x20,0x10,0x3a,0x68,0x86,0x4a,0x72].map((lo, i) => ({
    module: 135, address: 0x021ef324 + i * 8 - (version === "B2" ? 64 : 0),
    bytes: new Uint8Array([0xff, 0xf7, lo, i === 1 ? 0xfe : 0xff]),
  }));
}

export function matchmakingDll(version: string, overrides: RankQuotas) {
  const code = new Uint8Array(matchmaking.length + 33 * 8);
  code.set(matchmaking);
  if (version === "B2") {
    for (let i = matchmaking.length - 16; i < matchmaking.length; i += 4) writeU32(code, i, readU32(code, i) - 64);
  }
  for (let i = 0; i < 33; i++) {
    const counts = overrides[i] ?? defaultRanks(i === 0 ? 4 : i);
    if (!counts || i === 2 || i === 3) continue;
    checkRanks(counts);
    code.set([1, ...counts], matchmaking.length + 8 * i);
  }
  return writeRpm({
    code, baseAddress: 0, bssSize: 0,
    symbols: [{ name: null, address: 0, size: code.length, type: "FUNCTION_THM", attributes: 0 }],
    relocations: matchmakingSites(version).map(site => ({
      target: { module: "135", address: site.address | 1, type: "THUMB_BRANCH_LINK" as const }, sourceSymbolIndex: 0,
    })),
    metadata: { PMCGameID: version, PMCModulePriority: 4, PMCVersion: "1.0.0" },
  }, { ident: "DLXF" });
}

export function hydratePwtQuotas(project: ProjectState, rom: NintendoDSRom) {
  const version = project.session.baseVersion;
  if (!project.codeInjection || (version !== "B2" && version !== "W2")) return;
  const file = rom.filenames.idOf(`patches/PwtMatchmaking${version}.dll`);
  if (file === undefined) return;
  const bytes = rom.files[file];
  const {code} = parseRpm(bytes, { allowedMagics: ["DLXF"] });
  const overrides: RankQuotas = {};
  for (let i = 1; i < 33; i++) {
    const at = matchmaking.length + i * 8;
    if (!code[at] || i === 2 || i === 3) continue;
    const counts = Array.from(code.slice(at + 1, at + 8));
    checkRanks(counts);
    if (counts.join() !== defaultRanks(i)?.join()) overrides[i] = counts;
  }
  if (equalBytes(bytes, matchmakingDll(version, overrides))) project.codeInjection.pwtQuotas = overrides;
}
