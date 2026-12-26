// Build an isolated direct-start singles test with one Mega trigger. Use an unused output directory.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { getMegaAnimationTargetInfo, decompileMoveAnimationBytes, getMoveAnimationParticleIds } from "../../src/pokeweb/moveAnimationModel";
import { NintendoDSRom } from "../../src/nds/rom";
import { loadProjectFromRomBytes } from "../../src/pokeweb/loader";
import { installCodeInjectionPatch, loadCodeInjectionNarcs } from "../../src/pokeweb/codeInjectionInstall";
import { stageItemExpansion } from "../../src/pokeweb/itemExpansionModel";
import { installMegaContent, stageMegaContent } from "../../src/pokeweb/megaContentModel";
import { installPwanRuntime } from "../../src/pokeweb/pwanAnimationModel";
import { buildTestBattleDownloads, rawSaveBytesFromDesmumeDsv } from "../../src/pokeweb/testBattle";
import { importTrainerTeamShowdownText } from "../../src/pokeweb/trainerModel";
import { buildPairedPokemonFlipbookRigsFromGifs, defaultPokemonFlipbookImportConfig } from "../../src/pokeweb/pokemonFlipbookRig";
import { setPokemonPalette, setPokemonSpriteImage, importPokemonAnimationBundle, copyPokemonSpriteVariant, resolvePokemonSpriteId } from "../../src/pokeweb/pokemonSpriteModel";

const [source, destination, side, front, back, ...flags] = process.argv.slice(2);
if (!source || !destination || !["near", "far"].includes(side) || !front || !back)
  throw new Error("Expected ROM, new output directory, near or far, Mega Lucario front GIF and back GIF.");
globalThis.fetch = (async request => {
  const url = new URL(request instanceof Request ? request.url : String(request));
  if (url.protocol !== "file:") throw new Error("Only bundled assets are supported.");
  return new Response(new Uint8Array(await readFile(url)));
}) as typeof fetch;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const original = new Uint8Array(await readFile(source));
const project = await loadProjectFromRomBytes(original, basename(source), { selectedNarcs: [] });
if (project.session.baseRom !== "BW2") throw new Error("This check requires BW2.");
const rom = new NintendoDSRom(original, { fileData: "view" });
await installCodeInjectionPatch(project, stageItemExpansion);
const expanded = flags.includes("--expanded");
if (!expanded) await installPwanRuntime(project);
const report = expanded ? await installMegaContent(project, stage => installCodeInjectionPatch(project, stage))
  : await installCodeInjectionPatch(project, staged => stageMegaContent(staged));
const lucario = report.forms.find(entry => entry.key === "MEGA_LUCARIO");
if (!lucario) throw new Error("Missing Mega Lucario route.");
const id = resolvePokemonSpriteId(project, 448, lucario.form);
if (id === resolvePokemonSpriteId(project, 448)) throw new Error("Test form has no distinct sprite slot.");
const artwork = buildPairedPokemonFlipbookRigsFromGifs(new Uint8Array(await readFile(front)), new Uint8Array(await readFile(back)),
  { ...defaultPokemonFlipbookImportConfig(), strategy: "first-window", maxUniqueFrames: 2, includeFinish: false });
setPokemonPalette(project, id, "normal", artwork.palette);
for (const view of ["front", "back"] as const) {
  for (const kind of ["sprite", "rig"] as const) {
    setPokemonSpriteImage(project, id, { kind, side: view, gender: "male" }, "normal", artwork[view][kind]);
    copyPokemonSpriteVariant(project, id, { kind, side: view, gender: "male" }, { kind, side: view, gender: "female" });
  }
  importPokemonAnimationBundle(project, id, artwork[view].bundle);
}
const trainerId = 156;
loadCodeInjectionNarcs(project, rom, ["trdata", "trpok"]);
const mega = "Lucario @ Lucarionite\nLevel: 60\n- Swords Dance\n- Quick Attack";
const other = "Victreebel\nLevel: 50\n- Growth";
importTrainerTeamShowdownText(project, trainerId, side === "far" ? mega : other);
const config = project.codeInjection!.megaEvolution!;
const { romBytes, saveBytes } = await buildTestBattleDownloads(project, trainerId, { start: "battle", playerTeamText: side === "near" ? mega : other });
const save = rawSaveBytesFromDesmumeDsv(saveBytes);
const reopened = await loadProjectFromRomBytes(romBytes, "test.nds", { selectedNarcs: ["move_animations", "battle_animations", "move_spas"] });
const selected = reopened.codeInjection?.megaEvolution;
if (!selected || selected.animationMove !== config.animationMove || selected.revealFrame !== config.revealFrame)
  throw new Error("The reopened Mega table differs from the staged animation.");
const slot = getMegaAnimationTargetInfo(reopened, selected.animationMove);
if (!slot || slot.storeName !== (expanded ? "move_animations" : "battle_animations"))
  throw new Error("The editor selected an unexpected animation archive.");
const script = reopened.narcs[slot.storeName]!.rawFiles[slot.index];
const banks = getMoveAnimationParticleIds(decompileMoveAnimationBytes(script));
if (banks.length !== 5 || banks.some(bank => hash(reopened.narcs.move_spas!.rawFiles[bank]) !== hash(project.narcs.move_spas!.rawFiles[bank])))
  throw new Error("The reopened animation has different particles.");
const manifest = {
  slot, banks, scriptSha256: hash(script), game: project.session.baseVersion, side, expanded, trainerId, form: lucario.form, id,
  animation: config.animationMove, reveal: config.revealFrame, sourceSha256: hash(original), romSha256: hash(romBytes), saveSha256: hash(save)
};
await mkdir(destination, { recursive: false });
for (const [name, data] of [["test.nds", romBytes], ["test.sav", save], ["test.json", JSON.stringify(manifest, null, 2)]] as const)
  await writeFile(join(destination, name), data, { flag: "wx" });
console.log(JSON.stringify(manifest));
