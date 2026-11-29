import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { PNG } from "pngjs";
import { getTestBattleConfig, refreshTestBattleSaveBlockChecksum, toDesmumeDsv } from "../../src/pokeweb/testBattle";
import { readFieldPortrait } from "../../src/pokeweb/dialoguePortraitArt";
import { NintendoDSRom } from "../../src/nds/rom";
import { NARC } from "../../src/nds/narc";

const [path, saved] = process.argv.slice(2);
assert(path && saved, "Pass the validation ROM and an Aspertia City fixture save.");
const prefix = path.replace(/\.nds$/, "");
const [rom, rawSave] = await Promise.all([readFile(path), readFile(saved)]);
const layout = getTestBattleConfig("BW2").saveLayout;
for (const half of [0, layout.saveHalfOffset]) {
  const at = half + 0x19500;
  assert.equal(rawSave.readUInt16LE(at + 4), 427);
  for (const [offset, value] of [[0x10, 59], [0x18, 737], [0x84, 59], [0x8c, 737]])
    rawSave.writeUInt32LE(value * 0x10000 + 0x8000, at + offset);
  refreshTestBattleSaveBlockChecksum(rawSave, layout, half, 0x19500, 0xa8, 0x195aa, 28);
}
const imageRom = new NintendoDSRom(rom, { fileData: "view" });
const archive = new NARC(imageRom.getFileByName("a/0/5/0"));
const catalog = JSON.parse(new TextDecoder().decode(imageRom.getFileByName("dialogue-portraits/catalog.json"))) as { member: number; name: string }[];
const corePath = fileURLToPath(new URL("../../public/desmond/desmond.js", import.meta.url));
const source = await readFile(corePath, "utf8");
let ready!: () => void;
const initialized = new Promise<void>(resolve => { ready = resolve; });
const fatal: string[] = [];
function log(...args: unknown[]) {
  const line = args.join(" ");
  if (/Undefined instruction|Assertion failed|Aborted\(/iu.test(line)) fatal.push(line);
}
const context = vm.createContext({
  Module: { noInitialRun: true, onRuntimeInitialized: ready },
  require: createRequire(import.meta.url), process, Buffer, URL, TextDecoder, TextEncoder,
  setTimeout, clearTimeout, performance, wasmReady() {},
  __dirname: dirname(corePath), __filename: corePath,
  console: { log, warn: log, error: log, info: log, debug: log },
});
vm.runInContext(source.slice(source.indexOf("var Module=typeof Module")), context);
await initialized;
const core = context.Module;
core._main(0, 0);
const size = Math.max(rom.length, 128 * 1024 * 2 ** rom[0x14]);
const cart = core._prepareRomBuffer(size);
core.HEAPU8.set(rom, cart);
core.HEAPU8.fill(0xff, cart + rom.length, cart + size);
const save = toDesmumeDsv(rawSave);
core.HEAPU8.set(save, core._savGetPointer(save.length));
core._savUpdateChangeFlag();
assert.equal(core._loadROM(size), 1, "Emulator rejected the prototype ROM");


const A = 128, B = 64, START = 32, directions = [8, 4, 2, 1];
const region = (address: number) => address - 0x02000000;
let frame = 0;
function step(count: number, key = 0) {
  for (let i = 0; i < count; ++i) {
    core._runFrame(1, key, 0, 0, 0);
    ++frame;
    if (fatal.length) throw new Error(`Frame ${frame}: ${fatal.join("\n")}`);
  }
}
function ram() {
  return Buffer.from(core.HEAPU8.buffer, core._getSymbol(7) >>> 0, 0x400000);
}
const read32 = (addr: number) => addr >= 0x02000000 && addr <= 0x023ffffc ? ram().readUInt32LE(region(addr)) : 0;
const read16 = (addr: number) => addr >= 0x02000000 && addr <= 0x023ffffe ? ram().readUInt16LE(region(addr)) : 0;
const field = () => read32(read32(0x02141134) + 0x20);
const zone = () => read16(field() + 0xe0);
const paletteBank = () => read16(0x0214c0cc + 16);
const screen = () => Buffer.from(core.HEAPU8.subarray(core._getSymbol(4) >>> 0, (core._getSymbol(4) >>> 0) + 256 * 192 * 4));
function getActor(id: number, zoneId?: number) {
  const manager = read32(field() + 0x40), heap = read32(manager + 0x1c);
  if (heap < 0x02000000) return;
  for (let i = 0; i < Math.min(128, read16(manager + 4)); ++i) {
    const address = heap + i * 0x100;
    if (read16(address + 8) === id && (!zoneId || read16(address + 10) === zoneId))
      return { x: read16(address + 0x3c), z: read16(address + 0x40), facing: read16(address + 0x18) };
  }
}
function walkTo(x: number, z: number) {
  for (let i = 0; i < 28; ++i) {
    const p = getActor(255)!;
    const dx = x - p.x, dz = z - p.z;
    if (!dx && !dz) return;
    step(Math.abs(dx) + Math.abs(dz) === 1 ? 7 : 12, directions[dx ? dx > 0 ? 3 : 2 : dz > 0 ? 1 : 0]);
    step(24);
  }
  throw new Error(`Could not walk to ${x},${z} from ${JSON.stringify(getActor(255))}`);
}
async function conversation(id: number, selection: number, label: string) {
  const activeZone = zone();
  assert.equal(paletteBank(), 0);
  for (let attempt = 0; attempt < 12 && paletteBank() === 0; ++attempt) {
    const p = getActor(255)!, npc = getActor(id, activeZone)!;
    assert(npc);
    const dx = npc.x - p.x, dz = npc.z - p.z;
    if (Math.abs(dx) + Math.abs(dz) === 1) {
      const desired = dx ? dx > 0 ? 3 : 2 : dz > 0 ? 1 : 0;
      if (desired === p.facing) step(3, A);
      else step(10, directions[desired]);
      step(35);
    } else {
      assert(Math.abs(dx) + Math.abs(dz) < 5);
      step(8, directions[dx ? dx > 0 ? 3 : 2 : dz > 0 ? 1 : 0]);
      step(24);
    }
  }
  assert.equal(paletteBank(), 32, `Missing portrait on map ${activeZone}`);
  step(210);
  const shot = screen();
  await writeFile(`${prefix}-${label}.png`, PNG.sync.write({ width: 256, height: 192, data: shot } as PNG));
  const asset = readFieldPortrait(archive, catalog[selection].member);
  let opaque = 0, exact = 0;
  for (let y = 0; y < asset.height; ++y) for (let x = 0; x < asset.width; ++x) {
    const src = (y * asset.width + x) * 4;
    if (!asset.data[src + 3]) continue;
    ++opaque;
    const dst = ((66 + y) * 256 + 88 + x) * 4;
    if ([0, 1, 2].every(c => shot[dst + c] >> 3 === asset.data[src + c] >> 3)) ++exact;
  }
  assert(opaque > 1000 && exact === opaque, `Portrait or its placement differs on map ${activeZone}: ${exact}/${opaque}`);
  // The stock line can have multiple pages. Continue until the native close runs.
  for (let i = 0; i < 8 && paletteBank() !== 0; ++i) {
    step(3, A);
    step(50);
  }
  assert.equal(paletteBank(), 0, "Portrait palette is still active after the native close.");
}

for (; frame < 2400 && !(zone() === 427 && getActor(255));) {
  step(3, frame < 450 ? 0 : frame % 120 < 60 ? START : A);
  step(27);
}
assert.equal(zone(), 427);
step(100);
await conversation(9, 0, "aspertia");
walkTo(52, 737);
walkTo(52, 741);
walkTo(48, 741);
for (let i = 0; i < 6 && zone() !== 435; ++i) {
  step(12, directions[0]);
  step(42);
}
assert.equal(zone(), 435, "Could not enter the Pokémon Center");
step(120);
walkTo(6, 15);
walkTo(9, 15);
walkTo(9, 12);
walkTo(10, 12);
const custom = catalog.findIndex(entry => entry.name === "Custom PNG validation");
const centerPortrait = custom >= 0 ? custom : 3;
await conversation(10, centerPortrait, "pokemon-center");
console.log(JSON.stringify({ frames: frame, maps: [427, 435], portraits: ["Cheren", catalog[centerPortrait].name], pass: true }));
