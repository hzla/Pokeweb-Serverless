import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { PNG } from "pngjs";
import { NARC } from "../../src/nds/narc";
import { NintendoDSRom } from "../../src/nds/rom";
import { loadProjectFromRomBytes } from "../../src/pokeweb/loader";
import { installPmcBytes } from "../../src/pokeweb/pmcModel";
import { FIELD_PORTRAIT_HEIGHT, FIELD_PORTRAIT_WIDTH } from "../../src/pokeweb/dialoguePortraitArt";
import { readStockVsPortrait } from "../../src/pokeweb/dialoguePortraitStock";
import { dialoguePortraitPreview, hasDialoguePortraitRuntime, importCustomDialoguePortrait, installStockDialoguePortraits, loadDialoguePortraitCatalog, loadStockPortraitPreviews, prepareDialoguePortrait, supportsDialoguePortraits } from "../../src/pokeweb/dialoguePortraitsModel";
import { compileBw2ProjectScript, decompileBw2ProjectScript, replaceBw2ProjectScript } from "../../src/pokeweb/bw2ScriptModel";
import { buildBw2ScriptSourceContext } from "../../src/pokeweb/bw2ScriptContextModel";
import { exportModifiedRom } from "../../src/pokeweb/exportRom";
import { insertPortraitBeforeDialogue, isPortraitDialogue } from "../../src/ui/bw2ScriptPortraits";

const [input, output, variant] = process.argv.slice(2);
assert(input && output, "Supply a US Black 2 or White 2 ROM and output path.");
const bytes = new Uint8Array(await readFile(input));
const native = new NintendoDSRom(bytes, { fileData: "view" });
const game = native.idCode === "IREO" ? "B2" : "W2";
const project = await loadProjectFromRomBytes(bytes, `${game}.nds`, { selectedNarcs: ["scripts", "headers"] });
assert(supportsDialoguePortraits(project));
const bundled = (name: string) => readFile(new URL(`../../src/assets/codeinjection/${name}`, import.meta.url));
installPmcBytes(project, new Uint8Array(await bundled(`PMC_${game}.rpm`)), bytes);
const dll = new Uint8Array(await bundled(`DialoguePortraits${game}.dll`));
const stockPreviews = await loadStockPortraitPreviews(project);
const catalog = await installStockDialoguePortraits(project, dll);
assert.equal(catalog.length, 18);
assert(hasDialoguePortraitRuntime(project));
assert.deepEqual(await installStockDialoguePortraits(project, dll), catalog);
const banners = new NARC(native.getFileByName("a/2/6/7"));
const cutoff = (FIELD_PORTRAIT_HEIGHT - 64) * FIELD_PORTRAIT_WIDTH * 4;
for (const [i, { name, member }] of catalog.entries()) {
  const baseline = prepareDialoguePortrait(readStockVsPortrait(banners, i));
  const preview = stockPreviews[i];
  assert.deepEqual(dialoguePortraitPreview(project, member), preview, name);
  if (i < 8) {
    assert(preview.data.subarray(0, cutoff).some(Boolean), `${name} has no extended top.`);
    const band = PNG.sync.read(await readFile(new URL(`../../src/assets/dialogue-portraits/${name}.png`, import.meta.url)));
    const nativeStart = band.height * FIELD_PORTRAIT_WIDTH * 4;
    assert.deepEqual(preview.data.subarray(nativeStart), baseline.data.subarray(nativeStart), `${name} changed below its replacement band.`);
  } else {
    assert.deepEqual(preview, baseline, name);
  }
}
let custom: Awaited<ReturnType<typeof importCustomDialoguePortrait>> | undefined;
if (variant === "custom") {
  const width = 112, height = 184, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 8; y < 170; ++y) for (let x = 12; x < 102; ++x) {
    if (y < 38 && Math.abs(x - 56) > y + 7) continue;
    data.set(y > 88 ? [49, 189, 148, 255] : x < 54 ? [247, 181, 79, 255] : [224, 119, 97, 255],
      (y * width + x) * 4);
  }
  const image = prepareDialoguePortrait({ width, height, data }, {
    crop: { x: 5, y: 6, width: 100, height: 119 }, outline: true,
  });
  custom = await importCustomDialoguePortrait(project, "Custom PNG validation", image, dll);
  assert.deepEqual(dialoguePortraitPreview(project, custom.member), image);
  assert.deepEqual(await installStockDialoguePortraits(project, dll), catalog);
}
const entries = custom ? [...catalog, custom] : catalog;
const cases = [{ file: 854, entry: 26, selection: 0 }, { file: 870, entry: 5, selection: custom ? catalog.length : 3 }];
for (const { file, entry, selection } of cases) {
  const decoded = decompileBw2ProjectScript(project, file);
  const context = buildBw2ScriptSourceContext(decoded.source);
  const line = decoded.source.split("\n").findIndex((_, i) =>
    context.focusAt(i + 1)?.entries.includes(entry) && isPortraitDialogue(context.callAt(i + 1))) + 1;
  assert(line, `Missing editable actor dialogue in ${file} entry ${entry}`);
  const updated = insertPortraitBeforeDialogue(decoded.source, line, entries[selection].member);
  const result = replaceBw2ProjectScript(project, file, updated);
  assert(result.instructions.some(instruction => instruction.opcode === 0x2f0));
}
const exported = await exportModifiedRom(project, { forDsi: false });
const reopened = await loadProjectFromRomBytes(exported, "Portraits.nds", { selectedNarcs: ["scripts", "headers"] });
assert.deepEqual(await loadDialoguePortraitCatalog(reopened), entries);
assert(hasDialoguePortraitRuntime(reopened));
for (const [i, { name, member }] of catalog.entries()) {
  assert.deepEqual(dialoguePortraitPreview(reopened, member), stockPreviews[i], name);
}
for (const { file, selection } of cases) {
  const decoded = decompileBw2ProjectScript(reopened, file);
  assert(compileBw2ProjectScript(reopened, file, decoded.source).instructions.some(
    instruction => instruction.opcode === 0x2f0 && instruction.operands[0] === entries[selection].member));
  const preview = dialoguePortraitPreview(reopened, entries[selection].member);
  assert(preview.data.some((channel, i) => i % 4 === 3 && channel === 255));
}
await writeFile(output, exported, { flag: "wx" });
console.log(`Compiled, exported, and reloaded two field scripts with ${custom ? "stock and custom" : "stock"} portrait cutouts.`);
