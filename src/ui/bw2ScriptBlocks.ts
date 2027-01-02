import { dialogueLookup, editBlockLines, interactionScenes, messageOperands, nestedStatements, operandToken, sceneSource, scriptValues, statementRange, type BlockRange } from "../pokeweb/bw2EventBlocks";
import { bw2ScriptCommandHelp } from "../pokeweb/bw2ScriptCommandHelp";
import { parseBw2Script } from "../pokeweb/bw2ScriptCompiler/parser";
import type { Definition, Program, Statement, Value } from "../pokeweb/bw2ScriptCompiler/types";
import { bw2ScriptTextBanks } from "../pokeweb/bw2ScriptTextModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml as esc } from "./dom";

const inserts: Record<string, string> = {
  ...interactionScenes, "Give item": "give_item 17, 1", "Message box": 'announce "Hello!"',
  "Play music": "bgm_play 1", "Wait": "sleep 30", "Face player": "face_player",
  "If / else": "if true\n  nop\nelse\n  nop\nend", "While": "while false\n  nop\nend",
  "Finish interaction": "finish_interaction",
};
const friendly = (name: string) => name.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
const titles: Record<string, string> = { say: "Say", ask: "Ask yes or no", poke_add: "Give Pokémon", lock: "Lock controls", give_item: "Give item", give_item_once: "Give item once" };
type Actions = {
  replace: (before: string, source: string, line: number) => void;
  focus: (line: number) => void;
  history: (redo: boolean) => void;
};
type Edit = { text: string; line: number };
const button = (action: string, text: string, title: string) =>
  `<button type="button" data-act="${action}" title="${title}" aria-label="${title}">${text}</button>`;

export function installScriptBlocks(project: ProjectState, host: HTMLElement, file: number, actions: Actions) {
  host.innerHTML = `<div class="sb-head"><strong></strong>${button("undo","↶","Undo")}${button("redo","↷","Redo")}</div>
    <div class="sb-warning" role="status" hidden></div>
    <fieldset><div class="sb-add"><select aria-label="Block to insert">${Object.keys(inserts).map(name => `<option>${name}</option>`).join("")}</select>
    ${button("add","＋ Add","Insert after selected block")}</div><div class="sb-list"></div></fieldset>`;
  const list = host.querySelector<HTMLElement>(".sb-list")!, warning = host.querySelector<HTMLElement>(".sb-warning")!;
  const fieldset = host.querySelector("fieldset")!, heading = host.querySelector("strong")!, picker = host.querySelector("select")!;
  let source = "", lines: string[] = [], program: Program | undefined, active: Definition | undefined;
  let current = 0, drag: BlockRange | undefined;
  let ranges = new Map<number, BlockRange>();
  const inputs: ((value: string) => Edit)[] = [];
  const message = (text: string) => { warning.hidden = !text; warning.textContent = text; };
  const run = (fn: () => Edit) => {
    try {
      const edit = fn();
      if (source === edit.text) return;
      actions.replace(source, edit.text, edit.line);
    } catch (e) { if (active) render(active); message(e instanceof Error ? e.message : String(e)); }
  };
  function replace(line: number, start: number, length: number, value: string): Edit {
    const next = [...lines], old = lines[line - 1];
    next[line - 1] = old.slice(0, start) + value + old.slice(start + length);
    const text = next.join("\n");
    parseBw2Script(text);
    return { text, line };
  }
  function render(d: Definition) {
    const changed = d !== active && d.name !== active?.name;
    const scroll = changed ? 0 : list.scrollTop;
    active = d;
    heading.textContent = d.entry ? `Entry ${d.entry} · ${d.name}` : friendly(d.name);
    heading.title = heading.textContent;
    const banks = bw2ScriptTextBanks(project, file);
    const bank = banks.length === 1 ? banks[0].bankId : undefined;
    const read = dialogueLookup(project), resolve = scriptValues(project, program!);
    const overlay = program!.overlayId;
    inputs.length = 0;
    ranges = new Map();
    const control = (label: string, value: string, apply: (v: string) => Edit, options?: string[], dialogue = false) => {
      const attrs = `data-input="${inputs.push(apply) - 1}" aria-label="${esc(label)}"`;
      const el = options ? `<select ${attrs}>${options.join("")}</select>` : dialogue
        ? `<textarea ${attrs} rows="${value.length > 44 ? 3 : 2}">${esc(value)}</textarea>`
        : `<input ${attrs} value="${esc(value)}" spellcheck="false">`;
      return `<label class="${dialogue ? "sb-talk" : ""}"><span>${esc(friendly(label))}</span>${el}</label>`;
    };
    function field(s: Statement, label: string, v: Value) {
      const token = operandToken(lines[v.line - 1], v);
      const edit = (value: string) => replace(v.line, v.column - 1, token.length, value);
      const m = messageOperands(s, resolve, bank, overlay).find(ref => ref.value === v);
      if (m) {
        let text: string | undefined;
        try { text = read(m); } catch { /* Numeric ID stays available. */ }
        if (text !== undefined && m.bank !== undefined) {
          return control(label + (m.id !== undefined ? " #" + m.id : ""), text, value => edit(JSON.stringify(value)), undefined, true);
        }
      }
      if (v.kind === "text") return control(label, v.text, value => edit(JSON.stringify(value)), undefined, true);
      const data = label === "item" ? project.texts.banks.items : label === "species" ? project.texts.banks.pokedex : undefined;
      const id = resolve(v);
      if (data?.length && id !== undefined && id < 0x4000 && data[id]) {
        const options = data.flatMap((item, i) => item && i < 0x4000 ? [`<option value="${i}" ${i === id ? "selected" : ""}>${esc(item)} · ${i}</option>`] : []);
        return control(label, token, edit, options);
      }
      return control(label, token, edit);
    }
    function bodyHtml(body: Statement[], end: number, indent: string): string {
      const children = body.map(s => {
        const range = statementRange(s, lines);
        const movable = range && s.line !== endOfEntry;
        if (movable) ranges.set(s.line, range);
        const raw = lines[s.line - 1].trim();
        const call = s.kind === "call" || s.kind === "macro";
        const help = call ? bw2ScriptCommandHelp(s.name, overlay, s.kind === "call" ? s.args.length : undefined) : undefined;
        const title = call ? (titles[s.name] ?? friendly(s.name)) : friendly(s.kind);
        let fields = "", branches = "";
        if (!range || s.kind === "if" && !s.endLine || s.kind === "jump" || s.kind === "label") {
          fields = `<code>${esc(raw)}</code>`;
        } else if (s.kind === "macro") {
          fields = Object.entries(s.keywords).map(([key, v]) => field(s, key, v)).join("") +
            (s.menuOptions ?? []).map((v, i) => field(s, "Option " + (i + 1), v)).join("");
        } else if (s.kind === "call") {
          fields = s.args.map((v,i) => field(s, help?.parameters[i]?.name ?? "Argument " + (i + 1), v)).join("");
        } else if (s.kind === "assign") fields = field(s, s.name + " " + s.operator, s.value);
        else if (s.endLine) {
          const headers = s.branchLines ?? [s.line];
          const branch = (line: number) => {
            const header = lines[line - 1], match = /^(\s*)(if|elsif|unless|while|until|when|case)\s+([^#]+?)(\s*(?:#.*)?)$/.exec(header);
            if (!match || match[3].endsWith("(")) return `<b>${esc(header.trim())}</b>`;
            const [, , key, expr, tail] = match;
            const answer = /^(\w+\s*==\s*)ANSWER_(YES|NO)$/.exec(expr);
            const change = (v: string) => replace(line, header.length - tail.length - expr.length, expr.length, v);
            return answer ? control(key + " " + answer[1].split("==")[0], answer[2], v => change(answer[1] + "ANSWER_" + v),
              ["YES","NO"].map(v => `<option value="${v}" ${v === answer[2] ? "selected" : ""}>${friendly(v.toLowerCase())}</option>`))
              : control(key, expr, change);
          };
          if (s.kind === "case") fields = branch(s.line);
          branches = nestedStatements(s).map((children, i) => {
            const line = headers[i];
            if (!line) return "";
            return `<section class="sb-branch">${branch(line)}${bodyHtml(children, headers[i + 1] ?? s.endLine!, range.indent + "  ")}</section>`;
          }).join("");
        }
        const result = call && s.result ? `<small>→ ${esc(s.result)}</small>` : "";
        return `<div class="sb-block" data-line="${s.line}" data-drop="${s.line}" data-kind="${s.kind}">
          <div class="sb-row">${movable ? '<span class="sb-grip" draggable="true" title="Drag block">⠿</span>' : ""}
            <button type="button" data-act="focus" title="${esc(help?.description ?? raw)}">${esc(title)}</button>${result}
            ${movable ? button("up","↑","Move up") + button("down","↓","Move down") + button("duplicate","⧉","Duplicate block") + button("delete","×","Delete block") : ""}</div>
          ${fields}${branches}</div>`;
      }).join("");
      const endId = inputs.push(() => editBlockLines(source, end, indent, sceneSource(inserts[picker.value], source))) - 1;
      return `<div class="sb-body">${children}<button type="button" class="sb-slot" data-drop="${end}" data-indent="${indent}" data-end="${endId}">＋ Insert here</button></div>`;
    }
    const tail = d.body.at(-1);
    const end = tail && (tail.kind === "return" || (tail.kind === "call" || tail.kind === "macro") && ["halt","finish_interaction","vm_return","rt_end_global"].includes(tail.name)) ? tail.line : d.endLine!;
    const endOfEntry = end === d.endLine ? undefined : end;
    list.innerHTML = bodyHtml(d.body, d.endLine!, "  ");
    const last = list.querySelector<HTMLElement>(":scope > .sb-body > .sb-slot")!;
    if (endOfEntry) last.previousElementSibling?.before(last);
    last.dataset.drop = String(end);
    inputs[Number(last.dataset.end)] = () => editBlockLines(source, end, "  ", sceneSource(inserts[picker.value], source));
    list.scrollTop = scroll;
  }
  function focus(line: number) {
    if (!program || fieldset.disabled) return;
    const d = program.definitions.find(x => x.line <= line && line <= x.endLine!) ?? active ?? program.definitions[0];
    if (!d) return;
    if (d !== active) render(d);
    const selected = [...ranges.values()].filter(r => r.start <= line && r.end >= line).at(-1)?.start ?? line;
    if (current === selected && list.querySelector(".is-current")) return;
    current = selected;
    list.querySelector(".is-current")?.classList.remove("is-current");
    const el = list.querySelector<HTMLElement>(`[data-line="${selected}"]`);
    el?.classList.add("is-current");
    if (el && !host.hidden) {
      const r = el.getBoundingClientRect(), bounds = list.getBoundingClientRect();
      if (r.top < bounds.top || r.top > bounds.bottom - 36) list.scrollTop += r.top - bounds.top - 8;
    }
  }
  const content = (range: BlockRange) => lines.slice(range.start - 1, range.end).map(l => l.startsWith(range.indent) ? l.slice(range.indent.length) : l).join("\n");
  host.onclick = e => {
    const target = e.target as HTMLElement;
    const btn = target.closest("button"), act = btn?.dataset.act;
    if (act === "undo" || act === "redo") { actions.history(act === "redo"); return; }
    if (fieldset.disabled) return;
    if (btn?.dataset.end) { run(() => inputs[Number(btn.dataset.end)]("")); return; }
    const block = target.closest<HTMLElement>("[data-line]");
    const line = Number(block?.dataset.line ?? current), range = ranges.get(line);
    if (act === "add") {
      const last = list.querySelector<HTMLElement>(":scope > .sb-body > .sb-slot");
      if (!last) return;
      if (range && range.start !== Number(last.dataset.drop)) run(() => editBlockLines(source, range.end + 1, range.indent, sceneSource(inserts[picker.value], source)));
      else run(() => inputs[Number(last.dataset.end)](""));
    } else if (block && (!act || act === "focus")) {
      if (!target.closest("input,select,textarea,label")) actions.focus(line);
    } else if (range && block) {
      if (act === "delete") run(() => editBlockLines(source, line, "", "", range));
      if (act === "duplicate") run(() => editBlockLines(source, range.end + 1, range.indent, content(range)));
      if (act === "up" || act === "down") {
        const peer = act === "up" ? block.previousElementSibling : block.nextElementSibling;
        const other = ranges.get(Number(peer?.getAttribute("data-line")));
        if (other) run(() => editBlockLines(source, act === "up" ? other.start : other.end + 1, range.indent, content(range), range));
      }
    }
  };
  host.onchange = e => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.input && !fieldset.disabled) run(() => inputs[Number(el.dataset.input)](el.value));
  };
  host.onkeydown = e => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); e.target.blur(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
      e.preventDefault(); actions.history(e.shiftKey);
    }
  };
  const dropTarget = (e: DragEvent) => (e.target as HTMLElement).closest<HTMLElement>("[data-drop]");
  const clearDrop = () => list.querySelector(".is-drop")?.classList.remove("is-drop");
  host.ondragstart = e => {
    if (fieldset.disabled || !(e.target as HTMLElement).matches(".sb-grip")) return;
    drag = ranges.get(Number(dropTarget(e)?.dataset.drop));
    e.dataTransfer?.setData("text/plain", "");
  };
  host.ondragover = e => { if (drag) { e.preventDefault(); clearDrop(); dropTarget(e)?.classList.add("is-drop"); } };
  host.ondragend = () => { drag = undefined; clearDrop(); };
  host.ondrop = e => {
    e.preventDefault();
    const range = drag, to = dropTarget(e);
    clearDrop(); drag = undefined;
    if (!range || !to || fieldset.disabled) return;
    const at = Number(to.dataset.drop), indent = to.dataset.indent ?? ranges.get(at)?.indent;
    if (indent !== undefined) run(() => editBlockLines(source, at, indent, content(range), range));
  };
  return {
    focus,
    pause(text: string) { fieldset.disabled = true; message(text); },
    update(text: string, line: number) {
      try {
        const next = parseBw2Script(text);
        fieldset.disabled = false; message("");
        program = next; source = text; lines = source.split("\n");
        if (!next.definitions.length) {
          list.textContent = "Add an entry to begin."; heading.textContent = "Blocks"; active = undefined; return;
        }
        const d = next.definitions.find(x => x.line <= line && line <= x.endLine!) ?? next.definitions.find(x => x.name === active?.name) ?? next.definitions[0];
        render(d); focus(line);
      } catch (e) { fieldset.disabled = true; message(e instanceof Error ? e.message : String(e)); }
    },
  };
}
