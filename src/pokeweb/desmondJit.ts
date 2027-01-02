import { compileBatch, snapshot, type Compiled, type CompileRequest } from "./desmondJitCompiler";

const MAX_BLOCKS = 4096;
type Job = {
  input: CompileRequest;
  entries: number[];
  memory: WebAssembly.Memory;
  table: WebAssembly.Table;
};

export class DesmondJit {
  compiled = 0;
  compileMs = 0;
  workerBatches = 0;
  cacheHits = 0;
  private worker?: Worker | null;
  private readonly pending: Job[] = [];
  private failed = false;

  constructor(private readonly onFailure: (error: unknown) => void) {}

  private publish(job: Job, { module, indexes, hits }: Compiled): void {
    this.cacheHits += hits;
    if (!module || this.compiled >= MAX_BLOCKS) return;
    const { memory, table, entries, input } = job;
    const view = new DataView(memory.buffer);
    const live: number[] = [];
    for (const i of indexes) {
      const entry = entries[i], { key, ops } = input.candidates[i];
      // A state restore, overlay or hash collision can supersede a job.
      // The generated code checks the full trace again at execution.
      if (view.getUint32(entry, true) === key && view.getUint32(entry + 4, true) === ops[0] &&
          view.getUint32(entry + 8, true) === 0xffffffff && !view.getUint32(entry + 12, true)) live.push(i);
      if (live.length + this.compiled === MAX_BLOCKS) break;
    }
    if (!live.length) return;
    const functions = new WebAssembly.Instance(module, { m: { m: memory } }).exports;
    const base = table.grow(live.length);
    live.forEach((i, slot) => {
      table.set(base + slot, functions[String.fromCharCode(65 + indexes.indexOf(i))]);
      view.setUint32(entries[i] + 12, base + slot, true);
    });
    this.compiled += live.length;
  }

  private fail(error: unknown): void {
    this.failed = true;
    this.worker?.terminate();
    this.pending.length = 0;
    this.onFailure(error);
  }

  private startWorker(): Worker | null {
    if (typeof Worker === "undefined") return null;
    try {
      const worker = new Worker(new URL("./desmondJitWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<Compiled | { error: string }>) => {
        const start = performance.now();
        try {
          if ("error" in data) throw new Error(data.error);
          this.publish(this.pending.shift()!, data);
          this.workerBatches++;
        } catch (error) {
          this.fail(error);
        } finally {
          this.compileMs += performance.now() - start;
        }
      };
      worker.onerror = worker.onmessageerror = () => this.fail(new Error("JIT compiler worker failed"));
      return worker;
    } catch {
      return null;
    }
  }

  compile(memory: WebAssembly.Memory, table: WebAssembly.Table, queue: number, count: number,
    cpu: number, ram: number, itcm: number, dtcm: number, dtcmData: number, minSlice = 1): number {
    if (this.failed) return 0;
    if (this.compiled >= MAX_BLOCKS) return 1;
    const start = performance.now();
    try {
      const view = new DataView(memory.buffer);
      const input: CompileRequest = { layout: { cpu, ram, itcm, dtcm, dtcmData, minSlice }, candidates: [] };
      const entries: number[] = [];
      for (let i = 0; i < count; i++) {
        const entry = view.getUint32(queue + 4 * i, true);
        if (view.getUint32(entry + 8, true) !== 0xffffffff || view.getUint32(entry + 12, true)) continue;
        if (this.pending.length >= 32) {
          // Delay training until the compiler catches up.
          view.setUint32(entry + 8, 0, true);
          continue;
        }
        const candidate = snapshot(view, input.layout, view.getUint32(entry, true));
        if (candidate.ops[0] !== view.getUint32(entry + 4, true)) continue;
        entries.push(entry);
        input.candidates.push(candidate);
      }
      if (entries.length) {
        const job = { input, entries, memory, table };
        if (this.worker === undefined) this.worker = this.startWorker();
        if (this.worker) {
          this.pending.push(job);
          this.worker.postMessage(input);
        } else {
          this.publish(job, compileBatch(input));
        }
      }
      return 1;
    } catch (error) {
      this.fail(error);
      return 0;
    } finally {
      this.compileMs += performance.now() - start;
    }
  }
}
