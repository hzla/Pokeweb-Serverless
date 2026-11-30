/**
 * ROMs the save editor can reopen without asking: the last one chosen here (kept in this browser as a Blob), and the ROM
 * Pokeweb's editor last opened in this browser (its stored source ROM, read-only).
 */
import { ACTIVE_ROM_METADATA_KEY, openDb as openPokewebDb, requestToPromise, ROM_STORE_NAME } from "../pokeweb/romDatabase";
import { readStoredRom, type ActiveRomMetadata } from "../pokeweb/romStorage";

const DB_NAME = "pokeweb-save-editor";
const STORE = "roms";
const KEY = "last";

type Stored = { name: string; file: Blob; savedAt: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB is unavailable."));
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result as T);
      transaction.onerror = () => reject(transaction.error ?? request.error ?? new Error("IndexedDB request failed."));
    });
  } finally { db.close(); }
}

export async function rememberRom(name: string, bytes: Uint8Array): Promise<void> {
  await run("readwrite", (store) => store.put({ name, file: new Blob([new Uint8Array(bytes)]), savedAt: Date.now() } satisfies Stored, KEY));
}

export async function loadRememberedRom(): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  try {
    const value = await run<Stored | undefined>("readonly", (store) => store.get(KEY));
    if (!value || !(value.file instanceof Blob)) return undefined;
    return { name: value.name, bytes: new Uint8Array(await value.file.arrayBuffer()) };
  } catch { return undefined; }
}

export async function clearRememberedRom(): Promise<void> {
  try { await run("readwrite", (store) => store.delete(KEY)); } catch { /* nothing kept */ }
}

/** Pokeweb's stored source ROM. With `checkOnly`, only whether there is one. */
export async function loadPokewebRom(checkOnly: true): Promise<boolean>;
export async function loadPokewebRom(checkOnly?: false): Promise<{ name: string; bytes: Uint8Array } | undefined>;
export async function loadPokewebRom(checkOnly = false): Promise<boolean | { name: string; bytes: Uint8Array } | undefined> {
  try {
    const db = await openPokewebDb();
    try {
      const store = db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME);
      const metadata = await requestToPromise<ActiveRomMetadata | undefined>(store.get(ACTIVE_ROM_METADATA_KEY));
      if (checkOnly) return Boolean(metadata);
      const bytes = await readStoredRom(db.transaction(ROM_STORE_NAME, "readonly").objectStore(ROM_STORE_NAME));
      return bytes ? { name: metadata?.fileName ?? "Pokeweb ROM.nds", bytes } : undefined;
    } finally { db.close(); }
  } catch { return checkOnly ? false : undefined; }
}
