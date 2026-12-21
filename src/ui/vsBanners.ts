import "../styles/vsBanners.css";
import { downloadBytes } from "../pokeweb/fileSystemModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { duplicateBanner, installVsBanners, loadVsBanners, setClassBanner, setTrainerBanner, type VsArt } from "../pokeweb/vsBanners";
import { exportVsPng, importVsPortrait, type VsSize, readVsTexture, saveVsTexture, vsColor, vsImage, vsRgb, type VsTexture } from "../pokeweb/vsBannerArt";
import { escapeHtml } from "./dom";

import type { Image } from "../customUi/assets";
import { vsBackgroundSources, importVsBackground, loadVsScenes, saveVsBackground, updateVsScroll, vsScene, vsScrollSpeeds } from "../pokeweb/vsBackground";
import { renderVsFrame, vsCaptions } from "../pokeweb/vsPreview";

function paint(canvas: HTMLCanvasElement, image: Image) {
  if (canvas.width !== image.width) canvas.width = image.width;
  if (canvas.height !== image.height) canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  const data = ctx.createImageData(image.width, image.height);
  data.data.set(image.pixels);
  ctx.putImageData(data, 0, 0);
}

async function readPng(file: File): Promise<Image> {
  if (file.type !== "image/png") throw new Error("Choose a PNG file.");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const { width, height, data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width, height, pixels: data };
  } finally { bitmap.close(); }
}

const option = (value: number, label: string, selected: number) =>
  `<option value="${value}" ${value === selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
const colorHex = (v: number) => "#" + vsRgb(v).map(c => c.toString(16).padStart(2, "0")).join("");

export async function openVsBanners(project: ProjectState, classId: number, dirty?: () => void, trainerId?: number) {
  const dialog = document.createElement("dialog");
  dialog.className = "vs-editor";
  dialog.setAttribute("aria-label", "VS Banners");
  document.body.append(dialog);
  dialog.innerHTML = '<header><strong>VS Banners</strong><button class="btn" type="button">Close</button></header><section>Loading…</section>';
  const allowClose = () => !dialog.querySelector("[data-save]:enabled") || confirm("Discard unsaved banner changes?");
  dialog.querySelector("button")!.onclick = () => { if (allowClose()) dialog.close(); };
  dialog.oncancel = event => { if (!allowClose()) event.preventDefault(); };
  let animation = 0;
  dialog.onclose = () => { cancelAnimationFrame(animation); dialog.remove(); };
  dialog.showModal();
  const section = dialog.querySelector("section")!;
  const message = (error: unknown) => error instanceof Error ? error.message : String(error);
  try {
    let model = await loadVsBanners(project);
    const current = model.rows.findIndex(row => row.classId === classId);
    let row = Math.max(0, current);
    let showClasses = current >= 0 || trainerId === undefined;
    const assigned = () => trainerId === undefined ? 0 : model.overrides.get(trainerId) ?? 0;
    const find = (effect: number) => model.art.find(a => a.effect === effect);
    let art = find(assigned() || model.rows[current]?.effect) ?? find(11)!;
    let player = model.art.find(a => a.player)!;
    let opponent = art;
    const trainer = trainerId === undefined ? "" : project.texts.banks.tr_names?.[trainerId] || `Trainer ${trainerId}`;
    let scenes = loadVsScenes(project, model);
    let bg = false, layerIndex = 0, size: VsSize = "auto";
    let last: VsArt | undefined, frame = 54;
    const render = (status = "") => {
      cancelAnimationFrame(animation);
      animation = 0;
      let scene = vsScene(scenes, opponent);
      if (last !== opponent) {
        frame = scene.frames >= 160 ? 105 : 54;
        last = opponent;
        layerIndex = 0;
      }
      const speeds = vsScrollSpeeds(scenes, scene);
      let scroll: Uint8Array | undefined;
      const layer = scene.backgrounds[layerIndex];
      const sources = bg ? vsBackgroundSources(scenes, layer) : undefined;
      const title = bg ? opponent.name + " · " + layer.label : art.name;
      const entry = model.rows[row];
      const choices = (selected: number, custom: boolean) => {
        let html = option(5, "None", selected);
        for (const item of model.art) {
          if (item.effect !== undefined && (custom || item.effect < 100)) html += option(item.effect, item.name, selected);
        }
        return html;
      };
      const list = (items: VsArt[], selected: VsArt) => items.map(a => option(model.art.indexOf(a), a.name, model.art.indexOf(selected))).join("");
      const shared = model.art.filter(a => a !== art && a.palette === art.palette);
      const stockLabel = find(entry.original)?.name ?? (entry.original === 26 ? "Team Plasma" : "None");
      section.innerHTML = `
        <div class="vs-assign">
          ${trainerId !== undefined ? `<label>${escapeHtml(trainer)} · #${trainerId}
            <select data-trainer ${model.runtime ? "" : "disabled"}>${option(0, "Default", assigned())}${choices(assigned(), true)}</select></label>` : ""}
          ${!model.runtime ? '<button class="btn -primary" data-install>Install Expanded VS Banners</button>' : `<span>${model.overrides.size}/256 overrides</span>`}
        </div>
        <details ${showClasses ? "open" : ""}>
          <summary>Shared class assignments</summary>
          <div class="vs-assign">
            <label>Class<select data-row>${model.rows.map((r, i) => option(i, `${project.texts.banks.tr_classes?.[r.classId] ?? "Class"} · #${r.classId}`, row)).join("")}</select></label>
            <label>Banner and caption<select data-class>${option(-1, "Default · " + stockLabel, entry.effect === entry.original ? -1 : entry.effect)}${choices(entry.effect === entry.original ? -1 : entry.effect, false)}</select></label>
          </div>
        </details>
        <div class="vs-assign">
          <label>Preview player<select data-player>${list(model.art.filter(a => a.player), player)}</select></label>
          <label>${bg ? "Banner" : "Portrait preview and editing"}<select data-art>${list(bg ? model.art.filter(a => !a.player) : model.art, bg ? opponent : art)}</select></label>
        </div>
        <canvas class="vs-preview" width="256" height="192" aria-label="VS banner animation"></canvas>
        <div class="vs-playback"><button class="btn" data-play>Play</button>
          <input aria-label="Animation frame" type="range" min="0" max="${scene.frames - 1}" value="${frame}" data-frame>
          <span data-counter></span>
        </div>
        <div class="vs-buttons">
          <button class="btn" data-tab aria-pressed="${!bg}">Portrait</button>
          <button class="btn" data-tab aria-pressed="${bg}">BG</button>
        </div>
        ${bg ? `<div class="vs-assign"><label>Background layer<select data-layer>${scene.backgrounds.map((l, i) => option(i, l.label, layerIndex)).join("")}</select></label>
          ${sources?.size ? `<label>Copy from<select data-source>${option(-1, "Choose a banner…", -1)}${list([...sources.keys()], opponent)}</select></label>` : ""}</div>
          <small>Editing this layer affects ${escapeHtml(scene.shared(layer.member).join(", "))}.</small>
          ${speeds ? `<div class="vs-assign">${speeds.map((v, i) => `<label>${i ? "Player" : "Opponent"} scroll<input type="number" data-speed step="0.1" min="-50" max="50" value="${v}" required></label>`).join("")}</div>
          <small>Scroll affects ${escapeHtml(scenes.users.filter(u => u.parts.some(p => p.clips.get("BTA0") === scene.scroll)).map(u => u.name).join(", "))}. Values are % of texture width per frame. Reverse the sign to change direction or use 0 to stop.</small>` : ""}` :
          `<label>Resize imported portraits<select data-size>
          <option value="auto">Auto · wide → 128×64, other → 128×128</option>
          <option value="64">128×64 · transparent lower half</option><option value="128">128×128 · full texture</option></select></label>`}
        <div class="vs-tools">
          <canvas class="vs-texture" aria-label="Selected texture"></canvas>
          <div><strong>${escapeHtml(title)} · ${bg ? layer.width + "×" + layer.height : "128×128"}</strong>
            <div class="vs-palette"></div>
            ${bg ? "<small>PNG imports resize to this layer’s dimensions.</small>" : shared.length ? `<small>Palette shared with ${escapeHtml(shared.map(a => a.name).join(", "))}</small>` : ""}
            <div class="vs-buttons">
              <button class="btn" data-export>Export PNG</button>
              <button class="btn" data-import>Import PNG</button>
              <input type="file" accept="image/png" hidden>
              ${model.runtime && !bg ? '<button class="btn" data-copy>Duplicate as custom</button><button class="btn" data-new>New from PNG</button>' : ""}
              <button class="btn -primary" data-save disabled>Apply ${bg ? "background" : "portrait"}</button>
            </div>
          </div>
        </div><output aria-live="polite"></output>`;
      const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) => section.querySelector<T>(selector)!;
      const details = get<HTMLDetailsElement>("details");
      details.ontoggle = () => { if (details.isConnected) showClasses = details.open; };
      const output = get("output");
      output.textContent = status;
      let texture = bg ? layer.texture : readVsTexture(model, art);
      const slider = get<HTMLInputElement>("[data-frame]");
      const play = get("[data-play]");
      let replacements: Record<string, Image> = {};
      const showFrame = () => {
        slider.value = String(frame);
        get("[data-counter]").textContent = (frame + 1) + " / " + scene.frames;
        paint(get<HTMLCanvasElement>(".vs-preview"), renderVsFrame(scene, frame, replacements));
      };
      const stop = () => { cancelAnimationFrame(animation); animation = 0; play.textContent = "Play"; };
      let resume = false;
      slider.oninput = () => { stop(); resume = true; frame = Number(slider.value); showFrame(); };
      play.onclick = () => {
        if (animation) { stop(); resume = true; return; }
        if (!resume || frame >= scene.frames - 1) frame = 0;
        resume = false;
        const start = performance.now() - frame * 1000 / 60;
        play.textContent = "Pause";
        const tick = (now: number) => {
          if (!dialog.open || !slider.isConnected) return stop();
          frame = Math.min(scene.frames - 1, Math.max(0, Math.floor((now - start) * 60 / 1000)));
          showFrame();
          if (frame >= scene.frames - 1) stop(); else animation = requestAnimationFrame(tick);
        };
        animation = requestAnimationFrame(tick);
      };
      const draw = () => {
        const image = vsImage(texture);
        const portrait = (a: VsArt) => !bg && a === art ? image : vsImage(readVsTexture(model, a));
        const left = portrait(player), right = portrait(opponent);
        const label = opponent.effect === assigned() ? trainer : opponent.name.split(" ·")[0];
        replacements = {
          trsw_hero01: left, trwb_hero_ine: left, trwb_face001: right,
          ...vsCaptions(scenes.font, player.name.split(" ·")[0], label)
        };
        if (model.sequel && opponent.scene === 26) {
          const poses = model.art.filter(a => a.player && a.name.split(" ·")[0] === player.name.split(" ·")[0]);
          replacements.trsw_hero01 = portrait(poses[1]);
          replacements.trsw_hero02 = portrait(poses[2]);
          replacements.trsw_lead01 = portrait(find(23)!);
          replacements.trsw_lead02 = portrait(model.art.find(a => a.scene === 26 && !a.effect)!);
        }
        if (bg) replacements[layer.name] = image;
        showFrame();
        paint(get<HTMLCanvasElement>(".vs-texture"), image);
      };
      const changed = () => {
        get("[data-save]").disabled = false;
        output.textContent = "Unsaved banner changes";
        draw();
      };
      const palette = () => {
        const first = bg && !layer.transparent ? 0 : 1;
        const colors = get(".vs-palette");
        colors.innerHTML = texture.colors.slice(first).map((v, i) => `<input type="color" aria-label="Color ${i + first}" value="${colorHex(v)}">`).join("");
        colors.querySelectorAll("input").forEach((input, i) => input.oninput = () => {
          const v = parseInt(input.value.slice(1), 16);
          texture.colors[i + first] = vsColor(v >> 16, (v >> 8) & 255, v & 255);
          changed();
        });
      };
      palette(); draw();
      function guard(action: () => void | Promise<void>) {
        return async () => {
          try { await action(); } catch (error) { output.textContent = message(error); }
        };
      }
      const select = (key: string, action: (value: number) => void) => {
        const input = get<HTMLSelectElement>(key);
        if (input) input.onchange = guard(() => {
          if (!get("[data-save]").disabled && !confirm("Discard unsaved banner changes?")) { input.value = input.querySelector<HTMLOptionElement>("option[selected]")!.value; return; }
          const value = Number(input.value);
          try { action(value); }
          catch (error) {
            input.value = input.querySelector<HTMLOptionElement>("option[selected]")!.value;
            throw error;
          }
          if (art.player) player = art; else opponent = art;
          render();
        });
      };
      const byIndex = (index: number) => model.art[index];
      section.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((button, i) => button.onclick = guard(() => {
        if (bg === !!i || !allowClose()) return;
        bg = !!i;
        render();
      }));
      if (bg) {
        select("[data-layer]", v => { layerIndex = v; });
        const source = get<HTMLSelectElement>("[data-source]");
        if (source) source.onchange = guard(() => {
          const index = Number(source.value);
          source.value = "-1";
          if (index < 0) return;
          const match = sources?.get(byIndex(index));
          if (!match) throw new Error("That banner has no matching layer.");
          texture = importVsBackground(vsImage(match.texture), layer);
          palette(); changed();
        });
        const inputs = Array.from(section.querySelectorAll<HTMLInputElement>("[data-speed]"));
        inputs.forEach(input => input.oninput = guard(() => {
          if (inputs.some(i => !i.validity.valid)) {
            get("[data-save]").disabled = false;
            throw new Error("Use speeds from −50 to 50 in steps of 0.1.");
          }
          const values = inputs.map(i => i.valueAsNumber);
          scroll = values.every((v, i) => v === speeds![i]) ? undefined : updateVsScroll(scenes, values);
          const files = scenes.files.slice();
          if (scroll) files[78] = scroll;
          scene = vsScene({ ...scenes, files }, opponent);
          changed();
        }));
      } else {
        const input = get<HTMLSelectElement>("[data-size]");
        input.value = String(size);
        input.onchange = () => { size = input.value === "auto" ? "auto" : Number(input.value) as VsSize; };
      }
      select("[data-art]", v => { art = byIndex(v); });
      select("[data-player]", v => { player = byIndex(v); if (art.player) art = player; });
      select("[data-row]", v => { row = v; art = find(model.rows[row].effect) ?? art; });
      select("[data-class]", v => {
        setClassBanner(project, model, row, v === -1 ? entry.original : v);
        art = find(entry.effect) ?? art;
        dirty?.();
      });
      select("[data-trainer]", v => {
        setTrainerBanner(project, model, trainerId!, v);
        art = find(v || model.rows[current]?.effect) ?? art;
        dirty?.();
      });
      if (!model.runtime) get("[data-install]").onclick = guard(async () => {
        if (!get("[data-save]").disabled) throw new Error("Apply your changes first.");
        section.inert = true;
        try {
          await installVsBanners(project);
          dirty?.();
          const indices = [art, player, opponent].map(a => model.art.indexOf(a));
          model = await loadVsBanners(project);
          scenes = loadVsScenes(project, model);
          [art, player, opponent] = indices.map(byIndex);
          render("Expanded VS Banners installed.");
        } finally { section.inert = false; }
      });
      const create = (image: VsTexture) => {
        const copy = duplicateBanner(project, model, art);
        saveVsTexture(project, model, copy, image);
        scenes = loadVsScenes(project, model);
        art = opponent = copy;
        dirty?.();
        render(`${copy.name} created. Assign it in the Trainer editor.`);
      };
      if (model.runtime && !bg) get("[data-copy]").onclick = guard(() => create(texture));
      get("[data-save]").onclick = guard(() => {
        if (bg) {
          if (section.querySelector("[data-speed]:invalid")) throw new Error("Check scroll speeds.");
          saveVsBackground(project, scenes, layer, texture, scroll);
        } else saveVsTexture(project, model, art, texture);
        dirty?.();
        render(bg ? "Background saved." : "Portrait saved.");
      });
      get("[data-export]").onclick = guard(() => downloadBytes(exportVsPng(texture), title + ".png"));
      const file = get<HTMLInputElement>('input[type="file"]');
      let newFile = false;
      get("[data-import]").onclick = () => { newFile = false; file.click(); };
      if (model.runtime && !bg) get("[data-new]").onclick = () => {
        if (!allowClose()) return;
        newFile = true;
        file.click();
      };
      file.onchange = guard(async () => {
        const png = file.files?.[0];
        file.value = "";
        if (!png) return;
        const decoded = await readPng(png);
        const image = bg ? importVsBackground(decoded, layer) : importVsPortrait(decoded, size);
        if (!section.contains(file) || !dialog.open) return;
        if (newFile) return create(image);
        texture = image;
        palette(); changed();
      });
    };
    render();
  } catch (error) { section.textContent = message(error); }
}
