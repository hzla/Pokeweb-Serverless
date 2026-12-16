import type { ProjectState } from "../pokeweb/projectStore";

function viewKey(project: ProjectState, editor: "script" | "overworld", fileId: number): string {
  return `pokeweb-view:${project.romInfo.idCode}:${encodeURIComponent(project.romInfo.fileName)}:${editor}:${fileId}`;
}

export function readEditorView(project: ProjectState, editor: "script" | "overworld", fileId: number): unknown {
  try {
    const value = window.localStorage.getItem(viewKey(project, editor, fileId));
    return value === null ? undefined : JSON.parse(value);
  } catch { return undefined; }
}

export function writeEditorView(project: ProjectState, editor: "script" | "overworld", fileId: number, value: unknown): void {
  try { window.localStorage.setItem(viewKey(project, editor, fileId), JSON.stringify(value)); }
  catch { /* View preferences are optional when browser storage is unavailable. */ }
}
