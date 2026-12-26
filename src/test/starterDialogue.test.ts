import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { romFixtureExists } from "./romFixtures";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { applyStarters } from "../pokeweb/starterModel";
import { getTextBank } from "../pokeweb/textModel";
import { decompileBw2Script, compileBw2Script } from "../pokeweb/bw2ScriptCompiler";
import { placeholderRows } from "../ui/textPlaceholderGuide";

it("keeps message codes separate from slot numbers and preserves unknown controls", () => {
  const text = "VAR(257, 1) VAR(60000, 3, 2)\\n";
  expect(
    placeholderRows(text, "")
      .filter((row) => row.active)
      .map((row) => row.sample),
  ).toEqual(["VAR(257, 1)", "\\n", "VAR(60000, 3, 2)"]);
  expect(placeholderRows("VAR(257, 0) VAR(257, 1)", "257").map(row => row.sample)).toEqual(["VAR(257, 0)", "VAR(257, 1)"]);
  expect(placeholderRows(text, "nickname")[0].sample).toBe("VAR(258, 0)");
  expect(placeholderRows(text, "256")[0].title).toBe("Trainer name");
  expect(placeholderRows(text, "257")[0].title).toBe("Pokémon species");
});

it("names known literal operands while preserving dynamic operands and slot numbers", () => {
  const bytes = compileBw2Script(`preserve_layout
script :main, entry: 1 do
 word_set_poke_species 0x00, 60
 word_set_poke_species 0x01, 0x8010
 word_set_move_name 0x01, 1
 word_set_item_name 0x02, 2
 halt
end`).bytes;
  const pokedex: string[] = [];
  pokedex[60] = "Poliwag";
  const result = decompileBw2Script(bytes, { nameBanks: { pokedex, moves: ["", "Pound"], items: ["", "Potion", "Potion"] } });
  expect(result.source).toContain("word_set_poke_species 0x00, SPECIES_POLIWAG");
  expect(result.source).toContain("word_set_poke_species 0x01, script_result");
  expect(result.source).toContain("word_set_move_name 0x01, MOVE_POUND");
  expect(result.source).toContain("word_set_item_name 0x02, ITEM_POTION__2");
  expect(compileBw2Script(result.source).bytes).toEqual(bytes);
});

for (const name of ["cleanwhite2.nds", "cleanblack2.nds"]) {
  const path = new URL("../../../" + name, import.meta.url);
  it.skipIf(!romFixtureExists(path))(
    "updates rival, quiz, menu and party checks in " + name,
    async () => {
      const p = await loadProjectFromRomBytes(readFileSync(path), name, {
        selectedNarcs: ["personal", "scripts", "story_texts", "starter_sprites", "evolutions", "headers", "pokemon_sprites"],
      });
      const scripts = p.narcs.scripts!.rawFiles;
      const alder = Uint8Array.from(scripts[878]);
      const words = (id: number) =>
        Array.from(decompileBw2Script(scripts[id]).source.matchAll(/word_set_poke_species 0x00, (0x[\da-f]+)/g), (m) =>
          Number(m[1]),
        );
      expect(applyStarters(p, [43, 240, 60]).warnings).toEqual([]);
      expect(words(878)).toEqual([60, 240, 43]);
      expect(words(808)).toEqual([43, 240, 60]);
      expect(getTextBank(p, "story_texts", 53)[12][1]).toBe("Poliwag");
      expect(getTextBank(p, "story_texts", 633)[6][1]).toContain("Magby");
      expect(decompileBw2Script(scripts[794]).source).toContain("event_temp_2 == 0x00b6");
      scripts[878] = alder;
      expect(applyStarters(p, [43, 240, 60]).warnings).toEqual([]);
      expect(words(878)).toEqual([60, 240, 43]);
      expect(applyStarters(p, [132, 143, 83]).warnings).toEqual([]);
      expect(applyStarters(p, [1, 4, 7]).warnings).toEqual([]);
      expect(words(878)).toEqual([7, 4, 1]);
    },
    60000,
  );
}
