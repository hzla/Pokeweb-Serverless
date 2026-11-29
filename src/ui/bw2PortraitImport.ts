import { FIELD_PORTRAIT_HEIGHT, FIELD_PORTRAIT_WIDTH, FIELD_PORTRAIT_X, FIELD_PORTRAIT_Y, type PortraitImage } from "../pokeweb/dialoguePortraitArt";
import { prepareDialoguePortrait, type PortraitCrop } from "../pokeweb/dialoguePortraitsModel";
import { readPngImage } from "./readPngImage";

type ImportResult = { name: string; image: PortraitImage };
const cropFields = ["x", "y", "width", "height"] as const;
const clamp = (value: number, lower: number, upper: number) => Math.max(lower, Math.min(value, upper));

function makeThumbnail(source: PortraitImage): HTMLCanvasElement {
  const large = document.createElement("canvas");
  large.width = source.width;
  large.height = source.height;
  large.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(source.data), source.width, source.height), 0, 0);
  const scale = Math.min(1, 400 / source.width, 268 / source.height);
  const result = document.createElement("canvas");
  result.width = Math.max(1, Math.round(source.width * scale));
  result.height = Math.max(1, Math.round(source.height * scale));
  const context = result.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(large, 0, 0, result.width, result.height);
  large.width = 1;
  large.height = 1;
  return result;
}

function drawDialoguePreview(canvas: HTMLCanvasElement, image?: PortraitImage): void {
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#434b4e";
  context.fillRect(0, 0, 256, 192);
  for (let y = 0; y < 192; y += 16) for (let x = 0; x < 256; x += 16) {
    if ((x / 16 + y / 16) % 2 !== 0) continue;
    context.fillStyle = "#4c5658";
    context.fillRect(x, y, 16, 16);
  }
  if (image) {
    const art = document.createElement("canvas");
    art.width = FIELD_PORTRAIT_WIDTH;
    art.height = FIELD_PORTRAIT_HEIGHT;
    art.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(image.data), art.width, art.height), 0, 0);
    context.drawImage(art, FIELD_PORTRAIT_X, FIELD_PORTRAIT_Y);
  }
  const boxY = FIELD_PORTRAIT_Y + FIELD_PORTRAIT_HEIGHT;
  context.beginPath();
  context.roundRect(2, boxY + 1, 252, 43, 5);
  context.fillStyle = "#f5f4ec";
  context.fill();
  context.strokeStyle = "#9a9d90";
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = "#303431";
  context.font = "11px monospace";
  context.fillText("Sample dialogue", 14, boxY + 17);
}

export async function openBw2PortraitImport(file: File, signal: AbortSignal): Promise<ImportResult | undefined> {
  const png = await readPngImage(file);
  if (signal.aborted) return;
  const source = { width: png.width, height: png.height, data: png.rgba };
  const thumbnail = makeThumbnail(source);
  const fullCrop = { x: 0, y: 0, width: source.width, height: source.height };
  let crop = fullCrop;
  const dialog = document.createElement("dialog");
  dialog.className = "bw2-portrait-import";
  dialog.setAttribute("aria-labelledby", "bw2-portrait-import-title");
  dialog.innerHTML = `<form method="dialog">
    <h2 id="bw2-portrait-import-title">Import PNG portrait</h2>
    <label class="bw2-portrait-name">Portrait name <input type="text" maxlength="80" required></label>
    <div class="bw2-portrait-import-panes">
      <figure>
        <figcaption>Source crop</figcaption>
        <div class="bw2-portrait-source"><canvas aria-label="Drag to select a crop"></canvas></div>
        <div class="bw2-portrait-crop-fields">
          <label for="bw2-crop-x">X</label><input id="bw2-crop-x" type="number" min="0" step="1">
          <label for="bw2-crop-y">Y</label><input id="bw2-crop-y" type="number" min="0" step="1">
          <label for="bw2-crop-width">Width</label><input id="bw2-crop-width" type="number" min="1" step="1">
          <label for="bw2-crop-height">Height</label><input id="bw2-crop-height" type="number" min="1" step="1">
        </div>
        <button type="button" value="reset" class="btn -default">Reset crop</button>
      </figure>
      <figure>
        <figcaption>DS dialogue preview <span>256 × 192</span></figcaption>
        <canvas width="256" height="192" class="bw2-portrait-dialogue" aria-label="Converted portrait positioned above sample dialogue"></canvas>
        <label class="bw2-portrait-outline"><input type="checkbox" checked> Dark outline</label>
      </figure>
    </div>
    <p class="bw2-portrait-report" role="status" aria-live="polite"></p>
    <div class="bw2-portrait-import-actions">
      <button type="submit" value="import" class="btn -primary" disabled>Import portrait</button>
      <button type="submit" value="cancel" class="btn -default" formnovalidate>Cancel</button>
    </div>
  </form>`;
  const query = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const name = query<HTMLInputElement>('input[type="text"]');
  name.value = file.name.replace(/\.png$/i, "").trim().slice(0, 80);
  const cropCanvas = query<HTMLCanvasElement>(".bw2-portrait-source canvas");
  cropCanvas.width = thumbnail.width;
  cropCanvas.height = thumbnail.height;
  const cropContext = cropCanvas.getContext("2d")!;
  const preview = query<HTMLCanvasElement>(".bw2-portrait-dialogue");
  const outline = query<HTMLInputElement>(".bw2-portrait-outline input");
  const submit = query<HTMLButtonElement>('button[value="import"]');
  const report = query<HTMLParagraphElement>(".bw2-portrait-report");
  const fields = cropFields.map(field => query<HTMLInputElement>(`#bw2-crop-${field}`));
  let candidate: PortraitImage | undefined;
  let timer: number | undefined;
  let drag: { pointer: number; x: number; y: number } | undefined;

  function drawCrop() {
    cropContext.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
    cropContext.drawImage(thumbnail, 0, 0);
    const scaleX = cropCanvas.width / source.width, scaleY = cropCanvas.height / source.height;
    const x = crop.x * scaleX, y = crop.y * scaleY, w = crop.width * scaleX, h = crop.height * scaleY;
    cropContext.fillStyle = "#111723a3";
    cropContext.fillRect(0, 0, cropCanvas.width, y);
    cropContext.fillRect(0, y + h, cropCanvas.width, cropCanvas.height - y - h);
    cropContext.fillRect(0, y, x, h);
    cropContext.fillRect(x + w, y, cropCanvas.width - x - w, h);
    cropContext.strokeStyle = "#ecf4ff";
    cropContext.lineWidth = 1;
    cropContext.strokeRect(x + .5, y + .5, Math.max(0, w - 1), Math.max(0, h - 1));
  }
  function refresh() {
    clearTimeout(timer);
    timer = undefined;
    try {
      candidate = prepareDialoguePortrait(source, { crop, outline: outline.checked });
      report.textContent = "";
    } catch (error) {
      candidate = undefined;
      report.textContent = error instanceof Error ? error.message : String(error);
    }
    submit.disabled = !candidate || !name.value.trim();
    drawDialoguePreview(preview, candidate);
  }
  function setCrop(next: PortraitCrop) {
    crop = next;
    for (const [i, field] of cropFields.entries()) fields[i].value = String(crop[field]);
    fields[0].max = String(source.width - 1);
    fields[1].max = String(source.height - 1);
    fields[2].max = String(source.width - crop.x);
    fields[3].max = String(source.height - crop.y);
    drawCrop();
    candidate = undefined;
    submit.disabled = true;
    clearTimeout(timer);
    timer = window.setTimeout(refresh, 100);
  }
  function point(event: PointerEvent) {
    const rect = cropCanvas.getBoundingClientRect();
    return {
      x: clamp(Math.floor((event.clientX - rect.left) / rect.width * source.width), 0, source.width - 1),
      y: clamp(Math.floor((event.clientY - rect.top) / rect.height * source.height), 0, source.height - 1),
    };
  }
  function moveCrop(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const p = point(event);
    if (p.x === drag.x && p.y === drag.y) return;
    setCrop({
      x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y),
      width: Math.abs(drag.x - p.x) + 1, height: Math.abs(drag.y - p.y) + 1,
    });
  }
  for (const field of fields) {
    field.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      field.blur();
    });
    field.addEventListener("change", () => {
      const [left, top, width, height] = fields.map((input, i) => Number.isFinite(input.valueAsNumber)
        ? Math.round(input.valueAsNumber) : crop[cropFields[i]]);
      const x = clamp(left, 0, source.width - 1), y = clamp(top, 0, source.height - 1);
      setCrop({ x, y, width: clamp(width, 1, source.width - x), height: clamp(height, 1, source.height - y) });
    });
  }
  cropCanvas.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    drag = { ...point(event), pointer: event.pointerId };
    cropCanvas.setPointerCapture(event.pointerId);
  });
  cropCanvas.addEventListener("pointermove", moveCrop);
  cropCanvas.addEventListener("pointerup", event => {
    moveCrop(event);
    if (drag?.pointer === event.pointerId) drag = undefined;
    if (timer !== undefined) refresh();
  });
  cropCanvas.addEventListener("lostpointercapture", () => { drag = undefined; });
  query("button[value=reset]").addEventListener("click", () => { setCrop(fullCrop); refresh(); });
  outline.addEventListener("change", refresh);
  name.addEventListener("input", () => { submit.disabled = !candidate || !name.value.trim(); });
  dialog.addEventListener("submit", event => {
    const action = ((event as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
    if (action !== "cancel" && (action !== "import" || !candidate || !name.value.trim())) event.preventDefault();
  });
  const abort = () => dialog.close("cancel");
  const result = new Promise<ImportResult | undefined>(resolve => {
    dialog.addEventListener("close", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      dialog.remove();
      resolve(dialog.returnValue === "import" && candidate ? { name: name.value.trim(), image: candidate } : undefined);
    }, { once: true });
  });
  signal.addEventListener("abort", abort, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  setCrop(fullCrop);
  refresh();
  return result;
}
