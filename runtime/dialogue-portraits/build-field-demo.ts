import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { readU16, writeU16, writeU32 } from "../../src/nds/binary";
import { FIELD_PORTRAIT_OPCODE, FIELD_PORTRAIT_X } from "../../src/pokeweb/dialoguePortraitArt";
import { installStockDialoguePortraits } from "../../src/pokeweb/dialoguePortraitsModel";
import { exportModifiedRom } from "../../src/pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../../src/pokeweb/loader";
import { installPmcBytes } from "../../src/pokeweb/pmcModel";
import { markDirty } from "../../src/pokeweb/projectStore";
import { getTestBattleConfig, refreshTestBattleSaveBlockChecksum } from "../../src/pokeweb/testBattle";
import { addLeaderEvents, LEADERS, seedLeaderActors } from "./leaders";

const [input, fixture, output, variant] = process.argv.slice(2);
assert(input && fixture && output?.endsWith(".nds"), "Pass clean US Black 2 or White 2, its Aspertia fixture save, and the output ROM path.");
const [bytes, save] = await Promise.all([readFile(input).then(bytes => new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)), readFile(fixture)]);
const game = new TextDecoder().decode(bytes.subarray(12, 16)) === "IREO" ? "B2" : "W2";
const expectedHash = game === "B2" ? "2e6b2415354aa41471bc7617068dce059a59931bf5c4348a264f8043f297683a"
  : "3e50aec3db401332175a5d2b5fe2a68ac1a05ec63995dba9d1506b1b51837446";
assert.equal(createHash("sha256").update(bytes).digest("hex"), expectedHash);
const project = await loadProjectFromRomBytes(bytes, `${game}.nds`, { selectedNarcs: ["scripts", "headers", "story_texts", "overworlds"] });
const bundled = (name: string) => readFile(new URL(`../../src/assets/codeinjection/${name}`, import.meta.url));
installPmcBytes(project, new Uint8Array(await bundled(`PMC_${game}.rpm`)), bytes);
const stock = await installStockDialoguePortraits(project, new Uint8Array(await bundled(`DialoguePortraits${game}.dll`)));
const zone = 427, overworld = 163, script = 854, text = 169;
const { scripts, story_texts, overworlds } = project.narcs;
assert(scripts && story_texts && overworlds);
const members = LEADERS.map(name => {
  const portrait = stock.find(entry => entry.name.toLowerCase() === name);
  assert(portrait, name);
  return portrait.member;
});
const testChoices = variant === "choices";
const lineup = addLeaderEvents(overworlds.rawFiles[overworld], scripts.rawFiles[script], story_texts.rawFiles[text],
  FIELD_PORTRAIT_OPCODE, members, testChoices);
overworlds.rawFiles[overworld] = lineup.newEvents;
scripts.rawFiles[script] = lineup.newScript;
story_texts.rawFiles[text] = lineup.newTextBank;
markDirty(project, "overworlds", overworld);
markDirty(project, "scripts", script);
markDirty(project, "story_texts", text);

const { gridX, gridZ: firstZ } = lineup.leaders[0];
const gridZ = firstZ + 1;
const layout = getTestBattleConfig("BW2").saveLayout;
for (const half of [0, layout.saveHalfOffset]) {
  const at = half + 0x19500;
  assert.equal(readU16(save, at + 4), zone);
  writeU16(save, at + 8, 1);
  for (const [offset, value] of [[0x10, gridX], [0x18, gridZ], [0x84, gridX], [0x8c, gridZ]])
    writeU32(save, at + offset, value * 0x10000 + 0x8000);
  refreshTestBattleSaveBlockChecksum(save, layout, half, 0x19500, 0xa8, 0x195aa, 28);
  seedLeaderActors(save, layout, half, zone, lineup.leaders);
}
const rom = await exportModifiedRom(project, { forDsi: false });
const prefix = output.slice(0, -4);
const manifest = {
  zone, overworld, gridX, gridZ, panelX: FIELD_PORTRAIT_X, presentation: "stock-leaders", leaderArt: lineup.leaders,
  ...(testChoices ? { testChoices } : {}),
  romSha256: createHash("sha256").update(rom).digest("hex"),
};
await writeFile(output, rom, { flag: "wx" });
await writeFile(prefix + ".sav", save, { flag: "wx" });
await writeFile(prefix + ".json", JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({ ...manifest, output }));
