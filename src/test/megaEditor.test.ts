import { describe, expect, it, vi } from "vitest";
import { megaEditorAvailable, megaFormSuffix, megaTriggerNames, resolveMegaTrigger } from "../pokeweb/megaEditorModel";
import { isPrimalOrbRoute } from "../pokeweb/megaEvolutionModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { renderPokemonMegaSection } from "../ui/pokemonMegaPanel";

const project = (baseRom: "BW" | "BW2") => ({ session: { baseRom, generation: "gen5" } }) as unknown as ProjectState;

describe("Pokémon editor Mega Evolution section", () => {
  it("is offered for Black / White and Black 2 / White 2 on localhost only", () => {
    expect(megaEditorAvailable(project("BW2"), "localhost")).toBe(true);
    expect(megaEditorAvailable(project("BW2"), "127.0.0.1")).toBe(true);
    expect(megaEditorAvailable(project("BW2"), "hzla.github.io")).toBe(false);
    expect(megaEditorAvailable(project("BW"), "localhost")).toBe(true);
    expect(megaEditorAvailable(project("BW"), "hzla.github.io")).toBe(false);
    // Node has no location: the section renders nothing.
    expect(renderPokemonMegaSection(project("BW2"), 6)).toBe("");
  });

  it.each([[382, "Blue Orb", "alpha"], [383, "Red Orb", "omega"], [448, "", "mega"]] as const)(
    "prefills the first route for species %i", (species, item, animation) => {
      vi.stubGlobal("location", { hostname: "localhost" });
      try {
        const record = { id: species, bytes: new Uint8Array(76), raw: { num_forms: 2 } };
        const rawFiles = Array.from({ length: species + 1 }, () => record.bytes);
        const input = {
          session: { baseRom: "BW2", baseVersion: "W2" }, romInfo: { idCode: "IRDO" },
          codeInjection: { modules: [{ path: "patches/PokewebMegaW2.dll" }], megaEvolution: { version: 9, routes: [], animationMove: 676 } },
          texts: { banks: { items: ["", "Blue Orb", "Red Orb"] } },
          narcs: { personal: { rawFiles, records: new Map([[species, record]]) } },
        } as unknown as ProjectState;
        expect(renderPokemonMegaSection(input, species)).toContain("Install Primal Animations");
        input.codeInjection!.megaEvolution!.primalAnimations = { alpha: 677, omega: 678, revealFrame: 198 };
        const html = renderPokemonMegaSection(input, species);
        expect(html).toContain(`list="mega-item-names" value="${item}"`);
        expect(html).toContain(`<option value="${animation}" selected>`);
        expect(html).toContain("New form…");
        expect(html).toContain("Enable Switch-in Reversion");
        const config = input.codeInjection!.megaEvolution!;
        config.routes = [{ species, sourceForm: 0, targetForm: 1, trigger: species === 383 ? 534 : 535 }];
        expect(renderPokemonMegaSection(input, species)).not.toContain("On switch-in");
        config.version = 10;
        const updated = renderPokemonMegaSection(input, species);
        expect(updated).not.toContain("Enable Switch-in Reversion");
        expect(updated).toContain("Update Primal Abilities");
        config.version = 12;
        config.primalWeather = { primordialSea: 179, desolateLand: 180, announcement: 1120, messages: 201 };
        expect(renderPokemonMegaSection(input, species)).not.toContain("Update Primal Abilities");
        expect(updated.includes("On switch-in")).toBe(species !== 448);
      } finally {
        vi.unstubAllGlobals();
      }
    });

  it("uses only the matching held Orb for each Primal style", () => {
    const alpha = { species: 382, sourceForm: 0, targetForm: 1, trigger: 535 };
    const omega = { ...alpha, species: 383, trigger: 534 };
    expect(isPrimalOrbRoute(alpha)).toBe(true);
    expect(isPrimalOrbRoute(omega)).toBe(true);
    expect(isPrimalOrbRoute({ ...alpha, trigger: 534 })).toBe(false);
    expect(isPrimalOrbRoute({ ...omega, trigger: 535 })).toBe(false);
    expect(isPrimalOrbRoute({ ...alpha, moveTrigger: true })).toBe(false);
    expect(isPrimalOrbRoute({ ...omega, animation: "mega" })).toBe(false);
    expect(isPrimalOrbRoute({ ...alpha, species: 448, animation: "alpha" })).toBe(true);
    expect(isPrimalOrbRoute({ ...omega, species: 448, animation: "omega", trigger: 724 })).toBe(false);
  });

  it("names Mega forms after the package's names", () => {
    expect(megaFormSuffix("Mega Charizard X", "Charizard")).toBe("Mega-X");
    expect(megaFormSuffix("Mega Venusaur", "Venusaur")).toBe("Mega");
    expect(megaFormSuffix("Mega Mr. Mime", "Mr. Mime")).toBe("Mega");
  });

  it("reads trigger names and IDs, skipping placeholder slots", () => {
    const items = ["None", "Master Ball", "???", "Leftovers", "", "Leftovers"];
    expect(megaTriggerNames(items)).toEqual([{ id: 1, name: "Master Ball" }, { id: 3, name: "Leftovers" }, { id: 5, name: "Leftovers" }]);
    expect(resolveMegaTrigger(items, "leftovers")).toBe(3);
    expect(resolveMegaTrigger(items, " Master Ball ")).toBe(1);
    expect(resolveMegaTrigger(items, "#5")).toBe(5);
    expect(resolveMegaTrigger(items, "2")).toBe(0);
    expect(resolveMegaTrigger(items, "???")).toBe(0);
    expect(resolveMegaTrigger(items, "Charizardite X")).toBe(0);
  });
});
