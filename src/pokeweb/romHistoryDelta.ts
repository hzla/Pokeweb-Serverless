import { deflateSync, inflateSync } from "fflate";
import { readU32, writeU32 } from "../nds/binary";

// A patch emits the target from left to right. Copy ranges can move anywhere:
// an insertion in NitroFS often shifts hundreds of MiB of unchanged files.
// Literal chunks are bounded independently so no length from the ROM is
// passed to an unbounded inflater.
const COPY = 0, FILL = 1, RAW = 2, DEFLATE = 3;
const CHUNK = 1024 * 1024;
const LIMIT = 0x7fffffff;
type Span = { start: number; length: number; offset: number; bytes?: Uint8Array; fill?: number };

function invalid(): never { throw new Error("Invalid ROM history delta. The current project was left intact."); }

function append(list: Span[], span: Span): void {
  const last = list.at(-1);
  if (last && last.bytes === span.bytes && last.fill === span.fill &&
      (span.fill !== undefined || last.offset + last.length === span.offset)) {
    last.length += span.length;
  } else {
    if (list.length >= 1_000_000) invalid();
    list.push(span);
  }
}

// Sample anchors in the source only. A byte-wise scan in the target finds
// moved pieces even when their new offsets aren't aligned. Hash hits are
// always checked against the real bytes, including on repetitive padding.
function anchors(data: Uint8Array) {
  const stride = 256;
  const slots = 1 << Math.min(23, Math.ceil(Math.log2(2 + data.length / 64)));
  const table = new Int32Array(slots).fill(-1);
  const key = (b: Uint8Array, at: number) => {
    const a = readU32(b, at), c = readU32(b, at + 4), d = readU32(b, at + 12);
    return (Math.imul(a ^ d, 0x9e3779b1) ^ Math.imul(c, 0x85ebca6b) ^ (a >>> 13)) & (slots - 1);
  };
  for (let i = 0; i + 16 <= data.length; i += stride) table[key(data, i)] = i;
  return (target: Uint8Array, at: number) => table[key(target, at)];
}

function match(source: Uint8Array, at: number, target: Uint8Array, pos: number): number {
  if (at < 0) return 0;
  const end = Math.min(source.length - at, target.length - pos);
  let n = 0;
  while (n < end && source[at + n] === target[pos + n]) n++;
  return n;
}

export function makeRomDelta(source: Uint8Array, target: Uint8Array): Blob {
  const spans: Span[] = [];
  let find: ReturnType<typeof anchors> | undefined;
  let literal = 0, shift = 0, p = 0;
  const flush = (end: number) => {
    if (end > literal) append(spans, { start: literal, length: end - literal, bytes: target, offset: literal });
  };
  while (p < target.length) {
    let at = p + shift;
    let length = match(source, at, target, p);
    if (length < 16 && p + 16 <= target.length) {
      if (target[p] === target[p + 1]) {
        let end = p + 2;
        while (end < target.length && target[end] === target[p]) end++;
        if (end - p >= 16) {
          flush(p);
          append(spans, { start: p, length: end - p, fill: target[p], offset: 0 });
          literal = p = end;
          continue;
        }
      }
      find ??= anchors(source);
      at = find(target, p);
      length = match(source, at, target, p);
    }
    if (length < 16) { p++; continue; }
    while (p > literal && at > 0 && source[at - 1] === target[p - 1]) { at--; p--; length++; }
    flush(p);
    append(spans, { start: p, length, offset: at });
    shift = at - p;
    p += length;
    literal = p;
  }
  flush(p);
  return encode(spans);
}

function encode(spans: Span[]): Blob {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let buffer = new Uint8Array(65536), used = 0;
  const emit = (kind: number, length: number, value: number, payload?: Uint8Array) => {
    const needed = 9 + (payload?.length ?? 0);
    if (used + needed > buffer.length) {
      chunks.push(buffer.subarray(0, used));
      buffer = new Uint8Array(Math.max(65536, needed)); used = 0;
    }
    buffer[used] = kind;
    writeU32(buffer, used + 1, length);
    writeU32(buffer, used + 5, value);
    used += 9;
    if (payload) { buffer.set(payload, used); used += payload.length; }
  };
  for (const s of spans) {
    if (s.fill !== undefined) emit(FILL, s.length, s.fill);
    else if (!s.bytes) emit(COPY, s.length, s.offset);
    else for (let i = 0; i < s.length; i += CHUNK) {
      const raw = s.bytes.subarray(s.offset + i, s.offset + Math.min(i + CHUNK, s.length));
      const packed = raw.length >= 64 ? deflateSync(raw, { level: 4 }) : raw;
      if (packed.length < raw.length) emit(DEFLATE, raw.length, packed.length, packed);
      else emit(RAW, raw.length, raw.length, raw);
    }
  }
  chunks.push(buffer.subarray(0, used));
  return new Blob(chunks);
}

function checkSize(size: number): void {
  if (!Number.isInteger(size) || size <= 0 || size > LIMIT) invalid();
}

// Compose copies by slicing the previous version's ranges. A restore to an
// old revision allocates one output image, regardless of the number of steps.
function walk(data: Uint8Array, source: Span[], size: number): Span[] {
  checkSize(size);
  const result: Span[] = [];
  let pos = 0, at = 0;
  while (at < data.length) {
    if (at + 9 > data.length) invalid();
    const kind = data[at], length = readU32(data, at + 1), value = readU32(data, at + 5);
    at += 9;
    if (!length || pos + length > size) invalid();
    if (kind === COPY) {
      let lo = 0, hi = source.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (source[mid].start <= value) lo = mid + 1;
        else hi = mid;
      }
      for (let index = lo - 1, n = 0; n < length; index++) {
        const s = source[index];
        if (!s) invalid();
        const skip = value + n - s.start;
        const part = Math.min(length - n, s.length - skip);
        if (skip < 0 || part <= 0) invalid();
        append(result, { start: pos + n, length: part, offset: s.offset + skip, bytes: s.bytes, fill: s.fill });
        n += part;
      }
    } else if (kind === FILL && value <= 255) {
      append(result, { start: pos, length, fill: value, offset: 0 });
    } else {
      if (length > CHUNK || !value || at + value > data.length ||
          !(kind === RAW && value === length || kind === DEFLATE && value < length)) invalid();
      const payload = data.subarray(at, at + value);
      const bytes = kind === RAW ? payload : inflateSync(payload, { out: new Uint8Array(length) });
      if (bytes.length !== length) invalid();
      append(result, { start: pos, length, bytes, offset: 0 });
      at += value;
    }
    pos += length;
  }
  if (pos !== size) invalid();
  return result;
}

export type RomDeltaStep = { delta: Blob; size: number };

async function compose(size: number, steps: RomDeltaStep[]): Promise<Span[]> {
  checkSize(size);
  let ranges: Span[] = [{ start: 0, length: size, offset: 0 }];
  for (const step of steps) ranges = walk(new Uint8Array(await step.delta.arrayBuffer()), ranges, step.size);
  return ranges;
}

export async function mergeRomDeltas(size: number, steps: RomDeltaStep[]): Promise<Blob> {
  return encode(await compose(size, steps));
}

export async function applyRomDeltas(source: Uint8Array, steps: RomDeltaStep[]): Promise<Uint8Array> {
  if (!steps.length) return source;
  const spans = await compose(source.length, steps);
  const out = new Uint8Array(steps.at(-1)!.size);
  for (const span of spans) {
    if (span.fill !== undefined) out.fill(span.fill, span.start, span.start + span.length);
    else out.set((span.bytes ?? source).subarray(span.offset, span.offset + span.length), span.start);
  }
  return out;
}
