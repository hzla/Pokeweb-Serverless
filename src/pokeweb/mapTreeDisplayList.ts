import { compactCommands, packCommands, readCommands, type GpuCommand } from "./mapDisplayList";
import { ensure } from "./nitroResourceWriter";

// A tree material is normally a long sequence of quads, all lit with one
// normal. Share BEGIN, NORMAL and END. Keep each anchor as an extra TEXCOORD
// immediately before its first real UV. The GPU only consumes the latter.
export const TREE_TAG = 0x7e;
const isTag = (command?: GpuCommand) => command?.op === 0x22 && command.params[0] >>> 24 === TREE_TAG;
const isVertex = (command?: GpuCommand) => !!command && command.op >= 0x23 && command.op <= 0x28;
const independent = (command?: GpuCommand) => command?.op === 0x23 || command?.op === 0x24;

export function packTreeCommands(commands: GpuCommand[]) {
  const compact = compactCommands(commands);
  const fallback = () => packCommands(compact);
  const [, begin, normal] = compact;
  if (!isTag(compact[0]) || begin?.op !== 0x40 || begin.params[0] !== 1 || normal?.op !== 0x21) return fallback();
  const batch = [begin, normal];
  let pieces = 0;
  for (let i = 0; i < compact.length; ) {
    const tag = compact[i++], start = compact[i++], light = compact[i++];
    if (!isTag(tag) || start?.op !== 0x40 || start.params[0] !== 1 || light?.op !== 0x21
      || light.params[0] !== normal.params[0] || !independent(compact[i + 1])) return fallback();
    batch.push(tag);
    let vertices = 0;
    while (compact[i]?.op === 0x22 && isVertex(compact[i + 1])) {
      batch.push(compact[i++], compact[i++]);
      vertices++;
    }
    if (!vertices || vertices % 4 || compact[i++]?.op !== 0x41) return fallback();
    pieces++;
  }
  if (pieces < 2) return fallback();
  batch.push({ op: 0x41, params: [] });
  return packCommands(batch);
}

// Undo the batching before inserting or removing pieces. A batched list
// starts with BEGIN, while a legacy list starts with an anchor.
export function readTreeCommands(bytes: Uint8Array, error: string) {
  const commands = readCommands(bytes, error);
  if (commands[0]?.op !== 0x40) return commands;
  const [begin, normal] = commands, end = commands[commands.length - 1];
  ensure(begin.params[0] === 1 && normal?.op === 0x21 && end.op === 0x41 && isTag(commands[2]), error);
  const out: GpuCommand[] = [];
  for (let i = 2; i < commands.length - 1; ) {
    const tag = commands[i++];
    ensure(isTag(tag) && independent(commands[i + 1]), error);
    out.push(tag, begin, normal);
    let vertices = 0;
    while (commands[i]?.op === 0x22 && isVertex(commands[i + 1])) {
      out.push(commands[i++], commands[i++]);
      vertices++;
    }
    ensure(vertices > 0 && vertices % 4 === 0, error);
    out.push(end);
  }
  return out;
}
