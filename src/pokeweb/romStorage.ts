import { PROJECT_STORE_NAME, ACTIVE_PROJECT_KEY, ACTIVE_ROM_KEY, ACTIVE_ROM_METADATA_KEY, openDb, ROM_STORE_NAME, transactionToPromise } from "./romDatabase";

export type ActiveRomMetadata = {
  fileName: string;
  fairy: boolean;
  selectedNarcs: string[];
  idCode?: string;
  sourceSize?: number;
  sourceSha256?: string;
};

const ROM_CHUNK_SIZE = 32 * 1024 * 1024;
const ROM_CHUNK_PREFIX = "active-chunk:";
const CHUNKED_ROM_FORMAT = "pokeweb.rom-chunks-v1";

export function deleteRomChunks(store: IDBObjectStore): IDBRequest<undefined> {
  return store.delete(IDBKeyRange.bound(ROM_CHUNK_PREFIX, `${ROM_CHUNK_PREFIX}\uffff`));
}

export async function writeStoredRom(bytes: Uint8Array, metadata?: ActiveRomMetadata): Promise<void> {
  const db = await openDb();
  try {
    try {
      await writeRomTransaction(db, bytes, metadata, false);
    } catch (error) {
      // Chrome's in-memory IndexedDB can reject a large value without accepting
      // any writes from the transaction. Retry those ROMs as separate values.
      if (!(error instanceof DOMException && /serialized keys and\/or value are too large/iu.test(error.message))) throw error;
      await writeRomTransaction(db, bytes, metadata, true);
    }
  } finally { db.close(); }
}

export async function writeRomTransaction(
  db: IDBDatabase, bytes: Uint8Array, metadata: ActiveRomMetadata | undefined, chunked: boolean, project?: import("./projectDocument").ProjectDocument,
): Promise<void> {
  const transaction = db.transaction(project ? [ROM_STORE_NAME, PROJECT_STORE_NAME] : ROM_STORE_NAME, "readwrite");
  const complete = transactionToPromise(transaction);
  const store = transaction.objectStore(ROM_STORE_NAME);
  try {
    if (project) transaction.objectStore(PROJECT_STORE_NAME).put(project, ACTIVE_PROJECT_KEY);
    deleteRomChunks(store);
    if (metadata) store.put(metadata, ACTIVE_ROM_METADATA_KEY);
    if (chunked) {
      for (let offset = 0; offset < bytes.length; offset += ROM_CHUNK_SIZE) {
        const part = new Uint8Array(bytes.subarray(offset, offset + ROM_CHUNK_SIZE));
        store.put(part, ROM_CHUNK_PREFIX + offset);
      }
      store.put({ format: CHUNKED_ROM_FORMAT, size: bytes.length }, ACTIVE_ROM_KEY);
    } else {
      store.put(bytes, ACTIVE_ROM_KEY);
    }
  } catch (error) {
    try { transaction.abort(); } catch { /* The transaction already ended. */ }
    await complete.catch(() => {});
    throw error;
  }
  await complete;
}

/** Read all parts from the same transaction so a second tab can't mix ROMs. */
export function readStoredRom(store: IDBObjectStore): Promise<Uint8Array | undefined> {
  return new Promise((resolve, reject) => {
    const request = store.get(ACTIVE_ROM_KEY);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const value = request.result;
      if (value === undefined || value instanceof Uint8Array) {
        resolve(value);
        return;
      }
      if (value?.format !== CHUNKED_ROM_FORMAT || !Number.isSafeInteger(value.size) || value.size <= 0) {
        reject(new Error("The stored source ROM has an invalid format."));
        return;
      }
      try {
        const bytes = new Uint8Array(value.size);
        let remaining = Math.ceil(bytes.length / ROM_CHUNK_SIZE);
        // Queue reads during the success event, while the transaction is active.
        for (let offset = 0; offset < bytes.length; offset += ROM_CHUNK_SIZE) {
          const chunk = store.get(ROM_CHUNK_PREFIX + offset);
          chunk.onerror = () => reject(chunk.error);
          chunk.onsuccess = () => {
            const part = chunk.result;
            if (!(part instanceof Uint8Array) || part.length !== Math.min(ROM_CHUNK_SIZE, bytes.length - offset)) {
              reject(new Error("The stored source ROM is missing data."));
              return;
            }
            bytes.set(part, offset);
            if (--remaining === 0) resolve(bytes);
          };
        }
      } catch (error) { reject(error); }
    };
  });
}
