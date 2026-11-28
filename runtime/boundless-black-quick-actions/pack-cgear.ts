import { readFileSync, writeFileSync } from "node:fs";
import { originalGraphics, packNativeGraphics, spriteBudget } from "../../src/cgearButtons/nativeGraphics";
import { NARC, replaceNarcMembers } from "../../src/nds/narc";

const [, , input, output] = process.argv;
const bytes = new Uint8Array(readFileSync(input));
const native = new NARC(bytes);
const packed = packNativeGraphics(originalGraphics(native));
spriteBudget(packed, native, 6);
writeFileSync(output, replaceNarcMembers(bytes, new Map([
  [16, packed.files[0]],
  [17, packed.files[1]],
])));
