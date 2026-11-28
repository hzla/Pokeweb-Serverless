import { refreshRecordReadable, type ProjectState, type TextState } from "./projectStore";

const NAMED_NARCS = ["personal", "moves", "learnsets", "items", "trdata", "trpok", "headers", "move_effects_table"] as const;

export function calcProjectWithReferenceNames(project: ProjectState, reference: TextState["banks"]): ProjectState {
  const banks = { ...project.texts.banks };
  for (const [bank, names] of Object.entries(reference)) {
    if (!names) continue;
    const current = banks[bank];
    banks[bank] = Array.from({ length: current?.length || names.length }, (_, id) =>
      names[id]?.trim() ? names[id] : current?.[id] ?? "",
    );
  }

  const result: ProjectState = {
    ...project,
    texts: { ...project.texts, banks },
    narcs: { ...project.narcs },
    docs: project.docs && { ...project.docs },
    headers: project.headers && {
      ...project.headers,
      rows: Object.fromEntries(Object.entries(project.headers.rows).map(([id, row]) => [
        id, { ...row, location_name: banks.locations?.[Number(row.place_name_id ?? row.location_name_id)] ?? row.location_name },
      ])),
    },
    tms: project.tms && {
      ...project.tms,
      readable: Object.fromEntries(Object.entries(project.tms.raw).map(([field, id]) =>
        [field, banks.moves?.[id] ?? `Move ${id}`],
      )),
    },
  };

  // Keep in-memory edits and rederive UI labels without writing into the active project.
  for (const name of NAMED_NARCS) {
    const store = project.narcs[name];
    if (!store) continue;
    const records = new Map(Array.from(store.records, ([id, record]) =>
      [id, { ...record, raw: record.raw && { ...record.raw } }] as const,
    ));
    result.narcs[name] = { ...store, records };
    for (const [id, record] of records) {
      if (record.raw && store.rawFiles[id]) refreshRecordReadable(result, name, id);
    }
  }
  return result;
}
