import type { ProjectState } from "../pokeweb/projectStore";
import { bw2ScriptMapChoices } from "../pokeweb/bw2ScriptContextModel";
import { installBw2MapPreview, type Bw2MapPreview } from "./bw2MapPreview";

export type Bw2ScriptMapPreview = Pick<Bw2MapPreview, "setFocus" | "destroy">;

export function installBw2ScriptMapPreview(project: ProjectState, root: HTMLElement, fileId: number, onNpc?: Parameters<typeof installBw2MapPreview>[2]["onNpc"], preferredHeader?: number): Bw2ScriptMapPreview {
  try {
    const choices = bw2ScriptMapChoices(project, fileId);
    const pendingNpc = project.bw2ScriptEditor?.drafts[fileId]?.pendingNpc;
    const header = preferredHeader ?? pendingNpc?.header;
    if (header !== undefined) choices.sort((a,b) => Number(b.headerRowId === header) - Number(a.headerRowId === header));
    return installBw2MapPreview(project, root, { choices, onNpc, pendingNpc,
      emptyMessage: `No map header references script file ${fileId}. It may be a global or auxiliary script.` });
  } catch (error) {
    return installBw2MapPreview(project, root, { choices: [], emptyMessage: error instanceof Error ? error.message : String(error) });
  }
}
