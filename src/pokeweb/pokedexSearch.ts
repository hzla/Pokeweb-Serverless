import { readU16, readU32, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { dexArchivePath, dexGame, dexWords, readDexWords, replaceDexMember } from "./pokedexRoster";
import { hydrateReadableOverlays } from "./nativeRomData";
import type { ProjectState } from "./projectStore";
import { speciesExpansionConfig } from "./speciesExpansionIds";
import { cleanDisplayText, decodeGen5TextBank } from "./text";

const BOX_SEARCH_OVERLAY = 255;
// Both US releases store 26 u16 starts and 26 u16 ends at the same overlay-relative offset.
const BOX_SPECIES_RANGES = 0x1d8d0;
const LETTERS = 26;

/** Materialize the PC Name menu's ranges from the same initials and order used by the Pokédex. */
export function materializeExpandedBoxNameSearch(project: ProjectState, rom: NintendoDSRom, romBytes: Uint8Array): void {
  if (!speciesExpansionConfig(project)) return;
  const game = dexGame(project, romBytes);
  if (game !== "B2" && game !== "W2") return;

  loadCodeInjectionNarcs(project, rom, ["pokedex_search"]);
  const search = project.narcs.pokedex_search!.rawFiles;
  const initials = search[1];
  const order = readDexWords(search[5]);
  if (!initials || order.length < 649 || order.some((id) => id === 0 || id >= initials.length || initials[id] >= LETTERS)) {
    throw new Error("The expanded Pokédex alphabetical order or initials could not be verified.");
  }

  hydrateReadableOverlays(project, rom, [BOX_SEARCH_OVERLAY]);
  const code = project.overlays[BOX_SEARCH_OVERLAY];
  const starts = BOX_SPECIES_RANGES;
  const ends = starts + LETTERS * 2;
  const abilityRanges = ends + LETTERS * 2;
  // Check the following ability table as well as the species ranges' shape, including on re-export.
  if (!code || code.length < abilityRanges + 8 || readU32(code, abilityRanges) !== 0x0c080801 ||
      readU32(code, abilityRanges + 4) !== 0x1b14140c || readU16(code, starts) !== 0 ||
      Array.from({ length: LETTERS }, (_, i) => i * 2).some((i) => {
        const end = readU16(code, ends + i);
        return end < readU16(code, starts + i) || (i < (LETTERS - 1) * 2 && end !== readU16(code, starts + i + 2));
      })) {
    throw new Error("The PC Box Name filter's letter ranges (overlay 255) could not be verified.");
  }

  // Keep the existing order within each letter, including edited names whose initial skips punctuation.
  const grouped = order.slice().sort((a, b) => initials[a] - initials[b]);
  const patched = code.slice();
  let index = 0;
  for (let letter = 0; letter < LETTERS; letter++) {
    writeU16(patched, starts + letter * 2, index);
    while (index < grouped.length && initials[grouped[index]] === letter) index++;
    writeU16(patched, ends + letter * 2, index);
  }
  if (order.some((id, i) => id !== grouped[i])) replaceDexMember(project, "pokedex_search", 5, dexWords(grouped));
  if (code.subarray(starts, abilityRanges).every((byte, i) => byte === patched[starts + i])) return;
  project.overlays[BOX_SEARCH_OVERLAY] = patched;
  project.patches ??= { dirtyOverlayIds: [], applied: {} };
  if (!project.patches.dirtyOverlayIds.includes(BOX_SEARCH_OVERLAY)) project.patches.dirtyOverlayIds.push(BOX_SEARCH_OVERLAY);
}

/** Refresh derived lists for edits from the Pokédex, Pokémon, and Text editors. */
export function materializeDexSearch(project: ProjectState, rom: NintendoDSRom, romBytes: Uint8Array): void {
  const game = dexGame(project, romBytes);
  if (!game) return;
  const personal = project.narcs.personal;
  const messages = project.narcs.message_texts;
  const nameBank = game === "B" || game === "W" ? 284 : 90;
  const namesDirty = messages?.dirty.has(nameBank);
  if (!personal || !namesDirty && !personal.dirty.size) return;
  const path = dexArchivePath(project, "pokedex_search");
  if (!path || rom.filenames.idOf(path) === undefined) return;
  const names = project.texts.banks.pokedex ?? [];
  const changedNames = new Set<number>();
  if (namesDirty && messages && rom.files[messages.fileId]?.length) {
    const before = new NARC(rom.files[messages.fileId]).files[nameBank];
    const after = messages.rawFiles[nameBank];
    if (before && after && (before.length !== after.length || !before.every((value, index) => after[index] === value))) {
      const old = decodeGen5TextBank(before).map((entry) => cleanDisplayText(entry[1], true));
      names.forEach((name, id) => { if (old[id] !== name) changedNames.add(id); });
    }
  }

  const isExpanded = Boolean(speciesExpansionConfig(project));
  const sourcePersonal = personal.dirty.size && rom.files[personal.fileId]?.length ? new NARC(rom.files[personal.fileId]).files : [];
  const numericChanged = (offset: number) => [...personal.dirty].some((id) => {
    const before = sourcePersonal[id], after = personal.rawFiles[id];
    return before?.length === after?.length && (after?.length === 60 || after?.length === 76)
      && readU16(before!, offset) !== readU16(after, offset);
  });
  const height = numericChanged(0x24), weight = numericChanged(0x26);
  if (!changedNames.size && !height && !weight) return;
  loadCodeInjectionNarcs(project, rom, ["pokedex_search"]);
  const search = project.narcs.pokedex_search!.rawFiles;
  if (search.length !== 10) return;

  if (changedNames.size && search[1]?.length >= 650) {
    const nameAt = (id: number) => names[id] ?? "";
    const order = readDexWords(search[5]);
    if (order.length >= 649 && order.every((species) => species < search[1].length && species > 0)) {
      const collator = new Intl.Collator("en", { sensitivity: "base", ignorePunctuation: true });
      const initials = search[1].slice();
      for (const id of order) {
        if (!changedNames.has(id)) continue;
        const first = nameAt(id).normalize("NFD").replace(/[^a-z]/giu, "")[0]?.toUpperCase();
        initials[id] = first ? first.charCodeAt(0) - 65 : 0;
      }
      replaceDexMember(project, "pokedex_search", 1, initials);
      replaceDexMember(project, "pokedex_search", 5, dexWords(order.sort((a, b) => collator.compare(nameAt(a), nameAt(b)))));
    }
  }

  const bits = isExpanded ? 11 : 10;
  const value = (entry: number, offset: number) => {
    const form = entry >> bits, species = entry & ((1 << bits) - 1);
    const base = personal.rawFiles[species];
    if (!base || base.length !== (project.session.baseRom === "BW" ? 60 : 76)) return undefined;
    const first = readU16(base, 0x1c);
    const record = form && first ? personal.rawFiles[first + form - 1] : base;
    return readU16(record?.length === base.length ? record : base, offset);
  };
  for (const [member, offset, direction] of [[6, 0x24, -1], [7, 0x24, 1], [8, 0x26, -1], [9, 0x26, 1]]) {
    if (offset === 0x24 ? !height : !weight) continue;
    const order = readDexWords(search[member]).map((entry) => ({ entry, size: value(entry, offset) }));
    if (order.length < 649 || order.some(({ size }) => size === undefined)) continue;
    order.sort((a, b) => direction * (a.size! - b.size!));
    replaceDexMember(project, "pokedex_search", member, dexWords(order.map(({ entry }) => entry)));
  }
}
