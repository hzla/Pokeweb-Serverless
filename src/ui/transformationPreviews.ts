import { megaAnimationChoice, type MegaAnimationChoice } from "../pokeweb/megaContentModel";
import type { ProjectState } from "../pokeweb/projectStore";

const clips = {
  original: [new URL("../assets/mega/megaOriginal.gif", import.meta.url), new URL("../assets/mega/megaOriginal.png", import.meta.url)],
  enhanced: [new URL("../assets/mega/megaEnhanced.gif", import.meta.url), new URL("../assets/mega/megaEnhanced.png", import.meta.url)],
  water: [new URL("../assets/mega/teraWater.gif", import.meta.url), new URL("../assets/mega/teraWater.png", import.meta.url)],
};

function preview(key: keyof typeof clips, alt: string) {
  const [gif, poster] = clips[key];
  return `<img class="tf-motion" width="256" height="192" loading="lazy" decoding="async" src="${gif.href}" alt="${alt}">
    <img class="tf-still" width="256" height="192" loading="lazy" src="${poster.href}" alt="${alt}">`;
}

function playback(label: string) {
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return `<label class="tf-play"><input type="checkbox" data-tf-play ${reduce ? "" : "checked"}> ${label}</label>`;
}

export function megaAnimationPicker(project: ProjectState, scope: "patch" | "pokemon" | "moves") {
  if (project.session.baseRom !== "BW2") return "";
  const config = project.codeInjection?.megaEvolution;
  const current = megaAnimationChoice(config);
  const radio = (value: MegaAnimationChoice | "keep") =>
    `<input type="radio" name="mega-bundle-${scope}" data-mega-choice value="${value}" ${value === (current ?? "keep") ? "checked" : ""}>`;
  const card = (key: MegaAnimationChoice, label: string, alt: string) =>
    `<label class="tf-choice">${preview(key, alt)}
       <span>${radio(key)} ${label}${config?.animationMove && current === key ? "<small>Selected in project</small>" : ""}</span>
     </label>`;
  return `<fieldset class="tf-previews" data-mega-picker>
    <legend>Mega Evolution animation</legend>
    <div class="tf-clips">
      ${card("original", "Original", "Lucario Mega Evolving in Hibiki’s original animation")}
      ${card("enhanced", "Enhanced", "Lucario Mega Evolving inside the pulsing pink shell")}
    </div>
    <div class="tf-controls">${current ? "" : `<label>${radio("keep")} Keep current animation</label>`}${playback("Play previews")}</div>
  </fieldset>`;
}

/** An untouched control preserves custom assets, even if the project started from a bundled effect. */
export function changedMegaAnimation(root: ParentNode): MegaAnimationChoice | undefined {
  const field = root.querySelector<HTMLInputElement>("[data-mega-choice]:checked");
  if (field && !field.defaultChecked && (field.value === "original" || field.value === "enhanced")) return field.value;
  return undefined;
}

export function teraAnimationPreview() {
  return `<div class="tf-previews">
    <div class="tf-clips"><figure>${preview("water", "Pidgeot Terastallizing into a Water type")}
      <figcaption>Water Tera · Pidgeot</figcaption></figure></div>
    <div class="tf-controls">${playback("Play preview")}</div>
  </div>`;
}
