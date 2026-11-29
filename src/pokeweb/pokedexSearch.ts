import { readU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { dexArchivePath, dexGame, dexWords, readDexWords, replaceDexMember } from "./pokedexRoster";
import type { ProjectState } from "./projectStore";
import { speciesExpansionConfig } from "./speciesExpansionIds";
import { cleanDisplayText, decodeGen5TextBank } from "./text";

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
