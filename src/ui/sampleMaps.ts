import "../styles/sampleMaps.css";
import type { ProjectState } from "../pokeweb/projectStore";
import { loadActiveRomBytes } from "../pokeweb/persistence";
import { sampleMaps, type SampleMap } from "../pokeweb/sampleMaps";
import { openTestBattleEmulator } from "../pokeweb/testBattleEmulatorLauncher";
import { escapeHtml } from "./dom";

export function renderSampleMaps(root: HTMLElement, project: ProjectState | undefined, hasSource: boolean) {
  root.innerHTML = `<section id="sample-maps" aria-label="Sample Maps">
    <aside><h1>Sample Maps</h1>
      ${sampleMaps.map((map, i) => `<button type="button" class="sm-card" data-map="${i}">
        <img width="256" height="192" alt="" src="${map.thumbnail.href}"><span>${escapeHtml(map.title)}</span><small>${escapeHtml(map.game)}</small>
      </button>`).join("")}
    </aside>
    <div class="sm-main"></div>
  </section>`;
  const host = root.querySelector<HTMLElement>(".sm-main")!;
  const cards = root.querySelectorAll<HTMLButtonElement>("[data-map]");
  let stop: (() => void) | undefined;
  function select(index: number) {
    stop?.();
    cards.forEach((card, i) => card.setAttribute("aria-pressed", String(index === i)));
    stop = showMap(host, sampleMaps[index], project, hasSource);
  }
  cards.forEach((card, index) => card.addEventListener("click", () => select(index)));
  select(0);
  return () => stop?.();
}

function showMap(host: HTMLElement, map: SampleMap, project: ProjectState | undefined, hasSource: boolean) {
  const canPlay = hasSource && project?.romInfo.idCode === map.gameCode;
  host.innerHTML = `<div class="sm-bar">
      <h2>${escapeHtml(map.title)}</h2>
      <a class="btn -default" href="${escapeHtml(map.bundle.href)}" download="${escapeHtml(map.filename)}">Download assets</a>
      <button type="button" class="btn -default" data-play ${canPlay ? "" : `disabled title="Load a US ${escapeHtml(map.game)} ROM to play"`}>Play in emulator</button>
    </div>
    <div class="sm-stage">
      <div class="sm-viewport"></div>
    </div>
    <div class="sm-tools">
      ${map.views.map((view, i) => `<button type="button" class="btn sm" data-view="${i}">${escapeHtml(view.name)}</button>`).join("")}
      <button class="btn sm -ghost" type="button" data-reset>Reset view</button>
      <button class="btn sm -ghost" type="button" data-motion>Pause animation</button>
    </div>
    <div class="sm-status" role="status"></div>`;
  const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) => host.querySelector<T>(selector)!;
  const viewport = get<HTMLElement>(".sm-viewport"), play = get("[data-play]");
  const status = get<HTMLElement>(".sm-status"), motion = get("[data-motion]");
  const views = host.querySelectorAll<HTMLButtonElement>("[data-view]");
  const controller = new AbortController();
  let preview: ReturnType<typeof import("./map3dEditor").createSampleMapPreview> | undefined;
  let view = 0, playing = true;
  let emulator: ReturnType<typeof openTestBattleEmulator> | undefined;
  const editorHint = "Drag to rotate · Shift-drag to pan · Scroll to zoom" + (canPlay ? "" : ` · Play requires US ${map.game}`);
  status.textContent = editorHint;
  const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
  function showView(index: number) {
    view = index;
    if (canPlay) play.title = (map.views[view].start ?? map.start).hint;
    views.forEach((button, i) => button.setAttribute("aria-pressed", String(i === view)));
    preview?.show(map.views[index]);
  }
  views.forEach((button, i) => button.addEventListener("click", () => showView(i)));
  get("[data-reset]").onclick = () => showView(view);
  motion.onclick = () => {
    playing = !playing;
    preview?.play(playing);
    motion.textContent = playing ? "Pause animation" : "Resume animation";
  };
  showView(0);
  viewport.textContent = "Loading map…";
  const data = fetch(map.bundle, { signal: controller.signal }).then(async response => {
    if (!response.ok) throw new Error("Unable to load the sample map.");
    return map.unpack(new Uint8Array(await response.arrayBuffer()));
  });
  void Promise.all([import("./map3dEditor"), data]).then(([module, { chunks }]) => {
    if (!viewport.isConnected) return;
    preview = module.createSampleMapPreview(viewport, chunks);
    preview.show(map.views[view]);
    preview.play(playing);
    viewport.querySelector("canvas")?.setAttribute("aria-label", "Drag to rotate, Shift-drag to pan, scroll to zoom");
  }).catch(error => {
    if (viewport.isConnected) viewport.textContent = errorMessage(error);
  });

  play.onclick = async () => {
    if (emulator || !canPlay) return;
    const start = map.views[view].start ?? map.start;
    try {
      emulator = openTestBattleEmulator({ mode: "field" });
      play.disabled = true;
      status.textContent = "Preparing a temporary game…";
      const [source, { files }] = await Promise.all([project.originalRomBytes ?? loadActiveRomBytes(), data]);
      if (!source) throw new Error("Reconnect the source ROM to play this sample.");
      if (controller.signal.aborted) return;
      const test = await map.build(source, files, start);
      if (controller.signal.aborted) return;
      await emulator.launch({
        romName: map.title + ".nds", saveName: map.title + ".dsv", trainerId: 0,
        testLabel: map.title + " · " + (test.menuSkip ? "" : "Continue · ") + start.hint,
        romBytes: test.romBytes, saveBytes: test.saveBytes,
      });
      status.textContent = editorHint;
    } catch (error) {
      emulator?.close();
      status.textContent = errorMessage(error);
    } finally {
      emulator = undefined;
      play.disabled = false;
    }
  };
  return () => {
    controller.abort();
    emulator?.close();
    host.replaceChildren();
  };
}
