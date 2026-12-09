import type { ProjectState } from "../pokeweb/projectStore";
import { BATTLE_FIELD_EFFECTS } from "../pokeweb/battleFieldEffects";
import { readFieldRecipes, applyFieldRecipes, type FieldRecipe } from "../pokeweb/fieldRecipeModel";
import { escapeHtml } from "./dom";
export function fieldConditionChoices(project: ProjectState): Record<number, string> {
    const choices = { ...BATTLE_FIELD_EFFECTS };
    let fields: FieldRecipe[];
    try {
        fields = readFieldRecipes(project);
    }
    catch {
        return choices;
    }
    for (const field of fields)
        if (field.id >= 16)
            choices[field.id] = field.name;
    return choices;
}
export function installFieldSetter(host: HTMLElement, project: ProjectState, key: "moves" | "abilities", id: number, onDirty?: () => void) {
    let saved: FieldRecipe[];
    try {
        saved = readFieldRecipes(project);
    }
    catch {
        host.append("Field assignments unavailable. Open Field conditions for details.");
        return;
    }
    const legacy = saved.find(f => f[key].includes(id));
    if (!legacy) return;
    const area=document.createElement("div");
    area.className="field-controls";
    area.innerHTML=`<span>Existing field assignment · ${escapeHtml(legacy.name)}</span><button type="button" class="btn -remove">Remove assignment</button><span role="status"></span>`;
    host.append(area);
    area.querySelector("button")!.onclick=async event=>{
        event.stopPropagation();
        area.inert=true;
        try {
            const next=saved.map(f=>({...f,[key]:f[key].filter(source=>source!==id)}));
            await applyFieldRecipes(project,next,saved);
            area.remove(); onDirty?.();
        } catch(error) {
            area.querySelector("[role=status]")!.textContent=error instanceof Error?error.message:String(error);
        } finally {area.inert=false;}
    };
}
