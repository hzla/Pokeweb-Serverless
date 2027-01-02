import { encodeLevelScripts, mapLevelScripts, saveMapLevelScripts, type LevelScript } from "../pokeweb/levelScripts";
import type { ProjectState } from "../pokeweb/projectStore";
import { resolveScriptId, type ScriptTarget } from "../pokeweb/scriptIdModel";
import { escapeHtml } from "./dom";

const timing = ["", "1 · On entry if work matches", "2 · Before NPCs spawn", "Type 3", "Type 4"];
const hex = (n: number) => "0x" + n.toString(16).toUpperCase();
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

type Options = {
  file: number;
  level: number;
  rows: LevelScript[];
  readOnly?: string;
  bw2: boolean;
  save: (rows: LevelScript[]) => void;
  open?: (entry: number) => void;
};

export function renderLevelScriptEditor(host: HTMLElement, options: Options) {
  let rows = options.rows;
  const { file, level, readOnly, bw2, open } = options;
  const button = (action: string, text: string, index = -1, disabled = false) =>
    `<button type="button" class="btn sm -default" data-level-action="${action}" data-index="${index}" ${disabled ? "disabled" : ""}>${text}</button>`;

  function form(row?: LevelScript) {
    const type = row?.type ?? 1;
    const input = (name: string, label: string, value: string) => `<label class="ow-row"><span class="ow-label">${label}</span>
      <input class="ow-input" name="${name}" required pattern="(0[xX][a-fA-F0-9]+|[0-9]+)" title="Enter a decimal number or 0x followed by hex digits" value="${value}"></label>`;
    return `<form class="ow-group ow-level-form">
      <label class="ow-row"><span class="ow-label">Type</span><select class="ow-select" name="type">
        ${timing.slice(1).map((label, i) => `<option value="${i+1}" ${type === i+1 ? "selected" : ""}>${label}</option>`).join("")}
      </select></label>
      <fieldset class="ow-grid" ${type === 1 ? "" : "hidden disabled"}>
        ${input("work", "Work", row?.type === 1 ? hex(row.work) : "")}
        ${input("value", "Fire when", String(row?.type === 1 ? row.value : 0))}
      </fieldset>
      ${input("entry", "Script ID", row ? String(row.entry) : "")}
      <div class="ow-pick-actions"><button type="submit" class="btn sm -primary">${row ? "Save changes" : "Add"}</button>${button("cancel","Cancel")}</div>
      <div role="alert"></div>
    </form>`;
  }

  function moves(index: number) {
    const type = rows[index].type;
    const up = rows[index-1]?.type === type, down = rows[index+1]?.type === type;
    if (!up && !down) return "";
    return button("up", "Move up", index, !up) + button("down", "Move down", index, !down);
  }

  function draw(edit?: number) {
    host.innerHTML = `<div class="ow-block">
      <div class="ow-group-title">Level Scripts · File ${level}</div>
      <div class="ow-muted">Local entries run in script file ${file}.</div>
      ${readOnly ? `<div role="alert">${escapeHtml(readOnly)}</div>` : edit === undefined ? button("new", "Add level script") : ""}
      ${!rows.length && edit === undefined ? '<div class="ow-muted">No level scripts.</div>' : ""}
    </div>${edit === rows.length ? form() : ""}
    ${rows.map((row, i) => edit === i ? form(row) : `<div class="ow-group">
      <div class="ow-group-title">${timing[row.type]}</div>
      ${row.type === 1 ? `<div>Work <code>${hex(row.work)}</code> = ${row.value}</div>` : ""}
      <div class="ow-row"><span>${row.entry < 2000 ? "Entry" : "Global"} ${row.entry}</span>${open && edit === undefined ? button("open","Open",i) : ""}</div>
      ${readOnly || edit !== undefined ? "" : `<div class="ow-level-actions">
        ${button("edit","Edit",i)}${button("remove","Remove",i)}
        ${moves(i)}
      </div>`}
    </div>`).join("")}<div role="alert"></div>`;
    const editor = host.querySelector("form");
    function commit(next: LevelScript[]) {
      try {
        const ordered: LevelScript[] = next.filter(row => row.type !== 1);
        const first = next.findIndex(row => row.type === 1);
        if (first >= 0) ordered.splice(first, 0, ...next.filter(row => row.type === 1));
        encodeLevelScripts(ordered, bw2);
        options.save(ordered);
        rows = ordered;
        draw();
      } catch (error) {
        host.querySelector<HTMLElement>('[role="alert"]')!.textContent = errorText(error);
      }
    }
    if (editor && edit !== undefined) {
      const type = editor.querySelector("select")!;
      const fields = editor.querySelector("fieldset")!;
      type.onchange = () => { fields.hidden = fields.disabled = type.value !== "1"; };
      editor.onsubmit = event => {
        event.preventDefault();
        const data = new FormData(editor);
        const entry = Number(data.get("entry"));
        const kind = Number(type.value) as LevelScript["type"];
        const next = rows.slice();
        next[edit] = kind === 1 ? { type: 1, entry, work: Number(data.get("work")), value: Number(data.get("value")) } : { type: kind, entry };
        commit(next);
      };
      type.focus();
    }
    host.onclick = event => {
      const el = (event.target as Element).closest<HTMLButtonElement>("[data-level-action]");
      if (!el) return;
      const i = Number(el.dataset.index), action = el.dataset.levelAction;
      if (action === "new") draw(rows.length);
      if (action === "cancel") draw();
      if (action === "edit") draw(i);
      if (action === "open") open?.(rows[i].entry);
      if (action === "remove" && window.confirm(`Remove the level script for ID ${rows[i].entry}? Its script entry will stay in the file.`))
        commit(rows.filter((_, index) => index !== i));
      if (action === "up" || action === "down") {
        const next = rows.slice(), j = i + (action === "up" ? -1 : 1);
        [next[i], next[j]] = [next[j], next[i]];
        commit(next);
      }
    };
  }
  draw();
}

export function renderMapLevelScripts(host: HTMLElement, project: ProjectState, headerRowId: number, onDirty?: () => void, onOpenScript?: (target: ScriptTarget) => void) {
  try {
    const { file, level, rows, readOnly } = mapLevelScripts(project, headerRowId);
    renderLevelScriptEditor(host, {
      file, level, rows, readOnly, bw2: project.session.baseRom === "BW2",
      save(next) {
        saveMapLevelScripts(project, headerRowId, next);
        onDirty?.();
      },
      open: onOpenScript ? entry => {
        const target = resolveScriptId(project, entry, file);
        if (target) onOpenScript(target);
      } : undefined,
    });
  } catch (error) {
    host.innerHTML = `<div class="ow-block" role="alert">${escapeHtml(errorText(error))}</div>`;
  }
}
