import { describe, expect, it } from "vitest";
import { getItemTextFields, updateItemText } from "../pokeweb/itemTextModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { decodeGen5TextBank, encodeGen5TextBank } from "../pokeweb/text";

function projectFor(baseRom: "BW" | "BW2", bankIds: readonly number[]): ProjectState {
  const rawFiles: Uint8Array[] = [];
  for (const bankId of bankIds) rawFiles[bankId] = encodeGen5TextBank([
    ["0_0", "None", 0], ["0_1FG", "Master Ball", 0], ["1_0", "Other", 0], ["1_1", "Otro", 0],
  ]);
  return {
    session: { baseRom },
    narcs: { message_texts: { rawFiles, dirty: new Set<number>() } },
    texts: { banks: {} },
  } as unknown as ProjectState;
}

describe("item text banks", () => {
  it.each([
    ["BW", [54, 53, 279, 280]], ["BW2", [64, 63, 481, 482]],
  ] as const)("writes the four %s banks without rewriting other entries or blocks", (baseRom, bankIds) => {
    const project = projectFor(baseRom, bankIds);
    const fields = getItemTextFields(project, 1);
    expect(fields.map(field => field.bankId)).toEqual(bankIds);
    const values = ["Odd Capsule", "First line\nSecond line", "VAR(48385)an VAR(65280, 255)Odd Capsule", "Odd Capsules"];
    for (const [index, field] of fields.entries()) {
      expect(field.text).toBe("Master Ball");
      expect(updateItemText(project, 1, field.role, values[index])).toBe(true);
      const after = decodeGen5TextBank(project.narcs.message_texts!.rawFiles[field.bankId]);
      expect(after.map(entry => entry.slice(0, 2))).toEqual([
        ["0_0", "None"], ["0_1FG", values[index].replace("\n", "\\n")], ["1_0", "Other"], ["1_1", "Otro"],
      ]);
    }
    expect(getItemTextFields(project, 1).map(field => field.text)).toEqual(values);
    expect(project.texts.banks.items?.[1]).toBe("Odd Capsule");
    expect([...project.narcs.message_texts!.dirty]).toEqual(bankIds);
  });

  it("keeps missing entries and malformed drafts from changing the text banks", () => {
    const project = projectFor("BW2", [64, 63]);
    expect(getItemTextFields(project, 1).find(field => field.role === "articles")?.text).toBeUndefined();
    expect(() => updateItemText(project, 1, "articles", "replacement")).toThrow(/missing/);
    expect(() => updateItemText(project, 1, "descriptions", "VAR(")).toThrow(/Unclosed VAR/);
    expect(updateItemText(project, 1, "names", "Master Ball")).toBe(false);
    expect(getItemTextFields(project, 1).find(field => field.role === "descriptions")?.text).toBe("Master Ball");
    expect(project.narcs.message_texts!.dirty.size).toBe(0);
  });
});
