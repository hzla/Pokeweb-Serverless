import { describe, expect, it, vi } from "vitest";
import { DesmondJit } from "../pokeweb/desmondJit";
import { compileBatch } from "../pokeweb/desmondJitCompiler";

const pc = 0x02000000;
const queue = 32, entry = 64, cpu = 128, dtcm = 256, ram = 4096;

function fixture(ops: number[], thumb = true, maximum = 8, minSlice = 1) {
  const memory = new WebAssembly.Memory({ initial: 2 });
  const table = new WebAssembly.Table({ element: "anyfunc", initial: 1, maximum });
  const failure = vi.fn();
  const jit = new DesmondJit(failure);
  const words = new Uint32Array(memory.buffer);
  const regs = new Uint32Array(memory.buffer, cpu + 16, 17);
  const code = thumb ? new Uint16Array(memory.buffer, ram) : new Uint32Array(memory.buffer, ram);
  code.set([...ops, thumb ? 0xdf00 : 0xef000000]); // SWI returns to interpreter
  words[queue / 4] = entry;
  words.set([pc | Number(thumb), ops[0], 0xffffffff, 0], entry / 4);
  words[(cpu + 12) / 4] = pc + (thumb ? 2 : 4);
  const ok = jit.compile(memory, table, queue, 1, cpu, ram, 0, dtcm, 65536, minSlice);
  const run = (budget = 100) => {
    const fn = table.get(words[(entry + 12) / 4]);
    return fn(budget);
  };
  const next = () => words[(cpu + 12) / 4];
  return { ok, jit, failure, code, regs, words, run, next };
}

describe("Desmond ARM9 Wasm blocks", () => {
  it("executes ARM immediates, register arithmetic and rotated constants", () => {
    const f = fixture([0xe3a0007f, 0xe2801001, 0xe0412000, 0xe3a03102], false);
    expect(f.run()).toBe(0x40004);
    expect(Array.from(f.regs.slice(0, 4))).toEqual([127, 128, 1, 0x80000000]);
    expect(f.next()).toBe(pc + 16);
  });

  it("preserves the low CPSR bits and handles signed overflow and carry", () => {
    const f = fixture([0x3001, 0x3801]); // ADDS, SUBS
    f.regs[16] = 0x0800003f;
    f.regs[0] = 0x7fffffff;
    expect(f.run(1)).toBe(0x10001);
    expect(f.regs[16]).toBe(0x9800003f);
    expect(f.next()).toBe(pc + 2);
    f.regs[0] = 0xffffffff;
    f.run(1);
    expect(f.regs[16]).toBe(0x6800003f);
    f.regs[0] = 0x7fffffff;
    f.run();
    expect(f.regs[16]).toBe(0x3800003f);
  });

  it("uses the proper cycle cost and target for taken and untaken Thumb branches", () => {
    const f = fixture([0x3801, 0xd1fd]); // SUBS r0, #1 / BNE back to start
    f.regs[0] = 2;
    expect(f.run(4)).toBe(0x20004);
    expect(f.next()).toBe(pc);
    expect(f.run()).toBe(0x20002);
    expect(f.next()).toBe(pc + 4);
  });

  it("respects fetch guards for changed code and self-modifying stores", () => {
    const f = fixture([0x2001, 0x2102]);
    f.code[1] = 0x2103;
    expect(f.run() >>> 0).toBe(0x80000000); // reject the stale trace before any work
    expect(f.regs[0]).toBe(0);
    expect(f.regs[1]).toBe(0);
    const store = fixture([0x8008, 0x2201]); // STRH r0, [r1]
    store.regs[0] = 0x2202;
    store.regs[1] = pc + 2;
    expect(store.run() >>> 0).toBe(0x80010002); // invalidate after the completed store
    expect(store.code[1]).toBe(0x2202);
    expect(store.regs[2]).toBe(0);
  });

  it("guards I/O and alignment and respects the DTCM overlay", () => {
    const f = fixture([0x6808, 0x3001]); // LDR r0, [r1] / ADDS r0, #1
    for (const addr of [0x04000000, pc + 9, 0, 0x02400000]) {
      f.regs[1] = addr;
      expect(f.run()).toBe(0);
    }
    f.regs[1] = pc + 8;
    f.words[dtcm / 4] = pc;
    f.words[65536 / 4 + 2] = 6;
    expect(f.run()).toBe(0x20004);
    expect(f.regs[0]).toBe(7);
    f.words[dtcm / 4] = 0;
    f.words[ram / 4 + 2] = 42;
    expect(f.run(3)).toBe(0x10003);
    expect(f.regs[0]).toBe(42);
    expect(f.run(4)).toBe(0x20004);
    expect(f.regs[0]).toBe(43);
  });

  it("runs loop backedges until the scheduler budget is reached", () => {
    const f = fixture([0x3801, 0xd1fd]);
    f.regs[0] = 8;
    expect(f.run(9)).toBe(0x50009);
    expect(f.regs[0]).toBe(5);
    expect(f.next()).toBe(pc + 2);
    expect(f.run(100)).toBe(0xa0012);
    expect(f.next()).toBe(pc + 4);
  });

  it("hands short tails back to the interpreter under the browser's dispatch threshold", () => {
    const f = fixture([0x3801, 0xd1fd], true, 8, 12);
    f.regs[0] = 10;
    expect(f.run(20)).toBe(0x6000c);
    expect(f.regs[0]).toBe(7);
    expect(f.next()).toBe(pc);
    expect(fixture([0x2001, 0x3001], true, 8, 12).jit.compiled).toBe(0);
    const long = fixture(Array(15).fill(0x3001), true, 8, 12);
    expect(long.run(12)).toBe(0xc000c);
    expect(long.regs[0]).toBe(12);
    expect(long.next()).toBe(pc + 24);
  });

  it("preserves the stack and return mode across PUSH and POP PC", () => {
    const f = fixture([0xb503, 0x2000, 0xbd03]);
    f.regs[0] = 45;
    f.regs[13] = pc + 64;
    f.regs[14] = pc + 17;
    expect(f.run()).toBe(0x30019);
    expect(f.next()).toBe(pc + 16);
    expect(f.regs[16] & 32).toBe(32);
    expect(f.regs[13]).toBe(pc + 64);
    expect(f.regs[0]).toBe(45);
    f.regs[13] = pc + 4;
    expect(f.run()).toBe(0);
    expect(f.regs[13]).toBe(pc + 4);
  });

  it("allows the scheduler to interrupt a Thumb call between halves", () => {
    const f = fixture([0xf000, 0xf802]);
    expect(f.run(1)).toBe(0x10001);
    expect(f.regs[14]).toBe(pc + 4);
    expect(f.run(5)).toBe(0x20005);
    expect(f.regs[14]).toBe(pc + 5);
    expect(f.next()).toBe(pc + 8);
  });

  it("executes an ARM compare and branch loop without repeated dispatch", () => {
    // SUB r0,r0,#1 / CMP r0,#0 / BNE back to start
    const f = fixture([0xe2400001, 0xe3500000, 0x1afffffc], false);
    f.regs[0] = 10;
    expect(f.run(11)).toBe(0x7000b);
    expect(f.regs[0]).toBe(7);
    expect(f.next()).toBe(pc + 4);
    expect(f.run(100)).toBe(0x150021);
    expect(f.regs[0]).toBe(0);
    expect(f.next()).toBe(pc + 12);
  });

  it("checks the entry opcode on a backedge after a store", () => {
    const f = fixture([0x8008, 0xd1fd]); // STRH r0,[r1] / BNE back
    f.regs[0] = 0x2001;
    f.regs[1] = pc;
    expect(f.run() >>> 0).toBe(0x80020005);
    expect(f.code[0]).toBe(0x2001);
    expect(f.next()).toBe(pc);
  });

  it("sign extends indexed Thumb loads", () => {
    const f = fixture([0x5688, 0x5e8b]); // LDRSB r0,[r1,r2] / LDRSH r3,[r1,r2]
    f.regs[1] = pc;
    f.regs[2] = 16;
    f.code[8] = 0xff80;
    expect(f.run()).toBe(0x20006);
    expect(f.regs[0]).toBe(0xffffff80);
    expect(f.regs[3]).toBe(0xffffff80);
  });

  it("links an immediate Thumb call and checks the destination on every entry", () => {
    const f = fixture([0xf000, 0xf802, 0xdf00, 0xdf00, 0x2109, 0x3101]);
    expect(f.run(5)).toBe(0x20005);
    expect(f.next()).toBe(pc + 8);
    expect(f.run()).toBe(0x40007);
    expect(f.regs[1]).toBe(10);
    expect(f.regs[14]).toBe(pc + 5);
    f.code[5] = 0x3102;
    expect(f.run() >>> 0).toBe(0x80020005);
    expect(f.next()).toBe(pc + 8);
  });

  it("preserves an ARM call's link register and scheduler budget through a stack return", () => {
    const f = fixture([0xeb000000, 0xef000000, 0xe92d4001, 0xe3a00042, 0xe8bd8001], false);
    f.regs[13] = pc + 128;
    f.regs[0] = 12;
    expect(f.run(3)).toBe(0x10003);
    expect(f.next()).toBe(pc + 8);
    expect(f.run()).toBe(0x40014);
    expect(f.next()).toBe(pc + 4);
    expect(f.regs[0]).toBe(12);
    expect(f.regs[13]).toBe(pc + 128);
  });

  it("commits the right flags on each side exit and preserves C/V across a move", () => {
    const f = fixture([0x3001, 0x2101, 0x2901, 0x3201]);
    f.regs[0] = 0x7fffffff;
    expect(f.run(2)).toBe(0x20002);
    expect(f.regs[16]).toBe(0x10000000);
    expect(f.run(3)).toBe(0x30003);
    expect(f.regs[16]).toBe(0x60000000);
    expect(f.run(4)).toBe(0x40004);
    expect(f.regs[16]).toBe(0);
  });

  it("reuses identical code only for an identical layout and instruction stream", () => {
    const layout = { cpu, ram, itcm: 0, dtcm, dtcmData: 65536 };
    const candidates = [{ key: pc | 1, ops: [0x2003, 0x3001] }];
    const cache = new Map<string, Uint8Array>();
    expect(compileBatch({ layout, candidates }, cache).hits).toBe(0);
    expect(compileBatch({ layout, candidates }, cache).hits).toBe(1);
    expect(compileBatch({ layout: { ...layout, ram: ram + 4 }, candidates }, cache).hits).toBe(0);
    candidates[0].ops[1]++;
    expect(compileBatch({ layout, candidates }, cache).hits).toBe(0);
  });

  it("does not publish a delayed worker reply after a cache slot changes", () => {
    let worker: { onmessage: (event: { data: ReturnType<typeof compileBatch> }) => void };
    const post = vi.fn();
    vi.stubGlobal("Worker", class {
      onmessage!: typeof worker.onmessage;
      postMessage = post;
      constructor() { worker = this; }
    });
    try {
      const f = fixture([0x2003, 0x3001]);
      expect(f.jit.compiled).toBe(0);
      expect(post).toHaveBeenCalledOnce();
      f.words[entry / 4] += 2;
      worker!.onmessage({ data: compileBatch(post.mock.calls[0][0]) });
      expect(f.words[(entry + 12) / 4]).toBe(0);
      expect(f.jit.workerBatches).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns to the interpreter on unsupported opcodes or a full Wasm table", () => {
    expect(fixture([0x4770]).jit.compiled).toBe(0);
    const f = fixture([0x2001, 0x2101], true, 1);
    expect(f.ok).toBe(0);
    expect(f.failure).toHaveBeenCalledOnce();
    expect(f.jit.compiled).toBe(0);
  });
});
