import { typeNamesForProject } from "../pokeweb/constants";
import { applyFieldRecipes, readFieldRecipes, nativeFieldNames, newField, actions, fieldStats, type FieldRecipe } from "../pokeweb/fieldRecipeModel";
import { frostbiteSnowLabel } from "../pokeweb/frostbiteSnowModel";
import { getTextBank, parseTextEntryId } from "../pokeweb/textModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";
import "../styles/fieldRecipes.css";
export function renderFieldRecipes(project: ProjectState, root: HTMLElement, onDirty: () => void) {
    let saved: FieldRecipe[];
    try {
        saved = readFieldRecipes(project);
    }
    catch (error) {
        root.textContent = String(error);
        return;
    }
    let drafts = structuredClone(saved);
    let selected = 2;
    const options = (rows: ReadonlyArray<readonly [
        number,
        string
    ]>, current: number) => rows.map(([id, label]) => `<option value="${id}"${id === current ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
    const bankNames = (bank: number, max: number): Array<[
        number,
        string
    ]> => getTextBank(project, "message_texts", bank)
        .flatMap(([key, text]) => {
        const { block, entry } = parseTextEntryId(key);
        return block === 0 && entry > 0 && entry <= max ? [[entry, `${entry} · ${text}`] as [
                number,
                string
            ]] : [];
    });
    const bw = project.session.baseRom === "BW";
    const moves = bankNames(bw ? 203 : 403, (project.narcs.moves?.fileCount ?? 0) - 1);

    const types: Array<[
        number,
        string
    ]> = [[255, "Any type"], ...typeNamesForProject(project).map((name, i) => [i, name] as [
            number,
            string
        ])];
    const native = Object.entries(nativeFieldNames).map(([id, name]) => [Number(id), frostbiteSnowLabel(project, name)] as [
        number,
        string
    ]);
    function render() {
        const field = drafts.find(f => f.id === selected) ?? newField(selected);
        const custom = selected >= 16;
        const label = native.find(([id]) => id === selected)?.[1] ?? field.name;
        const text = (key: "name" | "start" | "end", title: string) => `<label>${title}<input name="${key}" maxlength="${key === "name" ? 64 : 180}" value="${escapeHtml(field[key])}"></label>`;
        const message = (key:"start"|"end", label:string) => `<div><label>${label}<textarea name="${key}" rows="3" maxlength="180">${escapeHtml(field[key].replaceAll("\\n","\n"))}</textarea></label><details data-preview="${key}"><summary>In-game preview</summary><div data-message-pages></div></details></div>`;
        root.innerHTML = `<section class="field-recipes"><h2>Field conditions</h2><div class="field-controls">
      <label>Condition<select data-select>${options([...native, ...drafts.filter(f => f.id >= 16).map(f => [f.id, f.name] as [
                number,
                string
            ])], selected)}</select></label>
      <button type="button" class="btn" data-new>New condition</button></div>
      <form><h3>${escapeHtml(label)}</h3>${custom ? `<div class="field-controls">${text("name", "Name")}<label>Turns (0 = permanent)<input type="number" name="duration" min="0" max="63" required value="${field.duration}"></label>
      <label>Activation animation<select name="animation">${options([[0, "None"], ...moves], field.animation)}</select></label></div>
      <div class="field-messages">${message("start","Start message")}${message("end","End message")}</div>` : ""}
      <fieldset><legend>Effects</legend>${field.rules.map((r, i) => `<div class="field-controls" data-rule="${i}">
      <label>Effect<select name="action">${options(actions.map((s, n) => [n + 1, s]), r.action)}</select></label>
      <label>${r.action === 1 || r.action === 5 ? "Move type" : r.action === 2 ? "Attacker type" : "Pokémon type"}<select name="type">${options(types, r.type)}</select></label>
      ${r.action === 6 ? `<label>Stat<select name="stat">${options(fieldStats.map((name, index) => [index, name]), r.stat!)}</select></label>` : ""}
      ${r.action === 5 ? "" : `<label>${r.action === 6 ? "Boost (%)" : r.action <= 2 ? "Damage multiplier" : "Max HP ÷"}<input name="value" required type="number" min="${r.action <= 2 ? ".125" : "1"}" max="${r.action <= 2 ? "8" : r.action === 6 ? "700" : "255"}" step="${r.action <= 2 ? "any" : "1"}" value="${r.value}"></label>`}
      <button class="btn -remove" type="button" data-delete-rule="${i}" aria-label="Remove effect">×</button></div>`).join("")}
      <button type="button" class="btn" data-rule-add>Add effect</button></fieldset>
      <div class="field-controls"><button type="submit" class="btn">Apply field changes</button>${custom ? '<button class="btn -remove" type="button" data-delete>Remove condition</button>' : ""}</div></form><p role="status"></p></section>`;
        function retain() {
            if (!drafts.includes(field))
                drafts.push(field);
        }
        const panel = root.querySelector<HTMLElement>(".field-recipes")!;
        for (const box of panel.querySelectorAll<HTMLDetailsElement>("details[data-preview]")) {
            const input=panel.querySelector<HTMLTextAreaElement>(`textarea[name="${box.dataset.preview}"]`)!;
            box.addEventListener("toggle", () => {
                if (!box.open || box.dataset.loaded) return;
                box.dataset.loaded="1";
                void import("./fieldMessagePreview").then(({installFieldMessagePreview}) => {
                    if (box.isConnected) installFieldMessagePreview(project,input,box);
                }).catch(error => {
                    delete box.dataset.loaded;
                    box.querySelector("[data-message-pages]")!.textContent=String(error);
                });
            });
        }
        panel.oninput = event => {
            const el = event.target as HTMLInputElement;
            if (!el.name)
                return;
            retain();
            const row = el.closest<HTMLElement>("[data-rule]");
            if (row) {
                const rule = field.rules[Number(row.dataset.rule)];
                if (el.name === "action") {
                    rule.action = Number(el.value);
                    rule.value = rule.action === 6 ? 50 : rule.action === 5 ? 1 : rule.action <= 2 ? 1.5 : 16;
                    if (rule.action === 6) rule.stat = 1;
                    else delete rule.stat;
                    render();
                }
                else if (el.name === "value" || el.name === "type" || el.name === "stat")
                    rule[el.name] = el.value === "" ? NaN : Number(el.value);
            }
            else if (el.name === "name" || el.name === "start" || el.name === "end")
                field[el.name] = el.name === "name" ? el.value : el.value.replaceAll("\n","\\n");
            else if (el.name === "animation" || el.name === "duration")
                field[el.name] = el.value === "" ? NaN : Number(el.value);
        };
        panel.onchange = event => {
            const el = event.target as HTMLSelectElement;
            if (el.matches("[data-select]")) {
                selected = Number(el.value);
                render();
            }
        };
        panel.onclick = event => {
            const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[type=button]");
            if (!button)
                return;
            const data = button.dataset;
            if ("new" in data) {
                const id = Array.from({ length: 64 }, (_, n) => n + 16).find(n => !drafts.some(f => f.id === n) && !saved.some(f => f.id === n));
                if (id === undefined) {
                    root.querySelector("[role=status]")!.textContent = "All 64 custom field slots are in use.";
                    return;
                }
                drafts.push(newField(id));
                selected = id;
            }
            else if ("delete" in data) {
                drafts = drafts.filter(f => f !== field);
                selected = 2;
            }
            else if ("ruleAdd" in data) {
                retain();
                field.rules.push({ action: 1, type: 255, value: 1.5 });
            }
            else if (data.deleteRule !== undefined)
                field.rules.splice(Number(data.deleteRule), 1);
            render();
        };
        panel.onsubmit = async (event) => {
            event.preventDefault();
            const next = drafts.filter(f => f.id >= 16 || f.rules.length);
            const panel = root.querySelector<HTMLElement>(".field-recipes")!;
            panel.inert = true;
            const notice = root.querySelector("[role=status]")!;
            try {
                await applyFieldRecipes(project, next, saved);
                saved = structuredClone(next);
                onDirty();
                notice.textContent = "Field conditions applied.";
            }
            catch (error) {
                notice.textContent = error instanceof Error ? error.message : String(error);
            }
            finally {
                panel.inert = false;
            }
        };
    }
    render();
}
