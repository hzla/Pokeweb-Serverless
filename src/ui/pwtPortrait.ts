import type { ProjectState } from "../pokeweb/projectStore";
import type { RgbaImageData } from "../pokeweb/pokemonSpriteModel";
import { ensureTrainerSpriteStore } from "../pokeweb/trainerSpriteModel";
import { headCrop, portraitSources, preparePortrait, readPortrait, savePortrait, visible } from "../pokeweb/pwtPortrait";

export function renderMonitor(id: number, count: number) {
  return `<section class="pwt-monitor" data-class-id="${id}">
    <div class="pwt-monitor-row">
      <canvas data-monitor="${id}" width="32" height="32"></canvas>
      <div><strong>Monitor portrait</strong> · Class #${id} <span data-empty></span>
        <p>Changes apply to all PWT trainers using this class (${count}).</p>
        <button type="button" class="btn sm" data-export>Export PNG</button>
        <button type="button" class="btn sm" data-import>Import PNG</button>
        <input type="file" accept="image/png" hidden>
        <button type="button" class="btn sm" data-crop>Crop battle sprite</button>
      </div>
    </div>
    <div data-editor hidden>
      <div class="pwt-monitor-row">
        <div data-battle>
          <canvas data-source aria-label="Battle sprite crop area"></canvas>
          <label>Frame <input type="range" data-frame min="0" value="0"><output></output></label>
          <label>X <input type="range" data-x min="0"><output></output></label>
          <label>Y <input type="range" data-y min="0"><output></output></label>
        </div>
        <div><strong>Preview · 32×32</strong>
          <canvas data-preview width="32" height="32"></canvas>
          <p>15 colors plus transparency</p>
          <button type="button" class="btn sm" data-save>Apply portrait</button>
          <button type="button" class="btn sm" data-cancel>Cancel</button>
        </div>
      </div>
    </div>
    <div role="status"></div>
  </section>`;
}

function paint(canvas: HTMLCanvasElement, image: RgbaImageData) {
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  const data = ctx.createImageData(image.width, image.height);
  data.data.set(image.pixels);
  ctx.putImageData(data, 0, 0);
  return ctx;
}

export function installMonitor(project: ProjectState, detail: HTMLElement, changed: () => void) {
  const panel = detail.querySelector<HTMLElement>(".pwt-monitor");
  function refresh() {
    detail.querySelectorAll<HTMLCanvasElement>("canvas[data-monitor]").forEach(canvas => {
      try {
        const current = readPortrait(project, Number(canvas.dataset.monitor));
        paint(canvas, current);
        const empty = !visible(current);
        canvas.title = empty ? "Blank monitor portrait" : "PWT monitor portrait";
        canvas.setAttribute("aria-label", canvas.title);
        canvas.classList.toggle("is-empty", empty);
        if (panel) panel.querySelector("[data-empty]")!.textContent = empty ? "· Blank" : "";
      } catch (error) {
        canvas.title = String(error);
        if (panel) panel.querySelector('[role="status"]')!.textContent = canvas.title;
      }
    });
  }
  refresh();
  if (!panel) return;
  const id = Number(panel.dataset.classId);
  const get = <T extends HTMLElement = HTMLElement>(name: string) => panel.querySelector<T>(`[data-${name}]`)!;
  const status = panel.querySelector<HTMLElement>('[role="status"]')!;
  const file = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
  const source = get<HTMLCanvasElement>("source");
  const preview = get<HTMLCanvasElement>("preview");
  const frame = get<HTMLInputElement>("frame");
  const x = get<HTMLInputElement>("x"), y = get<HTMLInputElement>("y");
  const save = get<HTMLButtonElement>("save");
  let frames: RgbaImageData[] = [];
  let image: RgbaImageData;
  let draft: ReturnType<typeof preparePortrait> | undefined;
  let revision = 0;
  function reset() {
    revision++;
    draft = undefined;
    get("editor").hidden = true;
    status.textContent = "";
  }
  function update() {
    const crop = { x: x.valueAsNumber, y: y.valueAsNumber, size: 32 };
    if (!get("battle").hidden) {
      const ctx = paint(source, image);
      ctx.fillStyle = "#0008";
      ctx.beginPath();
      ctx.rect(0, 0, image.width, image.height);
      ctx.rect(crop.x, crop.y, 32, 32);
      ctx.fill("evenodd");
      ctx.strokeStyle = "#74fff3";
      ctx.strokeRect(crop.x + .5, crop.y + .5, 31, 31);
      for (const input of [frame, x, y]) input.nextElementSibling!.textContent =
        input === frame ? String(frame.valueAsNumber + 1) : input.value;
    }
    try {
      draft = preparePortrait(project, id, image, crop);
      paint(preview, draft.preview);
      status.textContent = get("battle").hidden ? "" : "Drag on the sprite or use X and Y to position the box.";
    } catch (error) {
      draft = undefined;
      preview.getContext("2d")!.clearRect(0, 0, 32, 32);
      status.textContent = String(error);
    }
    save.disabled = !draft;
  }
  function show(img: RgbaImageData, battle: boolean) {
    image = img;
    get("editor").hidden = false;
    get("battle").hidden = !battle;
    x.max = String(image.width - 32);
    y.max = String(image.height - 32);
    const crop = battle ? headCrop(image) : { x: 0, y: 0 };
    x.valueAsNumber = crop.x;
    y.valueAsNumber = crop.y;
    update();
  }
  get("crop").onclick = async () => {
    reset();
    const token = revision;
    try {
      await ensureTrainerSpriteStore(project);
      if (token !== revision) return;
      frames = portraitSources(project, id);
      frame.max = String(frames.length - 1);
      frame.value = "0";
      frame.disabled = frames.length === 1;
      show(frames[0], true);
    } catch { status.textContent = "No usable battle sprite. Import a 32×32 PNG."; }
  };
  frame.oninput = () => show(frames[frame.valueAsNumber], true);
  x.oninput = y.oninput = update;
  function move(event: PointerEvent) {
    const rect = source.getBoundingClientRect();
    x.valueAsNumber = Math.round((event.clientX - rect.left) * image.width / rect.width) - 16;
    y.valueAsNumber = Math.round((event.clientY - rect.top) * image.height / rect.height) - 16;
    update();
  }
  source.onpointerdown = event => { source.setPointerCapture(event.pointerId); move(event); };
  source.onpointermove = event => { if (source.hasPointerCapture(event.pointerId)) move(event); };
  get("export").onclick = () => {
    const link = document.createElement("a");
    link.href = panel.querySelector<HTMLCanvasElement>("canvas[data-monitor]")!.toDataURL("image/png");
    link.download = `pwt-class-${id}.png`;
    link.click();
  };
  get("import").onclick = () => file.click();
  file.onchange = async () => {
    const png = file.files?.[0];
    if (!png) return;
    file.value = "";
    reset();
    const token = revision;
    try {
      const bitmap = await createImageBitmap(png);
      try {
        if (token !== revision) return;
        if (bitmap.width !== 32 || bitmap.height !== 32) throw Error();
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        show({ width: 32, height: 32, pixels: ctx.getImageData(0, 0, 32, 32).data }, false);
      } finally { bitmap.close(); }
    } catch { if (token === revision) status.textContent = "Choose a valid 32×32 PNG."; }
  };
  get("cancel").onclick = reset;
  save.onclick = () => {
    if (!draft) return;
    savePortrait(project, draft);
    reset();
    refresh();
    changed();
    status.textContent = `Portrait applied to class #${id}.`;
  };
}
