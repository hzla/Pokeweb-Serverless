import { BW2_SCRIPT_CONSTANTS } from "../pokeweb/bw2ScriptCompiler/scriptConstants";
import { opcodeLabel, referenceExampleConstants, referenceKinds, searchScriptReference, type ReferenceEntry } from "../pokeweb/bw2ScriptReference";
import { escapeHtml as esc } from "./dom";

const sheet = "https://docs.google.com/spreadsheets/d/1zvLQFVdv6kbEgP9TY9yfV6ChK0qsz79E6PvF5lohnGk/edit?gid=0#gid=0";

const exampleConstants = new Map([...BW2_SCRIPT_CONSTANTS, ...Object.entries(referenceExampleConstants)]);
function referenceCode(source: string) {
  return esc(source).replace(/\b[A-Z][A-Z_0-9]*\b/g, name => {
    const value = exampleConstants.get(name);
    return value === undefined ? name : `<span title="${name} = ${value} (${opcodeLabel(value)})">${name}</span>`;
  });
}

function rowHtml(row: ReferenceEntry) {
  const tag = row.overlay === undefined ? row.kind : "Overlay " + row.overlay;
  const id = row.macro || row.name === "raw_step" ? "" : `<code>${opcodeLabel(row.opcode)} · ${row.opcode}</code>`;
  const args = row.parameters.map(p => {
    const description = p.description.startsWith("Raw unsigned") ? "" : esc(p.description);
    return `<div><dt>${esc(p.name)}</dt><dd>${row.macro ? "" : `<small>${p.width * 8} bit</small>`}${description}</dd></div>`;
  }).join("");
  const constants = row.constants.map(group => `<div><dt>${esc(group.label)}</dt>
    <dd>${group.values.map(([name, value]) => `<code title="${esc(name)} = ${value} (${opcodeLabel(value)})">${esc(name)} = ${value}</code>`).join("<br>")}</dd></div>`).join("");
  const examples = row.examples.map(({ source, expansion }) => `<h4>Example</h4><pre>${referenceCode(source)}</pre>
    ${expansion ? `<h4>Compiled commands</h4><pre>${esc(expansion.join("\n"))}</pre>` : ""}`).join("");
  return `<details class="scr-ref-row">
    <summary><strong>${esc(row.name)}</strong><span>${tag}</span>${id}<p>${esc(row.description)}</p></summary>
    <div class="scr-ref-body"><pre>${esc(row.signature)}</pre>
    ${args ? `<dl>${args}</dl>` : ""}
    ${constants ? `<h4>Named constants</h4><dl>${constants}</dl>` : ""}
    ${row.macro && row.examples.some(e => e.source.includes(" = ")) ? "<p>These examples use temporary slot 0x8020. The compiler picks a free slot in your script file.</p>" : ""}
    ${row.name === "poke_add" ? "<p>The runtime uses 16383 for each omitted setting.</p>" : ""}
    ${row.note ? `<p>${esc(row.note)}</p>` : ""}${examples}</div></details>`;
}

export function installScriptReference(host: HTMLElement) {
  const groups = ["Commands", "Macros"] as const;
  const id = (group: string) => "scr-ref-" + group.toLowerCase();
  host.innerHTML = `<div class="bw2-script-tabs scr-ref-tabs" role="tablist" aria-label="Reference sections">
    ${groups.map(group => `<button type="button" role="tab" id="${id(group)}-tab" aria-controls="${id(group)}" aria-selected="false" tabindex="-1">${group}</button>`).join("")}
    <details class="scr-ref-credits"><summary>Credits</summary>
      <p>Command and parameter research by the contributors to
      <a href="${sheet}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Script Command Documentation (Pokémon Black 2 and White 2)</a>.</p>
      <p>Pokeweb supplies the command names, compiler layouts, examples and macro expansions.</p>
    </details>
  </div>
  ${groups.map(group => `<div id="${id(group)}" class="scr-ref-panel" role="tabpanel" aria-labelledby="${id(group)}-tab" hidden>
    <div class="scr-ref-bar">
      <input type="search" aria-label="Search ${group.toLowerCase()}" placeholder="${group === "Commands" ? "Search commands, constants or opcodes" : "Search macros"}" autocomplete="off">
      ${group === "Commands" ? `<select aria-label="Command type"><option value="">All commands</option>
        ${referenceKinds.filter(kind => kind !== "Macro").map(kind => `<option>${kind}</option>`).join("")}</select>` : ""}
      <output aria-live="polite"></output>
    </div><div class="scr-ref-list"></div>
  </div>`).join("")}`;

  const tabs = groups.map(group => ({
    group,
    button: host.querySelector<HTMLButtonElement>(`#${id(group)}-tab`)!,
    panel: host.querySelector<HTMLElement>(`#${id(group)}`)!,
    ready: false,
  }));
  function selectTab(index: number) {
    tabs.forEach(({ button, panel }, i) => {
      panel.hidden = i !== index;
      button.setAttribute("aria-selected", String(i === index));
      button.tabIndex = i === index ? 0 : -1;
    });
    const tab = tabs[index];
    if (!tab.ready) {
      installResults(tab.panel, tab.group === "Macros");
      tab.ready = true;
    }
  }
  for (const [index, { button }] of tabs.entries()) {
    button.addEventListener("click", () => selectTab(index));
    button.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : 1 - index;
      selectTab(next);
      tabs[next].button.focus();
    });
  }
  selectTab(0);
}

function installResults(panel: HTMLElement, macros: boolean) {
  const input = panel.querySelector("input")!;
  const filter = panel.querySelector("select");
  const count = panel.querySelector("output")!;
  const list = panel.querySelector<HTMLElement>(".scr-ref-list")!;
  function update() {
    const matches = searchScriptReference(input.value, macros ? "Macro" : filter?.value)
      .filter(row => (row.kind === "Macro") === macros);
    count.textContent = matches.length + (matches.length === 1 ? " result" : " results");
    list.scrollTop = 0;
    list.innerHTML = "";
    if (!matches.length) {
      list.innerHTML = "<p>No matches.</p>";
      return;
    }
    let shown = 0;
    const more = document.createElement("button");
    more.type = "button";
    more.className = "btn -default";
    more.textContent = "Show more";
    const append = () => {
      more.remove();
      const batch = matches.slice(shown, shown + 40);
      list.insertAdjacentHTML("beforeend", batch.map(rowHtml).join(""));
      shown += batch.length;
      if (shown < matches.length) list.append(more);
    };
    more.addEventListener("click", append);
    append();
    if (matches.length === 1) list.querySelector("details")!.open = true;
  }
  input.addEventListener("input", update);
  filter?.addEventListener("change", update);
  update();
}
