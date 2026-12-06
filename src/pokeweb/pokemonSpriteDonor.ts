/**
 * Copies one Pokémon's original sprite files out of an unedited ROM the user picks. Only the ROM header,
 * its file tables, one personal record and that sprite's 20 pokegra members are read; the rest of the ROM
 * stays on disk.
 */

import { readU16 } from "../nds/binary";
import { openNitroFsRom } from "../nds/romFileReader";
import { BW2_NARCS, BW_NARCS, VERSION_BY_ID_CODE_PREFIX } from "./constants";
import { findPokemonPersonalFormOwner } from "./pokemonLabels";
import { retailFormSpriteStart } from "./pokemonSpriteModel";
import type { ProjectState } from "./projectStore";
import { PWAN_ARCHIVE_PATH } from "./pwanAnimationModel";
import { isAddedSpecies } from "./speciesExpansionIds";
import { W2ANIM_PATH } from "./w2animCodec";

const FILES_PER_SPRITE = 20;
const LAST_RETAIL_SPECIES = 649;
const PERSONAL_FORM_OFFSET = 0x1e;
const PERSONAL_FORM_COUNT = 0x20;

type RetailSprite = { speciesId: number; formIndex: number };

/** The species and form a retail ROM files this sprite under, if the original game has it. */
export function retailSpriteFor(project: ProjectState, speciesId: number, formIndex = 0): RetailSprite | undefined {
  const baseRom = project.session.baseRom;
  if (baseRom !== "BW" && baseRom !== "BW2") return undefined;
  const owner = formIndex <= 0 ? findPokemonPersonalFormOwner(project, speciesId) : undefined;
  const retail = owner ? { speciesId: owner.speciesId, formIndex: owner.formIndex } : { speciesId, formIndex };
  if (retail.speciesId < 1 || retail.speciesId > LAST_RETAIL_SPECIES || isAddedSpecies(project, retail.speciesId)) return undefined;
  return retail;
}

export function donorGameNames(project: ProjectState): string {
  return project.session.baseRom === "BW" ? "Black or White" : "Black 2 or White 2";
}

/** The 20 pokegra files the unedited ROM has for this species form. */
export async function readOriginalSpriteFromRom(project: ProjectState, file: Blob, speciesId: number, formIndex = 0): Promise<Uint8Array[]> {
  const retail = retailSpriteFor(project, speciesId, formIndex);
  if (!retail) throw new Error("This Pokémon or form isn't in the original game, so an unedited ROM has no sprite for it.");
  const baseRom = project.session.baseRom as "BW" | "BW2";
  const rom = await openNitroFsRom(file);
  const version = VERSION_BY_ID_CODE_PREFIX[rom.gameCode.slice(0, 3)];
  if (!version || version.baseRom !== baseRom) throw new Error(`That isn't a Pokémon ${donorGameNames(project)} ROM. Choose an unedited ${donorGameNames(project)} ROM.`);
  if (rom.hasFile(W2ANIM_PATH) || rom.hasFile(PWAN_ARCHIVE_PATH)) {
    throw new Error("That ROM has animated sprites installed, so its sprite files aren't the originals. Choose an unedited ROM.");
  }
  const narcs = baseRom === "BW2" ? BW2_NARCS : BW_NARCS;
  const path = (name: string) => narcs.find((narc) => narc.name === name)!.path;
  let slot = retail.speciesId;
  if (retail.formIndex > 0) {
    const personal = (await rom.readArchiveMembers(path("personal"), [retail.speciesId])).get(retail.speciesId)!;
    if (personal.length <= PERSONAL_FORM_COUNT || retail.formIndex >= Math.max(1, personal[PERSONAL_FORM_COUNT])) {
      throw new Error("This form isn't in the original game, so an unedited ROM has no sprite for it.");
    }
    slot = retailFormSpriteStart(baseRom) + readU16(personal, PERSONAL_FORM_OFFSET) + retail.formIndex - 1;
  }
  const indices = Array.from({ length: FILES_PER_SPRITE }, (_, offset) => slot * FILES_PER_SPRITE + offset);
  const members = await rom.readArchiveMembers(path("pokemon_sprites"), indices);
  return indices.map((index) => members.get(index)!);
}
