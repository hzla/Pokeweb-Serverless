/** Run a playable Academy gift through the bundled DS core without writing a ROM or save. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildLessonTest } from "../../src/pokeweb/academyBuild";
import { checkLesson, openLesson } from "../../src/pokeweb/academySession";
import { loadProjectFromRomBytes } from "../../src/pokeweb/loader";
import { Pk5, PK5_PARTY_SIZE, PK5_STORED_SIZE, pk5Checksum } from "../../src/pokeweb/save/pk5";

const [path, preset] = process.argv.slice(2);
assert(path && (preset === "fresh" || preset === "full"), "Pass a US BW2 ROM and either fresh or full.");
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = input instanceof URL ? input : new URL(String(input));
  assert.equal(url.protocol, "file:", "Only local bundled assets are used");
  return new Response(new Uint8Array(await readFile(url)));
}) as typeof fetch;
const project = await loadProjectFromRomBytes(await readFile(path), path, {
  selectedNarcs: ["headers", "story_texts", "scripts", "maps", "matrix", "overworlds"],
});
const session = await openLesson(project, 103);
session.draft.code = session.example.solution;
session.draft.preset = preset;
checkLesson(session);
const { romBytes, saveBytes, destination } = await buildLessonTest(session);
const black2 = project.session.baseVersion === "B2";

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
const size = Math.max(romBytes.length, 128 * 1024 * 2 ** romBytes[0x14]);
const cart = core._prepareRomBuffer(size);
core.HEAPU8.set(romBytes, cart);
core.HEAPU8.fill(0xff, cart + romBytes.length, cart + size);
core.HEAPU8.set(saveBytes, core._savGetPointer(saveBytes.length));
core._savUpdateChangeFlag();
assert.equal(core._loadROM(size), 1);

let frame = 0;
function step(count: number, key = 0) {
  for (let i = 0; i < count; ++i) {
    core._runFrame(1, key, 0, 0, 0);
    ++frame;
    assert.equal(fatal.length, 0, `Frame ${frame}: ${fatal.join("\n")}`);
  }
}

const ram = Buffer.from(core.HEAPU8.buffer, core._getSymbol(7) >>> 0, 0x400000);
const base = 0x02000000;
const valid = (addr: number) => addr >= base && addr <= base + ram.length - 4;
const word = (addr: number) => valid(addr) ? ram.readUInt32LE(addr - base) : 0;
const half = (addr: number) => valid(addr) ? ram.readUInt16LE(addr - base) : 0;
const system = () => word(black2 ? 0x021410f4 : 0x02141134);
const field = () => word(system() + 0x20);
const data = () => word(system() + 0x1c);
const party = () => word(data() + 0x194);
const pc = () => word(data() + 0x19c);
const activeZone = () => half(field() + 0xe0);

function record(address: number, size: number): Pk5 | undefined {
  if (!valid(address) || !valid(address + size) || !half(address + 6)) return;
  const pokemon = Pk5.fromEncrypted(Uint8Array.from(ram.subarray(address - base, address - base + size)));
  if (pokemon.species === 498 && pk5Checksum(pokemon.data) === half(address + 6)) return pokemon;
}

function gift(): Pk5 | undefined {
  if (preset === "fresh") return record(party() + 8 + PK5_PARTY_SIZE, PK5_PARTY_SIZE);
  // The retail save controller's contiguous block backing store begins with
  // its PC metadata block, followed by the 24 box blocks.
  const saveControl = word(pc());
  const saveBase = word(word(saveControl + 0x10) + 0x34);
  if (!valid(saveBase)) return;
  for (let box = 0; box < 24; ++box) {
    for (let slot = 0; slot < 30; ++slot) {
      const found = record(saveBase + 0x400 + box * 0x1000 + slot * PK5_STORED_SIZE, PK5_STORED_SIZE);
      if (found) return found;
    }
  }
}

const A = 128, START = 32;
for (; frame < 2400 && !(activeZone() === destination.zoneId && word(party() + 4));) {
  step(3, frame < 450 ? 0 : frame % 120 < 60 ? START : A);
  step(27);
}
assert.equal(activeZone(), destination.zoneId);
step(120);
const countBefore = preset === "fresh" ? 1 : 6;
assert.equal(word(party() + 4), countBefore);
assert(word(black2 ? 0x0216c0e4 : 0x0216c124), "The opcode callback was not linked in overlay 12.");
for (let tries = 0; tries < 10 && !gift(); ++tries) {
  step(3, A);
  step(45);
}
const pokemon = gift();
assert(pokemon, `Missing ${preset} gift on frame ${frame}`);
assert.equal(word(party() + 4), preset === "fresh" ? 2 : 6);
assert.equal(pokemon.nature, 3);
assert.equal(pokemon.ivs.atk, 31);
assert.equal(pokemon.move(0), 488);
if (preset === "fresh") assert.equal(pokemon.level, 10);
console.log(`${project.session.baseVersion} ${preset}: Adamant Tepig, Attack IV 31, Flame Charge`);
process.exit(0);
