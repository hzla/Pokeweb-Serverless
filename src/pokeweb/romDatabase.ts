const DB_NAME = "pokeweb-serverless";
const DB_VERSION = 2;
export const PROJECT_STORE_NAME = "projects";
export const ROM_STORE_NAME = "roms";
export const ACTIVE_PROJECT_KEY = "active";
export const ACTIVE_ROM_KEY = "active";
export const ACTIVE_ROM_METADATA_KEY = "active-metadata";

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECT_STORE_NAME)) db.createObjectStore(PROJECT_STORE_NAME);
      if (!db.objectStoreNames.contains(ROM_STORE_NAME)) db.createObjectStore(ROM_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB"));
  });
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export function transactionToPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** Check for a saved project or ROM without reading their contents. */
export async function hasStoredEditorSession(): Promise<boolean> {
  const db = await openDb();
  try {
    const transaction = db.transaction([PROJECT_STORE_NAME, ROM_STORE_NAME], "readonly");
    const [projects, roms] = await Promise.all([
      requestToPromise(transaction.objectStore(PROJECT_STORE_NAME).count(ACTIVE_PROJECT_KEY)),
      requestToPromise(transaction.objectStore(ROM_STORE_NAME).count(ACTIVE_ROM_KEY)),
    ]);
    return projects > 0 || roms > 0;
  } finally {
    db.close();
  }
}
