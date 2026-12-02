import { isGen5Project } from "./constants";
import { itemFamily } from "./itemExpansionModel";
import type { ProjectState } from "./projectStore";
import { encodeGen5TextBank } from "./text";
import { getTextBank, parseTextEntryId, updateTextEntry } from "./textModel";

const fields = [
  ["names", "Name"],
  ["descriptions", "Bag description"],
  ["articles", "Name with article"],
  ["plurals", "Plural name"],
] as const;

export type ItemTextRole = typeof fields[number][0];

export function hasItemTextBanks(project: ProjectState): boolean {
  return isGen5Project(project) && Boolean(project.narcs.message_texts);
}

function itemTextEntry(project: ProjectState, itemId: number, role: ItemTextRole) {
  const bankId = itemFamily(project).textBanks[role];
  const bank = getTextBank(project, "message_texts", bankId);
  const matches = (index: number) => {
    const entry = bank[index];
    if (!entry) return false;
    const id = parseTextEntryId(entry[0]);
    return id.block === 0 && id.entry === itemId;
  };
  const index = matches(itemId) ? itemId : bank.findIndex((_entry, index) => matches(index));
  return { bankId, index, entry: bank[index] };
}

export function getItemTextFields(project: ProjectState, itemId: number) {
  if (!hasItemTextBanks(project)) return [];
  return fields.map(([role, label]) => {
    const { bankId, entry } = itemTextEntry(project, itemId, role);
    const text = role === "descriptions" ? entry?.[1].replace(/\\n/gu, "\n") : entry?.[1];
    return { role, label, bankId, text };
  });
}

export function updateItemText(project: ProjectState, itemId: number, role: ItemTextRole, value: string): boolean {
  if (!hasItemTextBanks(project)) throw Error("Item text banks are unavailable.");
  const { bankId, index, entry } = itemTextEntry(project, itemId, role);
  if (!entry) throw Error(`Item ${itemId} is missing from text bank ${bankId}.`);
  const text = role === "descriptions" ? value.replace(/\r\n?|\n/gu, "\\n") : value;
  if (text === entry[1]) return false;
  if (role === "names" && !text.trim()) throw Error("Enter an item name.");
  // Verify text controls before updateTextEntry writes to the cached bank.
  encodeGen5TextBank([[`0_0${parseTextEntryId(entry[0]).suffix}`, text, entry[2]]]);
  updateTextEntry(project, "message_texts", bankId, index, text);
  return true;
}
