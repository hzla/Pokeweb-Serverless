import { afterEach, describe, expect, it, vi } from "vitest";
import { clearActiveProject, loadActiveProject, loadActiveRomBytes, releaseActiveRomBytes, replaceActiveProject, saveActiveProject, saveActiveRomBytes } from "../pokeweb/persistence";
import { hasStoredEditorSession } from "../pokeweb/romDatabase";
import { createProjectDocument, type ProjectDocument } from "../pokeweb/projectDocument";
import { updateMoveField, getMoveRecord } from "../pokeweb/moveItemModel";
import { makeEditProject } from "./fixtures/editProject";

afterEach(() => {
  releaseActiveRomBytes();
  vi.unstubAllGlobals();
});

function storage(maxValueSize = Infinity) {
  const data: Record<string, Map<IDBValidKey, unknown>> = { projects: new Map(), roms: new Map() };
  const writes: Array<{ transaction: IDBTransaction; complete: () => void; abort: () => void }> = [];
  let manual = true;
  const request = <T>(result: T): IDBRequest<T> => {
    const value = { result } as IDBRequest<T>;
    queueMicrotask(() => value.onsuccess?.(new Event("success")));
    return value;
  };
  const db = {
    close() {},
    transaction(_names: string | string[], mode?: string) {
      const pending: Array<() => void> = [];
      let error: DOMException | undefined;
      const transaction = {
        get error() { return error; },
        objectStore(name: string) {
          return {
            get: (key: IDBValidKey) => request(structuredClone(data[name].get(key))),
            count: (key: IDBValidKey) => request(Number(data[name].has(key))),
            put(value: unknown, key: IDBValidKey) {
              if (value instanceof Uint8Array && value.byteLength > maxValueSize) {
                error = new DOMException("The serialized keys and/or value are too large.", "UnknownError");
              } else {
                const snapshot = structuredClone(value);
                pending.push(() => data[name].set(key, snapshot));
              }
              return request(key);
            },
            delete(key: IDBValidKey | IDBKeyRange) {
              pending.push(() => {
                if (typeof key === "object" && "lower" in key && "upper" in key) {
                  for (const candidate of data[name].keys()) {
                    if (typeof candidate === "string" && candidate >= String(key.lower) && candidate <= String(key.upper)) data[name].delete(candidate);
                  }
                } else {
                  data[name].delete(key as IDBValidKey);
                }
              });
              return request(undefined);
            },
          };
        },
      } as unknown as IDBTransaction;
      const abort = () => transaction.onabort?.(new Event("abort"));
      const complete = () => {
        if (error) { abort(); return; }
        pending.forEach(apply => apply());
        transaction.oncomplete?.(new Event("complete"));
      };
      if (mode === "readwrite") { writes.push({ transaction, complete, abort }); if (!manual) setTimeout(complete, 0); }
      return transaction;
    },
  };
  vi.stubGlobal("indexedDB", { open: () => request(db) });
  vi.stubGlobal("IDBKeyRange", { bound: (lower: string, upper: string) => ({ lower, upper }) });
  return { data, writes, automatic: () => { manual = false; } };
}

describe("durable project persistence", () => {
  it("starts the editor for either a saved document or a cached source ROM", async () => {
    const db = storage();
    expect(await hasStoredEditorSession()).toBe(false);
    db.data.projects.set("active", { version: 99 });
    expect(await hasStoredEditorSession()).toBe(true);
    db.data.projects.delete("active");
    db.data.roms.set("active", Uint8Array.of(1));
    expect(await hasStoredEditorSession()).toBe(true);
  });

  it("does not report success after put until the transaction commits", async () => {
    const db = storage(); let saved = false;
    const writing = saveActiveRomBytes(Uint8Array.of(1)).then(() => { saved = true; });
    await vi.waitFor(() => expect(db.writes).toHaveLength(1));
    expect(saved).toBe(false); expect(db.data.roms.has("active")).toBe(false);
    db.writes[0].complete(); await writing;
    expect(saved).toBe(true); expect(db.data.roms.get("active")).toEqual(Uint8Array.of(1));
  });

  it("rejects a transaction abort even after its requests succeed", async () => {
    const db = storage(), writing = saveActiveRomBytes(Uint8Array.of(1));
    const rejected = expect(writing).rejects.toThrow(/aborted/);
    await vi.waitFor(() => expect(db.writes).toHaveLength(1));
    db.writes[0].abort(); await rejected;
    expect(db.data.roms.has("active")).toBe(false);
  });

  it("replaces the project and source together only after a successful restore", async () => {
    const db = storage(), project = makeEditProject();
    const source = Uint8Array.of(2, 3, 4);
    project.originalRomBytes = source;
    project.romHistory = { enabled: true, budget: 128, revisions: [] };
    db.data.roms.set("active", Uint8Array.of(1));
    db.data.projects.set("active", { previous: true });
    const rejected = expect(replaceActiveProject(project)).rejects.toThrow(/aborted/);
    await vi.waitFor(() => expect(db.writes).toHaveLength(1));
    db.writes[0].abort();
    await rejected;
    expect(db.data.projects.get("active")).toEqual({ previous: true });
    expect(db.data.roms.get("active")).toEqual(Uint8Array.of(1));
    expect(project.originalRomBytes).toBe(source);
    db.automatic();
    await replaceActiveProject(project);
    releaseActiveRomBytes();
    expect(await loadActiveRomBytes()).toEqual(source);
    expect((db.data.projects.get("active") as ProjectDocument).romHistory).toEqual(project.romHistory);
    expect(project.originalRomBytes).toBeUndefined();
  });

  it("round-trips oversized ROMs in parts and removes those parts on replacement", async () => {
    const partSize = 32 * 1024 * 1024;
    const db = storage(partSize);
    db.automatic();
    const source = new Uint8Array(partSize + 1);
    source[0] = 3;
    source[partSize] = 7;
    const metadata = { fileName: "test.nds", fairy: false, selectedNarcs: [] };

    await saveActiveRomBytes(source, metadata);
    expect(db.writes).toHaveLength(2);
    expect(db.data.roms.get("active-metadata")).toEqual(metadata);
    expect(db.data.roms.size).toBe(4);
    releaseActiveRomBytes();
    const restored = (await loadActiveRomBytes())!;
    expect(restored === source).toBe(false);
    expect(restored.length).toBe(source.length);
    expect(restored[0]).toBe(3);
    expect(restored[partSize]).toBe(7);

    await saveActiveRomBytes(Uint8Array.of(9));
    releaseActiveRomBytes();
    expect(await loadActiveRomBytes()).toEqual(Uint8Array.of(9));
    expect(db.data.roms.size).toBe(2);
    expect(db.data.roms.get("active-metadata")).toEqual(metadata);

    await saveActiveRomBytes(source, metadata);
    await clearActiveProject();
    expect(db.data.roms.size).toBe(0);
  });

  it("retains source bytes when their write fails and can retry", async () => {
    const db = storage(), project = makeEditProject(), source = Uint8Array.of(1, 2, 3);
    project.originalRomBytes = source;
    const writing = saveActiveProject(project), rejected = expect(writing).rejects.toThrow(/aborted/);
    await vi.waitFor(() => expect(db.writes).toHaveLength(1));
    db.writes[0].abort(); await rejected;
    expect(project.originalRomBytes).toBe(source);
    db.automatic(); await saveActiveProject(project);
    expect(project.originalRomBytes).toBeUndefined();
    expect(db.data.roms.get("active")).toEqual(source);
    expect(db.data.projects.has("active")).toBe(true);
  });

  it("retains field edits after a project abort and retries the latest values", async () => {
    const db = storage(), project = makeEditProject();
    updateMoveField(project, 1, "power", "90");
    const writing = saveActiveProject(project), rejected = expect(writing).rejects.toThrow(/aborted/);
    await vi.waitFor(() => expect(db.writes).toHaveLength(1));
    db.writes[0].abort(); await rejected;
    expect(getMoveRecord(project, 1).raw.power).toBe(90);
    expect(project.narcs.moves!.dirty.has(1)).toBe(true);
    updateMoveField(project, 1, "power", "91");
    db.automatic(); await saveActiveProject(project);
    const restored = db.data.projects.get("active") as ProjectDocument;
    expect(restored.narcs.moves!.rawFiles[1]).toEqual(project.narcs.moves!.rawFiles[1]);
    expect(restored.narcs.moves).not.toHaveProperty("records");
    const reopened = (await loadActiveProject())!;
    expect(getMoveRecord(reopened, 1).raw.power).toBe(91);
    expect(reopened.narcs.moves!.dirty.has(1)).toBe(true);
  });

  it("refuses unsupported documents without overwriting stored edits or the source", async () => {
    const db = storage();
    const future = { ...createProjectDocument(makeEditProject(), false), version: 99 };
    db.data.projects.set("active", future);
    db.data.roms.set("active", Uint8Array.of(1));
    await expect(loadActiveProject()).rejects.toThrow(/version 99 is not supported/);
    expect(db.writes).toHaveLength(0);
    expect(db.data.projects.get("active")).toBe(future);
    expect(db.data.roms.get("active")).toEqual(Uint8Array.of(1));
  });

  it("opens legacy projects without eagerly rewriting or retaining their caches", async () => {
    const db = storage(), legacy = makeEditProject();
    updateMoveField(legacy, 1, "power", "92");
    db.data.projects.set("active", legacy);
    const reopened = (await loadActiveProject())!;
    expect(db.writes).toHaveLength(0);
    expect(reopened.narcs.moves!.records.size).toBe(0);
    expect(getMoveRecord(reopened, 1).raw.power).toBe(92);
    db.automatic(); await saveActiveProject(reopened);
    const saved = db.data.projects.get("active") as ProjectDocument;
    expect(saved.format).toBe("pokeweb.project");
    expect(saved.version).toBe(1);
    expect(saved.narcs.moves).not.toHaveProperty("records");
  });
});
