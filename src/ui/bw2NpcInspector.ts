import { inspectNpc, stageNpcInteraction } from "../pokeweb/bw2NpcInteractions";
import { interactionScenes, type SceneName } from "../pokeweb/bw2EventBlocks";
import { npcContext, type NpcSelection } from "../pokeweb/bw2NpcAssignment";
import { prepareBw2ScriptOverlayContext } from "../pokeweb/bw2ScriptOverlayContext";
import type { ProjectState } from "../pokeweb/projectStore";
import { resolveScriptId, type ScriptTarget } from "../pokeweb/scriptIdModel";
import { escapeHtml as esc } from "./dom";

export async function renderNpcInspector(host: HTMLElement, project: ProjectState, npc: NpcSelection, open: (target: ScriptTarget) => void, inEditor = false) {
  await prepareBw2ScriptOverlayContext(project);
  if (!host.isConnected) return;
  const { file, previous, rows } = npcContext(project, npc);
  const target = resolveScriptId(project, previous, file);
  const pending = project.bw2ScriptEditor?.drafts[file]?.pendingNpc;
  const resume = pending?.events === npc.events && pending.index === npc.index;
  let preview = "", special = false;
  try {
    const { says, does, users, warning, special: managed } = inspectNpc(project, npc);
    special = !!managed;
    const group = (label: string, entries: string[]) => entries.length ?
      `<div><b>${label}</b>${entries.map(v => `<p>${esc(v)}</p>`).join("")}</div>` : "";
    preview = group("Says", says) + group("Does", does) +
      (users.length ? `<details><summary>${target?.kind === "global" ? "Shared script" : "Also used by " + users.length + " events"}</summary>${esc(users.join(", "))}</details>` : "") +
      (warning ? `<p>${esc(warning)}</p>` : "");
    if (!preview && previous) preview = "<p>No direct dialogue or recognized effects.</p>";
  } catch (error) { preview = `<p>${esc(error instanceof Error ? error.message : String(error))}</p>`; }
  const editable = !special && rows.length === 1 && !pending;
  host.innerHTML = `<div class="ow-interaction-title"><b>${inEditor ? "NPC " + npc.index + " · Applied" : "Interaction"}</b>
    ${inEditor && target && !special ? `<button type="button" class="btn sm -ghost" data-view-event>Go to script</button>` : ""}</div>
    <div class="ow-event-summary">${preview}</div>
    ${pending ? `<button type="button" data-resume class="btn sm -default">${resume ? "Resume" : "Open"} NPC ${pending.index} draft · Entry ${pending.entry}</button>` : ""}
    ${editable && target ? '<button type="button" data-copy-event class="btn sm -default">Make a private copy</button>' : ""}
    ${editable ? `<div class="ow-event-create"><select aria-label="Interaction template">${Object.keys(interactionScenes).map(key => `<option>${esc(key)}</option>`).join("")}</select>
      <button type="button" class="btn sm -default" data-template>New script</button></div>` : ""}
    <p role="alert" hidden></p>`;
  function stage(scene: SceneName | "copy") {
    if (!host.isConnected) return;
    try { open(stageNpcInteraction(project, npc, scene)); }
    catch (e) {
      const error = host.querySelector<HTMLElement>('[role="alert"]')!;
      error.hidden = false; error.textContent = e instanceof Error ? e.message : String(e);
    }
  }
  host.querySelector("[data-template]")?.addEventListener("click", () => stage(host.querySelector("select")!.value as SceneName));
  host.querySelector("[data-copy-event]")?.addEventListener("click", () => stage("copy"));
  host.querySelector("[data-resume]")?.addEventListener("click", () => open({ fileId: file, entry: pending!.entry, kind: "zone" }));
  host.querySelector("[data-view-event]")?.addEventListener("click", () => open(target!));
}
