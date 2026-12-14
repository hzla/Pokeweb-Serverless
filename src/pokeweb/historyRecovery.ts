import { readU32, writeU32 } from "../nds/binary";

// One parity block per lane for the current export only. Consecutive blocks
// occupy different lanes, so a localized external edit can be reversed even
// without a browser cache. Checksums locate changes. The caller must verify
// the reconstructed image against the recorded SHA-256 before using it.
const LANES = 16;
const blockSize = (size: number) => Math.min(16384, Math.ceil(size / 256) * 4);

export function recoverySize(size: number): number {
  if (!size) return 0;
  const span = blockSize(size);
  return LANES * span + Math.ceil(size / span) * 4;
}

export function recoveryData(bytes: Uint8Array): Uint8Array {
  const span = blockSize(bytes.length);
  const out = new Uint8Array(recoverySize(bytes.length));
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const parity = new DataView(out.buffer);
  for (let start = 0, block = 0; start < bytes.length; start += span, block++) {
    const offset = (block % LANES) * span;
    const length = Math.min(span, bytes.length - start);
    let sum = 0x811c9dc5, i = 0;
    for (; i + 4 <= length; i += 4) {
      const word = data.getUint32(start + i, true);
      sum = Math.imul(sum ^ word, 0x01000193);
      parity.setUint32(offset + i, parity.getUint32(offset + i, true) ^ word, true);
    }
    for (; i < length; i++) {
      const byte = bytes[start + i];
      sum = Math.imul(sum ^ byte, 0x01000193);
      out[offset + i] ^= byte;
    }
    writeU32(out, LANES * span + block * 4, sum);
  }
  return out;
}

export function recoverPreviousImage(edited: Uint8Array, saved: Uint8Array): Uint8Array | undefined {
  if (saved.length !== recoverySize(edited.length)) return;
  const span = blockSize(edited.length), current = recoveryData(edited);
  const changed = new Map<number, number>();
  for (let block = 0, at = LANES * span; at < saved.length; at += 4, block++) {
    if (readU32(saved, at) === readU32(current, at)) continue;
    const lane = block % LANES;
    if (changed.has(lane)) return;
    changed.set(lane, block * span);
  }
  if (!changed.size) return;
  const previous = new Uint8Array(edited);
  for (const [lane, start] of changed) {
    for (let i = 0; i < span && start + i < previous.length; i++) {
      const position = lane * span + i;
      previous[start + i] ^= saved[position] ^ current[position];
    }
  }
  return previous;
}
