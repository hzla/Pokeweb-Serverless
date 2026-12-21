import { convertSaveToExpanded, convertSaveToRetail, validateExpandedBag, type ItemSaveRules } from "../itemSaveFormat";
import { BLOCKS, SaveDocument } from "./document";
import type { RomContext } from "./romContext";
import { PokemonStorage } from "./storage";
import { equalBytes } from "../../nds/binary";

export function convertSaveLayout(doc: SaveDocument, target: SaveDocument["format"], rules: ItemSaveRules, fiveBox = false, rom?: Pick<RomContext, "isValidSpecies" | "moveCount">) {
  if (doc.family !== rules.family) throw Error("Black and White saves cannot be converted to or from Black 2 and White 2.");
  if (target === doc.format) return doc;
  for (const { pk, ref } of new PokemonStorage(doc).all()) {
    if (fiveBox && ref.area === "box" && ref.box >= 5) throw Error("Five-Box Mode cannot keep Pokémon in boxes 6–24. Move them before converting.");
    if (rom && !rom.isValidSpecies(pk.species)) throw Error(`Species ${pk.species} is unavailable in this ROM.`);
    if (rom) for (let slot = 0; slot < 4; slot++) {
      const move = pk.move(slot);
      if (move && move >= rom.moveCount) throw Error(`Move ${move} is unavailable in this ROM.`);
    }
    const tooHigh = target === "retail" && pk.heldItem > (doc.family === "BW2" ? 638 : 626);
    if (pk.heldItem && (tooHigh || rules.pocketOf(pk.heldItem) === undefined)) {
      throw Error(`Held item ${pk.heldItem} in ${ref.area === "box" ? "box " + (ref.box + 1) : ref.area}, slot ${ref.index + 1} is missing from the ROM.`);
    }
  }
  const raw = doc.encode();
  const converted = SaveDocument.open(target === "expanded" ? convertSaveToExpanded(raw, rules).bytes : convertSaveToRetail(raw, rules));
  if (converted.format !== target || converted.game !== doc.game ||
      converted.payloads.some((block, i) => i !== BLOCKS.bag && i !== 31 && !equalBytes(block, doc.block(i)))) {
    throw Error("Converted save failed verification.");
  }
  if (target === "expanded") {
    const error = validateExpandedBag(converted.block(BLOCKS.bag), rules);
    if (error) throw Error(error);
  }
  return converted;
}
