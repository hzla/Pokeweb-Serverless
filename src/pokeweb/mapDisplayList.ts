import { readU32, toS16, writeU32 } from "../nds/binary";
import { ensure } from "./nitroResourceWriter";

export type GpuCommand = { op: number; params: number[] };
const GPU_PARAMS: Record<number, number> = { 0: 0, 0x20: 1, 0x21: 1, 0x22: 1, 0x23: 2, 0x24: 1, 0x25: 1, 0x26: 1, 0x27: 1, 0x28: 1, 0x40: 1, 0x41: 0 };

export function readCommands(list: Uint8Array, error: string): GpuCommand[] {
  const commands: GpuCommand[] = [];
  let offset = 0;
  while (offset < list.length) {
    ensure(offset + 4 <= list.length, error);
    const packet = readU32(list, offset);
    offset += 4;
    for (let byte = 0; byte < 4; byte++) {
      const op = (packet >>> (byte * 8)) & 255, count = GPU_PARAMS[op];
      ensure(count !== undefined && offset + count * 4 <= list.length, error);
      if (op) commands.push({ op, params: Array.from({ length: count }, (_, i) => readU32(list, offset + i * 4)) });
      offset += count * 4;
    }
  }
  return commands;
}

const s10 = (value: number) => (value << 22) >> 22;

export function position(op: number, params: number[], last: readonly number[]): [number, number, number] {
  const [a, b] = params;
  if (op === 0x23) return [toS16(a) / 4096, toS16(a >>> 16) / 4096, toS16(b) / 4096];
  if (op === 0x24) return [s10(a) / 64, s10(a >>> 10) / 64, s10(a >>> 20) / 64];
  if (op === 0x25) return [toS16(a) / 4096, toS16(a >>> 16) / 4096, last[2]];
  if (op === 0x26) return [toS16(a) / 4096, last[1], toS16(a >>> 16) / 4096];
  if (op === 0x27) return [last[0], toS16(a) / 4096, toS16(a >>> 16) / 4096];
  return [last[0] + s10(a) / 4096, last[1] + s10(a >>> 10) / 4096, last[2] + s10(a >>> 20) / 4096];
}

export function packCommands(commands: GpuCommand[]) {
  const words: number[] = [];
  for (let i = 0; i < commands.length; i += 4) {
    const packet = commands.slice(i, i + 4);
    words.push(packet.reduce((word, command, byte) => word | (command.op << (byte * 8)), 0));
    for (const { params } of packet) words.push(...params);
  }
  const out = new Uint8Array(words.length * 4);
  words.forEach((word, i) => writeU32(out, i * 4, word));
  return out;
}

/** Use only exact encodings. Every BEGIN (including a removable brush piece)
 * starts with independently decodable position and lighting state. Texture
 * commands also contain editor tags, so preserve all of them and their order. */
export function compactCommands(commands: readonly GpuCommand[]): GpuCommand[] {
  const out: GpuCommand[] = [];
  let last: number[] | undefined, light: GpuCommand | undefined;
  for (const command of commands) {
    const { op, params } = command;
    const [a, b] = params;
    if (op === 0x40 || op === 0x41) {
      last = light = undefined;
    } else if (op === 0x20 || op === 0x21) {
      if (light?.op === op && light.params[0] === a) continue;
      light = command;
    } else if (op === 0x23) {
      const x = toS16(a), y = toS16(a >>> 16), z = toS16(b);
      // VTX_10 retains six fractional bits. Otherwise reuse one unchanged
      // component from the preceding vertex, or keep the full VTX_16.
      if (((x | y | z) & 63) === 0) {
        out.push({ op: 0x24, params: [(x >> 6 & 1023) | ((y >> 6 & 1023) << 10) | ((z >> 6 & 1023) << 20)] });
      } else if (last && z === last[2]) out.push({ op: 0x25, params: [a] });
      else if (last && y === last[1]) out.push({ op: 0x26, params: [(x & 65535) | (z << 16)] });
      else if (last && x === last[0]) out.push({ op: 0x27, params: [(y & 65535) | (z << 16)] });
      else out.push(command);
      last = [x, y, z];
      continue;
    } else if (op >= 0x24 && op <= 0x28) {
      // Previously packed runs are legal input on erasure or append.
      last = undefined;
    }
    out.push(command);
  }
  return out;
}

export function packGrassCommands(commands: GpuCommand[]) {
  return packCommands(compactCommands(commands));
}
