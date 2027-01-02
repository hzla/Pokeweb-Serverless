import { BANKS, PHASES, SHELL_STYLES, NATIVE, isPressure, shellCapacity, shellLimit, shellSlots, shellStyle, type ShellField } from "../pokeweb/shellLayers";
import { addShellLayers, editableMegaBanks, loadShellLibrary, removeShellLayer, rewriteShellScript, setShellField, shellBank, shellBreak, shellEntries, shellScript, type ShellBanks, type ShellLibrary } from "../pokeweb/shellComposer";
import "../styles/spaMotion.css";
import { orbitHandles } from "./orbitHandles";
import { DEFAULT_ORBIT, checkParticleArchiveAccess } from "../pokeweb/guidedParticles";
import { canUseAiFeatures } from "../pokeweb/aiFeatureAccess";
import { addLayer, editLayer, layerBudget, layerOrder, isBlankScript, loadBrushLibrary, removeLayer, scheduleLayers, validateLayers, writeLayerScript } from "../pokeweb/particleComposer";
import { LAYER_NAMES, styles, TIDE_TAG, writeTide, type Tide } from "../pokeweb/particleLayers";
import { readU32 } from "../nds/binary";
import { originPulseScript, upgradeOriginPulseTiming } from "../pokeweb/originPulsePreset";
import { guidedVersion } from "../pokeweb/guidedParticleRuntime";
import { prepareOrbitPreview } from "../pokeweb/guidedParticlePreview";
import { appendOrbit, insertOrbit, loadOrbitPreset, type OrbitTarget } from "../pokeweb/orbitPreset";
import type { MoveAnimationBattleEnvironment } from "../pokeweb/moveAnimationBattleEnvironment";
import { parseMoveAnimationScript } from "../pokeweb/moveAnimationModel";
import type { MoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import { loadMoveSpaArchive } from "../pokeweb/moveAnimationPreviewModel";
import { exportMoveSpaArchive, updateMoveSpaArchive, ensureMoveSpaStore, updateMoveSpaArchives, type SpaChange } from "../pokeweb/moveSpaModel";
import type {
  SpaAlphaAnim,
  SpaArchive,
  SpaBehavior,
  SpaChildResource,
  SpaColorAnim,
  SpaResource,
  SpaScaleAnim,
  SpaTexture,
  SpaTextureImportFormat,
  SpaTexAnim,
} from "../pokeweb/nitroSpa";
import { findSpaTextureReferences, parseSpaArchive, removeSpaTexture } from "../pokeweb/nitroSpa";
import type { ProjectState } from "../pokeweb/projectStore";
import { escapeHtml } from "./dom";
import { installMoveAnimationPreview, type MoveAnimationPreviewController } from "./moveAnimationPreview";

const SPA_COMMANDS = new Set([
  "LoadSPA",
  "DoSPAAnimation",
  "DoSPAScreenAnimation",
  "DoSPAAnimation2",
  "DoSPAProjectileAnimation",
  "DoSPAProjectileAnimation2",
  "DoSPAProjectileAnimation3",
  "DoSPACircleAnimation",
]);

const EMISSION_TYPES = ["Point", "Sphere Surface", "Circle Border", "Circle Border Uniform", "Sphere", "Circle", "Cylinder Surface", "Cylinder", "Hemisphere Surface", "Hemisphere"];
const DRAW_TYPES = ["Billboard", "Directional Billboard", "Polygon", "Directional Polygon", "Directional Polygon Center"];
const EMISSION_AXES = ["Z", "Y", "X", "Emitter"];
const POLYGON_ROT_AXES = ["Y", "XYZ"];
const CHILD_ROTATION_TYPES = ["None", "Inherit Angle", "Inherit Angle + Velocity"];
const TEXTURE_IMPORT_FORMATS: Array<{ value: SpaTextureImportFormat; label: string }> = [
  { value: "preserve", label: "Preserve current" },
  { value: "direct", label: "Direct color" },
  { value: "a5i3", label: "A5I3" },
  { value: "a3i5", label: "A3I5" },
];
const WRITABLE_TEXTURE_FORMATS = new Set([1, 6, 7]);
let activeOpenSections: Set<string> | undefined;

type SpaFieldHelp = {
  title: string;
  body: string;
  values?: string[];
  notes?: string[];
};

const FIELD_HELP: Record<string, SpaFieldHelp> = {
  "resource.emissionType": {
    title: "Emission Type",
    body: "Chooses the shape that new particles spawn from. This only controls the starting positions; velocity and behaviors decide where particles travel after they appear.",
    values: [
      "Point: every particle starts at the emitter center. Useful for flashes, hits, sparks, and single sprite effects.",
      "Sphere Surface: particles start on the outside of a sphere. Useful for burst shells or a ring of energy in 3D.",
      "Circle Border: particles start around the edge of a circle. Useful for rings, shockwaves, and halos.",
      "Circle Border Uniform: like Circle Border, but spacing is more even. Useful when the ring should look deliberate instead of random.",
      "Sphere: particles start anywhere inside a sphere. Useful for clouds, glows, smoke balls, and dense explosions.",
      "Circle: particles start anywhere inside a flat disk. Useful for ground splashes, impact marks, or flat area effects.",
      "Cylinder Surface: particles start on the outside wall of a cylinder. Useful for columns, tubes, or vertical walls of particles.",
      "Cylinder: particles start anywhere inside a cylinder. Useful for volume columns like water, smoke, or energy shafts.",
      "Hemisphere Surface: particles start on half of a sphere's outside. Useful for dome bursts or effects that should face one direction.",
      "Hemisphere: particles start anywhere inside half of a sphere. Useful for one-sided clouds or impact sprays.",
    ],
  },
  "resource.emissionAxis": {
    title: "Emission Axis",
    body: "Chooses which direction counts as the emitter's main axis when using circle, cylinder, hemisphere, and directional movement.",
    values: ["Z: depth axis.", "Y: vertical axis.", "X: horizontal axis.", "Emitter: use the custom Axis X/Y/Z vector below."],
  },
  "resource.emitterBasePos": {
    title: "Emitter Base Position",
    body: "Offsets the whole emitter away from the script's spawn point. Think of it as nudging the particle source before any particles are created.",
    notes: ["X moves left/right, Y moves up/down, and Z moves nearer/farther in the preview scene."],
  },
  "resource.emitterLifeFrames": {
    title: "Emitter Lifetime Frames",
    body: "How long the emitter keeps producing new particles. Existing particles can remain visible after this ends until their own lifetime runs out.",
    notes: ["The game runs these effects at about 30 frames per second, so 30 frames is roughly one second."],
  },
  "resource.emissionCount": {
    title: "Emission Amount",
    body: "How many particles are created each time the emitter fires.",
    notes: ["Large values can quickly make effects dense or expensive to preview."],
  },
  "resource.emissionIntervalFrames": {
    title: "Emission Interval",
    body: "How many frames pass between each emission. Lower numbers create particles more often.",
    values: ["0: emit immediately/continuously in this preview.", "1: emit every frame.", "30: emit about once per second."],
  },
  "resource.startDelayFrames": {
    title: "Start Delay",
    body: "How many frames the emitter waits before it starts making particles.",
  },
  "resource.radius": {
    title: "Radius",
    body: "Controls how wide circular, spherical, and cylindrical spawn shapes are.",
  },
  "resource.length": {
    title: "Length",
    body: "Controls how long cylinder-shaped emitters are along their main axis.",
  },
  "resource.axis": {
    title: "Axis",
    body: "A custom direction vector for directional emitters and movement. It is most noticeable when Emission Axis is set to Emitter.",
    notes: ["A vector of 0, 1, 0 points upward. A vector of 1, 0, 0 points sideways."],
  },
  "resource.drawType": {
    title: "Draw Type",
    body: "Chooses how each particle sprite faces the camera or its motion direction.",
    values: [
      "Billboard: always faces the camera. Most common for particles.",
      "Directional Billboard: faces the camera but also turns along movement direction.",
      "Polygon: uses a flat polygon with its own orientation.",
      "Directional Polygon: polygon aligned to particle direction.",
      "Directional Polygon Center: directional polygon centered around movement.",
    ],
  },
  "resource.textureIndex": {
    title: "Texture",
    body: "Which texture image this particle uses from the SPA texture list.",
  },
  "child.textureIndex": {
    title: "Child Texture",
    body: "Which SPA texture the child particle uses when this emitter spawns secondary particles.",
  },
  "texAnim.textures": {
    title: "Texture Animation Frame",
    body: "Which SPA texture appears at this frame of the texture animation.",
  },
  "resource.hasRotation": {
    title: "Rotate",
    body: "Allows each particle to spin over time using the Min Rotation and Max Rotation values.",
  },
  "resource.randomInitAngle": {
    title: "Random Init Angle",
    body: "Starts particles at random rotations instead of all using the same initial angle.",
  },
  "resource.followEmitter": {
    title: "Follow Emitter",
    body: "Keeps particles attached to the emitter as it moves, instead of leaving them behind in world space.",
  },
  "resource.color": {
    title: "Color",
    body: "Tint color applied to the particle texture. White keeps the texture closest to its original colors.",
  },
  "resource.baseScale": {
    title: "Base Scale",
    body: "Starting size of each particle before animation and script scale are applied.",
  },
  "resource.initAngle": {
    title: "Init Angle",
    body: "Starting rotation angle for particles when Random Init Angle is off.",
  },
  "resource.baseAlpha": {
    title: "Base Alpha",
    body: "Overall opacity of the particle. 0 is invisible and 1 is fully visible.",
  },
  "resource.particleLifeFrames": {
    title: "Particle Lifetime",
    body: "How long each individual particle stays alive after it spawns.",
  },
  "resource.aspectRatio": {
    title: "Aspect Ratio",
    body: "Stretches the particle texture wider or taller without changing its base scale.",
  },
  "resource.initVelPosAmplifier": {
    title: "Init Velocity Pos",
    body: "Adds starting speed away from the particle's spawn position. Higher values make particles burst outward more strongly.",
  },
  "resource.initVelAxisAmplifier": {
    title: "Init Velocity Axis",
    body: "Adds starting speed along the emitter axis. Useful for streams, jets, and directional sprays.",
  },
  "resource.minRotation": {
    title: "Min Rotation Speed",
    body: "Lowest spin speed a particle can randomly receive when Rotate is enabled.",
  },
  "resource.maxRotation": {
    title: "Max Rotation Speed",
    body: "Highest spin speed a particle can randomly receive when Rotate is enabled.",
  },
  "resource.variance.baseScale": {
    title: "Variance Scale",
    body: "Randomizes particle size. 0 keeps sizes consistent; higher values make some particles smaller or larger.",
  },
  "resource.variance.lifeTime": {
    title: "Variance Life",
    body: "Randomizes how long particles live. Higher values create more natural uneven fading.",
  },
  "resource.variance.initVel": {
    title: "Variance Velocity",
    body: "Randomizes particle starting speed. Higher values make the motion less uniform.",
  },
  "resource.airResistance": {
    title: "Air Resistance",
    body: "How much particle velocity is damped over time. Lower values slow particles more; higher values preserve motion.",
  },
  "resource.loopFrames": {
    title: "Loop Frames",
    body: "How long one cycle of looped particle animation lasts.",
  },
  "resource.randomizeLoopedAnim": {
    title: "Randomize Looped Anim",
    body: "Starts looped animations at different points per particle so they do not all animate in sync.",
  },
  "resource.textureTileCountS": {
    title: "Texture Tile S",
    body: "Repeats the texture horizontally across the particle polygon.",
  },
  "resource.textureTileCountT": {
    title: "Texture Tile T",
    body: "Repeats the texture vertically across the particle polygon.",
  },
  "resource.flipTextureS": {
    title: "Flip X",
    body: "Mirrors the particle texture horizontally.",
  },
  "resource.flipTextureT": {
    title: "Flip Y",
    body: "Mirrors the particle texture vertically.",
  },
  "resource.polygonX": {
    title: "Polygon X Offset",
    body: "Offsets polygon-style particles horizontally within their own sprite plane.",
  },
  "resource.polygonY": {
    title: "Polygon Y Offset",
    body: "Offsets polygon-style particles vertically within their own sprite plane.",
  },
  "resource.hideParent": {
    title: "Hide Parent",
    body: "Hides the main particle and only renders child particles. Useful for emitters that exist just to spawn smaller particles.",
  },
  "scaleAnim.start": { title: "Start Scale", body: "Particle size at the beginning of the scale animation." },
  "scaleAnim.mid": { title: "Mid Scale", body: "Particle size around the middle of the scale animation." },
  "scaleAnim.end": { title: "End Scale", body: "Particle size at the end of the scale animation." },
  "alphaAnim.start": { title: "Start Alpha", body: "Particle opacity at the beginning of the alpha animation." },
  "alphaAnim.mid": { title: "Mid Alpha", body: "Particle opacity around the middle of the alpha animation." },
  "alphaAnim.end": { title: "End Alpha", body: "Particle opacity at the end of the alpha animation." },
  "texAnim.textureCount": { title: "Texture Count", body: "How many texture frames are used by this texture animation." },
  "texAnim.step": { title: "Texture Animation Step", body: "How quickly the texture animation advances through its frame list." },
  "behavior.magnitude": { title: "Behavior Magnitude", body: "Strength and direction for this behavior. X/Y/Z values describe the direction of the force." },
  "behavior.force": { title: "Behavior Force", body: "Overall pull or push strength for this behavior." },
  "behavior.target": { title: "Behavior Target", body: "The point that magnet or convergence behavior pulls particles toward." },
  "selector.archive": {
    title: "SPA",
    body: "The particle archive referenced by the current move animation script. A move can load one or more SPA files, and each SPA contains emitters plus textures.",
  },
  "selector.resource": {
    title: "Emitter",
    body: "The emitter resource inside the selected SPA. Each emitter describes one particle effect, such as a flash, smoke puff, leaf, flame, splash, or projectile trail.",
  },
};

export type MoveSpaEditorController = {
  stageShell: (first: number, library: ShellLibrary, full: boolean) => void;
  stagePreset: (id: number, archive: SpaArchive, script: string) => void;
  ensureReferences: (scriptText: string) => Promise<void>;
  setSpaIds: (spaIds: number[], selectedSpaId?: number) => Promise<void>;
  getArchiveOverride: (spaId: number) => SpaArchive | undefined;
  hasDirtyArchives: () => boolean;
  /** Saves every edited archive. Resolves to the number saved. */
  saveDirty: (script?: string) => Promise<number>;
  /** Drops unsaved edits and reloads the referenced archives. */
  discardEdits: () => Promise<void>;
  /** Split layout only: the emitter preview runs while the editor is on screen. */
  setActive: (active: boolean) => void;
};

type MoveSpaEditorOptions = {
  mega?: boolean;
  loadMovePreview?: (script: string, archives: ReadonlyMap<number, SpaArchive>) => Promise<MoveAnimationPreview>;
  loadBattleEnvironment?: () => Promise<MoveAnimationBattleEnvironment>;
  editScript?: (edit: (text: string) => string) => string;
  onDirty?: () => void;
  onPreviewChange?: () => void;
  /** "split" shows the fields beside an always-on emitter preview and leaves saving to the host page. */
  layout?: "tabs" | "split";
  onDirtyChange?: (dirty: boolean) => void;
};

export type MoveSpaEditorDataSource = {
  guided?: boolean;
  nextId?: () => Promise<number>;
  updateBatch?: (changes: SpaChange[]) => Promise<Uint8Array[]>;
  loadArchive: (spaId: number) => Promise<SpaArchive> | SpaArchive;
  updateArchive: (spaId: number, archive: SpaArchive, createOnly?: boolean) => Promise<Uint8Array> | Uint8Array;
  exportArchive: (spaId: number, archiveOverride?: SpaArchive) => Promise<Uint8Array> | Uint8Array;
  referencedSpaIds?: (scriptText: string) => number[];
  emptyLabel?: string;
  loadingLabel?: string;
  selectorLabel?: string;
};

type State = {
  source: MoveSpaEditorDataSource;
  host: HTMLElement;
  spaIds: number[];
  archives: Map<number, SpaArchive>;
  dirtySpaIds: Set<number>;
  pendingPreset?: number;
  shellDraft?: {library: ShellLibrary; first: number};
  shellLibrary?: ShellLibrary;
  shellFocus?: boolean;
  selectedSpaId?: number;
  selectedResourceIndex: number;
  selectedTextureIndex: number;
  textureImportFormat: SpaTextureImportFormat;
  subTab: "editor" | "preview";
  loading: boolean;
  saving: boolean;
  scriptText: string;
  explicitSpaIds?: number[];
  openSections: Set<string>;
  previewController?: MoveAnimationPreviewController;
  previewRequestId: number;
  previewTarget?: OrbitTarget | "SOLO" | "MOVE";
  movePreview?: MoveAnimationPreview;
  timingRequest: number;
  /** Whether the host is visible; split layouts start hidden until the page says otherwise. */
  active: boolean;
  options: MoveSpaEditorOptions;
  error?: string;
  status?: string;
};

type EditableTarget = "resource" | "scaleAnim" | "colorAnim" | "alphaAnim" | "texAnim" | "child" | "behavior" | "texture";

export function installMoveSpaEditor(host: HTMLElement, project: ProjectState, scriptText: string, options: MoveSpaEditorOptions = {}): MoveSpaEditorController {
  return installMoveSpaEditorWithSource(
    host,
    scriptText,
    {
      guided: Boolean(options.editScript && guidedVersion(project)),
      loadArchive: (spaId) => loadMoveSpaArchive(project, spaId),
      nextId: async ()=>(await ensureMoveSpaStore(project)).rawFiles.length,
      updateBatch: changes=>updateMoveSpaArchives(project,changes),
      updateArchive: (spaId, archive, createOnly) => updateMoveSpaArchive(project, spaId, archive, createOnly),
      exportArchive: (spaId, archive) => exportMoveSpaArchive(project, spaId, archive),
      referencedSpaIds,
      emptyLabel: "No SPA commands are referenced by the current script.",
      loadingLabel: "Loading referenced SPA archives...",
      selectorLabel: "referenced SPA archive",
    },
    options,
  );
}

export function installMoveSpaEditorWithSource(
  host: HTMLElement,
  scriptText: string,
  source: MoveSpaEditorDataSource,
  options: MoveSpaEditorOptions = {},
): MoveSpaEditorController {
  const experimental = canUseAiFeatures();
  if (!experimental) {
    source = { ...source, guided: false };
    options = { ...options, loadMovePreview: undefined, loadBattleEnvironment: undefined };
  }
  const state: State = {
    source,
    host,
    spaIds: [],
    archives: new Map(),
    dirtySpaIds: new Set(),
    selectedResourceIndex: 0,
    selectedTextureIndex: 0,
    textureImportFormat: "preserve",
    subTab: "editor",
    loading: false,
    saving: false,
    scriptText,
    openSections: new Set(options.layout === "split" ? (experimental ? ["behaviors", "orbit"] : ["emitter"]) : ["emitter", "particle", "textures", "orbit"]),
    active: options.layout !== "split",
    previewRequestId: 0,
    timingRequest: 0,
    options,
  };

  host.addEventListener("click", (event) => {
    const help = (event.target as HTMLElement).closest<HTMLElement>("[data-spa-help]");
    if (help) {
      event.preventDefault();
      showFieldHelp(host, help.dataset.spaHelp ?? "", help.textContent?.trim() ?? "SPA Field");
      return;
    }
    const selectButton = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-spa-select='texture']");
    if (selectButton) {
      state.selectedTextureIndex = Number(selectButton.value);
      render(state);
      return;
    }
    const subTabButton = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-spa-sub-tab]");
    if (subTabButton) {
      const subTab = subTabButton.dataset.spaSubTab;
      if (subTab === "editor" || subTab === "preview") {
        state.subTab = subTab;
        render(state);
      }
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-spa-action]");
    if (!button) return;
    void handleAction(state, button.dataset.spaAction ?? "", options);
  });
  host.addEventListener("change", (event) => handleFieldEvent(state, event));
  host.addEventListener("input", (event) => handleFieldEvent(state, event));
  host.addEventListener(
    "toggle",
    (event) => {
      const detail = event.target instanceof HTMLDetailsElement ? event.target : undefined;
      const section = detail?.dataset.spaSection;
      if (!section) return;
      if (detail.open) state.openSections.add(section);
      else state.openSections.delete(section);
    },
    true,
  );
  render(state);
  void ensureReferences(state, scriptText, false);

  return {
    ensureReferences: (nextScriptText) => ensureReferences(state, nextScriptText, true),
    setSpaIds: (spaIds, selectedSpaId) => {
      state.explicitSpaIds = spaIds.slice();
      return ensureSpaIds(state, spaIds, true, selectedSpaId);
    },
    getArchiveOverride: (spaId) => state.archives.get(spaId),
    hasDirtyArchives: () => state.dirtySpaIds.size > 0 || !!state.shellDraft,
    stageShell: (first,library,full)=>{
      if (!source.guided || !options.editScript || !canUseAiFeatures()) throw new Error("Guided particles are unavailable.");
      if (state.saving || state.loading || state.dirtySpaIds.size) throw new Error("Finish editing the current particles first.");
      const banks=full ? addShellLayers(new Map(),library,first,SHELL_STYLES.map((_,i)=>i)) : new Map<number,SpaArchive>();
      state.scriptText=options.editScript(()=>shellScript(banks,library,full));
      state.shellDraft={library,first};
      const initial = defaultShellLayer(banks);
      installShellBanks(state,banks,initial?.id,initial?.resource.shell?.slot);
    },
    stagePreset: (id, archive, script) => {
      if (!state.source.guided || !canUseAiFeatures()) throw new Error("Guided particles are unavailable.");
      if (state.saving || state.loading || state.dirtySpaIds.size) throw new Error("Finish editing the current particles first.");
      state.archives.set(id, cloneArchive(archive));
      state.pendingPreset = id;
      state.scriptText = script;
      state.spaIds = [id];
      state.selectedSpaId = id;
      const selected = archive.resources.find(r => r.tide?.layer === 3) ?? archive.resources[0];
      state.selectedResourceIndex = selected?.index ?? 0;
      state.selectedTextureIndex = selected?.textureIndex ?? 0;
      state.previewTarget = "MOVE";
      state.error = undefined;
      state.openSections.add("orbit");
      markDirty(state);
      render(state);
    },
    saveDirty: (script) => saveDirtyArchives(state, script),
    setActive: (active) => {
      if (state.active === active) return;
      state.active = active;
      if (!emitterPreviewVisible(state)) {
        destroyEmitterPreview(state);
      } else if (!state.previewController) void mountEmitterPreview(state);
    },
    discardEdits: async () => {
      if (state.shellDraft || (state.options.mega && state.dirtySpaIds.size)) {
        state.shellDraft=undefined;
        state.archives.clear();
        state.spaIds=[];
        state.selectedSpaId=undefined;
        state.dirtySpaIds.clear();
        state.error=undefined;
        state.status=undefined;
        options.onDirtyChange?.(false);
        render(state);
        return;
      }
      if (!state.dirtySpaIds.size) return;
      if (state.pendingPreset !== undefined) {
        state.archives.delete(state.pendingPreset);
        state.spaIds = state.spaIds.filter(id => id !== state.pendingPreset);
        if (state.selectedSpaId === state.pendingPreset) state.selectedSpaId = undefined;
        state.pendingPreset = undefined;
      }
      const selected = state.selectedSpaId;
      state.dirtySpaIds.clear();
      for (const spaId of [...state.archives.keys()]) state.archives.set(spaId, cloneArchive(await state.source.loadArchive(spaId)));
      state.selectedSpaId = selected;
      state.selectedResourceIndex = 0;
      state.selectedTextureIndex = currentResource(state)?.textureIndex ?? 0;
      state.previewTarget = undefined;
      state.error = undefined;
      state.status = undefined;
      options.onDirtyChange?.(false);
      options.onPreviewChange?.();
      render(state);
    },
  };
}

async function saveDirtyArchives(state: State, script = state.scriptText): Promise<number> {
  const ids = [...state.dirtySpaIds];
  if (state.shellDraft && !ids.length) throw new Error("Add a layer before applying the shell animation.");
  if (state.shellDraft && ids.some(id=>!referencedSpaIds(script).includes(id)))
    throw new Error("Restore the shell bank references or revert the animation.");
  if (!ids.length) return 0;
  if (state.pendingPreset !== undefined && !referencedSpaIds(script).includes(state.pendingPreset)) {
    throw new Error("Restore the preset's SPA reference or use Revert.");
  }
  state.saving = true;
  state.error = undefined;
  try {
    const changes: SpaChange[]=[];
    for (const spaId of ids) {
      const archive = state.archives.get(spaId);
      if (!archive) continue;
      if (spaId === state.pendingPreset && !archive.resources.length) throw new Error("Add a layer before applying the animation.");
      validateLayers(archive);
      changes.push({id:spaId,archive,createOnly:spaId===state.pendingPreset ||
        (state.shellDraft!==undefined && spaId>=state.shellDraft.first)});
    }
    if (state.source.updateBatch && changes.some(c=>c.archive.resources.some(r=>r.shell))) {
      await state.source.updateBatch(changes);
    } else {
      for (const c of changes) await state.source.updateArchive(c.id,c.archive,c.createOnly);
    }
    state.dirtySpaIds.clear();
    state.pendingPreset=undefined;
    state.shellLibrary=state.shellDraft?.library ?? state.shellLibrary;
    state.shellDraft=undefined;
    state.status = ids.length === 1 ? `Saved SPA ${ids[0]}` : `Saved ${ids.length} SPA files`;
    state.options.onDirty?.();
    return ids.length;
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    state.saving = false;
    state.options.onDirtyChange?.(state.dirtySpaIds.size > 0 || !!state.shellDraft);
    render(state);
  }
}

async function ensureReferences(state: State, scriptText: string, preserveExisting: boolean): Promise<void> {
  const changed = state.scriptText !== scriptText;
  state.scriptText = scriptText;
  state.explicitSpaIds = undefined;
  const spaIds = (state.source.referencedSpaIds ?? referencedSpaIds)(scriptText);
  await ensureSpaIds(state, spaIds, preserveExisting);
  if (changed && state.active) render(state);
}

async function ensureSpaIds(state: State, spaIds: number[], preserveExisting: boolean, selectedSpaId?: number): Promise<void> {
  const uniqueSpaIds = [...new Set(spaIds.filter((spaId) => Number.isInteger(spaId) && spaId >= 0))].sort((a, b) => a - b);
  const missing = uniqueSpaIds.filter((spaId) => !state.archives.has(spaId));
  if (!missing.length && arrayEqual(uniqueSpaIds, state.spaIds)) {
    if (selectedSpaId !== undefined && state.archives.has(selectedSpaId)) {
      state.selectedSpaId = selectedSpaId;
      render(state);
    }
    return;
  }
  state.loading = true;
  state.error = undefined;
  state.spaIds = uniqueSpaIds;
  if (!preserveExisting) {
    state.archives.clear();
    state.dirtySpaIds.clear();
  }
  render(state);
  try {
    for (const spaId of missing) {
      state.archives.set(spaId, cloneArchive(await state.source.loadArchive(spaId)));
    }
    for (const spaId of [...state.archives.keys()]) {
      if (!uniqueSpaIds.includes(spaId) && !state.dirtySpaIds.has(spaId)) state.archives.delete(spaId);
    }
    const mega = state.options.mega && state.source.guided;
    if (mega) state.archives = editableMegaBanks(state.archives);
    const initial = mega && state.selectedSpaId === undefined && selectedSpaId === undefined
      ? defaultShellLayer(state.archives) : undefined;
    state.selectedSpaId =
      selectedSpaId !== undefined && state.archives.has(selectedSpaId)
        ? selectedSpaId
        : state.selectedSpaId !== undefined && state.archives.has(state.selectedSpaId)
          ? state.selectedSpaId
          : initial?.id ?? uniqueSpaIds[0];
    state.selectedResourceIndex = initial?.resource.index ?? 0;
    state.selectedTextureIndex = initial?.resource.textureIndex ?? 0;
    if (currentResource(state)?.shell && state.source.guided && !state.shellLibrary && !state.shellDraft)
      state.shellLibrary=await loadShellLibrary();
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
  } finally {
    state.loading = false;
    render(state);
  }
}

function defaultShellLayer(banks: ShellBanks) {
  for (const [id, bank] of shellEntries(banks)) {
    const resource = bank.resources.find(r => shellStyle(r).kind === 16); // Pressure shell
    if (resource) return {id, resource};
  }
}

function referencedSpaIds(scriptText: string): number[] {
  try {
    const parsed = parseMoveAnimationScript(scriptText);
    const ids = new Set<number>();
    for (const commands of parsed.scripts.values()) {
      for (const command of commands) {
        if (SPA_COMMANDS.has(command.name) && command.params.length > 0) ids.add(command.params[0] ?? 0);
      }
    }
    return [...ids].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

async function handleAction(state: State, action: string, options: MoveSpaEditorOptions): Promise<void> {
  const archive = currentArchive(state);
  const resource = currentResource(state);
  if (action.startsWith("shell-") && state.source.guided && options.editScript && canUseAiFeatures() && !state.saving)
    return shellAction(state,action,options.editScript);
  if (action === "reload") {
    if (state.pendingPreset !== undefined || state.shellDraft) {
      state.error = "Use Revert to discard the preset and its script.";
      render(state);
      return;
    }
    for (const id of state.dirtySpaIds) {
      const bank = state.archives.get(id);
      if (!bank?.resources.some(r => r.orbit || r.tide)) continue;
      if (bank.resources.some(r => r.tide)) {
        state.error = "Use Revert to undo guided layers and script changes together.";
        render(state);
        return;
      }
      const original = await state.source.loadArchive(id);
      if (bank.resources.some(r => r.orbit && !original.resources[r.index] && scriptTarget(state, r, id))) {
        state.error = "Use Revert to undo both the new Orbit and its Emit command.";
        render(state);
        return;
      }
    }
    if (state.dirtySpaIds.size > 0 && !window.confirm("Discard unsaved SPA edits and reload referenced SPA files?")) return;
    state.archives.clear();
    state.dirtySpaIds.clear();
    state.selectedSpaId = undefined;
    state.status = undefined;
    options.onDirtyChange?.(false);
    render(state);
    if (state.explicitSpaIds) await ensureSpaIds(state, state.explicitSpaIds, false, state.selectedSpaId);
    else await ensureReferences(state, state.scriptText, false);
    return;
  }
  if (action === "import") {
    state.host.querySelector<HTMLInputElement>("[data-spa-import-file]")?.click();
    return;
  }
  if (!archive || state.selectedSpaId === undefined) return;
  if (action === "save") {
    state.saving = true;
    state.error = undefined;
    state.status = "Saving SPA edits...";
    render(state);
    try {
      await state.source.updateArchive(state.selectedSpaId, archive);
      state.dirtySpaIds.delete(state.selectedSpaId);
      state.status = `Saved SPA ${state.selectedSpaId}`;
      options.onDirty?.();
      options.onPreviewChange?.();
      options.onDirtyChange?.(state.dirtySpaIds.size > 0);
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      state.status = undefined;
    } finally {
      state.saving = false;
      render(state);
    }
    return;
  }
  if (action === "export") {
    try {
      const bytes = await state.source.exportArchive(state.selectedSpaId, archive);
      downloadBytes(bytes, `spa_${state.selectedSpaId}.spa`);
      state.status = `Exported SPA ${state.selectedSpaId}`;
      render(state);
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      render(state);
    }
    return;
  }
  if (action === "export-texture") {
    try {
      await exportSelectedTexture(state, archive);
      state.status = `Exported texture ${state.selectedTextureIndex}`;
      state.error = undefined;
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    }
    render(state);
    return;
  }
  if (action === "remove-texture") {
    removeSelectedTexture(state, archive);
    return;
  }
  if (action === "upgrade-guided" && state.source.guided && canUseAiFeatures() && !state.saving) {
    const upgraded = upgradeOriginPulseTiming(archive);
    for (const r of upgraded.resources) if (r.orbit || r.tide) r.selfMaintaining = true;
    state.archives.set(state.selectedSpaId, upgraded);
    markDirty(state);
    render(state);
    return;
  }
  if (action.startsWith("layer-") && state.source.guided && options.editScript && canUseAiFeatures() && !state.saving) {
    await handleLayerAction(state,archive,state.selectedSpaId,action,options.editScript);
    return;
  }
  if (action === "add-orbit" && state.source.guided && canUseAiFeatures() && !state.saving) {
    const spaId = state.selectedSpaId;
    state.saving = true;
    try {
      const preset = await loadOrbitPreset();
      if (currentArchive(state) !== archive || state.selectedSpaId !== spaId) return;
      const orbit = appendOrbit(archive, preset);
      if (state.previewTarget === "MOVE") state.previewTarget = undefined;
      state.selectedResourceIndex = orbit.index;
      state.selectedTextureIndex = orbit.textureIndex;
      state.openSections.add("orbit");
      state.error = undefined;
      markDirty(state);
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    } finally {
      state.saving = false;
      render(state);
    }
    return;
  }
  if (!resource) return;
  if (action.startsWith("insert-orbit:") && resource.orbit && options.editScript) {
    const target = action.endsWith("ATTACKER") ? "ATTACKER" : "DEFENDER";
    const spa = state.selectedSpaId;
    try {
      state.scriptText = options.editScript(script => insertOrbit(script, spa, resource.index, target));
      state.previewTarget = state.options.loadMovePreview ? "MOVE" : target;
      state.error = undefined;
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    }
    render(state);
    return;
  }
  if (action.startsWith("seek:") && canUseAiFeatures()) {
    const fraction = Number(action.slice(5));
    const event = selectedSpawn(state);
    const last = Math.max(0, resource.particleLifeFrames - (resource.orbit ? 1 : 2));
    state.previewController?.seek((event?.frame ?? 0) + resource.startDelayFrames + Math.round(last * fraction));
    return;
  }
  if (action === "reset-orbit" && resource.orbit) {
    Object.assign(resource.orbit, DEFAULT_ORBIT);
    for (const input of state.host.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-spa-field^="orbit."]')) {
      input.value = String(getPathValue(resource, input.dataset.spaField!));
    }
    markDirty(state);
    refreshFileLabel(state);
    refreshEmitterPreview(state);
    return;
  }
  if (action === "assign-texture-resource") {
    resource.textureIndex = state.selectedTextureIndex;
    markDirty(state);
    updateDerivedFlags(state);
    state.status = `Assigned texture ${state.selectedTextureIndex} to emitter ${resource.index}.`;
    render(state);
    return;
  }
  if (action === "assign-texture-child" && resource.childResource) {
    resource.childResource.textureIndex = state.selectedTextureIndex;
    markDirty(state);
    updateDerivedFlags(state);
    state.status = `Assigned texture ${state.selectedTextureIndex} to child particles.`;
    render(state);
    return;
  }
  if (action === "append-texture-frame" && resource.texAnim) {
    if (resource.texAnim.textures.length < 8) {
      resource.texAnim.textures.push(state.selectedTextureIndex);
      resource.texAnim.textureCount = resource.texAnim.textures.length;
    } else {
      resource.texAnim.textures[resource.texAnim.textures.length - 1] = state.selectedTextureIndex;
      resource.texAnim.textureCount = 8;
    }
    markDirty(state);
    updateDerivedFlags(state);
    state.status = `Added texture ${state.selectedTextureIndex} to the texture animation.`;
    render(state);
    return;
  }

  if (action === "add-scale") resource.scaleAnim = defaultScaleAnim();
  if (action === "remove-scale") resource.scaleAnim = undefined;
  if (action === "add-color") resource.colorAnim = defaultColorAnim(resource.color);
  if (action === "remove-color") resource.colorAnim = undefined;
  if (action === "add-alpha") resource.alphaAnim = defaultAlphaAnim(resource.baseAlpha);
  if (action === "remove-alpha") resource.alphaAnim = undefined;
  if (action === "add-tex") resource.texAnim = defaultTexAnim(resource.textureIndex);
  if (action === "remove-tex") resource.texAnim = undefined;
  if (action === "add-child") resource.childResource = defaultChildResource(resource.textureIndex);
  if (action === "remove-child") resource.childResource = undefined;
  if (action.startsWith("add-behavior:")) {
    const type = action.slice("add-behavior:".length);
    if (resource.behaviors.some(behavior => behavior.type === type)) return;
    resource.behaviors.push(defaultBehavior(type));
  }
  if (action.startsWith("remove-behavior:")) resource.behaviors.splice(Number(action.slice("remove-behavior:".length)), 1);

  markDirty(state);
  render(state);
}

function handleFieldEvent(state: State, event: Event): void {
  const input = event.target as HTMLInputElement | HTMLSelectElement;
  if (input instanceof HTMLInputElement && input.dataset.orbitHandles !== undefined) {
    if (event.type === "change" && input.checked) void handleAction(state, "seek:0.5", state.options);
    return;
  }
  if (input instanceof HTMLInputElement && input.dataset.spaImportFile !== undefined) {
    const file = input.files?.[0];
    if (file) void importSelectedArchive(state, file);
    input.value = "";
    return;
  }
  if (input instanceof HTMLInputElement && input.dataset.spaTextureImport !== undefined) {
    const file = input.files?.[0];
    if (file) void replaceSelectedTexture(state, file);
    input.value = "";
    return;
  }
  if (input instanceof HTMLInputElement && input.dataset.spaTextureAdd !== undefined) {
    const file = input.files?.[0];
    if (file) void addTextureFromFile(state, file);
    input.value = "";
    return;
  }
  if (input instanceof HTMLSelectElement && input.dataset.spaTextureImportFormat !== undefined) {
    state.textureImportFormat = normalizeTextureImportFormat(input.value);
    render(state);
    return;
  }
  if (input instanceof HTMLSelectElement && input.hasAttribute("data-shell-selected") && event.type==="change") {
    const [id,index]=input.value.split(":").map(Number);
    selectShell(state,id,index);
    return;
  }
  if (!input.dataset.spaField && !input.dataset.spaSelect) return;

  if (input.dataset.spaSelect === "preview") {
    if (event.type === "change") {
      state.previewTarget = input.value as State["previewTarget"];
      render(state);
    }
    return;
  }
  if (input.dataset.spaSelect === "archive") {
    state.previewTarget = undefined;
    state.selectedSpaId = Number(input.value);
    state.selectedResourceIndex = 0;
    state.selectedTextureIndex = 0;
    render(state);
    return;
  }
  if (input.dataset.spaSelect === "resource") {
    selectLayer(state,Number(input.value));
    return;
  }
  if (input.dataset.spaSelect === "texture") {
    state.selectedTextureIndex = Number(input.value);
    render(state);
    return;
  }

  const target = input.dataset.spaTarget as EditableTarget | undefined;
  const field = input.dataset.spaField;
  if (!target || !field) return;
  const subject = targetObject(state, target, Number(input.dataset.behaviorIndex ?? 0));
  if (!subject) return;
  const motion = input.closest<HTMLElement>(".spa-motion");
  let value = readInputValue(input);
  if (motion && input instanceof HTMLInputElement && (input.type === "number" || input.type === "range")) {
    // A partial minus sign, decimal point or blank is not a new value.
    if (!input.value && event.type !== "change") return;
    const scale = Number(input.dataset.scale ?? 1);
    const step = input.step === "any" ? 0 : Number(input.step);
    const raw = input.value ? Number(input.value) : Number(getPathValue(subject, field)) / scale;
    const normalized = formatFieldNumber(Math.max(Number(input.min), Math.min(Number(input.max), step ? Math.round(raw / step) * step : raw)));
    for (const other of motion.querySelectorAll<HTMLInputElement>("input")) {
      if (other !== input || event.type === "change") other.value = String(normalized);
    }
    value = normalized * scale;
  }
  const shell=currentResource(state);
  if (shell?.shell && target==="resource" && (field.startsWith("shell.") ||
      ["startDelayFrames","particleLifeFrames","emissionCount"].includes(field))) {
    editShellField(state,shell,field,Math.round(Number(value)),event.type==="change");
    return;
  }
  if (currentResource(state)?.tide && (field.startsWith("tide.") || field === "emissionCount")) {
    editLayerField(state, field, Number(value), event.type === "change");
    return;
  }
  setPathValue(subject, field, value);
  markDirty(state);
  updateDerivedFlags(state);
  // Selects and checkboxes can add or remove sections; typed values only need the preview refreshed,
  // so the field keeps focus while the user types.
  const structural = !motion && !input.closest(".spa-motion-brush") && (input instanceof HTMLSelectElement || input.type === "checkbox");
  if (structural) {
    if (event.type === "change") render(state);
    return;
  }
  if (!motion && event.type === "change" && input instanceof HTMLInputElement && input.type === "number") {
    const stored = getPathValue(subject, field);
    if (typeof stored === "number" && stored !== Number(input.value)) input.value = String(formatFieldNumber(stored));
  }
  refreshFileLabel(state);
  refreshEmitterPreview(state);
  if (state.movePreview && ["particleLifeFrames", "startDelayFrames", "emitterLifeFrames", "emissionIntervalFrames", "lifeFrames", "variance.lifeTime"].includes(field)) {
    void retimeMove(state);
  }
}

function getPathValue(target: unknown, path: string): unknown {
  let cursor = target as Record<string, unknown> | undefined;
  for (const part of path.split(".")) cursor = cursor?.[part] as Record<string, unknown> | undefined;
  return cursor;
}

function refreshFileLabel(state: State): void {
  const heading = state.host.querySelector<HTMLElement>(".move-spa-editor-header h4");
  if (heading) heading.textContent = `SPA Particle Editor${fileLabelFor(state)}`;
}

function fileLabelFor(state: State): string {
  return state.selectedSpaId === undefined ? "" : ` - File ${state.selectedSpaId}${state.dirtySpaIds.has(state.selectedSpaId) ? " *" : ""}`;
}

function emitterPreviewVisible(state: State): boolean {
  return state.active && (state.options.layout === "split" || state.subTab === "preview");
}

// The stage reads this archive every draw, including while paused. A field
// edit must not replace the canvas, lose playback speed, or reset the scrubber.
function refreshEmitterPreview(state: State): void {
  const resource = currentResource(state);
  if (!resource) return;
  const summary = state.host.querySelector<HTMLElement>("[data-spa-preview-summary]");
  if (summary) summary.textContent = previewSummary(resource);
  if (state.movePreview?.mega?.editRevision !== undefined) state.movePreview.mega.editRevision++;
  if (!state.movePreview) state.previewController?.setFrameCount(emitterPreviewFrameCount(resource));
}

function selectedSpawn(state: State) {
  return state.movePreview?.timeline.find(e => e.spaId === state.selectedSpaId && e.resourceId === state.selectedResourceIndex);
}

// Timing fields affect subsequent waits and camera cues. Reuse the stage and
// its event IDs so textures, playback and the scrub position survive the edit.
async function retimeMove(state: State) {
  const preview = state.movePreview;
  if (!preview || !state.options.loadMovePreview) return;
  const id = ++state.timingRequest;
  try {
    const next = await state.options.loadMovePreview(state.scriptText, state.archives);
    if (preview !== state.movePreview || id !== state.timingRequest) return;
    next.timeline.forEach((event, i) => {
      const existing = preview.timeline[i];
      if (!existing) return;
      existing.frame = event.frame;
      existing.taskDuration = event.taskDuration;
    });
    state.previewController?.setFrameCount(next.frameCount);
  } catch (error) {
    if (preview !== state.movePreview || id !== state.timingRequest) return;
    state.error = error instanceof Error ? error.message : String(error);
    render(state);
  }
}

function previewSummary(resource: SpaResource) {
  if (resource.shell) return `${resource.emissionCount} particles · ${resource.startDelayFrames}–${resource.startDelayFrames+resource.particleLifeFrames} ticks`;
  if (resource.tide) return `${resource.emissionCount} particles · ${resource.tide.start}–${resource.tide.end} ticks`;
  return resource.orbit
    ? `${resource.orbit.start} → ${resource.orbit.end} px · ${resource.orbit.turns} turns · ${resource.particleLifeFrames} frames`
    : `${resource.emissionCount} per emission · ${resource.emitterLifeFrames} emitter frames · ${resource.particleLifeFrames} particle frames`;
}

/** Display-only rounding; untouched fields keep their stored precision. */
function formatFieldNumber(value: number): number {
  return Number.isInteger(value) ? value : Number(value.toFixed(4));
}

function render(state: State): void {
  destroyEmitterPreview(state);
  syncOpenSections(state);
  activeOpenSections = state.openSections;
  const archive = currentArchive(state);
  const resource = currentResource(state);
  const fileLabel = fileLabelFor(state);
  const shell=state.source.guided && (state.shellDraft || resource?.shell);
  const canUseSelected = archive !== undefined && state.selectedSpaId !== undefined;
  const needsUpgrade = state.source.guided && archive?.resources.some(r => ((r.orbit || r.tide) && !r.selfMaintaining) ||
    (r.tide && !state.dirtySpaIds.has(state.selectedSpaId!) && r.rawHeader && readU32(r.rawHeader,84) - TIDE_TAG === r.tide.layer));
  const split = state.options.layout === "split";
  state.host.innerHTML = `
    <div class="move-spa-editor">
      <div class="move-spa-editor-header">
        <div>
          <h4>SPA Particle Editor${fileLabel}</h4>
          <span>${state.status ? escapeHtml(state.status) : state.loading ? escapeHtml(state.source.loadingLabel ?? "Loading SPA archives...") : `${state.spaIds.length} ${escapeHtml(state.source.selectorLabel ?? "SPA archive")}${state.spaIds.length === 1 ? "" : "s"}`}</span>
        </div>
        <div class="move-spa-header-actions">
          ${split ? "" : `<button class="script-btn" data-spa-action="save" type="button" ${canUseSelected && state.dirtySpaIds.has(state.selectedSpaId!) && !state.saving ? "" : "disabled"}>Save SPA Edits</button>`}
          ${needsUpgrade ? addButton("upgrade-guided", "Upgrade guided particles") : ""}
          ${state.source.guided && !shell && canUseSelected ? addButton("add-orbit", "+ Orbit") : ""}
          <button class="script-btn" data-spa-action="import" type="button" ${canUseSelected ? "" : "disabled"}>Import SPA</button>
          <button class="script-btn" data-spa-action="export" type="button" ${canUseSelected ? "" : "disabled"}>Export SPA</button>
          <button class="script-btn" data-spa-action="reload" type="button">Reload</button>
        </div>
        <input data-spa-import-file type="file" accept=".spa,application/octet-stream" hidden>
      </div>
      ${state.error ? `<div class="move-spa-error">${escapeHtml(state.error)}</div>` : ""}
      ${split ? "" : renderSubTabs(state)}
      ${shell ? shellToolbar(state) : state.source.guided && state.options.editScript && archive ? renderLayerBar(state,archive) : ""}
      ${shell?"":renderSelectors(state, archive)}
      ${archive && resource
        ? split
          ? `<div class="move-spa-split">${renderResourceEditor(state, archive, resource, state.selectedTextureIndex, state.textureImportFormat)}${renderEmitterPreviewPane(state, resource)}</div>`
          : renderActiveSubTab(state, archive, resource)
        : renderEmptyState(state)}
    </div>
  `;
  drawTextureCanvases(state);
  if (emitterPreviewVisible(state)) void mountEmitterPreview(state);
}

function renderSubTabs(state: State): string {
  return `
    <div class="move-spa-sub-tabs" role="tablist" aria-label="SPA editor views">
      <button class="move-spa-sub-tab ${state.subTab === "editor" ? "-active" : ""}" type="button" role="tab" aria-selected="${state.subTab === "editor"}" data-spa-sub-tab="editor">Editor</button>
      <button class="move-spa-sub-tab ${state.subTab === "preview" ? "-active" : ""}" type="button" role="tab" aria-selected="${state.subTab === "preview"}" data-spa-sub-tab="preview">Emitter Preview</button>
    </div>
  `;
}

function renderActiveSubTab(state: State, archive: SpaArchive, resource: SpaResource): string {
  if (state.subTab === "preview") return renderEmitterPreviewPane(state, resource);
  return renderResourceEditor(state, archive, resource, state.selectedTextureIndex, state.textureImportFormat);
}

function syncOpenSections(state: State): void {
  state.host.querySelectorAll<HTMLDetailsElement>("details[data-spa-section]").forEach((detail) => {
    const section = detail.dataset.spaSection;
    if (!section) return;
    if (detail.open) state.openSections.add(section);
    else state.openSections.delete(section);
  });
}

function renderSelectors(state: State, archive?: SpaArchive): string {
  if (!state.spaIds.length) return "";
  const controls = [
    state.spaIds.length > 1
      ? `<label>${fieldHelpButton("SPA", "selector", "archive")}
        <select data-spa-select="archive">
          ${state.spaIds.map((spaId) => `<option value="${spaId}" ${spaId === state.selectedSpaId ? "selected" : ""}>${spaId}${state.dirtySpaIds.has(spaId) ? " *" : ""}</option>`).join("")}
        </select>
      </label>`
      : "",
    (archive?.resources.length ?? 0) > 1
      ? `<label>${fieldHelpButton("Emitter", "selector", "resource")}
        <select data-spa-select="resource">
          ${(archive?.resources ?? []).map((resource) => `<option value="${resource.index}" ${resource.index === state.selectedResourceIndex ? "selected" : ""}>${resource.index}${resource.tide ? " · " + LAYER_NAMES[resource.tide.layer] : resource.orbit ? " · Orbit" : ""}</option>`).join("")}
        </select>
      </label>`
      : "",
  ].filter(Boolean);
  return controls.length ? `<div class="move-spa-selectors">${controls.join("")}</div>` : "";
}

function renderEmptyState(state: State): string {
  if (state.loading) return `<div class="move-spa-empty">Loading particle data...</div>`;
  if (state.shellDraft && !state.spaIds.length) return shellEmpty();
  if (!state.spaIds.length) return `<div class="move-spa-empty">${escapeHtml(state.source.emptyLabel ?? "No SPA archive is selected.")}</div>`;
  if (state.source.guided && state.pendingPreset !== undefined) return `<div class="spa-layer-empty">
    <h3>Add your first layer</h3>
    <div class="spa-layer-choices">${LAYER_NAMES.map((name,i) =>
      `<button type="button" data-spa-action="layer-new:${i}"><canvas class="spa-texture-canvas" data-texture-index="${styles[i][6]}"></canvas>${name}</button>`).join("")}</div>
    ${state.scriptText.includes("MoveCamera") ? "<span>Camera, sound and impact cues added</span>" : addButton("layer-cues","Add Origin Pulse camera, sound &amp; impact cues")}
    </div>`;
  return `<div class="move-spa-empty">Choose a SPA archive to edit particle resources.</div>`;
}

function scriptTarget(state: State, resource: SpaResource, spaId = state.selectedSpaId) {
  try {
    const script = parseMoveAnimationScript(state.scriptText);
    const emit = [...script.scripts.values()].flat().find(c =>
      c.name === "DoSPAAnimation" && c.params[0] === spaId && c.params[1] === resource.index);
    if (emit) return emit.params[2] === 9 ? "ATTACKER" : emit.params[2] === 11 ? "DEFENDER" : "OTHER";
  } catch { /* An unfinished script can still use the isolated preview. */ }
}

function previewTarget(state: State, resource: SpaResource) {
  if ((resource.tide || resource.shell) && state.options.loadMovePreview) return "MOVE";
  if (!state.options.loadBattleEnvironment) return "SOLO";
  return state.previewTarget ?? (scriptTarget(state, resource) === "ATTACKER" ? "ATTACKER" : "DEFENDER");
}

function renderEmitterPreviewPane(state: State, resource: SpaResource): string {
  const target = previewTarget(state, resource);
  return `
    <div class="move-spa-editor-body -preview">
      <div class="move-spa-preview-summary">
        <div>
          <strong>${resource.shell?shellStyle(resource).name:resource.tide ? LAYER_NAMES[resource.tide.layer] : resource.orbit ? "Orbit" : "Emitter " + resource.index}</strong>
          <span data-spa-preview-summary>${previewSummary(resource)}</span>
        </div>
        ${resource.orbit && target !== "SOLO" ? '<label class="spa-preview-mode"><input type="checkbox" data-orbit-handles>Edit path</label>' : ""}
        ${(resource.shell || resource.tide) && target === "MOVE" ? "<span>Full move</span>" : state.options.loadBattleEnvironment ? `<label class="spa-preview-mode">Preview <select data-spa-select="preview">
          ${state.options.loadMovePreview ? `<option value="MOVE" ${target === "MOVE" ? "selected" : ""}>Full move</option>` : ""}
          ${["DEFENDER", "ATTACKER", "SOLO"].map(t => `<option value="${t}" ${t === target ? "selected" : ""}>${title(t.toLowerCase())}</option>`).join("")}
        </select></label>` : ""}
      </div>
      <div class="move-spa-emitter-preview-host">
        <div class="move-animation-preview-loading">Building emitter preview...</div>
      </div>
      ${canUseAiFeatures() ? `<div class="move-spa-button-row spa-seek">
        ${resource.shell ? shellCues(state).map(cue=>addButton("shell-seek:"+cue.toLowerCase(),cue==="First"?"Crack I":cue==="Second"?"Crack II":cue)).join("") : resource.tide
          ? ["Start","Middle","Fire","Contact","End"].map((name,i) => addButton("layer-seek:"+i,name)).join("")
          : addButton("seek:0", "Start") + addButton("seek:0.25", "25%") + addButton("seek:0.5", "Middle") + addButton("seek:0.75", "75%") + addButton("seek:1", "End")}
      </div>` : ""}
      ${resource.shell ? '<div class="spa-layer-timeline">'+shellTimeline(state)+'</div>' : resource.tide ? '<div class="spa-layer-timeline">'+renderLayerTimeline(currentArchive(state)!,resource.index)+'</div>' : ""}
    </div>
  `;
}

async function mountEmitterPreview(state: State): Promise<void> {
  const requestId = ++state.previewRequestId;
  const archive = currentArchive(state);
  const resource = currentResource(state);
  const spaId = state.selectedSpaId;
  const host = state.host.querySelector<HTMLElement>(".move-spa-emitter-preview-host");
  if (!archive || !resource || spaId === undefined || !host) return;
  try {
    const target = previewTarget(state, resource);
    const preview = target === "MOVE" && state.options.loadMovePreview
      ? await state.options.loadMovePreview(state.scriptText, state.archives)
      : buildEmitterPreview(spaId, archive, resource);
    if (target !== "SOLO" && state.options.loadBattleEnvironment) {
      try {
        preview.battleEnvironment = await state.options.loadBattleEnvironment();
        if (target !== "MOVE") {
          const event = preview.timeline[0];
          delete event.particle;
          event.params = [spaId, resource.index, target === "ATTACKER" ? 9 : 11, 8, 0, 0, 0, 4096, 4096, 4096, 4096];
        }
      } catch {
        if (requestId !== state.previewRequestId) return;
        const select = state.host.querySelector<HTMLSelectElement>('[data-spa-select="preview"]');
        if (select && target !== "MOVE") select.value = "SOLO";
      }
    }
    if (target !== "MOVE" && state.options.loadBattleEnvironment && !preview.battleEnvironment) {
      preview.isolatedEmitter = true;
      const particle = preview.timeline[0].particle!;
      particle.origin = particle.destination = [0, 2.6 - resource.emitterBasePos[1], 0];
    }
    if (target !== "MOVE" && (resource.orbit || resource.tide) && !preview.orbitGuide) await prepareOrbitPreview(preview);
    if (requestId !== state.previewRequestId || !emitterPreviewVisible(state)) return;
    const toggle = state.host.querySelector<HTMLInputElement>("[data-orbit-handles]");
    const onParticleFrame = toggle && resource.orbit && preview.battleEnvironment
      ? orbitHandles(preview, spaId, resource.index, resource.orbit, toggle,
          handle => void handleAction(state, handle === "start" ? "seek:0" : "seek:1", state.options),
          (handle, radius, tilt) => {
            for (const [field, value] of [[handle, radius], ["tilt", tilt]] as const) {
              const slider = state.host.querySelector<HTMLInputElement>(`input[type="range"][data-spa-field="orbit.${field}"]`);
              if (!slider || Number(slider.value) === value) continue;
              slider.value = String(value);
              slider.dispatchEvent(new Event("input", { bubbles: true }));
            }
          })
      : undefined;
    if (toggle) toggle.disabled = !onParticleFrame;
    const controller = await installMoveAnimationPreview(host, preview, {
      initialPlaying: true, framesPerSecond: (preview.mega || preview.orbitGuide) ? 60 : 30, onParticleFrame,
    });
    if (requestId !== state.previewRequestId || !emitterPreviewVisible(state)) {
      controller.destroy();
      return;
    }
    state.previewController = controller;
    if (target === "MOVE") {
      state.movePreview = preview;
      if (resource.shell && state.shellFocus) {
        state.shellFocus=false;
        shellSeek(state,"middle");
      }
      if (!selectedSpawn(state)) {
        if (toggle) toggle.disabled = true;
        const seek = state.host.querySelector<HTMLElement>(".spa-seek");
        if (seek) seek.textContent = "Emitter unused in this phase";
      }
    }
    refreshEmitterPreview(state);
  } catch (error) {
    if (requestId === state.previewRequestId) host.innerHTML = `<div class="move-spa-error">${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
  }
}

function destroyEmitterPreview(state: State): void {
  state.previewRequestId += 1;
  state.previewController?.destroy();
  state.previewController = undefined;
  state.movePreview = undefined;
}

function buildEmitterPreview(spaId: number, archive: SpaArchive, resource: SpaResource): MoveAnimationPreview {
  const frameCount = emitterPreviewFrameCount(resource);
  return {
    moveId: 0,
    frameCount,
    rootLabel: `SPA ${spaId} Emitter ${resource.index}`,
    spaIds: [spaId],
    timeline: [
      {
        id: `spa-${spaId}-emitter-${resource.index}`,
        frame: 0,
        label: `Emitter ${resource.index}`,
        command: "DoSPAAnimation",
        params: [],
        status: "supported",
        message: `Preview SPA ${spaId} emitter ${resource.index}`,
        effectKind: "spa",
        spaId,
        resourceId: resource.index,
        particle: {
          sourceTarget: 17,
          destinationTarget: 17,
          origin: [0, 18, 0],
          destination: [0, 18, 0],
        },
      },
    ],
    spaArchives: new Map([[spaId, archive]]),
    backgrounds: new Map(),
    warnings: archive.warnings.map((warning) => ({ message: `SPA ${spaId}: ${warning.message}` })),
  };
}

function emitterPreviewFrameCount(resource: SpaResource): number {
  const particleLife = Math.max(resource.particleLifeFrames, resource.childResource?.lifeFrames ?? 0);
  const span = (resource.emitterLifeFrames - 1) + particleLife;
  return resource.startDelayFrames + span + Math.max(4, Math.min(12, Math.round(span * 0.1)));
}

function renderResourceEditor(state: State, archive: SpaArchive, resource: SpaResource, selectedTextureIndex: number, textureImportFormat: SpaTextureImportFormat): string {
  if (resource.shell && shellStyle(resource).kind!==NATIVE) return `<div class="move-spa-editor-body">
    ${shellFields(archive,resource)}
    ${renderTextures(archive,resource,selectedTextureIndex,textureImportFormat)}
  </div>`;
  if (resource.tide) return `<div class="move-spa-editor-body">
    ${renderLayerFields(archive,resource)}
    ${renderTextures(archive,resource,selectedTextureIndex,textureImportFormat)}
  </div>`;
  if (resource.orbit) return `<div class="move-spa-editor-body">
    ${renderOrbit(state, archive, resource)}
    ${renderTextures(archive, resource, selectedTextureIndex, textureImportFormat)}
  </div>`;
  return `
    <div class="move-spa-editor-body">
      ${resource.shell?shellFields(archive,resource):""}
      ${renderBehaviors(resource)}
      ${detailSection("emitter", "Emitter Settings", `
        <div class="move-spa-groups">
          ${fieldGroup("Spawn Shape", `
            <div class="move-spa-grid">
              ${selectField("Emission Type", "resource", "emissionType", resource.emissionType, EMISSION_TYPES)}
              ${selectField("Emission Axis", "resource", "emissionAxis", resource.emissionAxis, EMISSION_AXES)}
              ${numberField("Radius", "resource", "radius", resource.radius, 0.01)}
              ${numberField("Length", "resource", "length", resource.length, 0.01)}
            </div>
          `)}
          ${fieldGroup("Emitter Position", `
            <div class="move-spa-vector">
              ${numberField("X", "resource", "emitterBasePos.0", resource.emitterBasePos[0], 0.01)}
              ${numberField("Y", "resource", "emitterBasePos.1", resource.emitterBasePos[1], 0.01)}
              ${numberField("Z", "resource", "emitterBasePos.2", resource.emitterBasePos[2], 0.01)}
            </div>
          `)}
          ${fieldGroup("Emitter Direction Axis", `
            <div class="move-spa-vector">
              ${numberField("X", "resource", "axis.0", resource.axis[0], 0.01)}
              ${numberField("Y", "resource", "axis.1", resource.axis[1], 0.01)}
              ${numberField("Z", "resource", "axis.2", resource.axis[2], 0.01)}
            </div>
          `)}
          ${fieldGroup("Timing And Count", `
            <div class="move-spa-grid">
              ${numberField("Lifetime Frames", "resource", "emitterLifeFrames", resource.emitterLifeFrames, 1)}
              ${numberField("Start Delay", "resource", "startDelayFrames", resource.startDelayFrames, 1)}
              ${numberField("Emission Amount", "resource", "emissionCount", resource.emissionCount, 1)}
              ${numberField("Emission Interval", "resource", "emissionIntervalFrames", resource.emissionIntervalFrames, 1)}
            </div>
          `)}
        </div>
      `)}
      ${detailSection("particle", "Particle Settings", `
        <div class="move-spa-groups">
          ${fieldGroup("Visual", `
            <div class="move-spa-grid">
              ${selectField("Draw Type", "resource", "drawType", resource.drawType, DRAW_TYPES)}
              ${textureIndexField("Texture", "resource", "textureIndex", resource.textureIndex, archive)}
              ${colorField("Color", "resource", "color", resource.color)}
              ${numberField("Base Alpha", "resource", "baseAlpha", resource.baseAlpha, 0.01, 0, 1)}
              ${numberField("Base Scale", "resource", "baseScale", resource.baseScale, 0.01)}
              ${numberField("Aspect Ratio", "resource", "aspectRatio", resource.aspectRatio, 0.01)}
              ${checkboxField("Hide Parent", "resource", "hideParent", resource.hideParent)}
            </div>
          `)}
          ${fieldGroup("Motion", `
            <div class="move-spa-grid">
              ${numberField("Particle Lifetime", "resource", "particleLifeFrames", resource.particleLifeFrames, 1)}
              ${numberField("Init Velocity Pos", "resource", "initVelPosAmplifier", resource.initVelPosAmplifier, 0.01)}
              ${numberField("Init Velocity Axis", "resource", "initVelAxisAmplifier", resource.initVelAxisAmplifier, 0.01)}
              ${numberField("Air Resistance", "resource", "airResistance", resource.airResistance, 0.01)}
              ${checkboxField("Follow Emitter", "resource", "followEmitter", resource.followEmitter)}
            </div>
          `)}
          ${fieldGroup("Rotation", `
            <div class="move-spa-grid">
              ${checkboxField("Rotate", "resource", "hasRotation", resource.hasRotation)}
              ${checkboxField("Random Init Angle", "resource", "randomInitAngle", resource.randomInitAngle)}
              ${numberField("Init Angle", "resource", "initAngle", resource.initAngle, 0.01)}
              ${numberField("Min Rotation", "resource", "minRotation", resource.minRotation, 0.01)}
              ${numberField("Max Rotation", "resource", "maxRotation", resource.maxRotation, 0.01)}
              ${selectField("Polygon Rotation Axis", "resource", "scaleAnimDir", resource.scaleAnimDir, POLYGON_ROT_AXES)}
            </div>
          `)}
          ${fieldGroup("Randomness And Loops", `
            <div class="move-spa-grid">
              ${numberField("Variance Scale", "resource", "variance.baseScale", resource.variance.baseScale, 0.01, 0, 1)}
              ${numberField("Variance Life", "resource", "variance.lifeTime", resource.variance.lifeTime, 0.01, 0, 1)}
              ${numberField("Variance Velocity", "resource", "variance.initVel", resource.variance.initVel, 0.01, 0, 1)}
              ${numberField("Loop Frames", "resource", "loopFrames", resource.loopFrames, 1)}
              ${checkboxField("Randomize Looped Anim", "resource", "randomizeLoopedAnim", resource.randomizeLoopedAnim)}
            </div>
          `)}
          ${fieldGroup("Texture Mapping", `
            <div class="move-spa-grid">
              ${numberField("Texture Tile S", "resource", "textureTileCountS", resource.textureTileCountS, 1, 0, 3)}
              ${numberField("Texture Tile T", "resource", "textureTileCountT", resource.textureTileCountT, 1, 0, 3)}
              ${checkboxField("Flip X", "resource", "flipTextureS", resource.flipTextureS)}
              ${checkboxField("Flip Y", "resource", "flipTextureT", resource.flipTextureT)}
            </div>
          `)}
          ${fieldGroup("Polygon Offset", `
            <div class="move-spa-vector">
              ${numberField("X", "resource", "polygonX", resource.polygonX, 0.01)}
              ${numberField("Y", "resource", "polygonY", resource.polygonY, 0.01)}
            </div>
          `)}
        </div>
      `)}
      ${renderAnimations(resource, archive)}
      ${renderChildResource(resource, archive)}
      ${renderTextures(archive, resource, selectedTextureIndex, textureImportFormat)}
    </div>
  `;
}

function renderAnimations(resource: SpaResource, archive: SpaArchive): string {
  return detailSection(
    "animations",
    "Animations",
    `
      ${resource.scaleAnim ? renderScaleAnim(resource.scaleAnim) : addButton("add-scale", "Add Scale Animation")}
      ${resource.colorAnim ? renderColorAnim(resource.colorAnim) : addButton("add-color", "Add Color Animation")}
      ${resource.alphaAnim ? renderAlphaAnim(resource.alphaAnim) : addButton("add-alpha", "Add Alpha Animation")}
      ${resource.texAnim ? renderTexAnim(resource.texAnim, archive) : addButton("add-tex", "Add Texture Animation")}
    `,
  );
}

function renderScaleAnim(anim: SpaScaleAnim): string {
  return section("Scale Animation", "remove-scale", `
    <div class="move-spa-groups">
      ${fieldGroup("Scale Values", `<div class="move-spa-vector">${numberField("Start", "scaleAnim", "start", anim.start, 0.01)}${numberField("Mid", "scaleAnim", "mid", anim.mid, 0.01)}${numberField("End", "scaleAnim", "end", anim.end, 0.01)}</div>`)}
      ${fieldGroup("Timing Curve", `<div class="move-spa-grid">${numberField("Curve In", "scaleAnim", "curveIn", anim.curveIn, 0.01, 0, 1)}${numberField("Curve Out", "scaleAnim", "curveOut", anim.curveOut, 0.01, 0, 1)}${checkboxField("Loop", "scaleAnim", "loop", anim.loop)}</div>`)}
    </div>
  `);
}

function renderColorAnim(anim: SpaColorAnim): string {
  return section("Color Animation", "remove-color", `
    <div class="move-spa-groups">
      ${fieldGroup("Colors", `<div class="move-spa-grid">${colorField("Start Color", "colorAnim", "start", anim.start)}${colorField("End Color", "colorAnim", "end", anim.end)}</div>`)}
      ${fieldGroup("Timing Curve", `<div class="move-spa-grid">${numberField("Curve In", "colorAnim", "curveIn", anim.curveIn, 0.01, 0, 1)}${numberField("Curve Peak", "colorAnim", "curvePeak", anim.curvePeak, 0.01, 0, 1)}${numberField("Curve Out", "colorAnim", "curveOut", anim.curveOut, 0.01, 0, 1)}</div>`)}
      ${fieldGroup("Playback", `<div class="move-spa-grid">${checkboxField("Loop", "colorAnim", "loop", anim.loop)}${checkboxField("Interpolate", "colorAnim", "interpolate", anim.interpolate)}${checkboxField("Random Start", "colorAnim", "randomStartColor", anim.randomStartColor)}</div>`)}
    </div>
  `);
}

function renderAlphaAnim(anim: SpaAlphaAnim): string {
  return section("Alpha Animation", "remove-alpha", `
    <div class="move-spa-groups">
      ${fieldGroup("Opacity Values", `<div class="move-spa-vector">${numberField("Start", "alphaAnim", "start", anim.start, 0.01, 0, 1)}${numberField("Mid", "alphaAnim", "mid", anim.mid, 0.01, 0, 1)}${numberField("End", "alphaAnim", "end", anim.end, 0.01, 0, 1)}</div>`)}
      ${fieldGroup("Timing And Variation", `<div class="move-spa-grid">${numberField("Random Range", "alphaAnim", "randomRange", anim.randomRange, 0.01, 0, 1)}${numberField("Curve In", "alphaAnim", "curveIn", anim.curveIn, 0.01, 0, 1)}${numberField("Curve Out", "alphaAnim", "curveOut", anim.curveOut, 0.01, 0, 1)}${checkboxField("Loop", "alphaAnim", "loop", anim.loop)}</div>`)}
    </div>
  `);
}

function renderTexAnim(anim: SpaTexAnim, archive: SpaArchive): string {
  return section("Texture Animation", "remove-tex", `
    <div class="move-spa-groups">
      ${fieldGroup("Playback", `<div class="move-spa-grid">${numberField("Texture Count", "texAnim", "textureCount", anim.textureCount, 1, 1, 8)}${numberField("Step", "texAnim", "step", anim.step, 0.01, 0, 1)}${checkboxField("Randomize Start", "texAnim", "randomizeInit", anim.randomizeInit)}${checkboxField("Loop", "texAnim", "loop", anim.loop)}</div>`)}
      ${fieldGroup("Texture Frames", `<div class="move-spa-grid">${anim.textures.map((texture, index) => textureIndexField(`Frame ${index}`, "texAnim", `textures.${index}`, texture, archive)).join("")}</div>`)}
    </div>
  `);
}

function renderChildResource(resource: SpaResource, archive: SpaArchive): string {
  if (!resource.childResource) {
    return detailSection("child", "Child Resource", addButton("add-child", "Add Child Resource"));
  }
  const child = resource.childResource;
  return detailSection(
    "child",
    "Child Resource",
    `
      <button class="script-btn move-spa-remove" data-spa-action="remove-child" type="button">Remove Child Resource</button>
      <div class="move-spa-groups">
        ${fieldGroup("Parent Emission", `<div class="move-spa-grid">${numberField("Emission Amount", "child", "emissionCount", child.emissionCount, 1)}${numberField("Emission Delay", "child", "emissionDelay", child.emissionDelay, 0.01, 0, 1)}${numberField("Emission Interval", "child", "emissionIntervalFrames", child.emissionIntervalFrames, 1)}</div>`)}
        ${fieldGroup("Child Appearance", `<div class="move-spa-grid">${selectField("Draw Type", "child", "drawType", child.drawType, DRAW_TYPES)}${textureIndexField("Texture", "child", "textureIndex", child.textureIndex, archive)}${colorField("Color", "child", "color", child.color)}${checkboxField("Use Color", "child", "useChildColor", child.useChildColor)}</div>`)}
        ${fieldGroup("Child Motion", `<div class="move-spa-grid">${checkboxField("Uses Behaviors", "child", "usesBehaviors", child.usesBehaviors)}${checkboxField("Follow Emitter", "child", "followEmitter", child.followEmitter)}${numberField("Lifetime Frames", "child", "lifeFrames", child.lifeFrames, 1)}${numberField("Initial Velocity Random", "child", "randomInitVelMag", child.randomInitVelMag, 0.01)}${numberField("Velocity Ratio", "child", "velocityRatio", child.velocityRatio, 0.01, 0, 1)}${numberField("Scale Ratio", "child", "scaleRatio", child.scaleRatio, 0.01)}</div>`)}
        ${fieldGroup("Child Rotation And Polygon", `<div class="move-spa-grid">${selectField("Child Rotation", "child", "rotationType", child.rotationType, CHILD_ROTATION_TYPES)}${selectField("Polygon Rotation Axis", "child", "polygonRotAxis", child.polygonRotAxis, POLYGON_ROT_AXES)}${numberField("Polygon Reference Plane", "child", "polygonReferencePlane", child.polygonReferencePlane, 1, 0, 1)}</div>`)}
        ${fieldGroup("Texture Mapping", `<div class="move-spa-grid">${numberField("Texture Tile S", "child", "textureTileCountS", child.textureTileCountS, 1, 0, 3)}${numberField("Texture Tile T", "child", "textureTileCountT", child.textureTileCountT, 1, 0, 3)}${checkboxField("DPol Face Emitter", "child", "dpolFaceEmitter", child.dpolFaceEmitter)}${checkboxField("Flip X", "child", "flipTextureS", child.flipTextureS)}${checkboxField("Flip Y", "child", "flipTextureT", child.flipTextureT)}</div>`)}
        ${fieldGroup("Child Animations", `<div class="move-spa-grid">${checkboxField("Scale Animation", "child", "hasScaleAnim", child.hasScaleAnim)}${numberField("End Scale", "child", "endScale", child.endScale, 0.01)}${checkboxField("Fade Out", "child", "hasAlphaAnim", child.hasAlphaAnim)}</div>`)}
      </div>
    `,
  );
}

function motionField(label: string, field: string, value: number, min: number, max: number, step = 1, index?: number, scale = 1) {
  const target = index === undefined ? "resource" : "behavior";
  const attrs = `data-spa-target="${target}" data-spa-field="${field}" data-scale="${scale}" ${index === undefined ? "" : `data-behavior-index="${index}"`}`;
  const display = formatFieldNumber(value / scale);
  // The slider covers typical motion. Typed native values retain the full
  // fixed-point range even when they exceed the useful drag range.
  const precise = field === "applyIntervalFrames" ? [0, 65535, 1]
    : field === "angle" ? [-180, 180, "any"]
    : field === "y" || field.startsWith("target.") ? [-524288, 524287.9997, "any"]
    : [-8, 7.9997, "any"];
  const bounds = `min="${Math.min(min, Math.floor(display))}" max="${Math.max(max, Math.ceil(display))}" step="${step}" value="${display}"`;
  const typed = index === undefined ? bounds : `min="${precise[0]}" max="${precise[1]}" step="${precise[2]}" value="${display}"`;
  return `<div class="spa-motion"><span>${label}</span>
    <input type="range" aria-label="${label}" ${attrs} ${bounds}>
    <input type="number" aria-label="${label} value" ${attrs} ${typed}></div>`;
}

function motionChoice(label: string, field: string, value: number, options: string[], index?: number) {
  const binding = index === undefined ? 'data-spa-target="resource"' : `data-spa-target="behavior" data-behavior-index="${index}"`;
  return `<label class="spa-motion"><span>${label}</span><select ${binding} data-spa-field="${field}">
    ${options.map((name, i) => `<option value="${i}" ${value === i ? "selected" : ""}>${name}</option>`).join("")}</select></label>`;
}

function budgetText(bank: SpaArchive) {
  const {peak,emitters} = layerBudget(bank);
  return `${emitters} / 24 layers · ${peak} / 200 peak particles`;
}

// Selecting another layer of the same composition leaves the live canvas,
// frame, speed and playback state intact.
function selectLayer(state: State, index: number) {
  const bank = currentArchive(state);
  const resource = bank?.resources[index];
  if (!bank || !resource) return;
  const previous = currentResource(state);
  state.selectedResourceIndex=index;
  state.selectedTextureIndex=resource.textureIndex;
  state.previewTarget=undefined;
  const body = state.host.querySelector<HTMLElement>(".move-spa-split > .move-spa-editor-body:not(.-preview)");
  const timeline = state.host.querySelector<HTMLElement>(".spa-layer-timeline");
  const title = state.host.querySelector<HTMLElement>(".move-spa-preview-summary strong");
  if (!previous?.tide || !resource.tide || !body || !timeline || !title || !state.movePreview || !selectedSpawn(state)) {
    render(state);
    return;
  }
  syncOpenSections(state);
  activeOpenSections=state.openSections;
  body.outerHTML=renderResourceEditor(state,bank,resource,resource.textureIndex,state.textureImportFormat);
  const selector=state.host.querySelector<HTMLSelectElement>('[data-spa-select="resource"]');
  if (selector) selector.value=String(index);
  title.textContent=LAYER_NAMES[resource.tide.layer];
  timeline.innerHTML=renderLayerTimeline(bank,index);
  const warning=state.host.querySelector<HTMLElement>("[data-layer-warning]");
  if (warning) warning.textContent="";
  drawTextureCanvases(state);
  refreshEmitterPreview(state);
}

function installShellBanks(state: State, banks: ShellBanks, id?: number, slot?: number) {
  state.archives=banks;
  state.spaIds=[...banks.keys()].sort((a,b)=>a-b);
  state.selectedSpaId=id!==undefined && banks.has(id) ? id : state.spaIds[0];
  const bank=currentArchive(state);
  const chosen=bank?.resources.filter(r=>r.shell?.slot===slot).at(-1) ?? bank?.resources[0];
  state.selectedResourceIndex=chosen?.index ?? 0;
  state.selectedTextureIndex=chosen?.textureIndex ?? 0;
  state.previewTarget="MOVE";
  state.error=undefined;
  state.openSections.add("orbit");
  state.dirtySpaIds=new Set(state.spaIds);
  markDirty(state);
  render(state);
}

const shellBookmarks:Record<string,[number,number]> = {
  Assemble:[2,41], Seal:[13,18], Orbit:[15,22], Reveal:[31,21], Crest:[34,94],
};

function shellCues(state:State) {
  const kinds=shellEntries(state.archives).flatMap(([,b])=>b.resources.map(r=>shellStyle(r).kind));
  const hits=kinds.some(k=>isPressure(k) && k!==26);
  const bookmarks=Object.keys(shellBookmarks).filter(key=>kinds.includes(shellBookmarks[key][0]));
  return ["Start","Middle",...bookmarks.filter(key=>!["Reveal","Crest"].includes(key)),
    ...(hits?["First","Second","Push"]:[]),...(hits||kinds.includes(33)?["Burst"]:[]),
    ...bookmarks.filter(key=>["Reveal","Crest"].includes(key))];
}

function shellSeek(state: State, cue: string) {
  const preview=state.movePreview;
  if (!preview?.mega) return;
  const entries=shellEntries(state.archives);
  const layers=entries.flatMap(([id,b])=>b.resources.map(r=>({id,r})));
  const selected=layers.find(({id,r})=>id===state.selectedSpaId && r.index===state.selectedResourceIndex);
  const main=layers.find(({r})=>isPressure(shellStyle(r).kind) && shellStyle(r).kind!==26);
  let layer=selected;
  const bookmark=shellBookmarks[title(cue)];
  if (bookmark) layer=layers.find(({r})=>shellStyle(r).kind===bookmark[0]);
  else if (cue!=="middle" && cue!=="start") {
    layer=cue==="burst" ? layers.find(({r})=>shellStyle(r).kind===33) ?? main : main;
  }
  if (!layer) return;
  const {r,id}=layer;
  const event=preview.timeline.find(e=>e.spaId===id && e.resourceId===r.index);
  if (!event) return;
  const t=r.shell!;
  const offset=bookmark ? bookmark[1] : cue==="middle" ? Math.floor((r.particleLifeFrames+r.emitterLifeFrames-1)/2) : cue==="start" ? 1 :
    cue==="burst" && shellStyle(r).kind===33 ? 2 : t[cue as "first"|"second"|"push"|"burst"];
  const tick=event.frame+r.startDelayFrames+offset;
  state.previewController?.seek(tick+(tick>preview.mega.refresh ? preview.mega.refreshDuration : 0));
}

function selectShell(state:State,id:number,index:number) {
  const bank=state.archives.get(id);
  const r=bank?.resources[index];
  if (!bank || !r?.shell) return;
  state.selectedSpaId=id;
  state.selectedResourceIndex=index;
  state.selectedTextureIndex=r.textureIndex;
  const body=state.host.querySelector<HTMLElement>(".move-spa-split > .move-spa-editor-body:not(.-preview)");
  const toolbar=state.host.querySelector<HTMLElement>(".shell-toolbar");
  const timeline=state.host.querySelector<HTMLElement>(".spa-layer-timeline");
  const heading=state.host.querySelector<HTMLElement>(".move-spa-preview-summary strong");
  if (!body || !timeline || !toolbar || !heading || !state.movePreview) return render(state);
  syncOpenSections(state);
  activeOpenSections=state.openSections;
  body.outerHTML=renderResourceEditor(state,bank,r,r.textureIndex,state.textureImportFormat);
  toolbar.outerHTML=shellToolbar(state);
  heading.textContent=shellStyle(r).name;
  timeline.innerHTML=shellTimeline(state);
  drawTextureCanvases(state);
  refreshEmitterPreview(state);
  refreshFileLabel(state);
}

async function shellAction(state:State, action:string, edit:NonNullable<MoveSpaEditorOptions["editScript"]>) {
  const [op,a,b]=action.split(":");
  if (op==="shell-select") return selectShell(state,Number(a),Number(b));
  if (op==="shell-seek") return shellSeek(state,a);
  const picker=state.host.querySelector<HTMLSelectElement>("[data-shell-picker]");
  const picked=a ?? picker?.value;
  const before=state.archives;
  const current=currentResource(state);
  const id=state.selectedSpaId;
  try {
    state.saving=true;
    const library=state.shellDraft?.library ?? state.shellLibrary ?? await loadShellLibrary();
    const first=state.shellDraft?.first ?? await state.source.nextId?.() ?? Math.max(0,...state.spaIds)+1;
    if (state.archives!==before || state.selectedSpaId!==id) return;
    if (shellEntries(before).length!==before.size) throw new Error("Use a separate shell composition to manage layers.");
    let next=before;
    let slot=current?.shell?.slot;
    let bankId=id;
    let cues:boolean|undefined;
    if (op==="shell-add") {
      const slots=picked?.startsWith("p") ? shellSlots(Number(picked.slice(1))) : [Number(picked)];
      next=addShellLayers(before,library,first,slots);
      slot=slots[0];
      state.shellFocus=true;
      bankId=shellEntries(next).find(([,bank])=>shellBank(bank)===SHELL_STYLES[slot!].bank)?.[0];
    } else if (op==="shell-remove" && id!==undefined && current?.shell) {
      next=removeShellLayer(before,id,current.index);
    } else if (op==="shell-side" && id!==undefined && current?.shell) {
      const bank=before.get(id)!;
      next=new Map(before);
      next.set(id,{...bank,resources:bank.resources.map(r=>r===current ?
        {...r,shell:{...r.shell!,defender:!r.shell!.defender}} : r)});
    } else if (op==="shell-cues") cues=!state.scriptText.includes("PlayPokemonCry");
    else return;
    state.scriptText=edit(text=>rewriteShellScript(text,before,next,library,cues));
    state.shellDraft={library,first};
    installShellBanks(state,next,bankId,slot);
  } catch (error) {
    state.error=error instanceof Error?error.message:String(error);
    render(state);
  } finally { state.saving=false; }
}

function editShellField(state:State,r:SpaResource,field:string,value:number,commit:boolean) {
  const warning=state.host.querySelector<HTMLElement>("[data-layer-warning]");
  try {
    const ids=setShellField(state.archives,r,field.replace(/^shell\./,"") as Parameters<typeof setShellField>[2],value,next=>{
      const lib=state.shellDraft?.library ?? state.shellLibrary;
      if (!lib || !state.options.editScript || shellBreak(next)===shellBreak(state.archives) ||
          !state.scriptText.includes("PlayPokemonCry")) return;
      // Leave manual choreography alone. Generated scripts follow the release.
      if (state.scriptText.trim()!==shellScript(state.archives,lib,true).trim()) return;
      state.scriptText=state.options.editScript(()=>shellScript(next,lib,true));
    });
    for (const id of ids) state.dirtySpaIds.add(id);
    if (warning) warning.textContent="";
    markDirty(state);
    refreshFileLabel(state);
    refreshEmitterPreview(state);
    const timeline=state.host.querySelector<HTMLElement>(".spa-layer-timeline");
    if (timeline) timeline.innerHTML=shellTimeline(state);
    const budget=state.host.querySelector<HTMLElement>("[data-layer-budget]");
    if (budget) budget.textContent=shellBudget(currentArchive(state)!);
    if (["startDelayFrames","particleLifeFrames","shell.burst"].includes(field)) void retimeMove(state);
  } catch (error) {
    if (warning) warning.textContent=error instanceof Error ? error.message : String(error);
  }
  if (commit) for (const input of state.host.querySelectorAll<HTMLInputElement>(".spa-motion input[data-spa-field]")) {
    const path=input.dataset.spaField!;
    input.value=String(formatFieldNumber(Number(getPathValue(r,path))/Number(input.dataset.scale??1)));
  }
}

function shellBudget(bank: SpaArchive) {
  const {emitters,particles}=shellCapacity(bank);
  return BANKS[shellBank(bank)]+" · "+emitters+"/24 emitters · "+particles+"/200 particles";
}

function shellToolbar(state:State) {
  const r=currentResource(state);
  const bank=currentArchive(state);
  const missing=PHASES.findIndex((_,i)=>!shellEntries(state.archives).some(([,b])=>b.resources.some(r=>shellStyle(r).phase===i)));
  const groups=PHASES.map((name,i)=>`<optgroup label="${name}">
    <option value="p${i}" ${missing===i?"selected":""}>All · ${name}</option>
    ${shellSlots(i).map(s=>`<option value="${s}">${SHELL_STYLES[s].name}</option>`).join("")}</optgroup>`).join("");
  const members=shellEntries(state.archives).flatMap(([id,b])=>b.resources.map(layer=>
    `<option value="${id}:${layer.index}" ${r===layer?"selected":""}>${shellStyle(layer).name} · ${id}/${layer.index}</option>`));
  return `<div class="spa-layer-bar shell-toolbar">
    ${r?`<select data-shell-selected aria-label="Selected layer">${members.join("")}</select>`:""}
    <select aria-label="Add effect" data-shell-picker>${groups}</select>
    ${addButton("shell-add","+ Add")}
    ${r?addButton("shell-remove","Remove"):""}
    ${addButton("shell-cues",state.scriptText.includes("PlayPokemonCry")?"Remove Mega cues":"Add Mega cues")}
    ${bank?`<span data-layer-budget>${shellBudget(bank)}</span>`:""}
    <span data-layer-warning role="alert"></span></div>`;
}

function shellEmpty() {
  return `<div class="spa-layer-empty shell-empty"><h3>Start a shell animation</h3>
    <div class="shell-phases">${PHASES.map((name,i)=>`<section>
      <button type="button" data-spa-action="shell-add:p${i}">${name} <span>+ ${shellSlots(i).length}</span></button>
      ${shellSlots(i).map(s=>`<button type="button" data-spa-action="shell-add:${s}">
        <canvas data-shell-brush="${s}"></canvas>${SHELL_STYLES[s].name}</button>`).join("")}
    </section>`).join("")}</div></div>`;
}

function shellTimeline(state:State) {
  const rows=shellEntries(state.archives).flatMap(([id,b])=>b.resources.map(r=>({r,id})));
  const duration=(r:SpaResource)=>r.particleLifeFrames+r.emitterLifeFrames-1;
  const length=Math.max(1,...rows.map(({r})=>r.startDelayFrames+duration(r)));
  const active=currentResource(state);
  return `<header>${rows.length} layers <span>${length} ticks · ${(length/60).toFixed(2)} s</span></header>`+
    PHASES.map((name,i)=>{
      const members=rows.filter(({r})=>shellStyle(r).phase===i);
      if (!members.length) return "";
      return `<div class="shell-track-label">${name}</div>`+members.map(({r,id})=>
        `<button type="button" data-spa-action="shell-select:${id}:${r.index}" aria-pressed="${r===active}" title="${r.startDelayFrames}–${r.startDelayFrames+duration(r)} ticks">
          <span>${shellStyle(r).name}</span><span class="spa-layer-track"><i class="shell-phase-${i}" style="left:${100*r.startDelayFrames/length}%;width:${100*duration(r)/length}%"></i></span>
        </button>`).join("");
    }).join("");
}

function shellFields(bank:SpaArchive,r:SpaResource) {
  const t=r.shell!;
  const {kind,name}=shellStyle(r);
  const pressure=isPressure(kind);
  const slide=(label:string,k:ShellField,min=0,max=160)=>{
    const key="shell."+k;
    if (k==="opacity") return motionField(label+" · %",key,t[k],0,100,1,undefined,0.31);
    if (k==="phase" || k==="tilt") return motionField(label+" · °",key,t[k],0,359,1,undefined,256/360);
    if (["spread","size","speed","pulse","kick","growth1","growth2","growth3"].includes(k))
      return motionField(label+" · ×",key,t[k],min/64,max/64,0.015625,undefined,64);
    return motionField(label,key,t[k],min,max);
  };
  const where=`<div class="spa-layer-placement">${addButton("shell-side",t.defender?"On defender ⇄":"On attacker ⇄")}
    <span>${kind===NATIVE?"Native SPL":"Guided motion"}</span></div>`;
  if (kind===NATIVE) return where;
  const orbit=kind<=9 || kind===13 || kind===15;
  const brush=r.texAnim ? r.texAnim.textures.slice(0,4).map((v,i)=>textureIndexField(
    kind===16?["Intact","Hit I","Hit II","Push"][i]:"Brush "+(i+1),"texAnim","textures."+i,v,bank)).join("") :
    textureIndexField("Texture","resource","textureIndex",r.textureIndex,bank);
  return where+detailSection("orbit",name,`<div class="move-spa-groups spa-layer-fields">
    ${fieldGroup("Appearance",(kind!==33?slide("Spread","spread",1)+slide("Size","size",1):"")+
      slide("Opacity","opacity",0,31)+
      (orbit||kind===11?slide("Phase","phase",0,255):"")+(orbit?slide("Tilt","tilt",0,255):"")+
      `<div class="move-spa-grid spa-motion-brush">${colorField("Tint","resource","color",r.color)}${brush}</div>`)}
    ${fieldGroup("Timing · ticks",motionField("Delay","startDelayFrames",r.startDelayFrames,0,720)+
      (!pressure||kind===26?motionField("Life","particleLifeFrames",r.particleLifeFrames,1,720)+
        slide("Speed","speed",1)+slide("Skip","skip",0,180):"")+
      (shellLimit(kind)>1?motionField("Particles","emissionCount",r.emissionCount,1,shellLimit(kind)):""))}
    ${pressure?fieldGroup("Linked pressure · ticks",slide("First hit","first",1,360)+slide("Second hit","second",2,360)+
      slide("Final push","push",3,360)+slide("Burst","burst",4,480)+slide("Pulse period","period",1,120))+
      fieldGroup("Linked force",slide("Pulse","pulse")+slide("Kick","kick")+
        slide("Hit I growth","growth1")+slide("Hit II growth","growth2")+slide("Push growth","growth3")):""}
    </div>`)+detailSection("position","Emitter position",`<div class="move-spa-vector">${vecFields("Origin","resource","emitterBasePos",r.emitterBasePos)}</div>`);
}

function renderLayerBar(state: State, bank: SpaArchive) {
  const t = currentResource(state)?.tide;
  return `<div class="spa-layer-bar">
    <select aria-label="New behavior" data-layer-new>${LAYER_NAMES.map((name,i) =>
      `<option value="${i}" ${i===3?"selected":""}>${name}</option>`).join("")}</select>
    ${addButton("layer-add","+ Layer")}
    ${t ? addButton("layer-remove","Remove") : ""}
    <span data-layer-budget>${budgetText(bank)}</span>
    <span data-layer-warning role="alert"></span>
  </div>`;
}

function renderLayerTimeline(bank: SpaArchive,index: number) {
  const rows = bank.resources.filter(r=>r.tide);
  const length = Math.max(1,...rows.map(r=>r.tide!.end));
  return `<header>Layer timing <span>${length} ticks · ${(length/60).toFixed(2)} s</span></header>` + rows.map(r => {
    const t = r.tide!;
    return `<button type="button" data-spa-action="layer-select:${r.index}" aria-pressed="${index===r.index}"
      title="${t.defender?"Defender":"Attacker"} · ${t.start}–${t.end} ticks${t.clock?" · Clock":""}">
      <span>${r.index} · ${LAYER_NAMES[t.layer]}</span>
      <span class="spa-layer-track"><i class="${t.defender?"-target":"-source"}" style="left:${100*t.start/length}%;width:${100*(t.end-t.start)/length}%"></i></span>
    </button>`;
  }).join("");
}

function renderLayerFields(bank: SpaArchive, r: SpaResource) {
  const t = r.tide!;
  const slider = (label: string,k: keyof Tide,min=0,max=480,step=1) => motionField(label,"tide."+k,Number(t[k]),min,max,step);
  const choice = (label: string,k: keyof Tide,options: string[]) => motionChoice(label,"tide."+k,Number(t[k]),options);
  const path = [3,4,5,6,12,13,14].includes(t.layer);
  const keys = [
    ["Radius · px","Pulse · px"],["Grow","Expand"],["First flare","Second flare"],["Pulse","Shrink"],
    ["Link start","Trail decay"],["Thin at","Thin over"],["Period","Reach · px"],["Grow","Disperse"],
    ["Grow","Disperse"],["Phase","Period"],["Phase","Period"],["Splash","Peak"],["Period","Grow over"],
    ["Thin at","Thin over"],["Spark life","Spread · px"],[],
  ][t.layer];
  const flow = (t.layer === 0 ? choice("Placement","foreground",["Battlefield","Foreground"]) : "") +
    (t.layer === 5 ? slider("Segments","segments",1,48) : "") +
    ([0,1,2,3,7,8,11].includes(t.layer) ? slider("Spin / 3 s","turns",-5,5,0.25) : "") +
    ([4,6].includes(t.layer) ? choice("After firing","after",["Stop","Beam trails","Beam sparks"]) : "");
  const appearance = t.layer === 15 ? "" : fieldGroup("Brush",
    flow + slider(t.layer === 5 ? "Beam width" : "Brush size","size",1,160) +
    motionField("Opacity · %","baseAlpha",r.baseAlpha,0,100,1,undefined,0.01) +
    (![3,4,5,12,13].includes(t.layer) ? motionField("Particles","emissionCount",r.emissionCount,1,48) : "") +
    `<div class="move-spa-grid spa-motion-brush">
      ${textureIndexField("Texture","resource","textureIndex",r.textureIndex,bank)}
      ${colorField("Tint","resource","color",r.color)}</div>`);
  const anchor = bank.resources.find(e=>e.tide?.clock);
  const attachment = `<div class="spa-layer-placement">
    ${addButton("layer-side", t.defender ? "On defender ⇄" : "On attacker ⇄")}
    ${t.clock ? "<strong>Clock &amp; destination</strong>" : addButton("layer-clock","Set as destination")}
    ${!t.clock && anchor ? `<span>Target · ${anchor.index} ${LAYER_NAMES[anchor.tide!.layer]}</span>` : ""}
    ${t.clock ? "" : addButton("layer-earlier","Earlier") + addButton("layer-later","Later")}
  </div>`;
  const timeline = t.layer === 15 ? "" : fieldGroup("Layer timing · ticks",
    slider("Start","start",0,Math.max(480,t.end-1)) + slider("End","end",1,720) +
    slider("Fade in","rise",1,120)+slider("Fade out","fade",1,120) +
    (keys.length ? slider(keys[0],"keyA",1) + slider(keys[1],"keyB",1) : ""));
  const motion = path ? fieldGroup("Linked sites",
    slider("Sites","sites",1,48) + choice("Layout","shape",["Circle / arc","Horizontal","Vertical","Point"]) +
    slider("Radius · px","radius",0,100) + slider("Phase / 256","phase",0,255) + slider("Arc · 0 = full","sweep",0,255) +
    slider("Bend · px","arc",-48,48) + slider("Inner hit · px","inner",0,60) + slider("Outer hit · px","outer",0,60)) :
    [1,7,8].includes(t.layer) ? fieldGroup("Linked size",slider("Radius · px","radius",1,100)) : "";
  const cues = fieldGroup("Shared timing · ticks",
    slider("Fire","fire",1) + slider("Travel","travel",1,90) + slider("Stagger","stagger",0,32) + slider("Shut off","stop",2,720));
  return attachment + detailSection("orbit",LAYER_NAMES[t.layer],`
    <div class="move-spa-groups spa-layer-fields">${appearance}${motion}${timeline}${cues}</div>`) +
    detailSection("position","Emitter position",`<div class="move-spa-vector">${vecFields("Origin","resource","emitterBasePos",r.emitterBasePos)}</div>`);
}

// Validate a small copy of the descriptors. Never clone large textures on drag
// or publish a partially updated group to a paused WASM preview.
function editLayerField(state: State, field: string, value: number, commit: boolean) {
  const bank = currentArchive(state)!;
  const next = { ...bank,resources:bank.resources.map(r=>r.tide ? {...r,tide:{...r.tide}} : r) };
  const resource = next.resources[state.selectedResourceIndex];
  const warning = state.host.querySelector<HTMLElement>("[data-layer-warning]");
  try {
    if (field === "emissionCount") { resource.emissionCount=value; scheduleLayers(next); }
    else editLayer(next,resource.tide!,field.slice(5) as keyof Tide,value);
    validateLayers(next);
    for (const r of next.resources) if (r.tide) {
      writeTide(new Uint8Array(88),r.tide);
    }
    for (const r of next.resources) if (r.tide) Object.assign(bank.resources[r.index],r);
    if (warning) warning.textContent="";
    markDirty(state);
    refreshFileLabel(state);
    refreshEmitterPreview(state);
    const budget = state.host.querySelector<HTMLElement>("[data-layer-budget]");
    if (budget) budget.textContent=budgetText(bank);
    const timeline = state.host.querySelector<HTMLElement>(".spa-layer-timeline");
    if (timeline) timeline.innerHTML=renderLayerTimeline(bank,resource.index);
    if (state.movePreview) void retimeMove(state);
  } catch (error) {
    if (warning) warning.textContent = error instanceof Error ? error.message : String(error);
  }
  for (const input of state.host.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-spa-field^="tide."],[data-spa-field="emissionCount"]')) {
    if (!commit && input.dataset.spaField === field) continue;
    input.value = String(getPathValue(currentResource(state),input.dataset.spaField!));
  }
}

async function handleLayerAction(state: State, bank: SpaArchive, id: number, action: string,
    edit: NonNullable<MoveSpaEditorOptions["editScript"]>) {
  const selected = currentResource(state);
  if (action.startsWith("layer-seek:") && selected?.tide) {
    const t = selected.tide;
    const tick = [t.start+1,Math.floor((t.start+t.end)/2),t.fire+1,t.fire+t.travel,t.end-1][Number(action.split(":")[1])];
    const clock = bank.resources.find(r=>r.tide?.clock);
    const event = state.movePreview?.timeline.find(e=>e.spaId===id && e.resourceId===clock?.index);
    state.previewController?.seek((event?.frame ?? 0)+tick);
    return;
  }
  if (action.startsWith("layer-select:")) {
    selectLayer(state,Number(action.split(":")[1]));
    return;
  }
  try {
    state.saving=true;
    if (action==="layer-cues") {
      state.scriptText=edit(text => {
        if (bank.resources.length || !isBlankScript(text,id)) throw new Error("Add cues before editing the blank script.");
        return originPulseScript(id).split("\n").filter(line=>!line.startsWith("Emit ")).join("\n");
      });
      state.error=undefined;
      markDirty(state);
      return;
    }
    const adding = action === "layer-add" || action.startsWith("layer-new:");
    const kind = adding ? Number(action.split(":")[1] ?? state.host.querySelector<HTMLSelectElement>("[data-layer-new]")!.value) : undefined;
    const library = adding ? await loadBrushLibrary() : undefined;
    if (currentArchive(state) !== bank || state.selectedSpaId !== id) return;
    // Include brush and timing edits made while the library was loading.
    const next=structuredClone(bank);
    let index=state.selectedResourceIndex;
    if (library && kind !== undefined) {
      index=addLayer(next,library,kind).index;
    } else if (selected?.tide) {
      const r=next.resources[index];
      const t=r.tide!;
      if (action==="layer-remove") {
        removeLayer(next,index);
        index=Math.max(0,Math.min(index,next.resources.length-1));
      } else if (action==="layer-clock") {
        for (const e of next.resources) if (e.tide) e.tide.clock=e===r;
      } else if (action==="layer-side") {
        t.defender=!t.defender;
      } else {
        const list=layerOrder(next).filter(e=>!e.tide!.clock);
        const at=list.indexOf(r);
        const to=at+(action==="layer-earlier"?-1:1);
        if (at<0 || !list[to]) return;
        [list[at],list[to]]=[list[to],list[at]];
        list.forEach((e,i)=>e.tide!.order=i);
      }
      scheduleLayers(next);
    } else return;
    validateLayers(next);
    state.scriptText=edit(text=>writeLayerScript(text,id,bank,next));
    state.archives.set(id,next);
    state.selectedResourceIndex=index;
    state.selectedTextureIndex=next.resources[index]?.textureIndex ?? 0;
    state.previewTarget="MOVE";
    state.openSections.add("orbit");
    state.error=undefined;
    markDirty(state);
  } catch (error) {
    state.error=error instanceof Error ? error.message : String(error);
  } finally {
    state.saving=false;
    render(state);
  }
}

function renderOrbit(state: State, archive: SpaArchive, r: SpaResource): string {
  const orbit = r.orbit!;
  const linked = scriptTarget(state, r);
  const script = linked ? `<span>Emit · ${linked === "OTHER" ? "Custom" : title(linked.toLowerCase())}</span>`
    : state.options.editScript ? `<span>Insert after LoadSPA</span>${addButton("insert-orbit:DEFENDER", "On defender")}${addButton("insert-orbit:ATTACKER", "On attacker")}` : "";
  return `<div class="move-spa-button-row spa-orbit-link">${script}</div>` +
    detailSection("orbit", "Orbit", `
      <div class="move-spa-groups">
        ${fieldGroup("Shape", `
          ${motionField("Start radius · px", "orbit.start", orbit.start, 1, 96)}
          ${motionField("End radius · px", "orbit.end", orbit.end, 1, 96)}
          ${motionField("Tilt · °", "orbit.tilt", orbit.tilt, -90, 90)}
          ${motionField("Width · px", "orbit.width", orbit.width, 1, 24)}
        `)}
        ${fieldGroup("Motion", `
          ${motionField("Turns", "orbit.turns", orbit.turns, -8, 8, 0.25)}
          ${motionChoice("Radius change", "orbit.ease", orbit.ease, ["Linear", "Ease in & out", "Snap halfway"])}
          ${motionField("Duration · frames", "particleLifeFrames", r.particleLifeFrames, 2, 360)}
          ${motionField("Delay · frames", "startDelayFrames", r.startDelayFrames, 0, 180)}
        `)}
        ${fieldGroup("Placement", `
          ${motionField("Horizontal", "emitterBasePos.0", r.emitterBasePos[0], -8, 8, 0.05)}
          ${motionField("Height", "emitterBasePos.1", r.emitterBasePos[1], -8, 8, 0.05)}
          ${motionField("Depth", "emitterBasePos.2", r.emitterBasePos[2], -8, 8, 0.05)}
        `)}
        ${fieldGroup("Brush", `
          ${motionField("Opacity · %", "baseAlpha", r.baseAlpha, 0, 100, 1, undefined, 0.01)}
          <div class="move-spa-grid spa-motion-brush">
            ${textureIndexField("Texture", "resource", "textureIndex", r.textureIndex, archive)}
            ${colorField("Tint", "resource", "color", r.color)}
          </div>
        `)}
      </div>
      <div class="move-spa-button-row spa-orbit-link">${addButton("reset-orbit", "Reset shape & turns")}<span>Apply installs Guided Particles · BW2</span></div>
    `);
}

function renderBehaviors(resource: SpaResource): string {
  const types = ["gravity", "random", "magnet", "spin", "collision", "convergence"];
  const available = types.filter(t => !resource.behaviors.some(b => b.type === t));
  return detailSection("behaviors", "Behaviors", `
    <div class="move-spa-button-row">${available.map(t => addButton("add-behavior:" + t, "+ " + title(t))).join("")}</div>
    ${resource.behaviors.map(canUseAiFeatures() ? renderBehavior : renderNativeBehavior).join("")}`);
}

function renderNativeBehavior(behavior: SpaBehavior, index: number): string {
  const remove = `<button class="script-btn move-spa-remove" data-spa-action="remove-behavior:${index}" type="button">Remove</button>`;
  const target = "behavior";
  if (behavior.type === "gravity") return section(`Gravity ${remove}`, undefined, `<div class="move-spa-groups">${fieldGroup("Force Direction", `<div class="move-spa-vector">${vecFields("Magnitude", target, "magnitude", behavior.magnitude, index)}</div>`)}</div>`);
  if (behavior.type === "random") return section(`Random ${remove}`, undefined, `<div class="move-spa-groups">${fieldGroup("Random Push", `<div class="move-spa-vector">${vecFields("Magnitude", target, "magnitude", behavior.magnitude, index)}</div>`)}${fieldGroup("Timing", `<div class="move-spa-grid">${numberField("Apply Interval", target, "applyIntervalFrames", behavior.applyIntervalFrames, 1, undefined, undefined, index)}</div>`)}</div>`);
  if (behavior.type === "magnet") return section(`Magnet ${remove}`, undefined, `<div class="move-spa-groups">${fieldGroup("Target Point", `<div class="move-spa-vector">${vecFields("Target", target, "target", behavior.target, index)}</div>`)}${fieldGroup("Strength", `<div class="move-spa-grid">${numberField("Force", target, "force", behavior.force, 0.01, undefined, undefined, index)}</div>`)}</div>`);
  if (behavior.type === "spin") return section(`Spin ${remove}`, undefined, `<div class="move-spa-groups">${fieldGroup("Spin", `<div class="move-spa-grid">${numberField("Angle", target, "angle", behavior.angle, 0.01, undefined, undefined, index)}${numberField("Axis", target, "axis", behavior.axis, 1, 0, 2, index)}</div>`)}</div>`);
  if (behavior.type === "collision") return section(`Collision Plane ${remove}`, undefined, `<div class="move-spa-groups">${fieldGroup("Plane", `<div class="move-spa-grid">${numberField("Height", target, "y", behavior.y, 0.01, undefined, undefined, index)}${numberField("Collision Type", target, "collisionType", behavior.collisionType, 1, 0, 1, index)}</div>`)}${fieldGroup("Bounce", `<div class="move-spa-grid">${numberField("Elasticity", target, "elasticity", behavior.elasticity, 0.01, 0, 2, index)}</div>`)}</div>`);
  return section(`Convergence ${remove}`, undefined, `<div class="move-spa-groups">${fieldGroup("Target Point", `<div class="move-spa-vector">${vecFields("Target", target, "target", behavior.target, index)}</div>`)}${fieldGroup("Strength", `<div class="move-spa-grid">${numberField("Force", target, "force", behavior.force, 0.01, undefined, undefined, index)}</div>`)}</div>`);
}

function renderBehavior(b: SpaBehavior, index: number): string {
  const slider = (name: string, key: string, value: number, min: number, max: number, step: number) =>
    motionField(name, key, value, min, max, step, index);
  let body: string;
  if (b.type === "spin") {
    const angle = b.angle > Math.PI ? b.angle - 2 * Math.PI : b.angle;
    body = motionChoice("Axis", "axis", b.axis, ["X · Horizontal", "Y · Vertical", "Z · Depth"], index)
      + motionField("Speed · °/frame", "angle", angle, -180, 180, 0.5, index, Math.PI / 180);
  } else if (b.type === "collision") {
    body = slider("Plane height", "y", b.y, -8, 8, 0.05)
      + motionChoice("On contact", "collisionType", b.collisionType, ["Disappear", "Bounce"], index)
      + slider("Elasticity", "elasticity", b.elasticity, 0, 2, 0.01);
  } else if (b.type === "gravity" || b.type === "random") {
    body = ["Horizontal", "Vertical", "Depth"].map((name, i) =>
      slider(name, "magnitude." + i, b.magnitude[i], -0.1, 0.1, 0.001)).join("");
    if (b.type === "random") body += slider("Every · frames", "applyIntervalFrames", b.applyIntervalFrames, 1, 60, 1);
  } else {
    body = ["Target X", "Target Y", "Target Z"].map((name, i) =>
      slider(name, "target." + i, b.target[i], -8, 8, 0.05)).join("")
      + slider("Strength", "force", b.force, -0.25, 0.25, 0.001);
  }
  return section(title(b.type), "remove-behavior:" + index, body);
}

function renderTextures(archive: SpaArchive, resource: SpaResource, selectedTextureIndex: number, textureImportFormat: SpaTextureImportFormat): string {
  const texture = archive.textures[selectedTextureIndex] ?? archive.textures[0];
  return detailSection(
    "textures",
    "Textures",
    `
      <div class="move-spa-texture-strip">
        ${archive.textures.map((tex) => `<button class="move-spa-texture-choice ${tex.index === selectedTextureIndex ? "-active" : ""}" type="button" data-spa-select="texture" value="${tex.index}"><canvas class="spa-texture-canvas" data-texture-index="${tex.index}"></canvas><span>${tex.index}</span></button>`).join("")}
      </div>
      <div class="move-spa-texture-import-panel">
        <label class="move-spa-texture-import-options">Import format
          <select data-spa-texture-import-format>
            ${TEXTURE_IMPORT_FORMATS.map((format) => `<option value="${format.value}" ${format.value === textureImportFormat ? "selected" : ""}>${format.label}</option>`).join("")}
          </select>
        </label>
        <label class="move-spa-texture-import">Add texture from image
          <input data-spa-texture-add type="file" accept="image/png,image/webp,image/jpeg,image/gif">
        </label>
      </div>
      ${
        texture
          ? `<div class="move-spa-texture-info">
              <canvas class="spa-texture-canvas -large" data-texture-index="${texture.index}"></canvas>
              <div>
                <div>${textureFormatSummary(texture.format)}</div>
                <div>Size: ${texture.width}x${texture.height}</div>
                <div>Texture bytes: ${texture.textureSize}</div>
                <div>Palette bytes: ${texture.paletteSize}</div>
                <div>4x4 index bytes: ${texture.paletteIndexSize}</div>
                <div>${texture.useSharedTexture ? `Shared texture: ${texture.sharedTexId}` : "Own texture data"}</div>
                ${texture.fallback ? `<div class="move-spa-error">${escapeHtml(texture.fallbackReason ?? "Fallback texture")}</div>` : ""}
                <label class="move-spa-texture-import">Replace selected texture
                  <input data-spa-texture-import type="file" accept="image/png,image/webp,image/jpeg,image/gif">
                </label>
                <div class="move-spa-texture-reference-actions">
                  <button class="script-btn" data-spa-action="assign-texture-resource" type="button">Use for emitter</button>
                  ${resource.childResource ? `<button class="script-btn" data-spa-action="assign-texture-child" type="button">Use for child</button>` : ""}
                  ${resource.texAnim ? `<button class="script-btn" data-spa-action="append-texture-frame" type="button">Add texture frame</button>` : ""}
                  <button class="script-btn move-spa-texture-export" data-spa-action="export-texture" type="button">Export selected texture</button>
                  <button class="script-btn move-spa-remove" data-spa-action="remove-texture" type="button">Remove selected texture</button>
                </div>
              </div>
            </div>`
          : `<div class="move-spa-empty -compact">No textures in this SPA yet. Add a PNG/WebP/JPEG/GIF to create texture 0.</div>`
      }
    `,
  );
}

function section(titleText: string, removeAction: string | undefined, body: string): string {
  return `<div class="move-spa-subsection"><div class="move-spa-subsection-title"><strong>${titleText}</strong>${removeAction ? `<button class="script-btn move-spa-remove" data-spa-action="${removeAction}" type="button">Remove</button>` : ""}</div>${body}</div>`;
}

function detailSection(key: string, titleText: string, body: string): string {
  const open = activeOpenSections?.has(key) ? " open" : "";
  return `<details data-spa-section="${escapeHtml(key)}"${open}><summary>${escapeHtml(titleText)}</summary>${body}</details>`;
}

function fieldGroup(titleText: string, body: string): string {
  return `<div class="move-spa-field-group"><h5>${escapeHtml(titleText)}</h5>${body}</div>`;
}

function addButton(action: string, label: string): string {
  return `<button class="script-btn" data-spa-action="${action}" type="button">${label}</button>`;
}

function numberField(label: string, target: string, field: string, value: number, step: number, min?: number, max?: number, behaviorIndex?: number): string {
  return `<label>${fieldHelpButton(label, target, field)}<input data-spa-target="${target}" data-spa-field="${field}" ${behaviorIndex === undefined ? "" : `data-behavior-index="${behaviorIndex}"`} type="number" step="${step}" ${min === undefined ? "" : `min="${min}"`} ${max === undefined ? "" : `max="${max}"`} value="${Number.isFinite(value) ? formatFieldNumber(value) : 0}"></label>`;
}

function textureIndexField(label: string, target: string, field: string, value: number, archive: SpaArchive, behaviorIndex?: number): string {
  if (!archive.textures.length) return numberField(label, target, field, value, 1, 0, 0, behaviorIndex);
  return `<label>${fieldHelpButton(label, target, field)}<select data-spa-target="${target}" data-spa-field="${field}" ${behaviorIndex === undefined ? "" : `data-behavior-index="${behaviorIndex}"`}>${archive.textures.map((texture) => `<option value="${texture.index}" ${texture.index === value ? "selected" : ""}>${escapeHtml(textureOptionLabel(texture))}</option>`).join("")}</select></label>`;
}

function textureOptionLabel(texture: SpaTexture): string {
  return `${texture.index} - ${texture.width}x${texture.height} ${textureFormatLabel(texture.format)}`;
}

function checkboxField(label: string, target: string, field: string, checked: boolean): string {
  return `<label class="move-spa-check"><input data-spa-target="${target}" data-spa-field="${field}" type="checkbox" ${checked ? "checked" : ""}>${fieldHelpButton(label, target, field)}</label>`;
}

function selectField(label: string, target: string, field: string, value: number, options: string[]): string {
  return `<label>${fieldHelpButton(label, target, field)}<select data-spa-target="${target}" data-spa-field="${field}">${options.map((option, index) => `<option value="${index}" ${index === value ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select></label>`;
}

function colorField(label: string, target: string, field: string, color: [number, number, number]): string {
  return `<label>${fieldHelpButton(label, target, field)}<input data-spa-target="${target}" data-spa-field="${field}" type="color" value="${rgbToHex(color)}"></label>`;
}

function vecFields(label: string, target: string, field: string, value: [number, number, number], behaviorIndex?: number): string {
  return [0, 1, 2].map((index) => numberField(`${label} ${["X", "Y", "Z"][index]}`, target, `${field}.${index}`, value[index], 0.01, undefined, undefined, behaviorIndex)).join("");
}

function fieldHelpButton(label: string, target: string, field: string): string {
  return `<button class="move-spa-field-help" data-spa-help="${escapeHtml(helpKey(target, field))}" type="button">${escapeHtml(label)}</button>`;
}

function helpKey(target: string, field: string): string {
  const normalized = field.replace(/\.\d+$/u, "");
  const exact = `${target}.${normalized}`;
  if (FIELD_HELP[exact]) return exact;
  const base = normalized.split(".").at(-1) ?? normalized;
  const fallback = `${target}.${base}`;
  return FIELD_HELP[fallback] ? fallback : exact;
}

function showFieldHelp(host: HTMLElement, key: string, fallbackTitle: string): void {
  const sidebar = host.ownerDocument.querySelector<HTMLElement>("#move-command-reference");
  if (!sidebar) return;
  const help = FIELD_HELP[key] ?? {
    title: fallbackTitle,
    body: "This SPA field changes how the selected particle emitter behaves in the move preview. Try small changes first, then press Preview to compare the result.",
  };
  sidebar.innerHTML = `
    <div class="move-command-reference-kicker">SPA particle field</div>
    <div class="move-command-reference-title">${escapeHtml(help.title)}</div>
    <p>${escapeHtml(help.body)}</p>
    ${help.values?.length ? `<div class="move-command-reference-notes"><div>Values</div><ul>${help.values.map((value) => `<li>${escapeHtml(value)}</li>`).join("")}</ul></div>` : ""}
    ${help.notes?.length ? `<div class="move-command-reference-notes"><div>Notes</div><ul>${help.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul></div>` : ""}
  `;
}

function targetObject(state: State, target: EditableTarget, behaviorIndex: number): unknown {
  const resource = currentResource(state);
  const archive = currentArchive(state);
  if (!resource) return undefined;
  if (target === "resource") return resource;
  if (target === "scaleAnim") return resource.scaleAnim;
  if (target === "colorAnim") return resource.colorAnim;
  if (target === "alphaAnim") return resource.alphaAnim;
  if (target === "texAnim") return resource.texAnim;
  if (target === "child") return resource.childResource;
  if (target === "behavior") return resource.behaviors[behaviorIndex];
  if (target === "texture") return archive?.textures[state.selectedTextureIndex];
  return undefined;
}

function readInputValue(input: HTMLInputElement | HTMLSelectElement): unknown {
  if (input instanceof HTMLInputElement && input.type === "checkbox") return input.checked;
  if (input instanceof HTMLInputElement && input.type === "color") return hexToRgb(input.value);
  return Number(input.value);
}

function setPathValue(target: unknown, path: string, value: unknown): void {
  const parts = path.split(".");
  let cursor = target as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i += 1) cursor = cursor[parts[i]] as Record<string, unknown>;
  cursor[parts[parts.length - 1]] = value;
}

function updateDerivedFlags(state: State): void {
  const resource = currentResource(state);
  if (!resource) return;
  resource.emissionCount = Math.max(0, Math.round(resource.emissionCount));
  resource.textureIndex = clampInt(resource.textureIndex, 0, Math.max(0, (currentArchive(state)?.textures.length ?? 1) - 1));
  resource.emitterLifeFrames = Math.max(1, Math.round(resource.emitterLifeFrames));
  resource.particleLifeFrames = Math.max(1, Math.round(resource.particleLifeFrames));
  resource.startDelayFrames = Math.max(0, Math.round(resource.startDelayFrames));
  resource.emissionIntervalFrames = Math.max(0, Math.round(resource.emissionIntervalFrames));
  resource.textureTileCountS = clampInt(resource.textureTileCountS, 0, 3);
  resource.textureTileCountT = clampInt(resource.textureTileCountT, 0, 3);
  if (resource.texAnim) {
    resource.texAnim.textureCount = clampInt(resource.texAnim.textureCount, 1, 8);
    resource.texAnim.textures = resource.texAnim.textures.slice(0, 8);
    while (resource.texAnim.textures.length < resource.texAnim.textureCount) resource.texAnim.textures.push(resource.textureIndex);
  }
  if (resource.childResource) {
    resource.childResource.textureIndex = clampInt(resource.childResource.textureIndex, 0, Math.max(0, (currentArchive(state)?.textures.length ?? 1) - 1));
    resource.childResource.emissionCount = Math.max(0, Math.round(resource.childResource.emissionCount));
    resource.childResource.lifeFrames = Math.max(1, Math.round(resource.childResource.lifeFrames));
  }
}

function currentArchive(state: State): SpaArchive | undefined {
  return state.selectedSpaId === undefined ? undefined : state.archives.get(state.selectedSpaId);
}

function currentResource(state: State): SpaResource | undefined {
  return currentArchive(state)?.resources[state.selectedResourceIndex] ?? currentArchive(state)?.resources[0];
}

function markDirty(state: State): void {
  if (state.selectedSpaId !== undefined) state.dirtySpaIds.add(state.selectedSpaId);
  state.status = undefined;
  state.options.onPreviewChange?.();
  state.options.onDirtyChange?.(state.dirtySpaIds.size > 0 || !!state.shellDraft);
}

async function replaceSelectedTexture(state: State, file: File): Promise<void> {
  const archive = currentArchive(state);
  const texture = archive?.textures[state.selectedTextureIndex];
  if (!archive || !texture) return;
  const image = await imageDataFromFile(file);
  const originalFormat = texture.format;
  const nextFormat = resolveTextureFormatForImport(state.textureImportFormat, originalFormat);
  applyImportedImageToTexture(texture, image, nextFormat);
  markDirty(state);
  state.status = textureImportStatus(state.textureImportFormat, originalFormat, nextFormat);
  render(state);
}

async function addTextureFromFile(state: State, file: File): Promise<void> {
  const archive = currentArchive(state);
  if (!archive) return;
  const image = await imageDataFromFile(file);
  const index = archive.textures.length;
  const format = resolveTextureFormatForImport(state.textureImportFormat, 7);
  const texture: SpaTexture = {
    index,
    format,
    width: image.width,
    height: image.height,
    textureSize: textureDataByteSize(image.width, image.height, format),
    paletteSize: paletteByteSize(format),
    paletteIndexSize: 0,
    resourceSize: 32 + textureDataByteSize(image.width, image.height, format) + paletteByteSize(format),
    useSharedTexture: false,
    sharedTexId: 0,
    rgba: image.data,
    fallback: false,
    sourceChanged: true,
  };
  applyImportedImageToTexture(texture, image, format);
  archive.textures.push(texture);
  archive.textureCount = archive.textures.length;
  state.selectedTextureIndex = index;
  markDirty(state);
  state.status = `Added texture ${index} as ${textureFormatLabel(format)}.`;
  render(state);
}

async function imageDataFromFile(file: File): Promise<ImageData> {
  const bitmap = await createImageBitmap(file);
  const width = bitmap.width;
  const height = bitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Unable to create a texture import canvas.");
  }
  context.clearRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0);
  const image = context.getImageData(0, 0, width, height);
  bitmap.close();
  return image;
}

function applyImportedImageToTexture(texture: SpaTexture, image: ImageData, format: number): void {
  texture.width = image.width;
  texture.height = image.height;
  texture.format = format;
  texture.textureSize = textureDataByteSize(image.width, image.height, format);
  texture.paletteSize = paletteByteSize(format);
  texture.paletteIndexSize = 0;
  texture.resourceSize = 32 + texture.textureSize + texture.paletteSize;
  texture.useSharedTexture = false;
  texture.sharedTexId = 0;
  texture.rgba = image.data;
  texture.fallback = false;
  texture.fallbackReason = undefined;
  texture.rawBytes = undefined;
  texture.rawParam = undefined;
  texture.sourceChanged = true;
}

function removeSelectedTexture(state: State, archive: SpaArchive): void {
  const textureIndex = state.selectedTextureIndex;
  if (!archive.textures[textureIndex]) return;
  if (archive.textures.length <= 1) {
    state.error = "Cannot remove the last texture from a SPA archive.";
    render(state);
    return;
  }

  const references = findSpaTextureReferences(archive, textureIndex);
  const replacementIndex = textureIndex > 0 ? textureIndex - 1 : 0;
  const referenceText = references.length ? `\n\nReferenced by:\n${references.map((reference) => `- ${reference.label}`).join("\n")}` : "";
  const warningText = references.length
    ? `Those references will be reassigned to texture ${replacementIndex}.`
    : "No direct references to this texture were found.";
  const shiftText = textureIndex < archive.textures.length - 1 ? "Textures after this slot will shift down by one index." : "No later texture slots need to shift.";
  if (!window.confirm(`Remove texture ${textureIndex}?${referenceText}\n\n${warningText}\n${shiftText}`)) return;

  try {
    removeSpaTexture(archive, textureIndex);
    state.selectedTextureIndex = Math.min(textureIndex, archive.textures.length - 1);
    markDirty(state);
    state.error = undefined;
    state.status = `Removed texture ${textureIndex}.`;
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    state.status = undefined;
  }
  render(state);
}

function normalizeTextureImportFormat(value: string): SpaTextureImportFormat {
  return TEXTURE_IMPORT_FORMATS.some((format) => format.value === value) ? (value as SpaTextureImportFormat) : "preserve";
}

function resolveTextureFormatForImport(importFormat: SpaTextureImportFormat, currentFormat: number): number {
  if (importFormat === "direct") return 7;
  if (importFormat === "a5i3") return 6;
  if (importFormat === "a3i5") return 1;
  return WRITABLE_TEXTURE_FORMATS.has(currentFormat) ? currentFormat : 7;
}

function textureImportStatus(importFormat: SpaTextureImportFormat, currentFormat: number, finalFormat: number): string {
  if (importFormat === "preserve" && currentFormat !== finalFormat) return `Imported texture as ${textureFormatLabel(finalFormat)} because format ${currentFormat} is not writable yet.`;
  return `Imported texture as ${textureFormatLabel(finalFormat)}.`;
}

function textureFormatLabel(format: number): string {
  if (format === 1) return "A3I5";
  if (format === 2) return "4-color indexed";
  if (format === 3) return "16-color indexed";
  if (format === 4) return "256-color indexed";
  if (format === 5) return "4x4 compressed";
  if (format === 6) return "A5I3";
  if (format === 7) return "direct color";
  return "unknown";
}

function textureFormatSummary(format: number): string {
  return `Format ${format} (${textureFormatLabel(format)})`;
}

function textureDataByteSize(width: number, height: number, format: number): number {
  return format === 7 ? width * height * 2 : width * height;
}

function paletteByteSize(format: number): number {
  if (format === 6) return 16;
  if (format === 1) return 64;
  return 0;
}

async function exportSelectedTexture(state: State, archive: SpaArchive): Promise<void> {
  if (state.selectedSpaId === undefined) throw new Error("No SPA archive is selected.");
  const texture = archive.textures[state.selectedTextureIndex];
  if (!texture) throw new Error("No texture is selected.");
  if (!texture.rgba || texture.rgba.length < texture.width * texture.height * 4) throw new Error("Selected texture has no decoded image data.");
  const canvas = document.createElement("canvas");
  canvas.width = texture.width;
  canvas.height = texture.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to create a PNG canvas.");
  const rgba = new Uint8ClampedArray(texture.width * texture.height * 4);
  rgba.set(texture.rgba.subarray(0, rgba.length));
  context.putImageData(new ImageData(rgba, texture.width, texture.height), 0, 0);
  const blob = await canvasToPngBlob(canvas);
  downloadBlob(blob, `spa_${state.selectedSpaId}_texture_${texture.index}.png`);
}

async function importSelectedArchive(state: State, file: File): Promise<void> {
  if (state.selectedSpaId === undefined) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const archive = parseSpaArchive(bytes);
    if (!state.source.guided && archive.resources.some(r => r.orbit || r.tide || r.shell)) throw new Error("Guided particles require a supported BW2 move.");
    state.archives.set(state.selectedSpaId, cloneArchive(archive));
    state.selectedResourceIndex = 0;
    state.selectedTextureIndex = 0;
    markDirty(state);
    state.status = `Imported ${file.name}`;
    state.error = undefined;
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    state.status = undefined;
  }
  render(state);
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Unable to encode texture PNG."));
    }, "image/png");
  });
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBytes(bytes: Uint8Array, filename: string): void {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function drawTextureCanvases(state: State): void {
  const archive = currentArchive(state);
  state.host.querySelectorAll<HTMLCanvasElement>(".spa-texture-canvas, [data-shell-brush]").forEach((canvas) => {
    const style=SHELL_STYLES[Number(canvas.dataset.shellBrush)];
    const bank=style && state.shellDraft ? state.shellDraft.library.brushes[style.bank] : archive;
    if (!bank) return;
    const texture = bank.textures[style ? bank.resources[style.source].textureIndex : Number(canvas.dataset.textureIndex)];
    const context = canvas.getContext("2d");
    if (!texture || !context) return;
    const large = canvas.classList.contains("-large");
    const rgba = new Uint8ClampedArray(texture.width * texture.height * 4);
    rgba.set(texture.rgba);
    canvas.width = texture.width;
    canvas.height = texture.height;
    context.clearRect(0, 0, texture.width, texture.height);
    context.putImageData(new ImageData(rgba, texture.width, texture.height), 0, 0);
    canvas.style.width = large ? "128px" : "42px";
    canvas.style.height = large ? "128px" : "42px";
  });
}

function cloneArchive(archive: SpaArchive): SpaArchive {
  checkParticleArchiveAccess(archive);
  return structuredClone(archive) as SpaArchive;
}

function defaultScaleAnim(): SpaScaleAnim {
  return { start: 1, mid: 1, end: 1, curveIn: 0, curveOut: 1, loop: false };
}

function defaultColorAnim(color: [number, number, number]): SpaColorAnim {
  return { start: [...color], end: [...color], curveIn: 0, curvePeak: 0.5, curveOut: 1, randomStartColor: false, loop: false, interpolate: true };
}

function defaultAlphaAnim(alpha: number): SpaAlphaAnim {
  return { start: alpha, mid: alpha, end: 0, randomRange: 0, curveIn: 0, curveOut: 1, loop: false };
}

function defaultTexAnim(textureIndex: number): SpaTexAnim {
  return { textures: [textureIndex], textureCount: 1, step: 1, randomizeInit: false, loop: false };
}

function defaultChildResource(textureIndex: number): SpaChildResource {
  return {
    usesBehaviors: false,
    hasScaleAnim: false,
    hasAlphaAnim: false,
    rotationType: 0,
    followEmitter: false,
    useChildColor: false,
    drawType: 0,
    polygonRotAxis: 0,
    polygonReferencePlane: 0,
    randomInitVelMag: 0,
    endScale: 1,
    lifeFrames: 30,
    velocityRatio: 1,
    scaleRatio: 1,
    color: [1, 1, 1],
    emissionCount: 1,
    emissionDelay: 0,
    emissionIntervalFrames: 1,
    textureIndex,
    textureTileCountS: 0,
    textureTileCountT: 0,
    flipTextureS: false,
    flipTextureT: false,
    dpolFaceEmitter: false,
  };
}

function defaultBehavior(type: string): SpaBehavior {
  if (type === "gravity") return { type: "gravity", magnitude: [0, -0.006, 0] };
  if (type === "random") return { type: "random", magnitude: [0.02, 0.02, 0.01], applyIntervalFrames: 3 };
  if (type === "magnet") return { type: "magnet", target: [0, 1, 0], force: 0.045 };
  if (type === "spin") return { type: "spin", axis: 1, angle: Math.PI / 24 };
  if (type === "collision") return { type: "collision", y: 0, elasticity: 1, collisionType: 1 };
  return { type: "convergence", target: [0, 1, 0], force: 0.06 };
}

function rgbToHex(color: [number, number, number]): string {
  return `#${color.map((component) => Math.round(clamp01(component) * 255).toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [0, 1, 2].map((index) => Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16) / 255) as [number, number, number];
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function title(value: string): string {
  return value.replace(/^\w/u, (match) => match.toUpperCase());
}

function arrayEqual(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
