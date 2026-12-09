import { layoutBw2Dialogue } from "../pokeweb/bw2DialoguePreview";
import { loadDescriptionAssets } from "../pokeweb/descriptionPreview";
import type { ProjectState } from "../pokeweb/projectStore";

/** The battle box has light glyphs on a dark backdrop. Use the current ROM's
 * pixel font and advances, including explicit line and page controls. */
export function installFieldMessagePreview(project: ProjectState, input: HTMLTextAreaElement, box: HTMLDetailsElement) {
    const host = box.querySelector<HTMLElement>("[data-message-pages]")!;
    let generation = 0;
    async function paint() {
        const token = ++generation;
        if (!box.open) return;
        try {
            const {font, lightInk} = await loadDescriptionAssets(project);
            if (generation !== token || !box.open || !box.isConnected) return;
            const layout = layoutBw2Dialogue(input.value, font);
            const canvases = layout.pages.map(page => {
                const canvas = document.createElement("canvas");
                canvas.width = 256;
                canvas.height = 48;
                canvas.setAttribute("aria-label", input.name + " message in battle");
                const ctx = canvas.getContext("2d");
                if (!ctx) throw Error("Canvas rendering is unavailable.");
                const image = ctx.createImageData(256,48);
                for (const glyph of page.glyphs) {
                    const cell = font.glyphs.get(glyph.code) ?? font.fallback;
                    for (let y=0; y<font.height; ++y) for (let x=0; x<cell.width; ++x) {
                        const ink = cell.pixels[y*font.width+x];
                        const dx=12+glyph.x+cell.left+x, dy=7+glyph.y+y;
                        if (ink && dx>=0 && dx<248 && dy<44)
                            image.data.set(lightInk[ink], (dy*256+dx)*4);
                    }
                }
                ctx.putImageData(image,0,0);
                return canvas;
            });
            host.replaceChildren(...canvases);
            if (layout.warnings.length) host.append(layout.warnings.join(" "));
        } catch(error) {
            if (generation===token && box.isConnected) host.textContent = error instanceof Error?error.message:String(error);
        }
    }
    box.addEventListener("toggle",paint);
    input.addEventListener("input",paint);
    void paint();
}
