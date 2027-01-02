// ARM9 basic blocks for the fixed-timing browser core. Only register operations,
// guarded branches and checked RAM accesses can bypass the scheduler.
// Unsupported instructions and peripheral accesses return to DeSmuME.
type Code = number[];
export type Layout = { cpu: number; ram: number; itcm: number; dtcm: number; dtcmData: number; minSlice?: number };
export type Candidate = { key: number; ops: number[] };
export type CompileRequest = { layout: Layout; candidates: Candidate[] };
export type Compiled = { indexes: number[]; module?: WebAssembly.Module; hits: number };

// Wasm i32 instruction encodings. All generated functions have type
// (remaining cycles: i32) -> (instructions << 16 | elapsed cycles: i32).
const enum Op {
  Block = 0x02, Loop = 0x03, If = 0x04, BranchIf = 0x0d, Select = 0x1b, End = 0x0b, Br = 0x0c, Get = 0x20, Set = 0x21,
  Load = 0x28, LoadS8 = 0x2c, Load8 = 0x2d, LoadS16 = 0x2e, Load16 = 0x2f, Store = 0x36, Store8 = 0x3a, Store16 = 0x3b,
  Const = 0x41, Eqz = 0x45, Eq = 0x46, Ne = 0x47, LtU = 0x49, LeU = 0x4d, GeU = 0x4f,
  Add = 0x6a, Sub = 0x6b, And = 0x71, Or = 0x72, Xor = 0x73, Shl = 0x74, ShrS = 0x75, ShrU = 0x76,
}

function unsigned(n: number): Code {
  const out = [];
  while (n > 127) {
    out.push((n & 127) | 128);
    n >>>= 7;
  }
  return [...out, n];
}

function constant(value: number): Code {
  const out = [Op.Const];
  let n = value | 0;
  while (n < -64 || n > 63) {
    out.push((n & 127) | 128);
    n >>= 7;
  }
  return [...out, n & 127];
}

function section(id: number, bytes: Code): Code {
  return [id, ...unsigned(bytes.length), ...bytes];
}

// One memory import, no host calls. Batch at most 24 functions per module.
function buildModule(bodies: Code[]): WebAssembly.Module {
  const count = bodies.length;
  const bytes = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 1, 0x7f, 1, 0x7f]),
    ...section(2, [1, 1, 109, 1, 109, 2, 0, 1]), // m.m
    ...section(3, [count, ...bodies.map(() => 0)]),
    ...section(7, [count, ...bodies.flatMap((_, i) => [1, 65 + i, 0, i])]),
    ...section(10, [count, ...bodies.flatMap(body => [...unsigned(body.length), ...body])]),
  ]);
  return new WebAssembly.Module(bytes);
}

const load = (address: number): Code => [...constant(address), Op.Load, 2, 0];
const store = (address: number, value: Code): Code => [...constant(address), ...value, Op.Store, 2, 0];
const get = (i: number): Code => [Op.Get, i];
const set = (i: number, value: Code): Code => [...value, Op.Set, i];
const guard = (mismatch: Code, exit: Code): Code => [...mismatch, Op.If, 0x40, ...exit, Op.Br, 2, Op.End];

class Block {
  private readonly used = new Set<number>();
  private readonly dirty = new Set<number>();
  private flagUpdate?: { mask: number; code: Code };
  private writesMemory = false;
  private readonly start: number;
  private looping = false;
  private terminal = false;
  private count = 0;
  private cycles = 0;
  private readonly next: number;

  constructor(private readonly layout: Layout, private pc: number) {
    this.start = pc;
    this.next = layout.cpu + 12;
  }

  private reg(n: number): number { return this.layout.cpu + (n === 15 ? 80 : 16 + 4 * n); }
  // Locals 5..19 are r0..r14, local 20 holds CPSR. All side exits
  // join at a single writeback, including short slices and rejected I/O.
  private read(n: number): Code {
    this.used.add(n);
    return get(n + 5);
  }

  private write(n: number, value: Code): Code {
    this.used.add(n);
    this.dirty.add(n);
    return set(n + 5, value);
  }

  private readFlags(): Code { return this.read(15); }
  private writeFlags(value: Code): Code { return this.write(15, value); }
  private update(mask: number, code: Code): Code {
    this.flagUpdate = { mask, code: this.writeFlags(code) };
    return [];
  }

  // Local 4 accumulates both fields on loop backedges. The scheduler
  // bounds a slice to 4000 cycles, so neither 16-bit field can overflow.
  private total(instructions: number, cycles: number): Code {
    return [...get(4), ...constant((instructions << 16) | cycles), Op.Add];
  }

  private exit(): Code {
    if (!this.count) return get(4);
    return [...store(this.next, constant(this.pc)), ...this.total(this.count, this.cycles)];
  }

  private exchange(target: Code, link: number | null, cost: number): Code {
    this.terminal = true;
    return [...set(1, target), ...(link === null ? [] : this.write(14, constant(link))),
      ...this.writeFlags([...this.readFlags(), ...constant(~32), Op.And,
        ...get(1), ...constant(1), Op.And, ...constant(5), Op.Shl, Op.Or]),
      ...store(this.next, [...get(1), ...constant(-2), Op.And]),
      ...this.total(this.count + 1, this.cycles + cost), Op.Br, 1];
  }

  private nz(): Code {
    return [...get(3), ...constant(0x80000000), Op.And, ...get(3), Op.Eqz, ...constant(30), Op.Shl, Op.Or];
  }

  private move(rd: number | null, value: Code): Code {
    return [...set(3, value), ...(rd === null ? [] : this.write(rd, get(3))),
      ...this.update(0xc, [...this.readFlags(), ...constant(0x3fffffff), Op.And, ...this.nz(), Op.Or])];
  }

  // Keep both input operands in locals for flag updates when Rd aliases Rn/Rm.
  private arithmetic(rd: number | null, left: Code, right: Code, sub: boolean): Code {
    const carry = sub ? [...get(1), ...get(2), Op.GeU] : [...get(3), ...get(1), Op.LtU];
    const overflow = [...get(1), ...get(2), Op.Xor, ...(sub ? [] : [...constant(-1), Op.Xor]),
      ...get(1), ...get(3), Op.Xor, Op.And, ...constant(31), Op.ShrU];
    return [...set(1, left), ...set(2, right), ...set(3, [...get(1), ...get(2), sub ? Op.Sub : Op.Add]),
      ...(rd === null ? [] : this.write(rd, get(3))),
      ...this.update(0xf, [...this.readFlags(), ...constant(0x0fffffff), Op.And, ...this.nz(), Op.Or,
        ...carry, ...constant(29), Op.Shl, Op.Or, ...overflow, ...constant(28), Op.Shl, Op.Or])];
  }

  private arm(op: number): Code | undefined {
    const rd = (op >>> 12) & 15, rn = (op >>> 16) & 15, rm = op & 15;
    if ((op >>> 4) === 0xe12fff1 && rm !== 15) return this.exchange(this.read(rm), null, 3);
    if ((op >>> 24 & 15) === 10 && (op >>> 28) < 14 && this.count) {
      return this.conditionalBranch(op >>> 28, this.pc + 8 + ((op << 8) >> 6));
    }
    if ((op >>> 16) === 0xe92d || (op >>> 16) === 0xe8bd) {
      const pop = (op >>> 16) === 0xe8bd;
      if ((op & 0x2000) || (!pop && (op & 0x8000))) return;
      return this.transfer(13, op & 0x7fff, pop, !pop, !!(op & 0x8000), 4);
    }
    if (rd === 15) return;
    if ((op >>> 21) === 0x72e || ((op >>> 21) === 0x70e && (op & 0xf0) === 0xb0)) {
      const byte = (op >>> 21) === 0x72e;
      const offset = byte ? op & 4095 : ((op >>> 4) & 0xf0) | (op & 15);
      const base = rn === 15 ? constant(this.pc + 8) : this.read(rn);
      return this.access(rd, [...base, ...constant(offset), Op.Add], byte ? 1 : 2, !!(op & 0x100000), false);
    }
    if ((op >>> 20) === 0xe59 || (op >>> 20) === 0xe58) {
      const base = rn === 15 ? constant(this.pc + 8) : this.read(rn);
      return this.access(rd, [...base, ...constant(op & 4095), Op.Add], 4, !!(op & 0x100000), true);
    }
    // Unconditional data processing, immediate or fixed shift. Exclude
    // status transfers, multiply, PC writes and register-controlled shifts.
    if ((op >>> 20) === 0xe11 && !(op & 0xfff0) && rn !== 15 && rm !== 15) {
      return this.move(null, [...this.read(rn), ...this.read(rm), Op.And]);
    }
    const cmp = ((op >>> 20) & 31) === 0x15 && rd === 0;
    if (op >>> 26 !== 0x38 || ((op & 0x100000) && !cmp)) return;
    if (rn === 15) return;
    let rhs: Code;
    if (op & 0x2000000) {
      const rot = (op >>> 7) & 30, imm = op & 255;
      rhs = constant((imm >>> rot) | (imm << (32 - rot)));
    } else {
      if ((op & 16) || rm === 15) return;
      const shift = (op >>> 5) & 3, amount = (op >>> 7) & 31;
      if (shift === 3 || (shift && !amount)) return;
      rhs = amount ? [...this.read(rm), ...constant(amount), [Op.Shl, Op.ShrU, Op.ShrS][shift]] : this.read(rm);
    }
    if (cmp) return this.arithmetic(null, this.read(rn), rhs, true);
    switch ((op >>> 21) & 15) {
      case 0: return this.write(rd, [...this.read(rn), ...rhs, Op.And]);
      case 1: return this.write(rd, [...this.read(rn), ...rhs, Op.Xor]);
      case 2: return this.write(rd, [...this.read(rn), ...rhs, Op.Sub]);
      case 4: return this.write(rd, [...this.read(rn), ...rhs, Op.Add]);
      case 12: return this.write(rd, [...this.read(rn), ...rhs, Op.Or]);
      case 13: return this.write(rd, rhs);
      case 14: return this.write(rd, [...this.read(rn), ...rhs, ...constant(-1), Op.Xor, Op.And]);
      case 15: return this.write(rd, [...rhs, ...constant(-1), Op.Xor]);
    }
  }

  private shift(rd: number, rn: number, kind: number, amount: number): Code {
    const carryBit = kind === 0 ? 32 - amount : (amount || 32) - 1;
    const shift = [Op.Shl, Op.ShrU, Op.ShrS][kind];
    const result = !amount && kind === 1 ? constant(0) : [...get(1), ...constant(amount || 31), shift];
    return [...set(1, this.read(rn)), ...set(3, result), ...this.write(rd, get(3)),
      ...this.update(0xe, [...this.readFlags(), ...constant(0x1fffffff), Op.And, ...this.nz(), Op.Or,
        ...get(1), ...constant(carryBit), Op.ShrU, ...constant(1), Op.And, ...constant(29), Op.Shl, Op.Or])];
  }

  // Conditional exits stay in the block. A failed condition takes one cycle and falls
  // through, a taken branch takes three and changes the next fetch address.
  private conditionalBranch(cond: number, target: number): Code {
    const flag = (bit: number) => [...this.readFlags(), ...constant(bit), Op.ShrU, ...constant(1), Op.And];
    const z = flag(30), c = flag(29), negativeOverflow = [...flag(31), ...flag(28), Op.Xor];
    const base = [z, c, flag(31), flag(28), [...c, ...z, Op.Eqz, Op.And],
      [...negativeOverflow, Op.Eqz], [...negativeOverflow, ...z, Op.Or, Op.Eqz]][cond >>> 1];
    const condition = [...base, ...(cond & 1 ? [Op.Eqz] : [])];
    const taken = this.cycles + 3;
    const branch = [...store(this.next, constant(target)), ...this.total(this.count + 1, taken)];
    if (target !== this.start) return guard(condition, branch);
    // Backedges repeat the memory checks, including after stores.
    this.looping = true;
    return [...condition, Op.If, 0x40, ...branch, Op.Set, 4,
      ...get(0), ...constant(taken + (this.layout.minSlice ?? 1) - 1), Op.LeU,
      Op.If, 0x40, ...get(4), Op.Br, 3, Op.End,
      ...set(0, [...get(0), ...constant(taken), Op.Sub]), ...constant(1), Op.BranchIf, 1, Op.End];
  }

  private thumb(op: number): Code | undefined {
    const rd = op & 7, rn = (op >>> 3) & 7, high = (op >>> 8) & 7;
    if (op < 0x40) return this.move(rd, this.read(rn)); // LSL #0
    if (op < 0x1800) return this.shift(rd, rn, op >>> 11, (op >>> 6) & 31);
    if (op < 0x2000) {
      const rm = (op >>> 6) & 7;
      return this.arithmetic(rd, this.read(rn), op & 1024 ? constant(rm) : this.read(rm), !!(op & 512));
    }
    if (op >= 0x2000 && op < 0x2800) return this.move(high, constant(op & 255));
    if (op >= 0x2800 && op < 0x4000) {
      return this.arithmetic(op < 0x3000 ? null : high, this.read(high), constant(op & 255), (op >>> 11) !== 6);
    }
    if (op < 0x4400) {
      switch ((op >>> 6) & 15) {
        case 0: return this.move(rd, [...this.read(rd), ...this.read(rn), Op.And]);
        case 1: return this.move(rd, [...this.read(rd), ...this.read(rn), Op.Xor]);
        case 8: return this.move(null, [...this.read(rd), ...this.read(rn), Op.And]);
        case 9: return this.arithmetic(rd, constant(0), this.read(rn), true);
        case 10: return this.arithmetic(null, this.read(rd), this.read(rn), true);
        case 12: return this.move(rd, [...this.read(rd), ...this.read(rn), Op.Or]);
        case 14: return this.move(rd, [...this.read(rd), ...this.read(rn), ...constant(-1), Op.Xor, Op.And]);
        case 15: return this.move(rd, [...this.read(rn), ...constant(-1), Op.Xor]);
      }
    }
    if (op >= 0xd000 && op < 0xde00) {
      return this.conditionalBranch((op >>> 8) & 15, this.pc + 4 + ((op << 24) >> 23));
    }
    if ((op & 0xff07) === 0x4700) {
      const src = (op >>> 3) & 15;
      if (src === 15) return;
      return this.exchange(this.read(src), op & 128 ? this.pc + 3 : null, op & 128 ? 4 : 3);
    }
    // Thumb calls consist of two independently scheduled halfwords.
    if ((op & 0xf800) === 0xf000) return this.write(14, constant(this.pc + 4 + (((op << 21) >> 21) << 12)));
    if ((op & 0xf800) === 0xf800 || (op & 0xf800) === 0xe800) {
      const blx = op < 0xf000;
      const target = [...this.read(14), ...constant((op & 2047) * 2), Op.Add];
      if (blx) return this.exchange([...target, ...constant(-4), Op.And], this.pc + 3, 3);
      this.terminal = true;
      return [...store(this.next, target), ...this.write(14, constant(this.pc + 3)),
        ...this.total(this.count + 1, this.cycles + 4), Op.Br, 1];
    }
    if ((op & 0xff00) === 0x4600 || (op & 0xff00) === 0x4400) {
      const dest = rd | ((op >>> 4) & 8), src = (op >>> 3) & 15;
      if (src === 15 || dest === 15) return;
      return this.write(dest, op & 512 ? this.read(src) : [...this.read(dest), ...this.read(src), Op.Add]);
    }
    if ((op & 0xf000) === 0x5000) {
      const kind = (op >>> 9) & 7;
      const address = [...this.read(rn), ...this.read((op >>> 6) & 7), Op.Add];
      return this.access(rd, address, [4, 2, 1, 1, 4, 2, 1, 2][kind], kind >= 3, false, kind === 3 || kind === 7);
    }
    if (op >= 0x6000 && op < 0x9000) {
      const size = op < 0x7000 ? 4 : op < 0x8000 ? 1 : 2;
      const address = [...this.read(rn), ...constant(((op >>> 6) & 31) * size), Op.Add];
      return this.access(rd, address, size, !!(op & 2048), false);
    }
    if ((op & 0xf000) === 0x9000) {
      return this.access(high, [...this.read(13), ...constant((op & 255) * 4), Op.Add], 4, !!(op & 2048), true);
    }
    if ((op & 0xf800) === 0x4800) {
      return this.access(high, constant(((this.pc + 4) & ~3) + (op & 255) * 4), 4, true, true);
    }
    if ((op & 0xf000) === 0xa000) {
      const base = op & 2048 ? this.read(13) : constant((this.pc + 4) & ~3);
      return this.write(high, [...base, ...constant((op & 255) * 4), Op.Add]);
    }
    if ((op & 0xf600) === 0xb400) {
      const pop = !!(op & 2048), extra = !!(op & 256);
      return this.transfer(13, (op & 255) | (extra && !pop ? 1 << 14 : 0), pop, !pop, pop && extra, 5);
    }
    if ((op & 0xf000) === 0xc000 && !(op & (1 << high))) {
      return this.transfer(high, op & 255, !!(op & 2048), false, false, 0);
    }
    if ((op & 0xff00) === 0xb000) {
      return this.write(13, [...this.read(13), ...constant((op & 127) * 4), op & 128 ? Op.Sub : Op.Add]);
    }
  }

  // Validate the entire transfer before the first write. A stack range
  // crossing a bank boundary goes through the interpreter, including I/O.
  private pointer(address: Code, align: number, bytes: number): Code {
    const exit = this.exit();
    const inDtcm = [...get(1), ...constant(~0x3fff), Op.And, ...load(this.layout.dtcm), Op.Eq];
    const main = [...get(1), ...constant(this.layout.ram - 0x02000000), Op.Add];
    const local = [...get(1), ...constant(0x3fff), Op.And, ...constant(this.layout.dtcmData), Op.Add];
    const badRange = bytes > align
      ? [...get(1), ...constant(0x3fff), Op.And, ...constant(0x4000 - bytes), Op.LeU, Op.Eqz]
      : constant(0);
    // Mirrors above the physical 4 MiB are valid only for mapped DTCM.
    // Restrict both to region 02 to keep this port's fixed wait states.
    return [...set(1, address), ...set(2, inDtcm),
      ...guard([...get(1), ...constant(0xff000000 | (align - 1)), Op.And, ...constant(0x02000000), Op.Ne,
        ...get(1), ...constant(0x02400000), Op.GeU, ...get(2), Op.Eqz, Op.And, Op.Or, ...badRange, Op.Or], exit),
      ...set(1, [...local, ...main, ...get(2), Op.Select])];
  }

  private transfer(base: number, mask: number, read: boolean, decrement: boolean, pc: boolean, returnCost: number): Code | undefined {
    const regs = Array.from({ length: 15 }, (_, i) => i).filter(i => mask & (1 << i));
    const bytes = (regs.length + Number(pc)) * 4;
    if (!bytes) return;
    this.writesMemory = !read;
    const start = decrement ? [...this.read(base), ...constant(bytes), Op.Sub] : this.read(base);
    const code = this.pointer(start, 4, bytes);
    regs.forEach((reg, i) => {
      const addr = [...get(1), Op.Load, 2, i * 4];
      code.push(...(read ? this.write(reg, addr) : [...get(1), ...this.read(reg), Op.Store, 2, i * 4]));
    });
    code.push(...this.write(base, [...this.read(base), ...constant(bytes), decrement ? Op.Sub : Op.Add]));
    if (pc) code.push(...this.exchange([...get(1), Op.Load, 2, bytes - 4], null, Math.max(bytes, returnCost)));
    else this.cycles += bytes - 1;
    return code;
  }

  private access(rd: number, address: Code, size: number, read: boolean, fullWordWait: boolean, signed = false): Code {
    this.writesMemory = !read;
    const setup = this.pointer(address, size, size);
    const align = size >>> 1;
    const readOp = size === 4 ? Op.Load : size === 2 ? (signed ? Op.LoadS16 : Op.Load16) : (signed ? Op.LoadS8 : Op.Load8);
    const operation = read
      ? this.write(rd, [...get(1), readOp, align, 0])
      : [...get(1), ...this.read(rd), size === 4 ? Op.Store : size === 2 ? Op.Store16 : Op.Store8, align, 0];
    // Match OP_LDR_IMM_OFF timing (3 cycles after rotation).
    this.cycles += (fullWordWait || (!read && size === 4) ? 4 : read ? 3 : 2) - 1;
    return [...setup, ...operation];
  }

  private decode(op: number, thumb: boolean, jump?: Jump): Code | undefined {
    this.flagUpdate = undefined;
    this.writesMemory = false;
    if (!jump) return thumb ? this.thumb(op) : this.arm(op);
    this.cycles += jump.cost - 1;
    return jump.link ? this.write(14, constant(jump.link)) : [];
  }

  emit({ key, ops }: Candidate): Code | undefined {
    const thumb = !!(key & 1), step = thumb ? 2 : 4;
    const instructions: Instruction[] = [];
    for (const op of ops) {
      const jump = directBranch(thumb, this.pc, op, instructions.at(-1));
      const exit = this.exit(), elapsed = this.cycles;
      const body = this.decode(op, thumb, jump);
      if (!body) break;
      instructions.push({ pc: this.pc, addr: address(this.layout, this.pc), op, exit, elapsed,
        body, flags: this.flagUpdate, store: this.writesMemory });
      this.count++;
      this.cycles++;
      this.pc = jump?.pc ?? this.pc + step;
      if (this.terminal) break;
    }
    const minSlice = this.layout.minSlice ?? 1;
    if (this.count < 2 || (minSlice >= 8 && !this.looping && this.count < 4)) return;

    const code: Code = [];
    for (let i = 0; i < instructions.length;) {
      // No other CPU, DMA or scheduler events can intervene inside a slice.
      // Revalidate code in wide loads, restarting after every potential write
      // or noncontiguous target. Bit 31 asks the dispatcher to evict stale code.
      let end = i + 1;
      while (end < instructions.length && !instructions[end - 1].store &&
        instructions[end].addr === instructions[end - 1].addr + step) end++;
      const first = instructions[i];
      const mismatch = checkMemory(instructions, i, end, step);
      code.push(...guard(mismatch, [...first.exit, ...constant(0x80000000), Op.Or]));
      let deferred: Code = [];
      for (; i < end; i++) {
        const { body, flags, elapsed, exit } = instructions[i];
        // Native dispatch and the backedge both guarantee this minimum.
        if (elapsed >= minSlice) code.push(...guard([...get(0), ...constant(elapsed), Op.LeU], [...deferred, ...exit]));
        code.push(...body);
        // A subsequent pure ALU instruction can overwrite these flags.
        // Materialize them only if the scheduler cuts the pair in half.
        const next = i + 1 < end && instructions[i + 1].flags;
        deferred = [];
        if (flags) {
          if (next && (next.mask & flags.mask) === flags.mask) deferred = flags.code;
          else code.push(...flags.code);
        }
      }
    }

    const init = [...this.used].flatMap(n => set(n + 5, load(this.reg(n))));
    const commit = [...this.dirty].flatMap(n => store(this.reg(n), get(n + 5)));
    return [1, 20, 0x7f, ...init, Op.Block, 0x7f, this.looping ? Op.Loop : Op.Block, 0x7f,
      ...code, ...this.exit(), Op.End, Op.End, ...commit, Op.End];
  }
}

type Word = { pc: number; op: number };
type Instruction = Word & {
  addr: number; exit: Code; elapsed: number; body: Code;
  flags?: { mask: number; code: Code }; store: boolean;
};
type Jump = { pc: number; cost: number; link?: number };

function address(layout: Layout, pc: number): number {
  return pc < 0x02000000 ? layout.itcm + (pc & 0x7fff) : layout.ram + (pc & 0x3fffff);
}

// Link same-mode immediate calls and jumps without returning to the CPU loop.
// Leave the port's special debug message sequences to the interpreter.
function directBranch(thumb: boolean, pc: number, op: number, prev?: Word): Jump | undefined {
  if (thumb) {
    if (prev?.pc !== pc - 2) return;
    if ((op & 0xf800) === 0xf800 && (prev.op & 0xf800) === 0xf000) {
      return { pc: (pc + 2 + (((prev.op << 21) >> 21) << 12) + (op & 2047) * 2) >>> 0,
        cost: 4, link: pc + 3 };
    }
    if ((op & 0xf800) === 0xe000 && prev.op !== 0x46e4) {
      return { pc: (pc + 4 + ((op << 21) >> 20)) >>> 0, cost: 1 };
    }
  } else if (op >>> 24 === 0xeb || (op >>> 24 === 0xea && prev?.pc === pc - 4 && prev.op !== 0xe1a0c00c)) {
    return { pc: (pc + 8 + ((op << 8) >> 6)) >>> 0, cost: 3, link: op >>> 24 === 0xeb ? pc + 4 : undefined };
  }
}

// Capture a bounded trace, never a live memory reference, for the compiler.
export function snapshot(view: DataView, layout: Layout, key: number): Candidate {
  const thumb = !!(key & 1), step = thumb ? 2 : 4;
  const ops: number[] = [];
  let prev: Word | undefined;
  let pc = key & ~1;
  const visited = new Set<number>();
  while (ops.length < 24 && pc >= 0 && pc < 0x02400000 && !visited.has(pc)) {
    visited.add(pc);
    const addr = address(layout, pc);
    const op = thumb ? view.getUint16(addr, true) : view.getUint32(addr, true);
    ops.push(op);
    const jump = directBranch(thumb, pc, op, prev);
    prev = { pc, op };
    pc = jump?.pc ?? pc + step;
  }
  return { key, ops };
}

function checkMemory(words: Instruction[], start: number, end: number, step: number): Code {
  const checks: Code = [];
  for (let i = start; i < end;) {
    const bytes = (end - i) * step;
    const check = constant(words[i].addr);
    const word = (j: number) => step === 4 ? words[j].op : words[j].op | (words[j + 1].op << 16);
    if (bytes >= 8) {
      // i64.load / i64.const / i64.ne, signed LEB128 immediate.
      let n = (BigInt(word(i + 4 / step) | 0) << 32n) | BigInt(word(i) >>> 0);
      check.push(0x29, 3, 0, 0x42);
      while (n < -64n || n > 63n) {
        check.push(Number(n & 127n) | 128);
        n >>= 7n;
      }
      check.push(Number(n & 127n), 0x52);
      i += 8 / step;
    } else if (bytes >= 4) {
      check.push(Op.Load, 2, 0, ...constant(word(i)), Op.Ne);
      i += 4 / step;
    } else {
      check.push(Op.Load16, 1, 0, ...constant(words[i++].op), Op.Ne);
    }
    checks.push(...check, ...(checks.length ? [Op.Or] : []));
  }
  return checks;
}

export function compileBatch({ layout, candidates }: CompileRequest, cache?: Map<string, Uint8Array>): Compiled {
  const bodies: Code[] = [], indexes: number[] = [];
  let hits = 0;
  candidates.forEach((candidate, index) => {
    const key = cache ? JSON.stringify([layout, candidate]) : "";
    const cached = cache?.get(key);
    if (cached) hits++;
    const body = cached ? Array.from(cached) : new Block(layout, candidate.key & ~1).emit(candidate);
    if (!cached && cache) cache.set(key, new Uint8Array(body ?? []));
    if (!body?.length) return;
    bodies.push(body);
    indexes.push(index);
  });
  return { module: bodies.length ? buildModule(bodies) : undefined, indexes, hits };
}
