import { NintendoDSRom } from "../nds/rom";
import { ensureBattleMessages } from "./abilityBattleMessages";
import { setAbilityName, updateAbilityDescription, VANILLA_ABILITY_COUNT } from "./abilityTextModel";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import type { MegaRoute } from "./megaEvolutionModel";
import { updatePokemonField } from "./pokemonModel";
import { decodeRecord, type ProjectState } from "./projectStore";

export type PrimalWeather = {
  primordialSea: number;
  desolateLand: number;
  announcement: number;
  messages: number;
};

/** Native handlers live in the Mega runtime. Allocate ordinary ability names and
 * descriptions without installing a second weather setter in Ability Effects. */
export function stagePrimalWeather(project: ProjectState, needForms: boolean): PrimalWeather {
  const rom = project.originalRomBytes && new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  if (!rom && !project.narcs.message_texts) throw Error("Reload the ROM before adding Primal abilities.");
  if (rom) loadCodeInjectionNarcs(project, rom, needForms ? ["message_texts", "personal"] : ["message_texts"]);
  const names = project.texts.banks.abilities;
  if (!names?.length) throw Error("The ROM has no ability names.");
  let last = VANILLA_ABILITY_COUNT;
  for (let i = last + 1; i <= 255; ++i) if (names[i]?.trim()) last = i;
  const find = (name: string) => names.findIndex((text, i) => i > VANILLA_ABILITY_COUNT && i <= 255 &&
    text?.trim().toLowerCase() === name.toLowerCase());
  const missing = ["Primordial Sea", "Desolate Land"].filter(name => find(name) < 0);
  if (last + missing.length > 255) throw Error(`No free ability IDs for ${missing.join(" and ")}.`);
  const ability = (name: string, description: string) => {
    const existing = find(name);
    if (existing >= 0) return existing;
    ++last;
    setAbilityName(project, last, name);
    updateAbilityDescription(project, last, description);
    return last;
  };
  const primordialSea = ability("Primordial Sea", "Heavy rain blocks damaging\nFire-type moves.");
  const desolateLand = ability("Desolate Land", "Harsh sunlight blocks damaging\nWater-type moves.");
  const announcement = ensureBattleMessages(project, [
    "VAR(258, 0)'s Primal Reversion!",
    "The opposing VAR(258, 0)'s\\nPrimal Reversion!",
    "The opposing VAR(258, 0)'s\\nPrimal Reversion!",
  ]);
  const messages = ensureBattleMessages(project, [
    "It reverted to its primal state!",
    "The intense sunlight evaporated\\nthe Water-type attack!",
    "The heavy rain put out\\nthe Fire-type attack!",
  ], [19, 17]);
  return { primordialSea, desolateLand, announcement, messages };
}

/** Only replace a copied Drizzle/Drought on the corresponding alternate form.
 * A custom ability, a regular Mega, and the original species stay untouched. */
export function assignPrimalAbility(project: ProjectState, route: MegaRoute, ids: PrimalWeather): void {
  const kyogre = route.species === 382 && route.trigger === 535;
  if ((!kyogre && !(route.species === 383 && route.trigger === 534)) || !project.narcs.personal) return;
  if (!project.narcs.personal.rawFiles[route.species]) return;
  const base = decodeRecord(project, "personal", route.species).raw;
  const first = Number(base?.form_id);
  if (!first || route.targetForm < 1 || route.targetForm >= Number(base?.num_forms)) return;
  const target = first + route.targetForm - 1;
  if (target === route.species || !project.narcs.personal.rawFiles[target]) return;
  const form = decodeRecord(project, "personal", target).raw;
  if (!form) return;
  const id = kyogre ? ids.primordialSea : ids.desolateLand;
  for (const slot of ["ability_1", "ability_2", "ability_3"]) {
    const current = Number(form[slot]);
    if (current === 0 || current === (kyogre ? 2 : 70)) updatePokemonField(project, target, "personal", slot, String(id));
  }
}
