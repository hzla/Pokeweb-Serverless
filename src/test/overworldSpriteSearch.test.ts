import { describe, expect, it } from "vitest";
import { overworldSpriteIds } from "../pokeweb/overworldModel";
import { bw2PickerFrame, normalizeSpriteSearch, spritePickerLabel, spriteSearchFilter } from "../pokeweb/overworldSpriteSearch";
import tags from "../assets/data/bw2SpriteTags.json";

const ids = overworldSpriteIds();
function search(query: string) {
  const matches = spriteSearchFilter(query, true);
  return ids.filter(id => matches(String(id), normalizeSpriteSearch(`${id} ${spritePickerLabel(id, true)}`)));
}

describe("BW2 sprite picker", () => {
  it("has a nonempty bundled label for every stock ID even without ROM labels", () => {
    expect(Object.keys(tags).map(Number)).toEqual(ids);
    expect(ids.filter(id => !spritePickerLabel(id, true).trim())).toEqual([]);
  });

  it("recognizes player variants and keeps gender terms distinct", () => {
    expect(search("Nate")).toEqual(expect.arrayContaining([1, 2, 3, 136, 140, 160, 231, 232, 239]));
    expect(search("Rosa")).toEqual(expect.arrayContaining([4, 5, 6, 137, 141, 161, 240, 241, 248]));
    expect(search("male player")).not.toContain(240);
    expect(search("bike rosa")).toContain(241);
  });

  it("matches classes, character names, teams, species and numeric prefixes", () => {
    expect(search("leader ELESA gym")).toEqual([88, 226]);
    expect(search("Iris champion")).toEqual([298]);
    expect(search("shadow triad")).toContain(182);
    expect(search("plasma grunt")).toEqual([98, 99, 293, 294]);
    expect(search("pokemon ranger")).toEqual([36, 37]);
    expect(search("hiker")).toContain(64);
    expect(search("Pikachu")).toEqual([4122, 4123]);
    expect(search("N")).toContain(289);
    expect(search("22")).toEqual(ids.filter(id => String(id).startsWith("22")));
  });

  it("preserves custom labels and leaves other games untagged", () => {
    expect(spritePickerLabel(298, true, "Custom")).toContain("Custom");
    expect(spritePickerLabel(298, false, "Custom")).toBe("Custom");
    expect(spritePickerLabel(298, false)).toBe("");
    expect(spriteSearchFilter("triad shadow", false)("182", "shadow triad")).toBe(false);
  });

  it("skips placeholder frames on the PWT leader sheets", () => {
    expect(bw2PickerFrame(252, 7)).toBe(2);
    expect(bw2PickerFrame(253, 7)).toBe(2);
    expect(bw2PickerFrame(257, 12)).toBeUndefined();
    expect(bw2PickerFrame(11, 7)).toBeUndefined();
  });
});
