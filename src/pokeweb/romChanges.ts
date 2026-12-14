import { readAscii, readU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { domainTitle } from "./actionChangelog";
import { ANIM_STREAMS_INDEX_PATH, ANIM_STREAMS_PATH, parseAnimStreamsIndex } from "./animStreamsModel";
import { CHANGELOG_NARCS, compareChangelogEntries, type ChangelogEntry } from "./changelogModel";
import type { NarcName } from "./constants";
import { readBw1Marts, bw1MartLabel } from "./bw1MartModel";
import type { ProjectState } from "./projectStore";
import { listNamedFiles } from "./fileSystemModel";
import { readComparisonProject } from "./loader";
import { readOptionalNativeData } from "./nativeRomData";
import { parsePwanArchiveBytes, PWAN_ARCHIVE_PATH } from "./pwanAnimationModel";
import type { RevisionChange } from "./revisionChanges";
import { comparePatches } from "./revisionPatches";
import { parseW2Anim } from "./w2animCodec";

type Files = Map<string, Uint8Array>;
const selected = new Set<NarcName>([...CHANGELOG_NARCS, "mart_counts"]);
const animationPaths = [ANIM_STREAMS_PATH, ANIM_STREAMS_INDEX_PATH, PWAN_ARCHIVE_PATH];

// Scan the borrowed views. Compare resources by path or overlay ID, never
// physical address: a repack can move virtually every file in the ROM.
function same(a?: Uint8Array, b?: Uint8Array): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  let i = 0;
  if ((a.byteOffset | b.byteOffset) % 4 === 0) {
    const words = a.length >>> 2;
    const left = new Uint32Array(a.buffer, a.byteOffset, words);
    const right = new Uint32Array(b.buffer, b.byteOffset, words);
    for (let w = 0; w < words; w++) if (left[w] !== right[w]) return false;
    i = words * 4;
  }
  for (; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function resources(rom: NintendoDSRom): Files {
  const files: Files = new Map();
  const paths = new Map(listNamedFiles(rom.filenames).map(file => [file.id, file.path]));
  for (const [cpu, table] of [["ARM9", rom.arm9OverlayTable], ["ARM7", rom.arm7OverlayTable]] as const) {
    for (let p = 0; p + 32 <= table.length; p += 32)
      paths.set(readU32(table, p + 24), `${cpu} overlay ${readU32(table, p)}`);
  }
  rom.files.forEach((bytes, id) => {
    const path = paths.get(id) ?? `ROM file #${id}`;
    if (!bytes.length && /(?:^|\/)_(?:removed|reserved)_\d+$/u.test(path)) return;
    files.set(path, bytes);
  });
  files.set("ARM9", rom.arm9);
  files.set("ARM7", rom.arm7);
  files.set("Launcher banner", rom.banner);
  files.set("ROM title", rom.data.subarray(0, 12));
  return files;
}

function differences(a: Files, b: Files): Set<string> {
  const keys = new Set([...a.keys(), ...b.keys()]);
  for (const key of keys) if (same(a.get(key), b.get(key))) keys.delete(key);
  return keys;
}

function dataChanges(entries: ChangelogEntry[]): RevisionChange[] {
  const rows: RevisionChange[] = [];
  for (const { domain, subject, text, comparison } of entries) {
    if (domain !== "trpok" || !comparison || !comparison.before.length || !comparison.after.length) {
      rows.push({ domain, subject, text });
      continue;
    }
    const { before, after, columns } = comparison;
    const start = rows.length;
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const a = before[i], b = after[i];
      const slot = `${subject} slot ${i + 1}`;
      if (!a || !b) {
        rows.push({ domain, subject, text: `${slot} ${b ? "added" : "removed"} ${(b ?? a)[1]}.` });
        continue;
      }
      for (let j = 1; j < columns.length; j++) {
        if (a[j] === b[j]) continue;
        const label = j === 1 ? slot : `${slot} (${b[1]}) ${columns[j]}`;
        rows.push({ domain, subject, text: `${label} ${a[j]} → ${b[j]}.` });
      }
    }
    if (start === rows.length) rows.push({ domain, subject, text: `${subject} team data changed.` });
  }
  return rows;
}

// BW stores inventories in an overlay or its expansion DLL, outside the
// BW2 mart archives handled by the ordinary changelog comparison.
function bwMartChanges(before: ProjectState, after: ProjectState): RevisionChange[] {
  const rows: RevisionChange[] = [];
  const stock = (project: ProjectState) => {
    const data = readBw1Marts(project);
    const item = (id: number) => project.texts.banks.items?.[id] ?? `Item #${id}`;
    return [...data.shops.map(shop => shop.map(item)),
      ...data.bpShops.map(shop => shop.map(entry => `${item(entry.itemId)} (${entry.price} BP)`))]
      .map((items, id) => ({ subject: bw1MartLabel(data, id), items }));
  };
  const left = stock(before), right = stock(after);
  right.forEach(({ subject, items }, id) => {
    const old = left[id].items;
    for (let i = 0; i < Math.max(old.length, items.length); i++) {
      if (old[i] !== items[i]) rows.push({ domain: "marts", subject,
        text: `${subject} item ${i + 1} changed from ${old[i] ?? "empty"} to ${items[i] ?? "empty"}.` });
    }
  });
  return rows;
}

function animationSides(files: Files): Files {
  const sides: Files = new Map();
  const streams = files.get(ANIM_STREAMS_PATH), index = files.get(ANIM_STREAMS_INDEX_PATH);
  if (streams?.length && index?.length) {
    const archive = parseW2Anim(streams);
    const bySheet = new Map(archive.entries.filter(e => e.arc === 4).map(e => [e.sheetFile, archive.manis.get(e.maniOffset)!]));
    for (const { speciesId, formIndex, assetIndex } of parseAnimStreamsIndex(index)) {
      for (const [side, offset] of [["front", 2], ["back", 11]] as const) {
        const mani = bySheet.get(assetIndex * 20 + offset);
        if (mani) sides.set(`${speciesId}:${formIndex}:${side}`, streams.subarray(mani.offset, mani.end));
      }
    }
  } else {
    const legacy = files.get(PWAN_ARCHIVE_PATH);
    if (legacy?.length) for (const o of parsePwanArchiveBytes(legacy)) {
      for (const side of ["front", "back"] as const) {
        if (o[side]) sides.set(`${o.speciesId}:${o.formIndex ?? 0}:${side}`, o[side].pwanBytes);
      }
    }
  }
  return sides;
}

function describeAnimations(before: Files, after: Files, names: string[]): RevisionChange[] {
  const a = animationSides(before), b = animationSides(after);
  return [...differences(a, b)].map(key => {
    const [id, form, side] = key.split(":");
    const subject = (names[Number(id)] || `Pokémon #${id}`) + (form === "0" ? "" : ` form ${form}`);
    const verb = !a.has(key) ? "Added" : !b.has(key) ? "Removed" : "Replaced";
    return { domain: "pokemon_sprites", subject, text: `${verb} ${subject} ${side} animation.` };
  });
}

function archiveMembers(bytes: Uint8Array) {
  if (readAscii(bytes, 0, 4) !== "NARC") return;
  return readOptionalNativeData(() => new NARC(bytes, { fileData: "view" }).files);
}

function describeResource(path: string, a?: Uint8Array, b?: Uint8Array, name?: NarcName): RevisionChange[] {
  const domain = name ?? "file_system", subject = name ? domainTitle(name) : path;
  if (a && b) {
    const left = archiveMembers(a), right = archiveMembers(b);
    if (left && right) {
      const rows: RevisionChange[] = [];
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (same(left[i], right[i])) continue;
        const verb = !left[i] ? "added" : !right[i] ? "removed" : "changed";
        rows.push({ domain, subject, text: `${subject} file #${i} ${verb}.` });
      }
      return rows;
    }
  }
  return [{ domain, subject, text: `${subject} ${!a ? "added" : !b ? "removed" : "changed"}.` }];
}

export function compareRomChanges(before: Uint8Array, after: Uint8Array): RevisionChange[] {
  const oldRom = new NintendoDSRom(before, { fileData: "view" }), newRom = new NintendoDSRom(after, { fileData: "view" });
  const left = resources(oldRom), right = resources(newRom);
  const changed = differences(left, right);
  const rows: RevisionChange[] = [];
  const a = readOptionalNativeData(() => readComparisonProject(oldRom, selected));
  const b = readOptionalNativeData(() => readComparisonProject(newRom, selected));
  const names = new Map((b ?? a)?.definitions.map(d => [d.path, d.name]));
  if (a && b) {
    if (a.project.session.baseRom === "BW") {
      const marts = readOptionalNativeData(() => bwMartChanges(a.project, b.project));
      if (marts) rows.push(...marts);
    }
    const paths = new Set(changed);
    const patches = readOptionalNativeData(() => comparePatches(a.project, b.project, paths));
    if (patches) {
      rows.push(...patches);
      for (const key of changed) if (!paths.has(key)) changed.delete(key);
    }
    for (const name of CHANGELOG_NARCS) {
      const path = b.definitions.find(d => d.name === name)?.path;
      if (name !== "grotto_odds" && (!path || !changed.has(path))) continue;
      if (!a.project.narcs[name] || !b.project.narcs[name]) continue;
      const entries = readOptionalNativeData(() => compareChangelogEntries(a.project, b.project, new Set([name])));
      if (!entries?.length) continue;
      for (const row of dataChanges(entries)) rows.push(row);
      if (path) changed.delete(path);
    }
    if (same(a.project.arm9, b.project.arm9) && a.project.arm9.length) changed.delete("ARM9");
  }
  if (animationPaths.some(path => changed.has(path))) {
    const entries = readOptionalNativeData(() => describeAnimations(left, right, b?.project.texts.banks.pokedex ?? []));
    if (entries?.length) {
      rows.push(...entries);
      for (const path of animationPaths) changed.delete(path);
    }
  }
  for (const path of changed) {
    for (const row of describeResource(path, left.get(path), right.get(path), names.get(path))) rows.push(row);
  }
  return rows;
}
