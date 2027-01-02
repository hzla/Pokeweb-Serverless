import { prepareMegaPreview, type MegaParticlePreview } from "./megaParticlePreview";
import { prepareOrbitPreview, type OrbitGuide } from "./guidedParticlePreview";
import { getRomFileBytes } from "./fileSystemModel";
import { moveBackgroundArchivePath } from "./moveExpansionPatch";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { loadActiveRomBytes } from "./persistence";
import type { ProjectState } from "./projectStore";
import { cameraEventDuration } from "./battleCameraSimulator";
import {
  decompileMoveAnimationBytes,
  decompileMoveAnimationFile,
  moveAnimationCommandBytes,
  parseMoveAnimationScript,
  type ParsedMoveAnimationCommand,
  type ParsedMoveAnimationScript,
} from "./moveAnimationModel";
import { parseNitroBackground, type NitroBackgroundImage, type NitroBackgroundPaletteAnimation } from "./nitroBg";
import type { NitroCellEffect, NitroCellImage } from "./nitroCell";
import { parseSpaArchive, type SpaArchive } from "./nitroSpa";
import type { MoveAnimationBattleEnvironment } from "./moveAnimationBattleEnvironment";
import type { PokemonBattleSpriteAnimation } from "./pokemonBattleSpriteAnimation";
import { gen5BattleSpriteIdleFrame, isGen5BattleSpriteCommand } from "./gen5BattleSpriteSimulator";
import type { RgbaImageData } from "./pokemonSpriteModel";
import { splEmitterDurationFrames } from "./splEmitterSimulator";

const DEFAULT_CALL_DEPTH = 8;
const FOCUS_PUNCH_CHARGE_BATTLE_ANIMATION_ID = 65;
const FOCUS_PUNCH_MOVE_ID = 264;
const HEADER_LABELS_PER_PHASE = 0x0e;
const MOVE_SPA_PATH = "a/0/0/6";

const SPA_COMMANDS = new Set([
  "DoSPAAnimation",
  "DoSPAScreenAnimation",
  "DoSPAAnimation2",
  "DoSPAProjectileAnimation",
  "DoSPAProjectileAnimation2",
  "DoSPAProjectileAnimation3",
  "DoSPACircleAnimation",
]);

const MARKER_COMMANDS = new Set(["MoveCamera", "AdjustCamera", "ShakeScreen", "CallMoveAnimation", "TerminateMoveScript"]);
const BACKGROUND_RENDER_COMMANDS = new Set(["MoveBackground", "BackgroundAlpha", "ChangeBackgroundColor", "ApplyBackground"]);
const BACKGROUND_MARKER_COMMANDS = new Set(["DistortBackground", "BackgroundPaletteAnimation", "BackgroundPriority"]);
const CAMERA_COMMANDS = new Set(["MoveCamera", "AdjustCamera", "CameraMoveAngle", "CameraProjection", "CameraPosPush", "ShakeScreen"]);
const WAIT_FOR_PENDING_COMMANDS = new Set(["LetCMDsFinish"]);

// The editor can render the ordinary forward cry from the attacker's SDAT archive.
export function isPreviewableAttackerCry(params: number[]) {
  const [position, pitch, , chorus, , reverse] = params;
  return position === 14 && pitch !== -2147483648 && chorus === 0 && reverse === 0;
}

export function getMoveAnimationPreviewSupport(command: string): "supported" | "marker" | "unsupported" {
  if (command === "Wait" || WAIT_FOR_PENDING_COMMANDS.has(command) || command === "LoadSPA" || SPA_COMMANDS.has(command) || command === "LoadBackground" || BACKGROUND_RENDER_COMMANDS.has(command) || CAMERA_COMMANDS.has(command)) return "supported";
  if (isGen5BattleSpriteCommand(command)) return command === "PokemonBlinkFlag" ? "marker" : "supported";
  if (MARKER_COMMANDS.has(command) || BACKGROUND_MARKER_COMMANDS.has(command)) return "marker";
  return "unsupported";
}

export type MoveAnimationTimelineEvent = {
  id: string;
  frame: number;
  label: string;
  command: string;
  params: number[];
  status: "supported" | "marker" | "unsupported";
  message: string;
  taskDuration?: number;
  /** Pan ticks already elapsed before the formation clock started. */
  formationPanLead?: number;
  effectKind?: "spa" | "cell" | "cap";
  spaId?: number;
  resourceId?: number;
  particle?: {
    sourceTarget?: number;
    destinationTarget?: number;
    destination?: [number, number, number];
    origin?: [number, number, number];
    axis?: [number, number, number];
    projectile?: boolean;
    screen?: boolean;
    screenPlane?: boolean;
    lifeMultiplier?: number;
    scaleMultiplier?: number;
    speedMultiplier?: number;
    radiusMultiplier?: number;
    foreshorten?: boolean;
    screenRotation?: number;
    originMotion?: {
      from: [number, number, number];
      to: [number, number, number];
      duration: number;
      delay?: number;
      arcHeight?: number;
      waveAmplitude?: number;
      easing?: "linear" | "easeOut";
      rotation?: {
        startAngleX: number;
        endAngleX: number;
        startAngleY: number;
        endAngleY: number;
        radiusX: number;
        radiusY: number;
      };
    };
    emissionOffsets?: [number, number, number][];
    forceFollowMotion?: boolean;
    useResourceAnchor?: boolean;
    invertResourceYAxis?: boolean;
    invertTextureXAxis?: boolean;
    invertTextureYAxis?: boolean;
    anchoredPaneMotionDirection?: number;
    alignToMotion?: boolean;
    alignDirection?: [number, number, number];
    alignRotationOffset?: number;
    forceAxisRotation?: boolean;
    dspreScreenRotation?: boolean;
    beamTrail?: {
      start: [number, number, number];
      alpha?: number;
      scale?: number;
    };
    extendToDestination?: boolean;
    field?: {
      mode?: number;
      targetMode?: number;
      positionMode?: number;
      axisMode?: number;
      cursor?: number;
      gravityMagnitude?: [number, number, number];
      randomMagnitude?: [number, number, number];
      randomIntervalFrames?: number;
      magnetTarget?: [number, number, number];
      magnetTargetRelative?: boolean;
      magnetForce?: number;
      convergenceTarget?: [number, number, number];
      convergenceTargetRelative?: boolean;
      convergenceForce?: number;
    };
  };
  textureIndex?: number;
  textureFormat?: number;
  textureSize?: number;
  paletteSize?: number;
  paletteIndexSize?: number;
  fallbackReason?: string;
  debug?: string;
  sourceMoveId?: number;
  /** Index of the source command within its label, when known. */
  commandIndex?: number;
  backgroundId?: number;
  backgroundEffect?: "hgDiagonalBeam";
  backgroundFrameIndex?: number;
  actorMotion?: {
    target: "user" | "target";
    offset: [number, number, number];
    duration: number;
    easing?: "linear" | "easeOut";
  };
  actorVisual?: {
    target: "user" | "target";
    duration?: number;
    persist?: boolean;
    visible?: boolean;
    opacity?: number;
    tint?: [number, number, number, number];
    scale?: [number, number];
    rotation?: number;
  };
  capEffect?: {
    capId: number;
    source: "user" | "target";
    duration?: number;
    modifiers?: Array<
      | {
          kind: "scale";
          frame: number;
          startScale: number;
          endScale: number;
          upFrames: number;
          waitFrames?: number;
          downFrames: number;
          cycles: number;
        }
      | {
          kind: "alpha";
          frame: number;
          duration: number;
          startAlpha: number;
          endAlpha: number;
        }
      | {
          kind: "tint";
          frame: number;
          duration: number;
          startAmount: number;
          endAmount: number;
          color: [number, number, number];
        }
      | {
          kind: "mosaic";
          frame: number;
          duration: number;
          start: number;
          end: number;
          step: number;
        }
      | {
          kind: "visible";
          frame: number;
          visible: boolean;
        }
    >;
    states?: Array<{
      frame: number;
      visible: boolean;
      scaleX: number;
      scaleY: number;
      alpha: number;
      tint: [number, number, number, number];
      mosaic: number;
    }>;
  };
  cellEffectId?: string;
  cellEffect?: {
    charId: number;
    paletteId: number;
    cellId: number;
    animationId: number;
    supportFuncId: number;
    origin?: [number, number, number];
    scale?: number;
    duration?: number;
    catsArgs?: number[];
    catsAddMode?: "callback" | "sprite";
    catsSurfWave?: boolean;
    catsActors?: Array<{
      id: number;
      capId: number;
      funcId: number;
      states: Array<{
        frame: number;
        sequenceIndex: number;
        sequenceFrame: number;
        x: number;
        y: number;
        scaleX: number;
        scaleY: number;
        rotation: number;
        alpha: number;
        visible: boolean;
        flipX?: boolean;
        flipY?: boolean;
      }>;
    }>;
    instances?: Array<{
      offset: [number, number, number];
      startFrame?: number;
      blinkInterval?: number;
    }>;
    motion?: {
      faceMotion?: boolean;
      rotationOffset?: number;
      legs: Array<{
        from: [number, number, number];
        to: [number, number, number];
        duration: number;
        arcHeight?: number;
      }>;
    };
  };
};

export type MoveAnimationPreviewWarning = {
  frame?: number;
  command?: string;
  message: string;
};

export type MoveAnimationPreviewBattleSceneLayer = NitroCellImage & {
  left: number;
  top: number;
};

export type MoveAnimationPreviewBattleScene = {
  backdrop?: NitroBackgroundImage;
  platforms: MoveAnimationPreviewBattleSceneLayer[];
};

export type MoveAnimationPreview = {
  mega?: MegaParticlePreview;
  orbitGuide?: OrbitGuide;
  isolatedEmitter?: boolean;
  moveId: number;
  frameCount: number;
  rootLabel: string;
  phaseIndex?: number;
  phaseCount?: number;
  phaseLabels?: string[];
  spaIds: number[];
  timeline: MoveAnimationTimelineEvent[];
  spaArchives: Map<number, SpaArchive>;
  backgrounds: Map<number, NitroBackgroundImage>;
  cellEffects?: Map<string, NitroCellEffect>;
  battleScene?: MoveAnimationPreviewBattleScene;
  battleEnvironment?: MoveAnimationBattleEnvironment;
  actorSprites?: {
    userSprite: RgbaImageData;
    targetSprite: RgbaImageData;
    userAnimation?: PokemonBattleSpriteAnimation;
    targetAnimation?: PokemonBattleSpriteAnimation;
    swappedSides?: boolean;
  };
  backgroundPaletteAnimations?: Map<number, NitroBackgroundPaletteAnimation>;
  warnings: MoveAnimationPreviewWarning[];
};

export type MoveAnimationPreviewOptions = {
  maxCallDepth?: number;
  phaseIndex?: number;
  loadSpaArchive?: (project: ProjectState, spaId: number) => Promise<SpaArchive>;
  loadBackground?: (project: ProjectState, backgroundId: number) => Promise<NitroBackgroundImage>;
};

const projectSpaCache = new WeakMap<ProjectState, Map<number, Promise<SpaArchive>>>();
const projectBackgroundCache = new WeakMap<ProjectState, Map<number, Promise<NitroBackgroundImage>>>();

/** Resolve the forward rule and view-position branches in the Mega camera selection.
 * Keep unfamiliar scripts intact so the normal unsupported-command warnings still apply. */
export function selectMegaCameraCommands(commands: ParsedMoveAnimationCommand[], rule: number, viewPosition: number) {
  const selected: ParsedMoveAnimationCommand[] = [];
  for (let pc = 0; pc < commands.length;) {
    const command = commands[pc++];
    if (command.name === "LoadSPA") return selected.concat(commands.slice(pc - 1));
    let skip = 0;
    if (command.name === "CheckMoveuser") {
      const [work, condition, expected, bytes] = command.params;
      const actual = work === 39 ? rule : work === 17 ? viewPosition : undefined;
      if (actual === undefined || (condition !== 0 && condition !== 1)) return commands;
      if ((actual === expected) === (condition === 0)) skip = bytes;
    } else if (command.name === "CheckMoveUserElse") skip = command.params[0];
    else selected.push(command);
    while (skip > 0 && pc < commands.length) skip -= moveAnimationCommandBytes(commands[pc++]);
    if (skip !== 0) return commands;
  }
  return selected;
}

export async function buildMoveAnimationPreview(
  project: ProjectState,
  moveId: number,
  scriptText: string,
  options: MoveAnimationPreviewOptions = {},
): Promise<MoveAnimationPreview> {
  const maxCallDepth = options.maxCallDepth ?? DEFAULT_CALL_DEPTH;
  const phase = resolvePreviewPhase(project, moveId, scriptText, options.phaseIndex ?? 0);
  const { parsed, phaseIndex, phaseCount, phaseLabels } = phase;
  const rootLabel = phase.rootLabel;
  if (!rootLabel) throw new Error("Animation script has no previewable script label");
  const root = parsed.scripts.get(rootLabel) ?? [];
  // The editor's scene has one battler per side. Resolve that path before both passes.
  const hasWideBranch = root.some(c=>c.name==="CheckMoveuser" && c.params[0]===39) &&
    root.some(c=>c.name==="AdjustCamera") && root.some(c=>c.name==="CheckMoveUserElse");
  const commands = (moveId === -1 || hasWideBranch) && project.session.baseRom === "BW2" ? selectMegaCameraCommands(root, 0, 0) : root;

  const discoveryTimeline: MoveAnimationTimelineEvent[] = [];
  const loadEvents = new Set<number>();
  const backgroundEvents = new Set<number>();
  expandScript(project, moveId, rootLabel, commands, 0, 0, maxCallDepth, new Set(), discoveryTimeline, [], new Map(), createPendingTasks(0));
  for (const event of discoveryTimeline) {
    if ((event.command === "LoadSPA" || SPA_COMMANDS.has(event.command)) && event.spaId !== undefined) loadEvents.add(event.spaId);
    if (event.command === "LoadBackground" && event.backgroundId !== undefined) backgroundEvents.add(event.backgroundId);
  }

  const warnings: MoveAnimationPreviewWarning[] = [];
  const spaArchives = new Map<number, SpaArchive>();
  for (const spaId of [...loadEvents].sort((a, b) => a - b)) {
    try {
      const archive = await (options.loadSpaArchive ?? loadMoveSpaArchive)(project, spaId);
      spaArchives.set(spaId, archive);
      for (const warning of archive.warnings) warnings.push({ message: `SPA ${spaId}: ${warning.message}` });
    } catch (error) {
      warnings.push({ message: `SPA ${spaId}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  const timeline: MoveAnimationTimelineEvent[] = [];
  expandScript(project, moveId, rootLabel, commands, 0, 0, maxCallDepth, new Set(), timeline, warnings, spaArchives, createPendingTasks(0));
  hydrateTimelineDebug(timeline, spaArchives, warnings);

  const backgrounds = new Map<number, NitroBackgroundImage>();
  for (const backgroundId of [...backgroundEvents].sort((a, b) => a - b)) {
    try {
      const background = await (options.loadBackground ?? loadMoveBackground)(project, backgroundId);
      backgrounds.set(backgroundId, background);
      for (const warning of background.warnings) warnings.push({ message: `Background ${backgroundId}: ${warning}` });
    } catch (error) {
      warnings.push({ message: `Background ${backgroundId}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  const lastTimelineFrame = Math.max(0, ...timeline.map((event) => event.frame));
  const spriteIdleFrame = gen5BattleSpriteIdleFrame(timeline, lastTimelineFrame);
  const preview: MoveAnimationPreview = {
    moveId,
    rootLabel,
    phaseIndex,
    phaseCount,
    phaseLabels,
    timeline,
    spaIds: [...loadEvents].sort((a, b) => a - b),
    spaArchives,
    backgrounds,
    warnings,
    frameCount: Math.max(60, spriteIdleFrame, ...timeline.map((event) => event.frame + eventDuration(event))),
  };
  await prepareOrbitPreview(preview);
  if (moveId!==-1) await prepareMegaPreview(project,preview);
  return preview;
}

function resolvePreviewPhase(
  project: ProjectState,
  moveId: number,
  scriptText: string,
  requestedPhaseIndex: number,
): {
  parsed: ParsedMoveAnimationScript;
  rootLabel?: string;
  phaseIndex: number;
  phaseCount: number;
  phaseLabels?: string[];
} {
  const moveScript = parseMoveAnimationScript(scriptText);
  if (moveId === FOCUS_PUNCH_MOVE_ID && moveScript.count === 1) {
    const chargeBytes = project.narcs.battle_animations?.rawFiles[FOCUS_PUNCH_CHARGE_BATTLE_ANIMATION_ID];
    if (chargeBytes?.length) {
      const phaseIndex = clampPhaseIndex(requestedPhaseIndex, 2);
      const parsed = phaseIndex === 0 ? parseMoveAnimationScript(decompileMoveAnimationBytes(chargeBytes)) : moveScript;
      return {
        parsed,
        rootLabel: parsed.headerLabels[0] ?? parsed.labelOrder[0],
        phaseIndex,
        phaseCount: 2,
        phaseLabels: ["Charge", "Attack"],
      };
    }
  }

  const phaseIndex = clampPhaseIndex(requestedPhaseIndex, moveScript.count);
  return {
    parsed: moveScript,
    rootLabel: moveScript.headerLabels[phaseIndex * HEADER_LABELS_PER_PHASE] ?? moveScript.labelOrder[0],
    phaseIndex,
    phaseCount: moveScript.count,
  };
}

function clampPhaseIndex(requestedPhaseIndex: number, phaseCount: number): number {
  const normalized = Number.isFinite(requestedPhaseIndex) ? Math.trunc(requestedPhaseIndex) : 0;
  return Math.max(0, Math.min(phaseCount - 1, normalized));
}

type PendingTaskState = {
  camera: number;
  particle: number;
  anime: number;
  background: number;
  paletteStage: number;
  paletteField: number;
  palette3d: number;
  paletteEffect: number;
};

function createPendingTasks(frame: number): PendingTaskState {
  return {
    camera: frame,
    particle: frame,
    anime: frame,
    background: frame,
    paletteStage: frame,
    paletteField: frame,
    palette3d: frame,
    paletteEffect: frame,
  };
}

function waitForTaskChannel(selector: number, frame: number, pending: PendingTaskState, timeline: MoveAnimationTimelineEvent[]): number {
  switch (selector) {
    case 0:
      return Math.max(frame, ...Object.values(pending), gen5BattleSpriteIdleFrame(timeline, frame));
    case 1:
      return Math.max(frame, pending.camera);
    case 2:
      return Math.max(frame, pending.particle);
    case 3:
      return Math.max(frame, gen5BattleSpriteIdleFrame(timeline, frame));
    case 4:
      return Math.max(frame, pending.anime);
    case 5:
      return Math.max(frame, pending.background);
    case 6:
      return Math.max(frame, pending.paletteStage);
    case 7:
      return Math.max(frame, pending.paletteField);
    case 8:
      return Math.max(frame, pending.palette3d);
    case 9:
      return Math.max(frame, pending.paletteEffect);
    default:
      // Audio and window task lifetimes are not simulated visually yet.
      return frame;
  }
}

function hydrateTimelineDebug(
  timeline: MoveAnimationTimelineEvent[],
  spaArchives: Map<number, SpaArchive>,
  warnings: MoveAnimationPreviewWarning[],
): void {
  for (const event of timeline) {
    if ((event.effectKind !== "spa" && !SPA_COMMANDS.has(event.command)) || event.spaId === undefined || event.resourceId === undefined) continue;
    const archive = spaArchives.get(event.spaId);
    const resource = archive?.resources[event.resourceId] ?? archive?.resources[0];
    const texture = resource ? archive?.textures[resource.textureIndex] ?? archive?.textures[0] : archive?.textures[0];
    event.textureIndex = resource?.textureIndex;
    event.textureFormat = texture?.format;
    event.textureSize = texture?.textureSize;
    event.paletteSize = texture?.paletteSize;
    event.paletteIndexSize = texture?.paletteIndexSize;
    event.fallbackReason = texture?.fallback ? texture.fallbackReason ?? "decoded texture fell back" : undefined;
    event.debug = [
      `SPA ${event.spaId}`,
      `resource ${event.resourceId}`,
      `texture ${event.textureIndex ?? "?"}`,
      `format ${event.textureFormat ?? "?"}`,
      `texture bytes ${event.textureSize ?? "?"}`,
      `palette bytes ${event.paletteSize ?? "?"}`,
      `4x4 index bytes ${event.paletteIndexSize ?? "?"}`,
      event.fallbackReason ? `fallback: ${event.fallbackReason}` : "decoded texture",
    ].join(" / ");
    if (!archive) warnings.push({ frame: event.frame, command: event.command, message: `SPA ${event.spaId} was not loaded for event debug` });
    else if (!resource) warnings.push({ frame: event.frame, command: event.command, message: `SPA ${event.spaId} resource ${event.resourceId} is missing; using archive fallback resource` });
  }
}

export async function loadMoveSpaArchive(project: ProjectState, spaId: number): Promise<SpaArchive> {
  let cache = projectSpaCache.get(project);
  if (!cache) {
    cache = new Map();
    projectSpaCache.set(project, cache);
  }
  const cached = cache.get(spaId);
  if (cached) return cached;
  const promise = loadMoveSpaArchiveUncached(project, spaId);
  cache.set(spaId, promise);
  return promise;
}

export function invalidateMoveSpaArchiveCache(project: ProjectState, spaId?: number): void {
  const cache = projectSpaCache.get(project);
  if (!cache) return;
  if (spaId === undefined) cache.clear();
  else cache.delete(spaId);
}

export async function loadMoveBackground(project: ProjectState, backgroundId: number): Promise<NitroBackgroundImage> {
  let cache = projectBackgroundCache.get(project);
  if (!cache) {
    cache = new Map();
    projectBackgroundCache.set(project, cache);
  }
  const cached = cache.get(backgroundId);
  if (cached) return cached;
  const promise = loadMoveBackgroundUncached(project, backgroundId);
  cache.set(backgroundId, promise);
  return promise;
}

export function invalidateMoveBackgroundCache(project: ProjectState, backgroundId?: number): void {
  const cache = projectBackgroundCache.get(project);
  if (!cache) return;
  if (backgroundId === undefined) cache.clear();
  else cache.delete(backgroundId);
}

function expandScript(
  project: ProjectState,
  moveId: number,
  label: string,
  commands: ParsedMoveAnimationCommand[],
  startFrame: number,
  depth: number,
  maxDepth: number,
  activeCalls: Set<string>,
  timeline: MoveAnimationTimelineEvent[],
  warnings: MoveAnimationPreviewWarning[],
  spaArchives: ReadonlyMap<number, SpaArchive>,
  pending: PendingTaskState,
): number {
  let frame = startFrame;
  const loadedSpaIds = new Set<number>();
  let formation = false;
  for (const command of commands) {
    // The formation runs on display ticks. The battle VM also spends a
    // tick dispatching each visual command, including Wait itself. Audio
    // cues run in a separate container with their own offsets.
    if (formation && command.name !== "PlaySound" && command.name !== "AudioContainer") frame++;
    if (command.name === "Wait") {
      timeline.push(makeEvent(command, frame, "supported", `Wait ${command.params[0] ?? 0} frame(s)`, { sourceMoveId: moveId }));
      frame += Math.max(0, command.params[0] ?? 0);
      continue;
    }

    if (WAIT_FOR_PENDING_COMMANDS.has(command.name)) {
      const event = makeEvent(command, frame, "supported", `${command.name} wait`, { sourceMoveId: moveId });
      timeline.push(event);
      frame = waitForTaskChannel(command.params[0] ?? 0, frame, pending, timeline);
      continue;
    }

    if (command.name === "LoadSPA") {
      const spaId = convertParticleDatId(command.params[0]);
      loadedSpaIds.add(spaId);
      const event = makeEvent(command, frame, "supported", `Load SPA ${spaId}`, { spaId, sourceMoveId: moveId });
      timeline.push(event);
      continue;
    }

    if (SPA_COMMANDS.has(command.name)) {
      const spaId = convertParticleDatId(command.params[0]);
      const resourceId = command.params[1] ?? 0;
      const event = makeEvent(command, frame, "supported", `${command.name} SPA ${spaId} resource ${resourceId}`, {
          spaId,
          resourceId,
          sourceMoveId: moveId,
      });
      const archive = spaArchives.get(spaId);
      const resource = archive?.resources[resourceId] ?? archive?.resources[0];
      if (resource) event.taskDuration = splEmitterDurationFrames(event, resource);
      if (resource?.tide?.clock) {
        formation = true;
        // Emission is shown on a common clock, but the camera was already
        // active while the game loaded and dispatched this bank.
        for (let i = timeline.length - 1; i >= 0 && timeline[i].frame === frame; --i) {
          const previous = timeline[i];
          if (previous.command === "MoveCamera" && previous.params[0] === 1 && previous.params[4] === 8) {
            previous.formationPanLead = timeline.length - i + 2;
            break;
          }
        }
      }
      timeline.push(event);
      pending.particle = Math.max(pending.particle, frame + eventDuration(event));
      if (!loadedSpaIds.has(spaId)) warnings.push({ frame, command: command.name, message: `${command.name} references SPA ${spaId} before LoadSPA registered it` });
      continue;
    }

    if (command.name === "LoadBackground") {
      const backgroundId = command.params[0] ?? 0;
      const event = makeEvent(command, frame, "supported", `Load background ${backgroundId}`, { backgroundId, sourceMoveId: moveId });
      timeline.push(event);
      continue;
    }

    if (BACKGROUND_RENDER_COMMANDS.has(command.name)) {
      const event = makeEvent(command, frame, "supported", backgroundEventMessage(command), { sourceMoveId: moveId, backgroundId: command.params[0] });
      timeline.push(event);
      if (command.name === "ChangeBackgroundColor") pending.paletteEffect = Math.max(pending.paletteEffect, frame + eventDuration(event));
      else pending.background = Math.max(pending.background, frame + eventDuration(event));
      continue;
    }

    if (BACKGROUND_MARKER_COMMANDS.has(command.name)) {
      const event = makeEvent(command, frame, "marker", backgroundEventMessage(command), { sourceMoveId: moveId, backgroundId: command.params[0] });
      timeline.push(event);
      pending.background = Math.max(pending.background, frame + eventDuration(event));
      continue;
    }

    if (command.name === "PlayPokemonCry" && isPreviewableAttackerCry(command.params)) {
      timeline.push(makeEvent(command, frame, "supported", "Play attacker cry", { sourceMoveId: moveId }));
      continue;
    }

    if (CAMERA_COMMANDS.has(command.name)) {
      const event = makeEvent(command, frame, "supported", cameraEventMessage(command), { sourceMoveId: moveId });
      if (formation && event.command === "MoveCamera" && event.params[0] === 1 && event.params[4] === 8) {
        event.formationPanLead = 0;
      }
      timeline.push(event);
      pending.camera = Math.max(pending.camera, frame + eventDuration(event));
      continue;
    }

    if (isGen5BattleSpriteCommand(command.name)) {
      const visualNoop = command.name === "PokemonBlinkFlag";
      const event = makeEvent(command, frame, visualNoop ? "marker" : "supported", spriteEventMessage(command), { sourceMoveId: moveId });
      timeline.push(event);
      continue;
    }

    if (command.name === "CallMoveAnimation") {
      const calledMoveId = command.params[0] ?? 0;
      timeline.push(makeEvent(command, frame, "marker", `Call move animation ${calledMoveId}`, { sourceMoveId: moveId }));
      const callKey = String(calledMoveId);
      if (depth >= maxDepth) {
        warnings.push({ frame, command: command.name, message: `Call depth limit reached at move animation ${calledMoveId}` });
      } else if (activeCalls.has(callKey)) {
        warnings.push({ frame, command: command.name, message: `Recursive call skipped for move animation ${calledMoveId}` });
      } else {
        try {
          const called = parseMoveAnimationScript(decompileMoveAnimationFile(project, calledMoveId));
          const calledLabel = called.headerLabels[0] ?? called.labelOrder[0];
          if (calledLabel) {
            activeCalls.add(callKey);
            frame = expandScript(project, calledMoveId, calledLabel, called.scripts.get(calledLabel) ?? [], frame, depth + 1, maxDepth, activeCalls, timeline, warnings, spaArchives, pending);
            activeCalls.delete(callKey);
          }
        } catch (error) {
          warnings.push({ frame, command: command.name, message: `Could not follow CallMoveAnimation ${calledMoveId}: ${error instanceof Error ? error.message : String(error)}` });
        }
      }
      break;
    }

    if (MARKER_COMMANDS.has(command.name)) {
      timeline.push(makeEvent(command, frame, "marker", `${command.name} marker`, { sourceMoveId: moveId }));
      if (command.ends) break;
      continue;
    }

    timeline.push(makeEvent(command, frame, "unsupported", `${command.name} is not simulated in the MVP preview`, { sourceMoveId: moveId }));
    warnings.push({ frame, command: command.name, message: `${command.name} is shown as a timeline marker only` });
    if (command.ends) break;
  }
  return frame;
}

function convertParticleDatId(datId: number): number {
  // Ball/capture particle archives can be remapped by battle item state. The
  // browser preview has no battle item context, so the base datID is the most
  // faithful deterministic value here.
  return datId;
}

function makeEvent(
  command: ParsedMoveAnimationCommand,
  frame: number,
  status: MoveAnimationTimelineEvent["status"],
  message: string,
  extra: Partial<MoveAnimationTimelineEvent> = {},
): MoveAnimationTimelineEvent {
  return {
    id: `${extra.sourceMoveId ?? ""}:${command.label}:${frame}:${command.opcode}:${command.params.join("_")}`,
    frame,
    label: command.label,
    command: command.name,
    params: command.params,
    status,
    message,
    commandIndex: command.index,
    ...extra,
  };
}

function eventDuration(event: MoveAnimationTimelineEvent): number {
  if (event.taskDuration !== undefined) return Math.max(1, event.taskDuration);
  if (event.command === "Wait") return Math.max(1, event.params[0] ?? 1);
  if (CAMERA_COMMANDS.has(event.command)) return cameraEventDuration(event);
  if (event.effectKind === "spa" || SPA_COMMANDS.has(event.command)) return 45;
  if (event.command === "MoveBackground" || event.command === "BackgroundAlpha") return Math.max(1, event.params[3] ?? 1, event.params[5] ?? 1);
  if (event.command === "ChangeBackgroundColor") return Math.max(1, event.params[3] ?? 0, Math.abs((event.params[2] ?? 0) - (event.params[1] ?? 0)));
  if (event.command === "ShakeScreen") return Math.max(1, event.params[event.params.length - 1] ?? 1);
  return 1;
}

function spriteEventMessage(command: ParsedMoveAnimationCommand): string {
  const target = command.params[0] ?? 0;
  if (command.name === "ShakeSprite") return `Move sprite selector ${target}`;
  if (command.name === "MoveSprite") return `Orbit sprite selector ${target}`;
  if (command.name === "PokemonSineMove") return `Sine-move sprite selector ${target}`;
  if (command.name === "DistortSprite") return `Scale sprite selector ${target}`;
  if (command.name === "TiltSprite") return `Rotate sprite selector ${target}`;
  if (command.name === "SpriteOpacity") return `Adjust sprite opacity selector ${target}`;
  if (command.name === "PokemonMosaic") return `Apply sprite mosaic selector ${target}`;
  if (command.name === "PokemonBlinkFlag") return `Sprite blink timing selector ${target}; static preview image unchanged`;
  if (command.name === "FreezeSprite") return `PWAN/cell playback flag ${command.params[1] ?? 0} for selector ${target}`;
  if (command.name === "ChangeColor") return `Fade sprite palette selector ${target}`;
  if (command.name === "ChangeVisibility") return `Change sprite visibility selector ${target}`;
  if (command.name === "PokemonShadowVanish") return `Change sprite shadow visibility selector ${target}`;
  if (command.name === "PokemonShadowScale") return `Scale sprite shadow selector ${target}`;
  if (command.name === "DeletePokemon") return `Delete sprite selector ${target}`;
  return `${command.name} sprite command`;
}

function cameraEventMessage(command: ParsedMoveAnimationCommand): string {
  if (command.name === "MoveCamera") return `Move camera to preset ${command.params[1] ?? 0}`;
  if (command.name === "AdjustCamera") return "Move camera to explicit position";
  if (command.name === "CameraMoveAngle") return `Move camera by angles ${command.params[1] ?? 0}, ${command.params[2] ?? 0}`;
  if (command.name === "CameraProjection") return `Camera projection ${command.params[0] ?? 0}`;
  if (command.name === "CameraPosPush") return "Reset/save camera position";
  if (command.name === "ShakeScreen") return `Shake camera for ${cameraEventDuration({ command: command.name, params: command.params })} frame(s)`;
  return `${command.name} camera`;
}

function backgroundEventMessage(command: ParsedMoveAnimationCommand): string {
  if (command.name === "MoveBackground") return `Move background by ${command.params[1] ?? 0}, ${command.params[2] ?? 0}`;
  if (command.name === "DistortBackground") return `Raster background scroll type ${command.params[0] ?? 0}`;
  if (command.name === "BackgroundPaletteAnimation") return `Background palette animation ${command.params[0] ?? 0}`;
  if (command.name === "BackgroundPriority") return `Background priority ${command.params[0] ?? 0}`;
  if (command.name === "BackgroundAlpha") return `Background alpha ${command.params[2] ?? 0}`;
  if (command.name === "ChangeBackgroundColor") return `Background palette fade to ${formatRgb(command.params)}`;
  if (command.name === "ApplyBackground") return `${(command.params[1] ?? 0) === 0 ? "Show" : "Hide"} background layer ${command.params[0] ?? 0}`;
  return `${command.name} marker`;
}

function formatRgb(params: number[]): string {
  const packed = params[4] ?? 0;
  const [r, g, b] = params.length >= 7 ? [params[4] ?? 0, params[5] ?? 0, params[6] ?? 0] : [packed & 0x1f, (packed >>> 5) & 0x1f, (packed >>> 10) & 0x1f];
  return `rgb555(${r}, ${g}, ${b})`;
}

async function loadMoveSpaArchiveUncached(project: ProjectState, spaId: number): Promise<SpaArchive> {
  const loadedStore = project.narcs.move_spas;
  if (loadedStore) {
    const bytes = loadedStore.rawFiles[spaId];
    if (!bytes) throw new Error(`Move SPA ${spaId} does not exist in the loaded move_spas NARC`);
    return parseSpaArchive(bytes);
  }

  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Original ROM bytes are unavailable. Reload the ROM to preview move particles.");
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const narc = new NARC(rom.getFileByName(MOVE_SPA_PATH));
  const bytes = narc.files[spaId];
  if (!bytes) throw new Error(`Move SPA ${spaId} does not exist in ${MOVE_SPA_PATH}`);
  return parseSpaArchive(bytes);
}

async function loadMoveBackgroundUncached(project: ProjectState, backgroundId: number): Promise<NitroBackgroundImage> {
  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Original ROM bytes are unavailable. Reload the ROM to preview move backgrounds.");
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const backgroundPath = moveBackgroundArchivePath(project.session.baseRom === "BW" ? "BW" : "BW2");
  const fileId = rom.fileId(backgroundPath);
  const archiveBytes = getRomFileBytes(project, rom, fileId);
  if (!archiveBytes) throw new Error(`Move-background archive ${backgroundPath} is missing.`);
  const narc = new NARC(archiveBytes);
  const screen = narc.files[backgroundId];
  const characters = narc.files[backgroundId + 1];
  const palette = narc.files[backgroundId + 2];
  if (!screen || !characters || !palette) throw new Error(`Move background ${backgroundId} is missing its screen/character/palette files in ${backgroundPath}`);
  // The BW/BW2 battle VM loads move-background palettes starting at BG bank 8.
  return parseNitroBackground(backgroundId, screen, characters, palette, {
    paletteBankOffset: 8,
    transparentIndexZero: true,
  });
}
