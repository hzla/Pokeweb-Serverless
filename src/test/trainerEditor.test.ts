import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canEditTrainerName, getTrainerRecord, type TrainerRecord } from "../pokeweb/trainerModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { getTrainerTestBattleTeamText } from "../ui/trainerEditor";
import { renderTrainerDetail, renderTrainerListRowContent } from "../ui/trainerDetail";

vi.mock("../pokeweb/trainerModel", async (original) => ({
  ...await original<typeof import("../pokeweb/trainerModel")>(),
  canEditTrainerName: vi.fn(),
  getTrainerRecord: vi.fn(),
}));
vi.mock("../pokeweb/romPatchModel", async (original) => ({
  ...await original<typeof import("../pokeweb/romPatchModel")>(),
  detectSpecifyTrainerNaturesPatch: () => "patched",
}));

const project = { session: { baseRom: "BW2", baseVersion: "W2" }, narcs: {}, overlays: {}, arm9: new Uint8Array() } as unknown as ProjectState;
let trainer: TrainerRecord;
beforeEach(() => {
  trainer = {
    id: 1, raw: { class: 2 }, readable: { name: "Test <Trainer>", class: "Leader", class_id: 2, battle_type_1: "Singles", item_1: "Potion" },
    hasMoves: true, hasItems: true, spritePath: "unused.png",
    party: [0, 1].map((slot) => ({
      slot, speciesId: slot + 1, speciesName: slot ? "Ivysaur" : "Bulbasaur", spriteSlug: slot ? "ivysaur" : "bulbasaur",
      level: 12, ivs: 50, abilitySlot: 1, resolvedAbilitySlot: 1, abilityName: "Overgrow", gender: "Default", form: 0,
      moves: ["Tackle"], nature: "Hardy", natureSetting: "Auto", natureValue: 0,
    })),
    texts: [{ label: "Intro", typeId: 0, entryIndex: 0, bankIndex: 10, exists: true, value: "Let's battle!" }],
  };
  vi.mocked(getTrainerRecord).mockReset().mockImplementation(() => trainer);
  vi.mocked(canEditTrainerName).mockReset().mockReturnValue(false);
});

describe("trainer list and detail", () => {
  it("renders only summary fields and party icons in list rows", () => {
    const row = renderTrainerListRowContent(project, 1);
    expect(getTrainerRecord).toHaveBeenCalledWith(project, 1, { includeTexts: false });
    expect(row).toContain("Test &lt;Trainer&gt;");
    expect(row).toContain("Lv 12");
    expect(row.match(/class="wild td-row-mon"/gu)).toHaveLength(2);
    expect(row).not.toContain("contenteditable");
    expect(row).not.toContain("Let's battle!");
  });

  it("shows the level range across the party", () => {
    trainer.party[1].level = 15;
    expect(renderTrainerListRowContent(project, 1)).toContain("Lv 12–15");
  });

  it("makes the trainer heading editable when its name text is loaded", () => {
    expect(renderTrainerDetail(project, 1, 0, false)).toContain("<h1>Test &lt;Trainer&gt;</h1>");
    vi.mocked(canEditTrainerName).mockReturnValue(true);
    expect(renderTrainerDetail(project, 1, 0, false)).toContain(
      '<h1><span class="td-name" contenteditable="plaintext-only" spellcheck="false" role="textbox" aria-label="Trainer name" data-narc="trname" data-field-name="name">Test &lt;Trainer&gt;</span></h1>',
    );
  });

  it.each([["W2", "IRDO"], ["B2", "IREO"]] as const)("offers both trainer launch modes for %s", (baseVersion, idCode) => {
    const game: ProjectState = { ...project, session: { ...project.session, baseVersion }, romInfo: { ...project.romInfo, idCode } };
    const detail = renderTrainerDetail(game, 1, 0, true);
    expect(detail).toContain('data-trainer-test="overworld">From Overworld');
    expect(detail).toContain('data-trainer-test="battle">From Battle Start');
    game.romInfo.idCode = "IRDI";
    expect(renderTrainerDetail(game, 1, 0, true)).not.toContain("data-test-choices");
  });

  it("only offers Balance report locally or with the AI feature unlock", () => {
    trainer.raw.battle_type_1 = 0;
    const location = { hostname: "hosted.example", search: "" };
    const getItem = vi.fn<() => string | null>().mockReturnValue(null);
    vi.stubGlobal("location", location);
    vi.stubGlobal("localStorage", { getItem });
    try {
      const detail = () => renderTrainerDetail(project, 1, 0, true);
      expect(detail()).not.toContain("data-balance-report");
      expect(detail()).toContain("data-trainer-test");
      expect(detail()).toContain("data-vs-banner");
      location.search = "?okWithAI=true";
      expect(detail()).toContain("data-balance-report");
      getItem.mockReturnValue("true");
      location.search = "";
      expect(detail()).toContain("data-balance-report");
      location.search = "?okWithAI=false";
      expect(detail()).not.toContain("data-balance-report");
      location.hostname = "localhost";
      location.search = "?okWithAI=0";
      expect(detail()).not.toContain("data-balance-report");
      location.search = "";
      expect(detail()).toContain("data-balance-report");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders trainer settings, AI flags, dialogue and only the selected Pokemon's editor", () => {
    trainer.party[1].level = 42;
    trainer.readable["Risky Attacks"] = 1;
    const detail = renderTrainerDetail(project, 1, 1, true);
    expect(getTrainerRecord).toHaveBeenCalledWith(project, 1, { includeTexts: true });
    expect(detail).toContain('data-field-name="item_1"');
    expect(detail).toContain('data-trainer-ai="Expert"');
    expect(detail).toMatch(/data-trainer-ai="Risky Attacks" checked>\s*<span>Vs Rivals First Battles<\/span>/u);
    expect(detail).toMatch(/data-trainer-ai="Partner" >\s*<span>Baton Pass<\/span>/u);
    expect(detail).toContain(`data-trainer-text="0"`);
    expect(detail).toContain('data-field-name="level_1"');
    expect(detail).toContain(">42</div>");
    expect(detail).toContain('data-slot-select="nature_1"');
    expect(detail).not.toContain('data-field-name="level_0"');
    expect(detail.match(/class="td-mon( is-selected)?"/gu)).toHaveLength(2);
    expect(detail).toContain("data-party-add");
  });

  it("falls back to the first Pokemon when the selected slot was deleted", () => {
    trainer.party.pop();
    const detail = renderTrainerDetail(project, 1, 1, false);
    expect(detail).toContain('data-field-name="level_0"');
    expect(detail).not.toContain('data-field-name="level_1"');
    expect(detail).not.toContain('data-slot-select="nature_0"');
  });

  it("keeps fallback image URLs dormant until their cells approach the viewport", () => {
    const images = renderTrainerListRowContent(project, 1).match(/<img\b[^>]*>/gu)!;
    expect(images).toHaveLength(2);
    for (const image of images) {
      expect(image).toContain("data-trainer-image-src=");
      expect(image).toContain('loading="lazy"');
      expect(image).toContain('decoding="async"');
      expect(image).not.toMatch(/\ssrc=/u);
    }
  });
});

describe("quick-launch test team selection", () => {
  afterEach(() => vi.unstubAllGlobals());
  const teamProject = { session: { baseVersion: "W2", romName: "custom-white-2" } } as ProjectState;

  it("uses the current textarea, including edits not yet stored and an explicitly empty value", () => {
    const getItem = vi.fn(() => "old team");
    vi.stubGlobal("localStorage", { getItem });
    for (const value of ["Dewott\nLevel: 35", ""]) {
      const root = { querySelector: () => ({ value }) } as unknown as ParentNode;
      expect(getTrainerTestBattleTeamText(teamProject, root)).toBe(value);
    }
    expect(getItem).not.toHaveBeenCalled();
  });

  it("uses the same ROM's saved team after navigating away from Trainers", () => {
    const getItem = vi.fn((key: string) => key === "pokeweb.testBattle.teamText.W2.custom-white-2" ? "Dewott" : null);
    vi.stubGlobal("localStorage", { getItem });
    const root = { querySelector: () => null } as unknown as ParentNode;
    expect(getTrainerTestBattleTeamText(teamProject, root)).toBe("Dewott");
    expect(getTrainerTestBattleTeamText({ session: { baseVersion: "B2", romName: "another-rom" } } as ProjectState, root)).toBe("");
  });

  it("allows quick launch when browser storage is unavailable", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("Storage unavailable"); } });
    expect(getTrainerTestBattleTeamText(teamProject)).toBe("");
  });
});
