import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { isMegaEvolutionInstalled, materializeMegaEvolutionTable, stageMegaEvolution } from "./megaEvolutionModel";
import type { ProjectState } from "./projectStore";
import { addTextEntries, commitTextBank, getTextBank, parseTextEntryId } from "./textModel";

export const MEGA_BATTLE_MESSAGE_TYPES = ["reacting", "evolved", "wish"] as const;

export function megaBattleMessageBank(project: ProjectState): number {
  return project.session.baseRom === "BW" ? 14 : 18;
}

// Command 0x5b counts name placeholders, even when both refer to the same mon.
// Two names use seven variants, with same-side player/wild/trainer at 0/4/6.
// Keep 0/1/2 populated too so authors can remove the species from the text.
const evolvedVariants = [0, 1, 2, 1, 1, 2, 2] as const;

function defaultMegaMessages(ringRequired: boolean) {
  return {
    reacting: [
      ringRequired ? "VAR(258, 0)'s VAR(265, 1) is reacting\\nto VAR(256, 2)'s Mega Ring!"
        : "VAR(258, 0)'s VAR(265, 1)\\nis reacting!",
      ringRequired ? "The wild VAR(258, 0)'s VAR(265, 1)\\nis reacting to VAR(256, 2)'s Mega Ring!"
        : "The wild VAR(258, 0)'s VAR(265, 1)\\nis reacting!",
      ringRequired ? "The foe's VAR(258, 0)'s VAR(265, 1)\\nis reacting to VAR(256, 2)'s Mega Ring!"
        : "The foe's VAR(258, 0)'s VAR(265, 1)\\nis reacting!",
    ],
    evolved: [
      "VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!",
      "The wild VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!",
      "The foe's VAR(258, 0) has mega evolved\\ninto Mega VAR(257, 1)!",
    ],
    wish: [
      "VAR(256, 1)'s fervent wish has\\nreached VAR(258, 0)!",
      "VAR(256, 1)'s fervent wish has\\nreached the wild VAR(258, 0)!",
      "VAR(256, 1)'s fervent wish has\\nreached the foe's VAR(258, 0)!",
    ],
  };
}

function battleEntries(project: ProjectState) {
  const bank = getTextBank(project, "message_texts", megaBattleMessageBank(project));
  return new Map(bank.flatMap((entry) => {
    const { block, entry: id } = parseTextEntryId(entry[0]);
    return block === 0 ? [[id, entry] as const] : [];
  }));
}

/** Appends only unassigned message groups and keeps existing IDs and edits. */
export function stageMegaBattleMessages(project: ProjectState, ringRequired?: boolean): void {
  const config = project.codeInjection?.megaEvolution;
  if (!config) throw new Error("Install the Mega Evolution runtime first.");
  const missing = MEGA_BATTLE_MESSAGE_TYPES.filter((type) => !config.messages[type]);
  if (!missing.length) return;
  if (!project.narcs.message_texts) {
    if (!project.originalRomBytes) throw new Error("Reload the ROM before adding Mega Evolution messages.");
    loadCodeInjectionNarcs(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), ["message_texts"]);
  }
  appendMessageGroups(project, missing, ringRequired ?? Boolean(config.ringItem));
}

/** A second name requires a new seven-entry group. Leave authored messages and IDs alone. */
export function upgradeDefaultMegaResult(project: ProjectState) {
  const config = project.codeInjection?.megaEvolution;
  if (!config?.messages.evolved) return;
  if (!project.narcs.message_texts && project.originalRomBytes)
    loadCodeInjectionNarcs(project, new NintendoDSRom(project.originalRomBytes, { fileData: "view" }), ["message_texts"]);
  const group = getMegaBattleMessageGroups(project).find(g => g.type === "evolved");
  const prefixes = ["", "The wild ", "The foe's "];
  if (group?.entries.every(({ text }, i) => text === prefixes[i] + "VAR(258, 0) has Mega Evolved!"))
    appendMessageGroups(project, ["evolved"], Boolean(config.ringItem));
}

function appendMessageGroups(project: ProjectState, missing: (typeof MEGA_BATTLE_MESSAGE_TYPES)[number][], ringRequired: boolean) {
  const config = project.codeInjection!.megaEvolution!;
  const bankId = megaBattleMessageBank(project);
  const entries = battleEntries(project);
  if (!entries.size) throw new Error(`Message Text bank ${bankId} is empty or could not be read.`);
  const first = Math.max(...entries.keys()) + 1;
  const defaults = defaultMegaMessages(ringRequired);
  const messages = { ...config.messages };
  const text: string[] = [];
  for (const type of missing) {
    messages[type] = first + text.length;
    if (type === "evolved") text.push(...evolvedVariants.map(i => defaults.evolved[i]));
    else text.push(...defaults[type]);
  }
  if (first + text.length > 0xffff) throw new Error(`Message Text bank ${bankId} has no room for Mega Evolution messages.`);

  addTextEntries(project, "message_texts", bankId, text.length);
  for (const entry of getTextBank(project, "message_texts", bankId)) {
    const id = parseTextEntryId(entry[0]).entry;
    if (id >= first && id < first + text.length) entry[1] = text[id - first];
  }
  commitTextBank(project, "message_texts", bankId);
  project.codeInjection!.megaEvolution = { ...config, messages };
  materializeMegaEvolutionTable(project);
}

export async function stageMegaRuntimeOnly(project: ProjectState): Promise<void> {
  const alreadyInstalled = isMegaEvolutionInstalled(project);
  await stageMegaEvolution(project);
  if (!alreadyInstalled) stageMegaBattleMessages(project);
}

export function getMegaBattleMessageGroups(project: ProjectState) {
  const messages = project.codeInjection?.megaEvolution?.messages;
  if (!messages || !project.narcs.message_texts) return [];
  const entries = battleEntries(project);
  return MEGA_BATTLE_MESSAGE_TYPES.flatMap((type) => {
    const id = messages[type];
    if (!id || ![0, 1, 2].every((offset) => entries.has(id + offset))) return [];
    return [{ type, entries: [0, 1, 2].map((offset) => ({ id: id + offset, text: entries.get(id + offset)![1] })) }];
  });
}

export function saveMegaBattleMessageText(project: ProjectState, changes: ReadonlyMap<number, string>): void {
  const allowed = new Set(getMegaBattleMessageGroups(project).flatMap((group) => group.entries.map(({ id }) => id)));
  const entries = battleEntries(project);
  const edits = [...changes].map(([id, text]) => {
    const entry = entries.get(id);
    if (!entry || !allowed.has(id)) throw new Error(`Mega Evolution message ${id} is no longer assigned.`);
    return { entry, previous: entry[1], text: text.replace(/\r\n?|\n/gu, "\\n") };
  }).filter(({ previous, text }) => previous !== text);
  if (!edits.length) return;
  const result = project.codeInjection?.megaEvolution?.messages.evolved;
  if (result && evolvedVariants.every((variant, i) => entries.get(result + i)?.[1] === entries.get(result + variant)?.[1])) {
    // Keep all same-side versions editable through the three visible fields.
    for (let i = 3; i < evolvedVariants.length; ++i) {
      const edit = edits.find(e => e.entry === entries.get(result + evolvedVariants[i]));
      if (edit) edits.push({ ...edit, entry: entries.get(result + i)! });
    }
  }
  const bankId = megaBattleMessageBank(project);
  try {
    for (const { entry, text } of edits) entry[1] = text;
    commitTextBank(project, "message_texts", bankId);
  } catch (error) {
    for (const { entry, previous } of edits) entry[1] = previous;
    throw error;
  }
  recordGenericChange(project, "message_texts", "Edited Mega Evolution battle dialogue.", `Text Bank ${bankId}`, {
    key: "text:mega-battle-messages",
  });
}
