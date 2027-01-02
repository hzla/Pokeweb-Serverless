import { compileBatch, type CompileRequest } from "./desmondJitCompiler";

// Store generated Wasm bodies locally, keyed by the full opcode trace,
// PC, mode, scheduler contract and memory layout. Bump for emitter changes.
const version = 3;
const limit = 8192;
type Row = { key: string; body: Uint8Array };
let database: IDBDatabase | undefined;
const changes = new Map<string, Uint8Array | null>();
const cache = new class extends Map<string, Uint8Array> {
  override set(key: string, body: Uint8Array) {
    if (!body.length) return this;
    if (this.size >= limit) {
      const oldest = this.keys().next().value!;
      this.delete(oldest);
      changes.set(oldest, null);
    }
    changes.set(key, body);
    return super.set(key, body);
  }
}();

function restore(): Promise<void> {
  return new Promise(resolve => {
    const open = indexedDB.open("pokeweb.desmond.jit", version);
    open.onupgradeneeded = () => {
      if (open.result.objectStoreNames.contains("blocks")) open.result.deleteObjectStore("blocks");
      open.result.createObjectStore("blocks", { keyPath: "key" });
    };
    open.onerror = open.onblocked = () => resolve();
    open.onsuccess = () => {
      database = open.result;
      database.onversionchange = () => database?.close();
      const read = database.transaction("blocks").objectStore("blocks").getAll(undefined, limit);
      read.onerror = () => resolve();
      read.onsuccess = () => {
        for (const { key, body } of read.result as Row[]) {
          if (typeof key === "string" && body instanceof Uint8Array) cache.set(key, body);
        }
        changes.clear();
        resolve();
      };
    };
  });
}

const ready = restore().catch(() => {}); // Private browsing may deny storage.

function persist(): void {
  try {
    if (!database || !changes.size) return;
    const store = database.transaction("blocks", "readwrite").objectStore("blocks");
    for (const [key, body] of changes) {
      if (body) store.put({ key, body });
      else store.delete(key);
    }
  } catch {
    database = undefined;
  } finally {
    changes.clear();
  }
}

self.onmessage = async ({ data }: MessageEvent<CompileRequest>) => {
  await ready;
  try {
    self.postMessage(compileBatch(data, cache));
    persist();
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
