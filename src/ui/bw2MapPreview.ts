import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { BW2_NARCS } from "../pokeweb/constants";
import { activeRomMatchesProject, loadActiveRomBytes } from "../pokeweb/persistence";
import { createNarcStore, type ProjectState } from "../pokeweb/projectStore";
import { getOverworldScene, type OverworldEntitySelection, type OverworldScene } from "../pokeweb/overworldModel";
import { bw2ScriptAssignedEntities, bw2ScriptNpcCommandTarget, type Bw2ScriptFocus, type Bw2ScriptMapChoice } from "../pokeweb/bw2ScriptContextModel";
import { drawMap, drawTrueMap, mapGridBounds, mapRenderTileBounds, renderNpc, renderGridEntity, adjustSpriteDirections } from "./overworldEditor";
import type { OverworldMapRender } from "./overworldMapRenderer";
import { escapeHtml } from "./dom";

export type Bw2MapPreviewLanding = { x: number; y: number; z: number };
export type Bw2MapPreview = {
  setFocus: (focus: Bw2ScriptFocus | undefined, sourceLine: string, overlayId?: number, constants?: ReadonlyMap<string, number>) => void;
  redraw?: () => void;
  setLanding: (landing: Bw2MapPreviewLanding | undefined, message: string) => void;
  destroy: () => void;
};
type PracticeDrag = (x: number, y: number, dropped: boolean) => void;
type Options = {
  onNpc?: (scene: OverworldScene, index: number) => void;
  pendingNpc?: { events: number; index: number; entry: number };
  practice?: {
    center: { x: number; y: number };
    pick: (x: number, y: number) => void;
    drag?: (x: number, y: number) => PracticeDrag | undefined;
    markers: (screen: (x:number,y:number)=>{x:number;y:number;tileSize:number}) => string;
  };
  choices: Bw2ScriptMapChoice[]; emptyMessage: string; landing?: { coordinates?: Bw2MapPreviewLanding; message: string } };
const entityKey = (item: OverworldEntitySelection) => `${item.kind}:${item.index}`;
const mapCache = new WeakMap<ProjectState, Map<string, Promise<OverworldMapRender>>>();

async function ensureMapResources(project: ProjectState): Promise<void> {
  const required = BW2_NARCS.filter((definition) => ["maps", "matrix", "overworlds"].includes(definition.name) && !project.narcs[definition.name]);
  if (!required.length) return;
  if (!project.originalRomBytes && !await activeRomMatchesProject(project)) throw new Error("Reconnect this project's source ROM to load map resources.");
  const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!bytes) throw new Error("The project's source ROM is unavailable.");
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  if (rom.idCode !== project.romInfo.idCode || bytes.length !== project.romInfo.size) throw new Error("Map resources do not match this project.");
  for (const definition of required) {
    if (project.narcs[definition.name]) continue;
    const fileId = rom.fileId(definition.path);
    project.narcs[definition.name] = createNarcStore(definition.name, definition.path, fileId, new NARC(rom.files[fileId]));
    project.session.fileIds[definition.name] = fileId;
  }
}

/** A navigable read-only view using the overworld editor's terrain and entity renderer. */
export function installBw2MapPreview(project: ProjectState, root: HTMLElement, options: Options): Bw2MapPreview {
  let stopped = false, token = 0;
  let scene: OverworldScene | undefined, terrain: OverworldMapRender | undefined;
  let focus: Bw2ScriptFocus | undefined, sourceLine = "", overlayId: number | undefined;
  let constants: ReadonlyMap<string, number> | undefined;
  let selected = new Set<string>(), commandTarget: OverworldEntitySelection | undefined;
  const choices = options.choices, landingMode = Boolean(options.landing);
  let landing = options.landing?.coordinates, landingMessage = options.landing?.message ?? "";
  const noop: Bw2MapPreview = { setFocus: () => {}, setLanding: () => {}, destroy: () => { stopped = true; } };
  if (!choices.length) {
    root.innerHTML = `<h3>Map preview</h3><p class="bw2-map-message">${escapeHtml(options.emptyMessage)}</p>`;
    return noop;
  }
  root.innerHTML = `<div class="bw2-map-heading"><h3>${landingMode ? "Destination preview" : "Map preview"}</h3>${landingMode ? `<p>${escapeHtml(choices[0].label)}</p>` : `<select id="bw2-map-choice" aria-label="Map assigned to script">${choices.map((choice) => `<option value="${choice.headerRowId}">${escapeHtml(choice.label)}</option>`).join("")}</select>`}</div>
    <div class="bw2-map-tools"><button type="button" data-map-action="out" aria-label="Zoom map out">−</button><button type="button" data-map-action="fit">Fit</button><button type="button" data-map-action="in" aria-label="Zoom map in">+</button>${landingMode ? '<button type="button" data-map-action="landing">Center landing</button>' : ""}<span>Drag to pan · scroll to zoom</span></div>
    <p id="bw2-map-focus" class="bw2-map-focus" aria-live="polite">${landingMode ? escapeHtml(landingMessage) : "Place the cursor inside an entry, helper or movement to highlight its assigned entities."}</p>
    <div class="bw2-map-stage"><canvas class="bw2-map-canvas" aria-label="${landingMode ? "Destination map with Fly landing marker" : "2D map with overworld entities"}"></canvas><div class="overworld-entities bw2-map-entities"></div><p class="bw2-map-message bw2-map-loading">Loading map…</p></div>
    <p class="bw2-map-legend">Event placements: NPCs · signs · triggers · warps. ${landingMode ? "Cyan crosshair: Fly landing tile. Preview uses spring terrain; height and collision are not validated." : "Solid red outlines mark assigned entities; dashed red outlines mark other command actors."}</p>`;
  const npcChoice = options.onNpc && choices.length ? document.createElement("select") : undefined;
  if (npcChoice) {
    npcChoice.setAttribute("aria-label", "Select NPC on map");
    npcChoice.hidden = true;
    root.querySelector(".bw2-map-heading")?.append(npcChoice);
    root.classList.add("bw2-map-pick");
    npcChoice.onchange = () => {
      if (scene && npcChoice.value) options.onNpc?.(scene, Number(npcChoice.value));
    };
  }
  const choiceSelect = root.querySelector<HTMLSelectElement>("#bw2-map-choice")!;
  const stage = root.querySelector<HTMLElement>(".bw2-map-stage")!;
  const canvas = root.querySelector<HTMLCanvasElement>(".bw2-map-canvas")!;
  const entities = root.querySelector<HTMLElement>(".bw2-map-entities")!;
  const status = root.querySelector<HTMLElement>(".bw2-map-loading")!;
  const focusText = root.querySelector<HTMLElement>("#bw2-map-focus")!;
  let tileSize = 8, panX = 0, panY = 0, framed = false;
  let pointer: { id: number; x: number; y: number; panX: number; panY: number; npcIndex?: string; drag?: PracticeDrag } | undefined;
  let highlightedKey = "";
  const bounds = () => terrain ? mapRenderTileBounds(terrain) : scene ? mapGridBounds(scene) : { x: 0, y: 0, width: 1, height: 1 };
  const worldToScreen = (x: number, y: number) => ({ x: panX + x * tileSize, y: panY + y * tileSize, tileSize });
  function renderEntities(): void {
    if (!scene) return;
    entities.innerHTML = [
      ...scene.furniture.filter((item) => !item.isRail).map((item) => renderGridEntity(item, worldToScreen, selected.has(entityKey(item)))),
      ...scene.warps.filter((item) => !item.isRail).map((item) => renderGridEntity(item, worldToScreen, false)),
      ...scene.triggers.filter((item) => !item.isRail).map((item) => renderGridEntity(item, worldToScreen, selected.has(entityKey(item)))),
      ...scene.npcs.map((npc) => renderNpc(project, npc, worldToScreen, selected.has(entityKey(npc)))),
    ].join("") + (options.practice?.markers(worldToScreen) ?? "");
    if (commandTarget) entities.querySelector<HTMLElement>(`[data-kind="${commandTarget.kind}"][data-index="${commandTarget.index}"]`)?.classList.add("bw2-command-actor");
    adjustSpriteDirections(entities);
    if (landingMode) renderLanding();
  }
  function landingPoint() {
    if (!scene || !landing) return undefined;
    const originX = terrain ? terrain.worldOrigin.x / terrain.unitsPerTile : scene.translateX;
    const originZ = terrain ? terrain.worldOrigin.z / terrain.unitsPerTile : scene.translateY;
    return { x: landing.x - originX, y: landing.z - originZ };
  }
  function renderLanding(): void {
    entities.querySelector(".bw2-map-landing")?.remove();
    const point = landingPoint(), centerButton = root.querySelector<HTMLButtonElement>('[data-map-action="landing"]');
    if (centerButton) centerButton.disabled = !point;
    focusText.textContent = landingMessage;
    if (!point || !landing) return;
    const area = bounds();
    const outside = point.x < area.x || point.y < area.y || point.x >= area.x + area.width || point.y >= area.y + area.height;
    if (outside) focusText.textContent += " Outside the displayed map bounds; check X/Z.";
    const screen = worldToScreen(point.x + 0.5, point.y + 0.5);
    const size = Math.max(14, tileSize);
    entities.insertAdjacentHTML("beforeend", `<div class="bw2-map-landing" role="img" aria-label="Fly landing at X ${landing.x}, Y ${landing.y}, Z ${landing.z}" title="Fly landing (${landing.x}, ${landing.y}, ${landing.z})" style="left:${screen.x}px;top:${screen.y}px;width:${size}px;height:${size}px"></div>`);
  }
  function centerLanding(): void {
    const point = landingPoint();
    if (!point) return;
    const rect = stage.getBoundingClientRect();
    tileSize = Math.max(8, tileSize);
    panX = rect.width / 2 - (point.x + 0.5) * tileSize;
    panY = rect.height / 2 - (point.y + 0.5) * tileSize;
    framed = true; draw();
  }
  function draw(): void {
    if (stopped || !scene) return;
    const rect = stage.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * ratio)); canvas.height = Math.max(1, Math.round(rect.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.imageSmoothingEnabled = false;
    context.fillStyle = "#181a23"; context.fillRect(0, 0, rect.width, rect.height);
    if (terrain) drawTrueMap(context, terrain, bounds(), tileSize, panX, panY);
    else scene.maps.forEach((map) => drawMap(context, map, tileSize, panX, panY));
    renderEntities();
  }
  function fit(): void {
    const rect = stage.getBoundingClientRect(), area = bounds();
    if (rect.width <= 1 || rect.height <= 1) return;
    tileSize = Math.max(0.25, Math.min((rect.width - 32) / area.width, (rect.height - 32) / area.height));
    panX = (rect.width - area.width * tileSize) / 2 - area.x * tileSize;
    panY = (rect.height - area.height * tileSize) / 2 - area.y * tileSize;
    if (options.practice) {
      // About 14 tiles across in a small preview; a large one shows more of the map at 2× instead of bigger tiles.
      tileSize = Math.max(10, Math.min(rect.width / 14, rect.height / 10, 32));
      panX = rect.width / 2 - (options.practice.center.x + 0.5) * tileSize;
      panY = rect.height / 2 - (options.practice.center.y + 0.5) * tileSize;
    }
    framed = true; draw();
  }
  function updateFocus(): void {
    if (!scene) return;
    if (landingMode) { renderLanding(); return; }
    selected = new Set(bw2ScriptAssignedEntities(scene, focus?.entries ?? []).map(entityKey));
    const pending = options.pendingNpc;
    if (pending && pending.events === scene.overworldId) {
      const key = "npc:" + pending.index;
      selected.delete(key);
      if (focus?.entries.includes(pending.entry)) selected.add(key);
    }
    if (npcChoice) {
      const npc = scene.npcs.filter(n => selected.has("npc:" + n.index));
      npcChoice.value = npc.length === 1 ? String(npc[0].index) : "";
    }
    commandTarget = bw2ScriptNpcCommandTarget(project, sourceLine, scene, overlayId, constants);
    const entries = focus?.entries.join(", ");
    focusText.textContent = !focus ? "Place the cursor inside an entry, helper or movement to highlight its assigned entities." : `${focus.kind === "helper" ? "Helper" : focus.kind === "movement" ? "Movement" : "Script"} ${focus.name}${entries ? ` · ${focus.entries.length === 1 ? "entry" : "caller entries"} ${entries}` : " · no public caller"} · ${selected.size ? `${selected.size} assigned ${selected.size === 1 ? "entity" : "entities"}` : "no entity assignment (map event or unassigned entry)"}${commandTarget ? ` · command actor ${scene.npcs.find((npc) => npc.index === commandTarget!.index)?.overworldId}` : ""}`;
    const key = `${[...selected].sort().join("|")}:${commandTarget ? entityKey(commandTarget) : ""}`;
    if (key === highlightedKey) return;
    highlightedKey = key;
    renderEntities();
    // Keep assigned objects in view without changing the source or their positions.
    const active = [...entities.querySelectorAll<HTMLElement>(".selected, .bw2-command-actor")];
    if (active.length) {
      const rect = stage.getBoundingClientRect();
      const xs = active.map((item) => parseFloat(item.style.left)), ys = active.map((item) => parseFloat(item.style.top));
      const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
      if (x < 20 || y < 20 || x > rect.width - 20 || y > rect.height - 20) { panX += rect.width / 2 - x; panY += rect.height / 2 - y; draw(); }
    }
  }
  async function open(choice: Bw2ScriptMapChoice): Promise<void> {
    if (npcChoice) npcChoice.hidden = true;
    const request = ++token; scene = undefined; terrain = undefined; framed = false; highlightedKey = "";
    entities.innerHTML = ""; canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    status.hidden = false; status.textContent = "Loading map…";
    try {
      await ensureMapResources(project);
      if (stopped || request !== token) return;
      scene = getOverworldScene(project, choice.overworldId, choice.headerRowId);
      if (npcChoice) {
        npcChoice.hidden = !scene.npcs.length;
        const raw = scene.raw;
        npcChoice.replaceChildren(new Option("Select NPC…", ""), ...scene.npcs.map(n => {
          const pending = options.pendingNpc;
          const value = pending?.events === choice.overworldId && pending.index === n.index
            ? pending.entry : Number(raw["npc_" + n.index + "_script_id"]);
          return new Option("NPC " + n.index + " · " + (value ? "Script " + value : "No script"), String(n.index));
        }));
      }
      fit(); updateFocus();
      const cache = mapCache.get(project) ?? new Map<string, Promise<OverworldMapRender>>(); mapCache.set(project, cache);
      const key = `${choice.zoneId}:${project.narcs.maps?.revision ?? 0}:${project.narcs.matrix?.revision ?? 0}:${project.narcs.headers?.revision ?? 0}:${project.narcs.map_replace?.revision ?? 0}`;
      let rendered = cache.get(key);
      if (!rendered) {
        rendered = Promise.all([import("../pokeweb/map3dModel"), import("./overworldMapRenderer")]).then(async ([model, renderer]) => renderer.renderOverworldMapTopDown(await model.loadMap3dZone(project, choice.zoneId, { season: "spring" })));
        cache.set(key, rendered);
        rendered.catch(() => cache.delete(key));
      }
      const result = await rendered;
      if (stopped || request !== token) return;
      terrain = result; status.hidden = true; fit(); updateFocus();
    } catch (error) {
      if (stopped || request !== token) return;
      status.hidden = false; status.textContent = `${scene ? "Showing the permission map. " : ""}${error instanceof Error ? error.message : String(error)}`;
      if (scene) { fit(); updateFocus(); }
    }
  }
  function zoom(factor: number, x: number, y: number): void {
    const next = Math.min(96, Math.max(0.25, tileSize * factor));
    panX = x - (x - panX) * next / tileSize; panY = y - (y - panY) * next / tileSize;
    tileSize = next; draw();
  }
  stage.addEventListener("wheel", (event) => {
    event.preventDefault(); const rect = stage.getBoundingClientRect(); zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });
  function pointerTile(event: PointerEvent) {
    const rect = stage.getBoundingClientRect();
    return { x: Math.floor((event.clientX - rect.left - panX) / tileSize), y: Math.floor((event.clientY - rect.top - panY) / tileSize) };
  }
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const tile = pointerTile(event);
    const drag = options.practice?.drag?.(tile.x, tile.y);
    const npcIndex = options.onNpc ? (event.target as HTMLElement).closest<HTMLElement>('[data-kind="npc"]')?.dataset.index : undefined;
    pointer = { npcIndex, id: event.pointerId, x: event.clientX, y: event.clientY, panX, panY, drag };
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener("pointermove", (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (pointer.drag) {
      const tile = pointerTile(event);
      pointer.drag(tile.x, tile.y, false);
    } else {
      panX = pointer.panX + event.clientX - pointer.x;
      panY = pointer.panY + event.clientY - pointer.y;
      draw();
    }
  });
  const release = (event: PointerEvent) => {
    const start = pointer;
    if (!start || start.id !== event.pointerId) return;
    pointer = undefined;
    if (event.type !== "pointerup") return;
    if (scene && start.npcIndex !== undefined && Math.hypot(event.clientX-start.x, event.clientY-start.y) < 5)
      options.onNpc?.(scene, Number(start.npcIndex));
    if (!options.practice) return;
    const tile = pointerTile(event);
    if (start.drag) start.drag(tile.x, tile.y, true);
    else if (Math.hypot(event.clientX-start.x, event.clientY-start.y) < 5) options.practice.pick(tile.x, tile.y);
  };
  stage.addEventListener("pointerup", release); stage.addEventListener("pointercancel", release);
  root.querySelectorAll<HTMLButtonElement>("[data-map-action]").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.mapAction === "fit") fit();
    else if (button.dataset.mapAction === "landing") centerLanding();
    else { const rect = stage.getBoundingClientRect(); zoom(button.dataset.mapAction === "in" ? 1.25 : 0.8, rect.width / 2, rect.height / 2); }
  }));
  choiceSelect?.addEventListener("change", () => { const choice = choices.find((choice) => choice.headerRowId === Number(choiceSelect.value)); if (choice) void open(choice); });
  const observer = new ResizeObserver(() => { if (!framed) fit(); else draw(); }); observer.observe(stage);
  if (landingMode) renderLanding();
  void open(choices[0]);
  return { redraw: renderEntities, setFocus: (next, line, overlay, bindings) => { focus = next; sourceLine = line; overlayId = overlay; constants = bindings; updateFocus(); },
    setLanding: (next, message) => {
      if (stopped) return;
      landing = next; landingMessage = message; renderLanding();
      const point = landingPoint();
      if (point) {
        const rect = stage.getBoundingClientRect(), screen = worldToScreen(point.x + 0.5, point.y + 0.5);
        if (screen.x < 16 || screen.y < 16 || screen.x > rect.width - 16 || screen.y > rect.height - 16) centerLanding();
      }
    }, destroy: () => { stopped = true; token++; observer.disconnect(); } };
}
