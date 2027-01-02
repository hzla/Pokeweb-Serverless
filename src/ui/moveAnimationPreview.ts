import { simulateBattleCamera, type BattleCameraState } from "../pokeweb/battleCameraSimulator";
import { TARGET_BATTLE_ANCHOR, USER_BATTLE_ANCHOR } from "../pokeweb/battlePreviewAnchors";
import {
  GEN5_BATTLE_VERTICAL_FOV,
  GEN5_SPRITE_PIXELS_PER_WORLD_UNIT,
  GEN5_PLATFORM_SCALE,
  GEN5_SINGLE_TARGET_POKEMON_POSITION,
  GEN5_SINGLE_TARGET_POKEMON_SCALE,
  GEN5_SINGLE_USER_POKEMON_POSITION,
  GEN5_SINGLE_USER_POKEMON_SCALE,
  GEN5_TARGET_PLATFORM_POSITION,
  GEN5_USER_PLATFORM_POSITION,
} from "../pokeweb/gen5BattleSceneLayout";
import { simulateGen5BattleSprites, type Gen5BattleSpriteActorState } from "../pokeweb/gen5BattleSpriteSimulator";
import type { MoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import { renderNitroBackgroundImage, type NitroBackgroundPaletteAnimation, type NitroPaletteData } from "../pokeweb/nitroBg";
import { nitroCellEffectFrameAt, type NitroCellEffectFrame } from "../pokeweb/nitroCell";
import type { SpaTexture } from "../pokeweb/nitroSpa";
import { simulateSplPreview, type SplFrameParticle } from "../pokeweb/splEmitterSimulator";
import type { RgbaImageData } from "../pokeweb/pokemonSpriteModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { createBattleModelThreeObject, type BattleModelThreeObject } from "./battleBackgroundRenderer";
import { escapeHtml } from "./dom";
import { createMoveAnimationTimelineAudio, extractMoveAnimationSoundCues } from "./moveAnimationTimelineAudio";
import type { PokemonBattleSpriteAnimation } from "../pokeweb/pokemonBattleSpriteAnimation";
import { createPokemonBattleSpriteRenderer } from "./pokemonBattleSpriteRenderer";

type ThreeModule = typeof import("three");

export type MoveAnimationPreviewController = {
  setAudioSuppressed: (suppressed: boolean) => void;
  setFrameCount: (count: number) => void;
  /** Jumps to a frame and pauses playback. */
  seek: (frame: number) => void;
  pause: () => void;
  togglePlaying: () => void;
  destroy: () => void;
};

type MoveAnimationPreviewOptions = {
  framesPerSecond?: 30 | 60;
  initialPlaying?: boolean;
  onParticleFrame?: (canvas: HTMLElement, particles: SplFrameParticle[], camera: import("three").PerspectiveCamera) => void;
  /** Called when a timeline row is clicked (after the preview seeks to it). */
  onTimelineSelect?: (event: MoveAnimationPreview["timeline"][number], index: number) => void;
  onPhaseChange?: (phaseIndex: number) => void;
  audio?: {
    project: ProjectState;
    initialEnabled?: boolean;
    onEnabledChange?: (enabled: boolean) => void;
  };
};

/**
 * WebGL contexts are expensive to create and Chrome caps how many can be alive, so previews hand
 * their renderers back here instead of disposing them. A reused renderer also keeps its compiled
 * shaders, which makes the next preview's first frame cheap.
 */
type RendererKind = "stage" | "environment";
const RENDERER_POOL_LIMIT = 2;
const rendererPool: Record<RendererKind, import("three").WebGLRenderer[]> = { stage: [], environment: [] };

function acquireRenderer(THREE: ThreeModule, kind: RendererKind): import("three").WebGLRenderer {
  while (rendererPool[kind].length) {
    const pooled = rendererPool[kind].pop()!;
    if (!pooled.getContext().isContextLost()) return pooled;
    pooled.dispose();
  }
  return kind === "stage"
    ? new THREE.WebGLRenderer({ antialias: true, alpha: true })
    : new THREE.WebGLRenderer({ antialias: false, alpha: false });
}

function releaseRenderer(kind: RendererKind, renderer: import("three").WebGLRenderer): void {
  renderer.domElement.remove();
  renderer.renderLists.dispose();
  if (rendererPool[kind].length < RENDERER_POOL_LIMIT && !renderer.getContext().isContextLost()) {
    rendererPool[kind].push(renderer);
    return;
  }
  renderer.dispose();
  renderer.forceContextLoss();
}

export async function installMoveAnimationPreview(
  host: HTMLElement,
  preview: MoveAnimationPreview,
  options: MoveAnimationPreviewOptions = {},
): Promise<MoveAnimationPreviewController> {
  const THREE = await import("three");
  const rendererHost = document.createElement("div");
  rendererHost.className = "move-animation-preview-stage";
  const backgroundCanvas = document.createElement("canvas");
  backgroundCanvas.className = "move-animation-preview-bg";
  const initialPlaying = options.initialPlaying ?? true;
  const initialAudioEnabled = options.audio?.initialEnabled ?? false;
  host.innerHTML = renderPreviewShell(preview, initialPlaying, Boolean(options.audio), initialAudioEnabled);
  const canvasHost = host.querySelector<HTMLElement>(".move-animation-preview-canvas");
  canvasHost?.append(backgroundCanvas, rendererHost);

  const view = createMoveAnimationStage(THREE, preview, backgroundCanvas, rendererHost);
  let frame = 0;
  let speed = 1;
  let playing = initialPlaying;
  let loop = true;
  let raf = 0;
  let lastTime = performance.now();
  let disposed = false;
  let audioEnableSerial = 0;
  let audioSuppressed = false;
  const timelineAudio = options.audio ? createMoveAnimationTimelineAudio(
    options.audio.project, preview.timeline, options.framesPerSecond, preview.battleEnvironment?.userSpeciesId,
  ) : undefined;

  const playButton = host.querySelector<HTMLButtonElement>(".move-preview-play");
  const restartButton = host.querySelector<HTMLButtonElement>(".move-preview-restart");
  const frameSlider = host.querySelector<HTMLInputElement>(".move-preview-frame");
  const speedSelect = host.querySelector<HTMLSelectElement>(".move-preview-speed");
  const phaseSelect = host.querySelector<HTMLSelectElement>(".move-preview-phase");
  const loopInput = host.querySelector<HTMLInputElement>(".move-preview-loop");
  const audioInput = host.querySelector<HTMLInputElement>(".move-preview-audio");
  const audioStatus = host.querySelector<HTMLElement>(".move-preview-audio-status");
  const frameLabel = host.querySelector<HTMLElement>(".move-preview-frame-label");

  const setAudioEnabled = (enabled: boolean, persist: boolean): void => {
    const serial = ++audioEnableSerial;
    if (audioInput) audioInput.checked = enabled;
    if (persist) options.audio?.onEnabledChange?.(enabled);
    if (!enabled) {
      if (audioStatus) {
        audioStatus.textContent = "Off";
        audioStatus.classList.remove("-error");
      }
      timelineAudio?.disable();
      return;
    }
    if (!timelineAudio) return;
    if (audioStatus) {
      audioStatus.textContent = "Loading…";
      audioStatus.classList.remove("-error");
    }
    void timelineAudio
      .enable()
      .then((result) => {
        if (disposed || serial !== audioEnableSerial || !audioInput?.checked) return;
        if (audioStatus) {
          if (result.cueCount === 0) audioStatus.textContent = "No sounds";
          else if (result.failedSequenceCount > 0) audioStatus.textContent = `${result.cueCount} cues · ${result.failedSequenceCount} unavailable`;
          else audioStatus.textContent = `${result.cueCount} cue${result.cueCount === 1 ? "" : "s"} ready`;
        }
        if (playing && !audioSuppressed) timelineAudio.startAtFrame(frame, speed);
      })
      .catch((error) => {
        if (disposed || serial !== audioEnableSerial) return;
        if (audioInput) audioInput.checked = false;
        options.audio?.onEnabledChange?.(false);
        timelineAudio.disable();
        if (audioStatus) {
          audioStatus.textContent = error instanceof Error ? error.message : String(error);
          audioStatus.classList.add("-error");
        }
      });
  };

  const timeline = createTimelineTracker(host);
  const setFrame = (nextFrame: number) => {
    frame = Math.max(0, Math.min(preview.frameCount, nextFrame));
    if (frameSlider) frameSlider.value = String(Math.round(frame));
    if (frameLabel) frameLabel.textContent = `${Math.round(frame)} / ${preview.frameCount}`;
    timeline.update(frame);
  };
  const pause = () => {
    playing = false;
    if (playButton) playButton.textContent = "Play";
    timelineAudio?.stop();
  };
  const togglePlaying = () => {
    playing = !playing;
    if (playButton) playButton.textContent = playing ? "Pause" : "Play";
    if (playing && frame >= preview.frameCount) setFrame(0);
    if (playing && !audioSuppressed) timelineAudio?.startAtFrame(frame, speed);
    else timelineAudio?.stop();
  };

  playButton?.addEventListener("click", togglePlaying);
  host.querySelector<HTMLElement>(".move-animation-preview-timeline")?.addEventListener("click", (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(".move-animation-preview-event");
    if (!row) return;
    const index = Number(row.dataset.eventIndex);
    const timelineEvent = preview.timeline[index];
    if (!timelineEvent) return;
    pause();
    setFrame(timelineEvent.frame);
    timeline.select(row);
    options.onTimelineSelect?.(timelineEvent, index);
  });
  restartButton?.addEventListener("click", () => {
    setFrame(0);
    if (playing && !audioSuppressed) timelineAudio?.startAtFrame(0, speed);
    else timelineAudio?.stop();
  });
  frameSlider?.addEventListener("input", () => {
    playing = false;
    if (playButton) playButton.textContent = "Play";
    timelineAudio?.stop();
    setFrame(Number(frameSlider.value));
  });
  speedSelect?.addEventListener("change", () => {
    speed = Number(speedSelect.value) || 1;
    timelineAudio?.setPlaybackSpeed(speed);
  });
  phaseSelect?.addEventListener("change", () => {
    const phaseIndex = Number.parseInt(phaseSelect.value, 10);
    if (!Number.isInteger(phaseIndex) || phaseIndex === (preview.phaseIndex ?? 0)) return;
    playing = false;
    timelineAudio?.stop();
    options.onPhaseChange?.(phaseIndex);
  });
  loopInput?.addEventListener("change", () => {
    loop = loopInput.checked;
  });
  audioInput?.addEventListener("change", () => {
    setAudioEnabled(audioInput.checked, true);
  });
  if (initialAudioEnabled) setAudioEnabled(true, false);

  const resize = () => {
    const rect = rendererHost.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    view.resize(width, height);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(rendererHost);
  resize();

  const destroy = () => {
    if (disposed) return;
    disposed = true;
    audioEnableSerial += 1;
    window.cancelAnimationFrame(raf);
    observer.disconnect();
    timelineAudio?.destroy();
    view.destroy();
    host.innerHTML = "";
  };
  const tick = (now: number) => {
    if (disposed) return;
    // A page re-render can drop the host without calling destroy; stop rendering and free the GL context.
    if (!host.isConnected) {
      destroy();
      return;
    }
    const elapsed = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;
    if (playing) {
      const previousFrame = frame;
      const nextFrame = frame + elapsed * (options.framesPerSecond ?? 30) * speed;
      if (nextFrame >= preview.frameCount) {
        if (loop) {
          setFrame(0);
          if (!audioSuppressed) timelineAudio?.startAtFrame(0, speed);
        } else {
          setFrame(preview.frameCount);
          if (!audioSuppressed) timelineAudio?.advance(previousFrame, preview.frameCount, speed);
          playing = false;
          if (playButton) playButton.textContent = "Play";
        }
      } else {
        setFrame(nextFrame);
        if (!audioSuppressed) timelineAudio?.advance(previousFrame, nextFrame, speed);
      }
    }
    const particles = view.draw(frame);
    if (canvasHost && particles) options.onParticleFrame?.(canvasHost, particles, view.camera);
    raf = window.requestAnimationFrame(tick);
  };
  setFrame(0);
  raf = window.requestAnimationFrame(tick);

  return {
    setAudioSuppressed: (suppressed) => {
      audioSuppressed = suppressed;
      if (suppressed) timelineAudio?.stop();
      else if (playing && audioInput?.checked) timelineAudio?.startAtFrame(frame, speed);
    },
    setFrameCount: (count) => {
      if (count === preview.frameCount) return;
      preview.frameCount = count;
      if (frameSlider) frameSlider.max = String(count);
      setFrame(frame);
    },
    seek: (nextFrame) => {
      pause();
      setFrame(nextFrame);
    },
    pause,
    togglePlaying,
    destroy,
  };
}

/** Shared editor and frame-by-frame comparison renderer. */
export function createMoveAnimationStage(
  THREE: ThreeModule,
  preview: MoveAnimationPreview,
  backgroundCanvas: HTMLCanvasElement,
  rendererHost: HTMLElement,
) {
  const renderer = acquireRenderer(THREE, "stage");
  renderer.setPixelRatio(preview.mega ? 1 : Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  const sampling = preview.mega ? "pixelated" : "";
  renderer.domElement.style.imageRendering = sampling;
  backgroundCanvas.style.imageRendering = sampling;
  rendererHost.append(renderer.domElement);

  const scene = new THREE.Scene();
  const swappedSides = previewSwappedSides(preview);
  const initialCameraState = simulateBattleCamera(preview.timeline, 0, swappedSides);
  const camera = new THREE.PerspectiveCamera(initialCameraState.fov, 1, 0.1, 500);
  applyCameraState(camera, initialCameraState);
  scene.add(new THREE.AmbientLight(0xffffff, 1));
  const stage = makeStage(THREE, preview);
  if (!preview.isolatedEmitter) scene.add(stage.group);

  const effectRoot = new THREE.Group();
  scene.add(effectRoot);
  const effects = createEffects(THREE, preview, effectRoot, camera, stage.actors);
  const background = createBackgroundController(THREE, preview, backgroundCanvas);

  let lastFrame = -1;
  let lastRevision: number | undefined;
  const resize = (width: number, height: number) => {
    if (preview.mega) {
      width = 256;
      height = 192;
      lastFrame = -1;
    }
    renderer.setSize(width, height, false);
    background.resize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const draw = (frame: number) => {
    if (preview.mega) {
      frame = Math.round(frame);
      if (frame === lastFrame && lastRevision === preview.mega.editRevision) return;
      lastRevision = preview.mega.editRevision;
      lastFrame = frame;
    }
    const cameraState = simulateBattleCamera(preview.timeline, preview.mega ? Math.max(1, frame) : frame, swappedSides);
    if (preview.mega) cameraState.fov = GEN5_BATTLE_VERTICAL_FOV;
    background.update(frame, cameraState);
    applyCameraState(camera, cameraState);
    const particles = effects.update(frame);
    renderer.render(scene, camera);
    return particles;
  };
  const destroy = () => {
    effects.destroy();
    background.destroy();
    stage.destroy();
    releaseRenderer("stage", renderer);
  };
  return { resize, draw, destroy, camera };
}

export function renderMoveBackgroundPreviewCanvas(canvas: HTMLCanvasElement, background: NonNullable<MoveAnimationPreview["backgrounds"] extends Map<number, infer T> ? T : never>): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const width = 256;
  const height = 192;
  canvas.width = width;
  canvas.height = height;
  context.clearRect(0, 0, width, height);
  if (background.hasTransparency) {
    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
  }
  drawTiledBackground(context, makeBackgroundImageData(background), width, height, 0, 0, [0, 0, 0], 0, 1);
}

function renderPreviewShell(preview: MoveAnimationPreview, initialPlaying: boolean, audioAvailable: boolean, initialAudioEnabled: boolean): string {
  const phaseCount = preview.phaseCount ?? 1;
  const phaseIndex = preview.phaseIndex ?? 0;
  return `
    <div class="move-animation-preview">
      <div class="move-animation-preview-controls">
        <button class="script-btn move-preview-play" type="button">${initialPlaying ? "Pause" : "Play"}</button>
        <button class="script-btn move-preview-restart" type="button">Restart</button>
        <label class="move-preview-frame-wrap">Frame <span class="move-preview-frame-track"><input class="move-preview-frame" type="range" min="0" max="${preview.frameCount}" value="0">${renderSoundMarks(preview)}</span></label>
        <span class="move-preview-frame-label">0 / ${preview.frameCount}</span>
        ${
          phaseCount > 1
            ? `<label>Phase
                <select class="move-preview-phase" aria-label="Animation phase">
                  ${Array.from({ length: phaseCount }, (_, index) => `<option value="${index}"${index === phaseIndex ? " selected" : ""}>${escapeHtml(preview.phaseLabels?.[index] ?? String(index + 1))}</option>`).join("")}
                </select>
              </label>`
            : ""
        }
        <label>Speed
          <select class="move-preview-speed">
            <option value="0.25">0.25x</option>
            <option value="0.5">0.5x</option>
            <option value="1" selected>1x</option>
            <option value="2">2x</option>
          </select>
        </label>
        <label><input class="move-preview-loop" type="checkbox" checked> Loop</label>
        ${
          audioAvailable
            ? `<label class="move-preview-audio-toggle" title="Play the move script's sound cues in sync with the preview"><input class="move-preview-audio" type="checkbox"${initialAudioEnabled ? " checked" : ""}> Audio <span class="move-preview-audio-status" aria-live="polite">${initialAudioEnabled ? "Loading…" : "Off"}</span></label>`
            : ""
        }
      </div>
      <div class="move-animation-preview-grid">
        <div class="move-animation-preview-canvas"></div>
        <div class="move-animation-preview-side">
          <div class="move-animation-preview-timeline">
            ${preview.timeline
              .map(
                (event, index) => `
                  <div class="move-animation-preview-event -${event.status}${event.command === "PlaySound" ? " -sound" : ""}" data-frame="${event.frame}" data-event-index="${index}">
                    <span>${event.frame}</span>
                    <strong>${escapeHtml(event.command)}</strong>
                    <small>${escapeHtml(event.message)}</small>
                    ${event.debug ? `<code>${escapeHtml(event.debug)}</code>` : ""}
                  </div>
                `,
              )
              .join("")}
          </div>
        </div>
      </div>
    </div>
  `;
}

type StageActor = {
  sprite: import("three").Sprite;
  shadow?: import("three").Mesh;
  base: [number, number, number];
  anchorBase: [number, number, number];
  baseScale: [number, number, number];
  textureCache: Map<string, import("three").Texture>;
  textureForState: (state: Gen5BattleSpriteActorState) => import("three").Texture | undefined;
};

type StageActors = {
  user: StageActor;
  evolved?: StageActor;
  target: StageActor;
};

function makeStage(THREE: ThreeModule, preview: MoveAnimationPreview): { group: import("three").Group; actors: StageActors; destroy: () => void } {
  const group = new THREE.Group();
  if (!preview.battleEnvironment) {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(78, 48),
      new THREE.MeshBasicMaterial({ color: 0x2b3140, transparent: true, opacity: 0.08, side: THREE.DoubleSide }),
    );
    floor.rotation.x = -Math.PI / 2;
    group.add(floor);
    const grid = new THREE.GridHelper(78, 13, 0x50c3a5, 0x45495c);
    for (const material of Array.isArray(grid.material) ? grid.material : [grid.material]) {
      material.transparent = true;
      material.opacity = 0.18;
    }
    grid.position.y = 0.02;
    group.add(grid);
  }
  const environment = preview.battleEnvironment;
  const actorSprites = preview.actorSprites;
  const usesGen5Actors = Boolean(environment || actorSprites);
  const swappedSides = previewSwappedSides(preview);
  const userPosition = usesGen5Actors ? (swappedSides ? GEN5_SINGLE_TARGET_POKEMON_POSITION : GEN5_SINGLE_USER_POKEMON_POSITION) : USER_BATTLE_ANCHOR;
  const targetPosition = usesGen5Actors ? (swappedSides ? GEN5_SINGLE_USER_POKEMON_POSITION : GEN5_SINGLE_TARGET_POKEMON_POSITION) : TARGET_BATTLE_ANCHOR;
  const userScale = usesGen5Actors ? (swappedSides ? GEN5_SINGLE_TARGET_POKEMON_SCALE : GEN5_SINGLE_USER_POKEMON_SCALE) : 1.12;
  const targetScale = usesGen5Actors ? (swappedSides ? GEN5_SINGLE_USER_POKEMON_SCALE : GEN5_SINGLE_TARGET_POKEMON_SCALE) : 0.92;
  const sourceUserImage = environment?.userSprite ?? actorSprites?.userSprite;
  const sourceTargetImage = environment?.targetSprite ?? actorSprites?.targetSprite;
  const userImage = swappedSides ? sourceTargetImage : sourceUserImage;
  const targetImage = swappedSides ? sourceUserImage : sourceTargetImage;
  const sourceUserAnimation = environment?.userAnimation ?? actorSprites?.userAnimation;
  const sourceTargetAnimation = environment?.targetAnimation ?? actorSprites?.targetAnimation;
  const userAnimation = swappedSides ? sourceTargetAnimation : sourceUserAnimation;
  const targetAnimation = swappedSides ? sourceUserAnimation : sourceTargetAnimation;
  const userMade = makeActor(THREE, "USER", userPosition[0], userPosition[2], userScale, 0x6fc9ff, userImage, usesGen5Actors ? userPosition[1] : 0);
  const targetMade = makeActor(THREE, "TARGET", targetPosition[0], targetPosition[2], targetScale, 0xff9f65, targetImage, usesGen5Actors ? targetPosition[1] : 0);
  const user = makeStageActor(THREE, userMade, userPosition, userImage, usesGen5Actors, userAnimation, userScale);
  const target = makeStageActor(THREE, targetMade, targetPosition, targetImage, usesGen5Actors, targetAnimation, targetScale);
  if (user.shadow) group.add(user.shadow);
  if (target.shadow) group.add(target.shadow);
  group.add(user.sprite, target.sprite);
  const actors: StageActors = { user, target };
  const form = preview.mega?.form;
  if (form) {
    const made = makeActor(THREE, "USER", userPosition[0], userPosition[2], userScale, 0x6fc9ff, form.image, userPosition[1]);
    actors.evolved = makeStageActor(THREE, made, userPosition, form.image, usesGen5Actors, form.animation, userScale);
    group.add(actors.evolved.sprite);
    if (actors.evolved.shadow) group.add(actors.evolved.shadow);
  }
  return {
    group,
    actors,
    destroy: () => disposeStageGroup(group, actors),
  };
}

type MadeActor = {
  sprite: import("three").Sprite;
  crop?: RgbaCrop;
};

function makeActor(
  THREE: ThreeModule,
  label: string,
  x: number,
  z: number,
  scale: number,
  color: number,
  image?: RgbaImageData,
  surfaceY = 0,
): MadeActor {
  const imageTexture = image ? rgbaCanvasTexture(THREE, image) : undefined;
  const texture = imageTexture?.texture ?? labelTexture(THREE, label, color);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      // Transparent sprite pixels must be discarded before the depth write;
      // otherwise the rectangular billboard masks particles behind it.
      alphaTest: 0.01,
    }),
  );
  const height = (imageTexture ? imageTexture.height / GEN5_SPRITE_PIXELS_PER_WORLD_UNIT : 3) * scale;
  const width = imageTexture ? height * (imageTexture.width / Math.max(1, imageTexture.height)) : 5 * scale;
  sprite.position.set(x, surfaceY + height / 2, z);
  sprite.scale.set(width, height, 1);
  return { sprite, crop: imageTexture?.crop };
}

function makeStageActor(
  THREE: ThreeModule,
  made: MadeActor,
  anchor: readonly [number, number, number],
  image: RgbaImageData | undefined,
  withShadow: boolean,
  animation?: PokemonBattleSpriteAnimation,
  scale = 1,
): StageActor {
  const sprite = made.sprite;
  const textureCache = new Map<string, import("three").Texture>();
  if (sprite.material.map) textureCache.set(actorTextureKey(0, [0, 0, 0], 0), sprite.material.map);
  const animated = animation ? createPokemonBattleSpriteRenderer(animation) : undefined;
  animated?.render(0);
  const animationTexture = animation ? rgbaCanvasTexture(THREE, {
    width: animation.width, height: animation.height,
    pixels: new Uint8ClampedArray(animation.width * animation.height * 4),
  }, { minX: 0, minY: 0, maxX: animation.width - 1, maxY: animation.height - 1 }).texture : undefined;
  if (animation && animationTexture && animated) {
    const firstFrame = animated.canvas.getContext("2d")!.getImageData(0, 0, animation.width, animation.height);
    const crop = rgbaContentBounds({ width: firstFrame.width, height: firstFrame.height, pixels: firstFrame.data });
    textureCache.set("animation", animationTexture);
    sprite.material.map = animationTexture;
    // Match the still preview's initial placement, but never recrop/recenter
    // subsequent poses: that would erase bobbing and change apparent scale.
    sprite.center.set(((crop.minX + crop.maxX + 1) / 2 + 1) / (animation.width + 2), 1 - ((crop.minY + crop.maxY + 1) / 2 + 1) / (animation.height + 2));
    sprite.position.set(anchor[0], anchor[1] + (crop.maxY - crop.minY + 3) * scale / GEN5_SPRITE_PIXELS_PER_WORLD_UNIT / 2, anchor[2]);
    sprite.scale.set((animation.width + 2) * scale / GEN5_SPRITE_PIXELS_PER_WORLD_UNIT, (animation.height + 2) * scale / GEN5_SPRITE_PIXELS_PER_WORLD_UNIT, 1);
  }
  const shadow = withShadow && sprite.material.map ? makeActorShadow(THREE, sprite.material.map, sprite.scale) : undefined;
  if (shadow && animation) shadow.geometry.translate(0.5 - sprite.center.x, 0.5 - sprite.center.y, 0);
  let lastAnimationKey: string | undefined;
  const textureForState = (state: Gen5BattleSpriteActorState): import("three").Texture | undefined => {
    if (animated && animationTexture) {
      const key = `${animated.render(state.animationTick)}:${actorTextureKey(state.palette.evy, state.palette.color, state.mosaic)}`;
      if (lastAnimationKey !== key) {
        const canvas = animationTexture.image as HTMLCanvasElement;
        const ctx = canvas.getContext("2d")!;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (state.palette.evy === 0 && state.mosaic === 0) ctx.drawImage(animated.canvas, 1, 1);
        else {
          const pixels = animated.canvas.getContext("2d")!.getImageData(0, 0, animated.canvas.width, animated.canvas.height);
          const transformed = transformActorImage({ width: pixels.width, height: pixels.height, pixels: pixels.data }, state.palette.evy, state.palette.color, state.mosaic);
          ctx.putImageData(new ImageData(new Uint8ClampedArray(transformed.pixels), transformed.width, transformed.height), 1, 1);
        }
        animationTexture.needsUpdate = true;
        lastAnimationKey = key;
      }
      return animationTexture;
    }
    if (!image) return sprite.material.map ?? undefined;
    const key = actorTextureKey(state.palette.evy, state.palette.color, state.mosaic);
    const cached = textureCache.get(key);
    if (cached) return cached;
    const transformed = transformActorImage(image, state.palette.evy, state.palette.color, state.mosaic);
    const texture = rgbaCanvasTexture(THREE, transformed, made.crop).texture;
    textureCache.set(key, texture);
    return texture;
  };
  return {
    sprite,
    shadow,
    base: [sprite.position.x, sprite.position.y, sprite.position.z],
    anchorBase: [anchor[0], anchor[1], anchor[2]],
    baseScale: [sprite.scale.x, sprite.scale.y, sprite.scale.z],
    textureCache,
    textureForState,
  };
}

function makeActorShadow(
  THREE: ThreeModule,
  texture: import("three").Texture,
  scale: import("three").Vector3,
): import("three").Mesh {
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    color: 0x101820,
    transparent: true,
    opacity: 0.5,
    alphaTest: 0.01,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  shadow.rotation.order = "XZY";
  shadow.rotation.x = ((0xc400 - 0x10000) / 0x10000) * Math.PI * 2;
  shadow.scale.copy(scale);
  shadow.renderOrder = -100;
  return shadow;
}

function disposeStageGroup(group: import("three").Group, actors: StageActors): void {
  const textures = new Set<import("three").Texture>();
  for (const actor of Object.values(actors)) {
    for (const texture of actor.textureCache.values()) textures.add(texture);
  }
  group.traverse((object) => {
    const renderable = object as import("three").Mesh;
    renderable.geometry?.dispose();
    const materials = Array.isArray(renderable.material) ? renderable.material : renderable.material ? [renderable.material] : [];
    for (const material of materials) {
      const map = (material as import("three").MeshBasicMaterial).map;
      if (map) textures.add(map);
      material.dispose();
    }
  });
  for (const texture of textures) texture.dispose();
}

function applyCameraState(camera: import("three").PerspectiveCamera, state: BattleCameraState): void {
  camera.fov = state.fov;
  camera.position.set(...state.position);
  camera.lookAt(state.lookAt[0], state.lookAt[1], state.lookAt[2]);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

type EffectRenderer = {
  update: (frame: number) => SplFrameParticle[];
  destroy: () => void;
};

type EffectSprite = {
  mesh: import("three").Mesh;
  material: import("three").MeshBasicMaterial;
};

type CapSprite = {
  sprite: import("three").Sprite;
  material: import("three").SpriteMaterial;
};

function createEffects(
  THREE: ThreeModule,
  preview: MoveAnimationPreview,
  root: import("three").Group,
  camera: import("three").PerspectiveCamera,
  actors: StageActors,
): EffectRenderer {
  const effects: EffectSprite[] = [];
  const cellSprites: EffectSprite[] = [];
  const capSprites: CapSprite[] = [];
  const textureCache = new Map<string, import("three").CanvasTexture>();
  const cellTextureCache = new Map<string, import("three").DataTexture>();
  const fallback = fallbackTexture(THREE);
  const circle = circleTexture(THREE);
  const geometry = new THREE.PlaneGeometry(1, 1);

  const eventsById = new Map(preview.timeline.map(event => [event.id, event]));
  const getTexture = (particle: SplFrameParticle): import("three").CanvasTexture => {
    if (particle.textureKind === "circle") return circle;
    const event = eventsById.get(particle.eventId);
    const archive = event?.spaId === undefined ? undefined : preview.spaArchives.get(event.spaId);
    const texture = archive?.textures[particle.textureIndex] ?? archive?.textures[0];
    if (!texture) return fallback;
    const mapping = spaTextureMapping(particle);
    const key = `${event?.spaId ?? "missing"}:${texture.index}:${mapping.repeatS}:${mapping.repeatT}:${mapping.flipS ? 1 : 0}:${mapping.flipT ? 1 : 0}`;
    const cached = textureCache.get(key);
    if (cached) return cached;
    const decoded = textureFromSpa(THREE, texture, mapping);
    if (preview.mega || preview.orbitGuide) decoded.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, decoded);
    return decoded;
  };

  const ensureSprite = (): EffectSprite => {
    const material = new THREE.MeshBasicMaterial({
      map: fallback,
      transparent: true,
      depthWrite: false,
      opacity: 1,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    const effect = { mesh, material };
    effects.push(effect);
    return effect;
  };

  const update = (frame: number) => {
    updateActors(preview, actors, frame);
    const form = actors.evolved;
    if (form?.sprite.visible) {
      // BW2 tests particles against the battler's anchor. Three.js puts the
      // billboard at its crop centre, which is closer on a tilted camera.
      // Slide it down the view ray and compensate for perspective so its
      // screen footprint stays fixed while the feet set the depth plane.
      const m = camera.matrixWorldInverse.elements;
      const { position, scale } = form.sprite;
      const depth = -(m[2] * position.x + m[6] * position.y + m[10] * position.z + m[14]);
      if (depth > camera.near) {
        const factor = 1 + m[6] * (form.base[1] - form.anchorBase[1]) / depth;
        position.sub(camera.position).multiplyScalar(factor).add(camera.position);
        scale.multiplyScalar(factor);
      }
    }
    const particles = simulateSplPreview(preview, frame);
    if (preview.mega || preview.orbitGuide) {
      // SPL billboards straddle the shell. Use view-space depth so rear
      // segments disappear behind it and the near arcs cross its surface.
      const m = camera.matrixWorldInverse.elements;
      const depth = ({ position: [x, y, z] }: SplFrameParticle) => m[2] * x + m[6] * y + m[10] * z;
      particles.sort((a, b) => depth(a) - depth(b));
    }
    for (let index = 0; index < particles.length; index += 1) {
      const particle = particles[index];
      const effect = effects[index] ?? ensureSprite();
      const texture = getTexture(particle);
      effect.mesh.visible = particle.alpha > 0.01;
      effect.mesh.renderOrder = (preview.mega ? 1 : 0) + index * 10 + particle.renderLayer;
      applyParticleTransform(THREE, effect.mesh, particle, camera, Boolean(preview.battleEnvironment || preview.isolatedEmitter));
      effect.material.map = texture;
      effect.material.color.setRGB(particle.color[0], particle.color[1], particle.color[2]);
      if (preview.mega || preview.orbitGuide) {
        effect.material.color.convertSRGBToLinear();
        if (particle.screenWash) {
          // DoSPAAnimation2 uses a screen plane. Project the origin, then
          // draw at 32 px per unit regardless of the transforming side.
          const ndc = new THREE.Vector3(...particle.position).project(camera);
          const unitsPerPixel = 2 * Math.tan(camera.fov * Math.PI / 360) / 192;
          const center = new THREE.Vector3(ndc.x * 128 * unitsPerPixel, ndc.y * 96 * unitsPerPixel, -1);
          effect.mesh.matrix.copy(camera.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(...center.toArray()))
            .scale(new THREE.Vector3(particle.sourceScaleX * 32 * unitsPerPixel, particle.sourceScaleY * 32 * unitsPerPixel, 1));
          effect.mesh.renderOrder = 100000;
        }
      }
      effect.material.opacity = particle.alpha;
      if (!preview.mega) effect.material.needsUpdate = true;
    }
    for (let index = particles.length; index < effects.length; index += 1) effects[index].mesh.visible = false;
    const cells = visibleCellEffects(preview, frame);
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index];
      const effect = cellSprites[index] ?? ensureCellSprite();
      const texture = getCellTexture(cell.effect.id, cell.sequenceIndex, cell.frame);
      effect.mesh.visible = cell.opacity > 0.01;
      effect.mesh.renderOrder = 50000 + index;
      effect.mesh.position.set(cell.position[0], cell.position[1], cell.position[2]);
      effect.mesh.quaternion.copy(camera.quaternion);
      effect.mesh.rotateZ(cell.rotation);
      effect.mesh.scale.set(cell.frame.width * cell.scale[0] * 0.18, cell.frame.height * cell.scale[1] * 0.18, 1);
      effect.material.map = texture;
      effect.material.color.setRGB(1, 1, 1);
      effect.material.opacity = cell.opacity;
      effect.material.needsUpdate = true;
    }
    for (let index = cells.length; index < cellSprites.length; index += 1) cellSprites[index].mesh.visible = false;
    const caps = visibleCapEffects(preview, frame);
    for (let index = 0; index < caps.length; index += 1) {
      const cap = caps[index];
      const sprite = capSprites[index] ?? ensureCapSprite();
      const source = actors[cap.source];
      sprite.material.map = getCapTexture(cap.source);
      sprite.sprite.position.set(source.base[0], source.base[1], source.base[2] + 0.35 + index * 0.02);
      const mosaicScale = 1 + Math.max(0, cap.state.mosaic) * 0.015;
      sprite.sprite.scale.set(
        source.baseScale[0] * cap.state.scaleX * mosaicScale,
        source.baseScale[1] * cap.state.scaleY * mosaicScale,
        source.baseScale[2],
      );
      sprite.material.opacity = cap.state.alpha;
      sprite.material.color.setRGB(
        1 + (cap.state.tint[0] - 1) * cap.state.tint[3],
        1 + (cap.state.tint[1] - 1) * cap.state.tint[3],
        1 + (cap.state.tint[2] - 1) * cap.state.tint[3],
      );
      sprite.sprite.visible = cap.state.visible && cap.state.alpha > 0.01;
    }
    for (let index = caps.length; index < capSprites.length; index += 1) capSprites[index].sprite.visible = false;
    return particles;
  };

  const ensureCellSprite = (): EffectSprite => {
    const material = new THREE.MeshBasicMaterial({
      map: fallback,
      transparent: true,
      depthWrite: false,
      opacity: 1,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    root.add(mesh);
    const effect = { mesh, material };
    cellSprites.push(effect);
    return effect;
  };

  const getCellTexture = (effectId: string, sequenceIndex: number, frame: NitroCellEffectFrame): import("three").DataTexture => {
    const key = `${effectId}:${sequenceIndex}:${frame.index}:${frame.cellIndex}`;
    const cached = cellTextureCache.get(key);
    if (cached) return cached;
    const texture = new THREE.DataTexture(frame.rgba, frame.width, frame.height);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = true;
    texture.needsUpdate = true;
    cellTextureCache.set(key, texture);
    return texture;
  };

  const ensureCapSprite = (): CapSprite => {
    const material = new THREE.SpriteMaterial({ map: fallback, transparent: true, opacity: 1, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = 40000 + capSprites.length;
    root.add(sprite);
    const cap = { sprite, material };
    capSprites.push(cap);
    return cap;
  };

  const getCapTexture = (source: "user" | "target"): import("three").Texture => actors[source].sprite.material.map ?? fallback;

  return {
    update,
    destroy: () => {
      for (const effect of effects) {
        effect.material.dispose();
        root.remove(effect.mesh);
      }
      for (const texture of textureCache.values()) texture.dispose();
      for (const effect of cellSprites) {
        effect.material.dispose();
        root.remove(effect.mesh);
      }
      for (const texture of cellTextureCache.values()) texture.dispose();
      for (const cap of capSprites) {
        cap.material.dispose();
        root.remove(cap.sprite);
      }
      fallback.dispose();
      circle.dispose();
      geometry.dispose();
    },
  };
}

function updateActors(preview: MoveAnimationPreview, actors: StageActors, frame: number): void {
  // Gen 4 supplies its own actorMotion/actorVisual tracks. Only the source-
  // backed Gen 5 battle environment owns MCSS commands.
  const gen5State = simulateGen5BattleSprites(
    preview.battleEnvironment || preview.actorSprites ? preview.timeline : [],
    frame,
    previewSwappedSides(preview),
  );
  for (const target of ["user", "target"] as const) {
    let actor = actors[target];
    if (target === "user" && actors.evolved && preview.mega) {
      const evolved = frame >= preview.mega.refresh + preview.mega.refreshDuration;
      const inactive = evolved ? actor : actors.evolved;
      inactive.sprite.visible = false;
      if (inactive.shadow) inactive.shadow.visible = false;
      if (evolved) actor = actors.evolved;
    }
    const offset = actorMotionOffset(preview, target, frame);
    const visual = actorVisualState(preview, target, frame);
    const spriteState = gen5State[target];
    if (actor === actors.evolved && preview.mega) {
      spriteState.animationTick = Math.max(0, spriteState.animationTick - preview.mega.refresh - preview.mega.refreshDuration);
    }
    actor.sprite.position.set(
      actor.base[0] + offset[0] + spriteState.positionOffset[0],
      actor.base[1] + offset[1] + spriteState.positionOffset[1],
      actor.base[2] + offset[2] + spriteState.positionOffset[2],
    );
    actor.sprite.scale.set(
      actor.baseScale[0] * visual.scale[0] * spriteState.scale[0],
      actor.baseScale[1] * visual.scale[1] * spriteState.scale[1],
      actor.baseScale[2],
    );
    actor.sprite.material.rotation = visual.rotation + spriteState.rotation;
    actor.sprite.material.opacity = visual.opacity * spriteState.opacity;
    const texture = actorTextureForState(actor, spriteState);
    if (texture && actor.sprite.material.map !== texture) {
      actor.sprite.material.map = texture;
      actor.sprite.material.needsUpdate = true;
    }
    actor.sprite.material.color.setRGB(
      1 + (visual.tint[0] - 1) * visual.tint[3],
      1 + (visual.tint[1] - 1) * visual.tint[3],
      1 + (visual.tint[2] - 1) * visual.tint[3],
    );
    actor.sprite.visible = visual.visible && spriteState.visible && actor.sprite.material.opacity > 0.01;
    updateActorShadow(actor, spriteState, texture);
  }
}

function updateActorShadow(actor: StageActor, state: Gen5BattleSpriteActorState, texture: import("three").Texture | undefined): void {
  const shadow = actor.shadow;
  if (!shadow) return;
  shadow.position.set(
    actor.anchorBase[0] + state.shadow.positionOffset[0],
    actor.anchorBase[1] + state.shadow.positionOffset[1] + 0.02,
    actor.anchorBase[2] + state.shadow.positionOffset[2],
  );
  shadow.rotation.z = state.rotation;
  shadow.scale.set(actor.baseScale[0] * state.shadow.scale[0], actor.baseScale[1] * state.shadow.scale[1], 1);
  const material = shadow.material as import("three").MeshBasicMaterial;
  material.opacity = state.shadow.opacity;
  if (texture && material.map !== texture) {
    material.map = texture;
    material.needsUpdate = true;
  }
  shadow.visible = state.shadow.visible && material.opacity > 0.01;
}

function actorTextureForState(actor: StageActor, state: Gen5BattleSpriteActorState): import("three").Texture | undefined {
  return actor.textureForState(state);
}

function actorMotionOffset(preview: MoveAnimationPreview, target: "user" | "target", frame: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (const event of preview.timeline) {
    const motion = event.actorMotion;
    if (!motion || motion.target !== target || frame < event.frame) continue;
    const localFrame = frame - event.frame;
    const t = Math.min(1, Math.max(0, localFrame / Math.max(1, motion.duration)));
    const eased = motion.easing === "easeOut" ? 1 - (1 - t) ** 3 : t;
    out[0] += motion.offset[0] * eased;
    out[1] += motion.offset[1] * eased;
    out[2] += motion.offset[2] * eased;
  }
  return out;
}

function actorVisualState(
  preview: MoveAnimationPreview,
  target: "user" | "target",
  frame: number,
): { visible: boolean; opacity: number; tint: [number, number, number, number]; scale: [number, number]; rotation: number } {
  const out = {
    visible: true,
    opacity: 1,
    tint: [1, 1, 1, 0] as [number, number, number, number],
    scale: [1, 1] as [number, number],
    rotation: 0,
  };
  for (const event of preview.timeline) {
    const visual = event.actorVisual;
    if (!visual || visual.target !== target || frame < event.frame) continue;
    const duration = Math.max(1, visual.duration ?? 1);
    const localFrame = frame - event.frame;
    if (!visual.persist && localFrame > duration) continue;
    if (visual.visible !== undefined) out.visible = visual.visible;
    if (visual.opacity !== undefined) out.opacity *= Math.max(0, Math.min(1, visual.opacity));
    if (visual.tint) out.tint = visual.tint;
    if (visual.scale) {
      out.scale[0] *= visual.scale[0];
      out.scale[1] *= visual.scale[1];
    }
    if (visual.rotation !== undefined) out.rotation += visual.rotation;
  }
  return out;
}

function applyParticleTransform(
  THREE: ThreeModule,
  mesh: import("three").Mesh,
  particle: SplFrameParticle,
  camera: import("three").PerspectiveCamera,
  sourceScale: boolean,
): void {
  const position = new THREE.Vector3(particle.position[0], particle.position[1], particle.position[2]);
  // SPL offsets are expressed on a quad spanning -1..+1. Three's unit
  // plane spans -0.5..+0.5. Apply the offset in local space before scaling.
  const localOffsetX = particle.polygonOffsetX * 0.5 + (0.5 - particle.anchorX);
  const localOffsetY = particle.polygonOffsetY * 0.5 + (0.5 - particle.anchorY) + particle.anchorOffsetY;
  const offset = new THREE.Matrix4().makeTranslation(localOffsetX, localOffsetY, 0);
  const scaleX = sourceScale ? particle.sourceScaleX : particle.scaleX;
  const scaleY = sourceScale ? particle.sourceScaleY : particle.scaleY;
  const scale = new THREE.Matrix4().makeScale(scaleX, scaleY * particle.tiltScale, 1);
  const translation = new THREE.Matrix4().makeTranslation(position.x, position.y, position.z);
  const orientation = particleOrientationMatrix(THREE, particle, camera, position);
  mesh.matrix.identity().multiply(translation).multiply(orientation).multiply(scale).multiply(offset);
  mesh.matrixWorldNeedsUpdate = true;
}

function visibleCellEffects(preview: MoveAnimationPreview, frame: number): Array<{
  effect: NonNullable<MoveAnimationPreview["cellEffects"]> extends Map<string, infer T> ? T : never;
  frame: NitroCellEffectFrame;
  position: [number, number, number];
  scale: [number, number];
  opacity: number;
  sequenceIndex: number;
  rotation: number;
}> {
  const out: Array<{
    effect: NonNullable<MoveAnimationPreview["cellEffects"]> extends Map<string, infer T> ? T : never;
    frame: NitroCellEffectFrame;
    position: [number, number, number];
    scale: [number, number];
    opacity: number;
    sequenceIndex: number;
    rotation: number;
  }> = [];
  const targetFrame = Math.max(0, Math.round(frame));
  for (const event of preview.timeline) {
    if (event.effectKind !== "cell" || !event.cellEffectId || !event.cellEffect) continue;
    const localFrame = targetFrame - event.frame;
    const duration = Math.max(1, event.cellEffect.duration ?? 45);
    if (localFrame < 0 || localFrame > duration) continue;
    const effect = preview.cellEffects?.get(event.cellEffectId);
    if (!effect) continue;
    if (event.cellEffect.catsActors?.length) {
      for (const actor of event.cellEffect.catsActors) {
        const state = actor.states[Math.min(actor.states.length - 1, localFrame)] ?? actor.states[actor.states.length - 1];
        if (!state?.visible || state.alpha <= 0) continue;
        const frameEntry = effect.sequences[state.sequenceIndex]?.frames[state.sequenceFrame] ?? nitroCellEffectFrameAt(effect, state.sequenceFrame, state.sequenceIndex);
        if (!frameEntry) continue;
        out.push({
          effect,
          frame: frameEntry,
          position: catsScreenToWorld(state.x + frameEntry.x, state.y + frameEntry.y),
          scale: [
            (state.flipX ? -1 : 1) * state.scaleX * frameEntry.xScale,
            (state.flipY ? -1 : 1) * state.scaleY * frameEntry.yScale,
          ],
          opacity: Math.max(0, Math.min(1, state.alpha)),
          sequenceIndex: state.sequenceIndex,
          rotation: ((state.rotation + frameEntry.rotation) * Math.PI) / 180,
        });
      }
      continue;
    }
    const sequence = cellEffectSequence(event, localFrame);
    const frameEntry = nitroCellEffectFrameAt(effect, sequence.frame, sequence.index);
    if (!frameEntry) continue;
    const basePosition = addVec3(cellEffectPosition(event, localFrame), cellFrameWorldOffset(frameEntry));
    const instances = event.cellEffect.instances?.length ? event.cellEffect.instances : [{ offset: [0, 0, 0] as [number, number, number] }];
    for (const instance of instances) {
      const opacity = cellEffectOpacity(event, localFrame, duration, instance);
      if (opacity <= 0) continue;
      out.push({
        effect,
        frame: frameEntry,
        position: [basePosition[0] + instance.offset[0], basePosition[1] + instance.offset[1], basePosition[2] + instance.offset[2]],
        scale: [(event.cellEffect.scale ?? 1) * frameEntry.xScale, (event.cellEffect.scale ?? 1) * frameEntry.yScale],
        opacity,
        sequenceIndex: sequence.index,
        rotation: cellEffectRotation(event, localFrame) + (frameEntry.rotation * Math.PI) / 180,
      });
    }
  }
  return out;
}

function visibleCapEffects(preview: MoveAnimationPreview, frame: number): Array<{
  source: "user" | "target";
  state: NonNullable<NonNullable<MoveAnimationPreview["timeline"][number]["capEffect"]>["states"]>[number];
}> {
  const out: Array<{
    source: "user" | "target";
    state: NonNullable<NonNullable<MoveAnimationPreview["timeline"][number]["capEffect"]>["states"]>[number];
  }> = [];
  const targetFrame = Math.max(0, Math.round(frame));
  for (const event of preview.timeline) {
    if (event.effectKind !== "cap" || !event.capEffect?.states?.length) continue;
    const localFrame = targetFrame - event.frame;
    const duration = Math.max(1, event.capEffect.duration ?? event.capEffect.states.length - 1);
    if (localFrame < 0 || localFrame > duration) continue;
    const state = event.capEffect.states[Math.min(event.capEffect.states.length - 1, localFrame)];
    if (!state?.visible || state.alpha <= 0.01) continue;
    out.push({ source: event.capEffect.source, state });
  }
  return out;
}

function catsScreenToWorld(x: number, y: number): [number, number, number] {
  const sx = (x - 63) / (192 - 63);
  const sy = (y - 64) / (124 - 64);
  return [
    mix(USER_BATTLE_ANCHOR[0], TARGET_BATTLE_ANCHOR[0], sx),
    mix(TARGET_BATTLE_ANCHOR[1], USER_BATTLE_ANCHOR[1], sy),
    mix(TARGET_BATTLE_ANCHOR[2], USER_BATTLE_ANCHOR[2], sy),
  ];
}

function cellFrameWorldOffset(frame: NitroCellEffectFrame): [number, number, number] {
  return [frame.x * 0.18, -frame.y * 0.18, 0];
}

function addVec3(left: readonly [number, number, number], right: readonly [number, number, number]): [number, number, number] {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function cellEffectPosition(event: MoveAnimationPreview["timeline"][number], localFrame: number): [number, number, number] {
  const origin = event.cellEffect?.origin ?? [TARGET_BATTLE_ANCHOR[0], TARGET_BATTLE_ANCHOR[1] + 4.5, TARGET_BATTLE_ANCHOR[2] + 1];
  const motion = event.cellEffect?.motion;
  if (motion?.legs.length) return cellEffectMotionPosition(motion.legs, localFrame, origin);
  if (event.cellEffect?.supportFuncId === 9) return lockOnCellEffectPosition(origin, localFrame);
  if (event.cellEffect?.supportFuncId !== 7) return origin;
  const rate = Math.min(1, Math.max(0, localFrame / 32));
  return [origin[0], origin[1] - rate * 1.8, origin[2]];
}

function cellEffectRotation(event: MoveAnimationPreview["timeline"][number], localFrame: number): number {
  const motion = event.cellEffect?.motion;
  if (!motion?.faceMotion) return 0;
  const position = cellEffectPosition(event, localFrame);
  const next = cellEffectPosition(event, localFrame + 1);
  const dx = next[0] - position[0];
  const dy = next[1] - position[1];
  if (Math.hypot(dx, dy) < 0.00001) return 0;
  return Math.atan2(dy, dx) - Math.PI / 2 + (motion.rotationOffset ?? 0);
}

function cellEffectSequence(event: MoveAnimationPreview["timeline"][number], localFrame: number): { index: number; frame: number } {
  if (event.cellEffect?.supportFuncId === 9 && localFrame >= 50) return { index: 1, frame: localFrame - 50 };
  return { index: 0, frame: localFrame };
}

function lockOnCellEffectPosition(origin: [number, number, number], localFrame: number): [number, number, number] {
  const pixelScale = 0.18;
  const halfWidth = 40 * pixelScale;
  const initialWait = 18;
  const legDuration = 4;
  const points: Array<[number, number, number]> = [
    [origin[0] - halfWidth, origin[1] + halfWidth, origin[2]],
    [origin[0] + halfWidth, origin[1] - halfWidth, origin[2]],
    [origin[0] + halfWidth, origin[1] + halfWidth, origin[2]],
    [origin[0] - halfWidth, origin[1] - halfWidth, origin[2]],
    origin,
  ];
  if (localFrame < initialWait) return points[0];
  const cursor = localFrame - initialWait;
  const legIndex = Math.floor(cursor / legDuration);
  if (legIndex < 0 || legIndex >= points.length - 1) return origin;
  const t = Math.min(1, Math.max(0, (cursor % legDuration) / legDuration));
  const from = points[legIndex];
  const to = points[legIndex + 1];
  return [mix(from[0], to[0], t), mix(from[1], to[1], t), mix(from[2], to[2], t)];
}

function cellEffectMotionPosition(
  legs: NonNullable<NonNullable<MoveAnimationPreview["timeline"][number]["cellEffect"]>["motion"]>["legs"],
  localFrame: number,
  fallback: [number, number, number],
): [number, number, number] {
  let cursor = Math.max(0, localFrame);
  for (const leg of legs) {
    const duration = Math.max(1, leg.duration);
    if (cursor <= duration) {
      const t = Math.min(1, Math.max(0, cursor / duration));
      const yArc = Math.sin(t * Math.PI) * (leg.arcHeight ?? 0);
      return [
        mix(leg.from[0], leg.to[0], t),
        mix(leg.from[1], leg.to[1], t) + yArc,
        mix(leg.from[2], leg.to[2], t),
      ];
    }
    cursor -= duration;
  }
  return legs[legs.length - 1]?.to ?? fallback;
}

function cellEffectOpacity(
  event: MoveAnimationPreview["timeline"][number],
  localFrame: number,
  duration: number,
  instance?: NonNullable<NonNullable<MoveAnimationPreview["timeline"][number]["cellEffect"]>["instances"]>[number],
): number {
  if (event.cellEffect?.supportFuncId === 1) {
    const startFrame = instance?.startFrame ?? 0;
    if (localFrame < startFrame) return 0;
    if (localFrame < 45 && instance?.blinkInterval) return Math.floor((localFrame - startFrame) / instance.blinkInterval) % 2 === 0 ? 1 : 0;
    if (localFrame <= 100) return 1;
    return Math.max(0, 1 - (localFrame - 100) / Math.max(1, duration - 100));
  }
  if (event.cellEffect?.supportFuncId === 7) {
    if (localFrame <= 32) return 1;
    return Math.max(0, 1 - (localFrame - 32) / Math.max(1, duration - 32));
  }
  if (event.cellEffect?.supportFuncId === 9) {
    if (localFrame < 74) return 1;
    return Math.floor((localFrame - 74) / 4) % 2 === 0 ? 1 : 0;
  }
  return localFrame <= duration ? 1 : 0;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function particleOrientationMatrix(
  THREE: ThreeModule,
  particle: SplFrameParticle,
  camera: import("three").PerspectiveCamera,
  position: import("three").Vector3,
): import("three").Matrix4 {
  switch (particle.drawType) {
    case 1:
      return directionalBillboardMatrix(THREE, particle, camera);
    case 2:
      return polygonMatrix(THREE, particle);
    case 3:
    case 4:
      return directionalPolygonMatrix(THREE, particle, camera);
    case 0:
    default:
      return billboardMatrix(THREE, particle, camera, position);
  }
}

function billboardMatrix(
  THREE: ThreeModule,
  particle: SplFrameParticle,
  camera: import("three").PerspectiveCamera,
  position: import("three").Vector3,
): import("three").Matrix4 {
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const viewAxis = camera.position.clone().sub(position).normalize();
  const basis = new THREE.Matrix4().makeBasis(right, up, viewAxis);
  return basis.multiply(new THREE.Matrix4().makeRotationZ(billboardRotation(THREE, particle, right, up)));
}

function billboardRotation(
  THREE: ThreeModule,
  particle: SplFrameParticle,
  right: import("three").Vector3,
  up: import("three").Vector3,
): number {
  if (!particle.alignToMotion || (particle.dspreScreenRotation && particle.sourceDrawType === 0)) return particle.rotation;
  const velocity = vectorFromTuple(THREE, particle.velocity);
  const x = velocity.dot(right);
  const y = velocity.dot(up);
  if (Math.hypot(x, y) < 0.00001) return particle.rotation;
  return Math.atan2(y, x) + (particle.alignRotationOffset ?? 0) + (particle.authoredRotation ?? 0);
}

function directionalBillboardMatrix(THREE: ThreeModule, particle: SplFrameParticle, camera: import("three").PerspectiveCamera): import("three").Matrix4 {
  const velocity = vectorFromTuple(THREE, particle.velocity);
  if (velocity.lengthSq() < 0.00001) return billboardMatrix(THREE, particle, camera, vectorFromTuple(THREE, particle.position));
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward).normalize();
  const xAxis = new THREE.Vector3().crossVectors(velocity, forward);
  if (xAxis.lengthSq() < 0.00001) return billboardMatrix(THREE, particle, camera, vectorFromTuple(THREE, particle.position));
  xAxis.normalize();
  const yAxis = new THREE.Vector3().crossVectors(forward, xAxis).normalize();
  const velocityDir = velocity.clone().normalize();
  const dot = Math.abs(velocityDir.dot(forward.clone().multiplyScalar(-1)));
  const yScale = 1 + (1 - dot) * particle.directionalBillboardScale;
  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis.multiplyScalar(yScale), forward);
  return basis.multiply(new THREE.Matrix4().makeRotationZ(particle.authoredRotation ?? 0));
}

function polygonMatrix(THREE: ThreeModule, particle: SplFrameParticle): import("three").Matrix4 {
  const rotation = polygonRotationMatrix(THREE, particle);
  if (particle.polygonReferencePlane === 1) rotation.multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  return rotation;
}

function directionalPolygonMatrix(THREE: ThreeModule, particle: SplFrameParticle, camera: import("three").PerspectiveCamera): import("three").Matrix4 {
  const facing = particle.dpolFaceEmitter ? vectorFromTuple(THREE, particle.relativePosition).multiplyScalar(-1) : vectorFromTuple(THREE, particle.velocity);
  if (facing.lengthSq() < 0.00001) camera.getWorldDirection(facing).multiplyScalar(-1);
  facing.normalize();
  let axis = new THREE.Vector3(0, 1, 0);
  const dot = facing.dot(axis);
  if (dot > 0.8 || dot < -0.8) axis = new THREE.Vector3(1, 0, 0);
  const xAxis = new THREE.Vector3().crossVectors(facing, axis);
  if (xAxis.lengthSq() < 0.00001) xAxis.set(1, 0, 0);
  xAxis.normalize();
  const zAxis = new THREE.Vector3().crossVectors(facing, xAxis).normalize();
  const direction = new THREE.Matrix4().makeBasis(xAxis, facing, zAxis);
  const rotation = polygonRotationMatrix(THREE, particle).multiply(direction);
  if (particle.polygonReferencePlane === 1) rotation.multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  return rotation;
}

function polygonRotationMatrix(THREE: ThreeModule, particle: SplFrameParticle): import("three").Matrix4 {
  // libjn_spl's rotTypeY/rotTypeXYZ matrices are consumed with the DS row-vector
  // convention. Three.js uses column vectors, so the authored matrix is its
  // transpose, equivalent to reversing the rotation angle.
  if (particle.polygonRotAxis === 1) return new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 1, 1).normalize(), -particle.rotation);
  return new THREE.Matrix4().makeRotationY(-particle.rotation);
}

function vectorFromTuple(THREE: ThreeModule, tuple: [number, number, number]): import("three").Vector3 {
  return new THREE.Vector3(tuple[0], tuple[1], tuple[2]);
}

function renderSoundMarks(preview: MoveAnimationPreview): string {
  const frames = [...new Set(extractMoveAnimationSoundCues(preview.timeline, preview.battleEnvironment?.userSpeciesId)
    .map(cue => cue.frame).filter(frame => frame < preview.frameCount))];
  if (!frames.length || preview.frameCount <= 0) return "";
  return `<span class="move-preview-marks" aria-hidden="true">${frames.map((frame) => `<i style="left:${((frame / preview.frameCount) * 100).toFixed(2)}%" title="Sound at frame ${frame}"></i>`).join("")}</span>`;
}

/** Marks rows up to the current frame and keeps the latest one visible, scrolling only the timeline list. */
function createTimelineTracker(host: HTMLElement): { update: (frame: number) => void; select: (row: HTMLElement) => void } {
  const list = host.querySelector<HTMLElement>(".move-animation-preview-timeline");
  const rows = [...host.querySelectorAll<HTMLElement>(".move-animation-preview-event")].map((row) => ({ row, frame: Number(row.dataset.frame) }));
  let lastActive: HTMLElement | undefined;
  const reveal = (row: HTMLElement) => {
    if (!list) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  };
  return {
    update: (frame) => {
      let active: HTMLElement | undefined;
      for (const entry of rows) {
        const past = entry.frame <= frame;
        if (past !== entry.row.classList.contains("-past")) entry.row.classList.toggle("-past", past);
        if (past) active = entry.row;
      }
      if (active && active !== lastActive) reveal(active);
      lastActive = active;
    },
    select: (row) => {
      for (const entry of rows) entry.row.classList.toggle("-selected", entry.row === row);
    },
  };
}

type BackgroundController = {
  resize: (width: number, height: number) => void;
  update: (frame: number, cameraState: BattleCameraState) => void;
  destroy: () => void;
};

type BattleEnvironmentCanvasRenderer = {
  resize: (width: number, height: number) => void;
  draw: (context: CanvasRenderingContext2D, cameraState: BattleCameraState) => void;
  destroy: () => void;
};

function createBackgroundController(THREE: ThreeModule, preview: MoveAnimationPreview, canvas: HTMLCanvasElement): BackgroundController {
  const context = canvas.getContext("2d");
  let width = 1;
  let height = 1;
  let lastKey = "";
  let sourceImageCache = new Map<number, ImageData>();
  let battleLayerCanvasCache = new Map<string, HTMLCanvasElement>();
  const environmentRenderer = preview.battleEnvironment ? createBattleEnvironmentCanvasRenderer(THREE, preview) : undefined;
  const loadEvents = preview.timeline.filter((event) => event.command === "LoadBackground" && event.backgroundId !== undefined).sort((a, b) => a.frame - b.frame);
  const moveEvents = preview.timeline.filter((event) => event.command === "MoveBackground").sort((a, b) => a.frame - b.frame);
  const fadeEvents = preview.timeline.filter((event) => event.command === "ChangeBackgroundColor").sort((a, b) => a.frame - b.frame);
  const alphaEvents = preview.timeline.filter((event) => event.command === "BackgroundAlpha").sort((a, b) => a.frame - b.frame);
  const visibilityEvents = preview.timeline.filter((event) => event.command === "ApplyBackground").sort((a, b) => a.frame - b.frame);
  const paletteAnimationEvents = preview.timeline.filter((event) => event.command === "BackgroundPaletteAnimation").sort((a, b) => a.frame - b.frame);
  const distortionEvents = preview.timeline.filter((event) => event.command === "DistortBackground").sort((a, b) => a.frame - b.frame);

  const draw = (frame: number, cameraState: BattleCameraState) => {
    if (!context) return;
    if (preview.isolatedEmitter) {
      const key = `solo:${width}:${height}`;
      if (key !== lastKey) {
        lastKey = key;
        context.fillStyle = "#141927";
        context.fillRect(0, 0, width, height);
        context.fillStyle = "#252c3d";
        for (let x = 0; x < 16; x++) for (let y = x % 2; y < 12; y += 2) {
          context.fillRect(x * width / 16, y * height / 12, width / 16, height / 12);
        }
      }
      return;
    }
    const state = backgroundStateAt(preview, frame, loadEvents, moveEvents, fadeEvents, alphaEvents, visibilityEvents, paletteAnimationEvents, distortionEvents);
    const key = `${width}:${height}:${frame}:${state.backgroundId}:${state.backgroundEffect ?? ""}:${state.backgroundFrameIndex ?? ""}:${state.paletteFrameIndex ?? ""}:${state.scrollX}:${state.scrollY}:${state.opacity.toFixed(3)}:${state.tintColor.join(",")}:${state.tintAmount.toFixed(3)}:${state.overlayColor.join(",")}:${state.overlayAmount.toFixed(3)}:${state.visible}:${state.distortion ? `${state.distortion.amplitude}:${state.distortion.speed}:${state.distortion.localFrame}` : ""}:${cameraState.backdropZoom.toFixed(3)}:${cameraState.backdropFocus.join(",")}:${cameraState.backdropOffset.join(",")}:${cameraState.shake.join(",")}`;
    if (key === lastKey) return;
    lastKey = key;
    context.clearRect(0, 0, width, height);
    if (environmentRenderer) environmentRenderer.draw(context, cameraState);
    else drawBattleSceneBackdrop(context, preview, width, height, cameraState, battleLayerCanvasCache);
    if (!state.visible || state.opacity <= 0.01) {
      drawTintOverlay(context, width, height, state.tintColor, state.tintAmount);
      drawTintOverlay(context, width, height, state.overlayColor, state.overlayAmount);
      return;
    }
    const background = state.backgroundId === undefined ? undefined : preview.backgrounds.get(state.backgroundId);
    if (!background) {
      drawTintOverlay(context, width, height, state.tintColor, state.tintAmount);
      drawTintOverlay(context, width, height, state.overlayColor, state.overlayAmount);
      return;
    }
    context.save();
    context.translate(cameraState.shake[0] * width, cameraState.shake[1] * height);
    if (state.backgroundEffect === "hgDiagonalBeam") {
      drawHgDiagonalBeamBackground(context, width, height, frame, state.scrollX, state.scrollY, state.opacity);
    } else {
      const backgroundFrameCount = background.frameImages?.length ?? 1;
      const backgroundFrameIndex = Math.max(0, Math.min(backgroundFrameCount - 1, state.backgroundFrameIndex ?? 0));
      const backgroundFrame = background.frameImages?.[backgroundFrameIndex] ?? background;
      const imageCacheKey = background.datId * 100000 + backgroundFrameIndex * 1000 + (state.paletteFrameIndex === undefined ? 0 : state.paletteFrameIndex + 1);
      const paletteAnimation = state.backgroundId === undefined ? undefined : preview.backgroundPaletteAnimations?.get(state.backgroundId);
      const image = sourceImageCache.get(imageCacheKey) ?? makeBackgroundImageData(backgroundFrame, state.paletteFrameIndex, paletteAnimation);
      sourceImageCache.set(imageCacheKey, image);
      if (backgroundFrame.hasTransparency) {
        context.fillStyle = "#000";
        context.fillRect(0, 0, width, height);
      }
      if (state.distortion) {
        drawLasterDistortedTiledBackground(context, image, width, height, state.scrollX, state.scrollY, state.tintColor, state.tintAmount, state.opacity, state.distortion);
      } else {
        drawTiledBackground(context, image, width, height, state.scrollX, state.scrollY, state.tintColor, state.tintAmount, state.opacity);
      }
    }
    context.restore();
    drawTintOverlay(context, width, height, state.overlayColor, state.overlayAmount);
  };

  return {
    resize: (nextWidth: number, nextHeight: number) => {
      width = nextWidth;
      height = nextHeight;
      canvas.width = width;
      canvas.height = height;
      environmentRenderer?.resize(width, height);
      lastKey = "";
      draw(0, simulateBattleCamera(preview.timeline, 0, previewSwappedSides(preview)));
    },
    update: draw,
    destroy: () => {
      sourceImageCache = new Map();
      battleLayerCanvasCache = new Map();
      environmentRenderer?.destroy();
    },
  };
}

function previewSwappedSides(preview: MoveAnimationPreview): boolean {
  return preview.battleEnvironment?.swappedSides ?? preview.actorSprites?.swappedSides ?? false;
}

function createBattleEnvironmentCanvasRenderer(THREE: ThreeModule, preview: MoveAnimationPreview): BattleEnvironmentCanvasRenderer {
  const environment = preview.battleEnvironment;
  if (!environment) throw new Error("The move preview battle environment was not loaded.");
  const renderer = acquireRenderer(THREE, "environment");
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x202431, 1);
  renderer.setPixelRatio(preview.mega ? 1 : Math.min(2, window.devicePixelRatio || 1));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 4 / 3, 0.1, 2048);
  const models: BattleModelThreeObject[] = [];

  const background = createBattleModelThreeObject(environment.background);
  models.push(background);
  scene.add(background.group);

  const userPlatform = createBattleModelThreeObject(environment.platform);
  userPlatform.group.position.set(...GEN5_USER_PLATFORM_POSITION);
  userPlatform.group.scale.setScalar(GEN5_PLATFORM_SCALE);
  models.push(userPlatform);
  scene.add(userPlatform.group);

  const targetPlatform = createBattleModelThreeObject(environment.platform);
  targetPlatform.group.position.set(...GEN5_TARGET_PLATFORM_POSITION);
  targetPlatform.group.scale.setScalar(GEN5_PLATFORM_SCALE);
  models.push(targetPlatform);
  scene.add(targetPlatform.group);

  return {
    resize: (width: number, height: number) => {
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      camera.aspect = Math.max(1, width) / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    draw: (context: CanvasRenderingContext2D, cameraState: BattleCameraState) => {
      applyCameraState(camera, cameraState);
      renderer.render(scene, camera);
      context.drawImage(renderer.domElement, 0, 0, context.canvas.width, context.canvas.height);
    },
    destroy: () => {
      for (const model of models) model.dispose();
      releaseRenderer("environment", renderer);
    },
  };
}

type BackgroundState = {
  backgroundId?: number;
  backgroundEffect?: MoveAnimationPreview["timeline"][number]["backgroundEffect"];
  controlLayer: number;
  layer: number;
  scrollX: number;
  scrollY: number;
  opacity: number;
  tintColor: [number, number, number];
  tintAmount: number;
  overlayColor: [number, number, number];
  overlayAmount: number;
  visible: boolean;
  paletteFrameIndex?: number;
  backgroundFrameIndex?: number;
  distortion?: { localFrame: number; amplitude: number; speed: number };
};

function backgroundStateAt(
  preview: MoveAnimationPreview,
  frame: number,
  loadEvents: MoveAnimationPreview["timeline"],
  moveEvents: MoveAnimationPreview["timeline"],
  fadeEvents: MoveAnimationPreview["timeline"],
  alphaEvents: MoveAnimationPreview["timeline"],
  visibilityEvents: MoveAnimationPreview["timeline"],
  paletteAnimationEvents: MoveAnimationPreview["timeline"],
  distortionEvents: MoveAnimationPreview["timeline"],
): BackgroundState {
  const load = lastEventAt(loadEvents, frame);
  const loadFrame = load?.frame ?? 0;
  const layers = resolveLoadedBackgroundLayers(loadFrame, moveEvents, fadeEvents, alphaEvents, visibilityEvents);
  const layerMoveEvents = moveEvents.filter((event) => (event.params[0] ?? 0) === layers.controlLayer);
  const screenFadeEvents = fadeEvents.filter((event) => event.frame >= (layers.showFrame ?? loadFrame));
  const overlayFadeEvents = fadeEvents.filter((event) => event.frame <= frame && layers.showFrame !== undefined && event.frame < layers.showFrame);
  const layerAlphaEvents = alphaEvents.filter((event) => (event.params[0] ?? 0) === layers.controlLayer);
  const layerVisibilityEvents = visibilityEvents.filter((event) => (event.params[0] ?? 0) === layers.visibleLayer);
  const fade = lastEventAt(screenFadeEvents, frame);
  const revealFade = layers.showFrame === undefined ? undefined : screenFadeEvents.find((event) => event.frame === layers.showFrame && (event.params[1] ?? 0) < (event.params[2] ?? 0));
  const overlayFade = lastEventAt(overlayFadeEvents, frame);
  const alpha = lastEventAt(layerAlphaEvents, frame);
  const visibility = lastEventAt(layerVisibilityEvents, frame);
  const paletteFrameIndex = load?.backgroundId === undefined ? undefined : backgroundPaletteFrameIndexAt(preview, load.backgroundId, frame, paletteAnimationEvents);
  const distortion = backgroundDistortionAt(distortionEvents, frame);
  const defaultLayersRestored = hasDefaultBattleLayersRestored(visibilityEvents, frame, layers);
  const specialBackgroundRestoreFrame = resolveSpecialBackgroundRestoreFrame(preview.timeline, layers);
  const restoredToDefaultBackground = specialBackgroundRestoreFrame !== undefined && frame >= specialBackgroundRestoreFrame;
  const scroll = layerMoveEvents.reduce(
    (sum, event) => {
      if (event.frame > frame) return sum;
      const local = Math.max(0, frame - event.frame);
      const duration = Math.max(1, event.params[3] ?? 1);
      const clampedLocal = Math.min(local, duration);
      const rate = Math.min(1, clampedLocal / duration);
      const continuousScroll = event.params.length >= 6 && (event.params[5] ?? 0) === 0 && duration > 1;
      return {
        x: sum.x + Math.round((event.params[1] ?? 0) * (continuousScroll ? clampedLocal : rate)),
        y: sum.y + Math.round((event.params[2] ?? 0) * (continuousScroll ? clampedLocal : rate)),
      };
    },
    { x: 0, y: 0 },
  );
  const tint =
    fade && revealFade && layers.showFrame !== undefined && fade === revealFade
      ? preRevealPaletteFadeAt(fade, frame, layers.showFrame)
      : fade
        ? paletteFadeAt(fade, frame, Boolean(preview.mega || preview.orbitGuide))
        : { color: [0, 0, 0] as [number, number, number], amount: 0 };
  const overlay =
    revealFade && layers.showFrame !== undefined && frame < layers.showFrame
      ? preRevealPaletteFadeAt(revealFade, frame, layers.showFrame)
      : overlayFade && frame < (layers.showFrame ?? Number.POSITIVE_INFINITY)
        ? paletteFadeAt(overlayFade, frame)
        : { color: [0, 0, 0] as [number, number, number], amount: 0 };
  const alphaAmount = alpha ? Math.max(0, Math.min(1, (alpha.params[2] ?? 31) / 31)) : 1;
  return {
    backgroundId: load?.backgroundId,
    backgroundEffect: load?.backgroundEffect,
    controlLayer: layers.controlLayer,
    layer: layers.visibleLayer,
    scrollX: scroll.x,
    scrollY: scroll.y,
    opacity: alphaAmount,
    tintColor: tint.color,
    tintAmount: tint.amount,
    overlayColor: overlay.color,
    overlayAmount: overlay.amount,
    visible: !defaultLayersRestored && !restoredToDefaultBackground && (visibility ? (visibility.params[1] ?? 0) === 0 : layers.showFrame === undefined),
    paletteFrameIndex,
    backgroundFrameIndex: load?.backgroundFrameIndex,
    distortion,
  };
}

function backgroundDistortionAt(distortionEvents: MoveAnimationPreview["timeline"], frame: number): BackgroundState["distortion"] | undefined {
  const event = lastEventAt(distortionEvents, frame);
  if (!event) return undefined;
  const duration = Math.max(1, event.params[1] ?? event.params[5] ?? 1);
  const localFrame = frame - event.frame;
  if (localFrame < 0 || localFrame >= duration) return undefined;
  return {
    localFrame,
    amplitude: Math.max(1, Math.abs(event.params[2] ?? 24)),
    speed: Math.max(1, Math.abs(event.params[3] ?? 160)),
  };
}

function backgroundPaletteFrameIndexAt(
  preview: MoveAnimationPreview,
  backgroundId: number,
  frame: number,
  paletteAnimationEvents: MoveAnimationPreview["timeline"],
): number | undefined {
  const event = lastEventAt(
    paletteAnimationEvents.filter((paletteEvent) => (paletteEvent.params[0] ?? -1) === backgroundId),
    frame,
  );
  if (!event || (event.params[1] ?? 0) === 0) return undefined;
  const animation = preview.backgroundPaletteAnimations?.get(backgroundId);
  if (!animation || animation.frames.length === 0) return undefined;
  const localFrame = Math.max(0, frame - event.frame);
  const cycleLength = animation.frames.reduce((sum, planmFrame) => sum + Math.max(1, planmFrame.wait), 0);
  let cursor = cycleLength > 0 ? localFrame % cycleLength : 0;
  for (const planmFrame of animation.frames) {
    const wait = Math.max(1, planmFrame.wait);
    if (cursor < wait) return planmFrame.paletteIndex;
    cursor -= wait;
  }
  return animation.frames[0]?.paletteIndex;
}

function resolveSpecialBackgroundRestoreFrame(
  timeline: MoveAnimationPreview["timeline"],
  layers: { showFrame?: number; visibleLayer: number },
): number | undefined {
  if (layers.visibleLayer <= 1 || layers.showFrame === undefined) return undefined;
  const cameraRestore = timeline.find((event) => event.frame > (layers.showFrame ?? 0) && event.command === "MoveCamera" && (event.params[1] ?? 0) === 8);
  if (cameraRestore) return cameraRestore.frame;
  const darkenAfterReveal = timeline.find(
    (event) => event.frame > (layers.showFrame ?? 0) && event.command === "ChangeBackgroundColor" && (event.params[1] ?? 0) > 0 && (event.params[2] ?? 0) > (event.params[1] ?? 0),
  );
  return darkenAfterReveal?.frame;
}

function hasDefaultBattleLayersRestored(
  visibilityEvents: MoveAnimationPreview["timeline"],
  frame: number,
  layers: { showFrame?: number; visibleLayer: number },
): boolean {
  if (layers.visibleLayer <= 1 || layers.showFrame === undefined) return false;
  return [0, 1].every((layer) => {
    const event = lastEventAt(
      visibilityEvents.filter((visibilityEvent) => (visibilityEvent.params[0] ?? 0) === layer),
      frame,
    );
    return event !== undefined && event.frame > (layers.showFrame ?? 0) && (event.params[1] ?? 0) === 0;
  });
}

function resolveLoadedBackgroundLayers(
  loadFrame: number,
  moveEvents: MoveAnimationPreview["timeline"],
  fadeEvents: MoveAnimationPreview["timeline"],
  alphaEvents: MoveAnimationPreview["timeline"],
  visibilityEvents: MoveAnimationPreview["timeline"],
): { controlLayer: number; showFrame?: number; visibleLayer: number } {
  const show = visibilityEvents.find((event) => event.frame >= loadFrame && (event.params[1] ?? 0) === 0);
  const command = [...moveEvents, ...fadeEvents, ...alphaEvents].filter((event) => event.frame >= loadFrame).sort((a, b) => a.frame - b.frame)[0];
  const visibleLayer = show?.params[0] ?? command?.params[0] ?? 0;
  return {
    controlLayer: command?.params[0] ?? visibleLayer,
    showFrame: show?.frame,
    visibleLayer,
  };
}

function lastEventAt(events: MoveAnimationPreview["timeline"], frame: number): MoveAnimationPreview["timeline"][number] | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].frame <= frame) return events[index];
  }
  return undefined;
}

function paletteFadeAt(event: MoveAnimationPreview["timeline"][number], frame: number, displayTicks = false): { color: [number, number, number]; amount: number } {
  const start = event.params[1] ?? 0;
  const end = event.params[2] ?? 0;
  if (displayTicks) {
    // BW2 advances EVY one step per (delay + 1) display ticks. The
    // background palette continues to recover after the SPL flash ends.
    const interval = 1 + Math.max(0, event.params[3] ?? 0);
    const steps = Math.max(0, Math.floor((frame - event.frame - 2) / interval));
    const evy = start + Math.sign(end - start) * Math.min(steps, Math.abs(end - start));
    return { color: commandRgbToRgb(event.params), amount: Math.max(0, Math.min(1, evy / 16)) };
  }
  const duration = Math.max(1, event.params[3] ?? 0, Math.abs(end - start));
  const rate = Math.min(1, Math.max(0, (frame - event.frame) / duration));
  const evy = start + (end - start) * rate;
  return { color: commandRgbToRgb(event.params), amount: Math.max(0, Math.min(1, evy / 16)) };
}

function preRevealPaletteFadeAt(event: MoveAnimationPreview["timeline"][number], frame: number, revealFrame: number): { color: [number, number, number]; amount: number } {
  const start = event.params[1] ?? 0;
  const end = event.params[2] ?? 0;
  const duration = Math.max(1, event.params[3] ?? 0, Math.abs(end - start));
  const rate = Math.min(1, Math.max(0, (frame - (revealFrame - duration)) / duration));
  const evy = start + (end - start) * rate;
  return { color: commandRgbToRgb(event.params), amount: Math.max(0, Math.min(1, evy / 16)) };
}

function commandRgbToRgb(params: number[]): [number, number, number] {
  if (params.length >= 7) return [rgb5To8(params[4] ?? 0), rgb5To8(params[5] ?? 0), rgb5To8(params[6] ?? 0)];
  return rgb555ToRgb(params[4] ?? 0);
}

function rgb555ToRgb(value: number): [number, number, number] {
  const r = value & 0x1f;
  const g = (value >>> 5) & 0x1f;
  const b = (value >>> 10) & 0x1f;
  return [rgb5To8(r), rgb5To8(g), rgb5To8(b)];
}

function rgb5To8(value: number): number {
  const clamped = Math.max(0, Math.min(31, Math.round(value)));
  return clamped << 3;
}

function makeBackgroundImageData(
  background: NonNullable<MoveAnimationPreview["backgrounds"] extends Map<number, infer T> ? T : never>,
  planmPaletteIndex?: number,
  paletteAnimation?: NitroBackgroundPaletteAnimation,
): ImageData {
  const palette = planmPaletteIndex === undefined || !paletteAnimation ? undefined : backgroundPaletteWithPlanmFrame(background, paletteAnimation.palettes, planmPaletteIndex);
  const rgba = palette ? renderNitroBackgroundImage(background, palette) : background.rgba;
  const data = new Uint8ClampedArray(new ArrayBuffer(rgba.length));
  data.set(rgba);
  return new ImageData(data, background.width, background.height);
}

function backgroundPaletteWithPlanmFrame(
  background: NonNullable<MoveAnimationPreview["backgrounds"] extends Map<number, infer T> ? T : never>,
  planmPalettes: NitroPaletteData,
  planmPaletteIndex: number,
): NitroPaletteData {
  const palette = background.indexed.palette.map((color) => [...color] as [number, number, number, number]);
  const sourceBase = planmPaletteIndex * 16;
  const authoredDestinationBanks = background.indexed.palette.length <= 16 ? [0, 9] : [9];
  const destinationBanks = [...new Set(authoredDestinationBanks.map((bank) => Math.max(0, bank - background.indexed.paletteBankOffset)))];
  const destinationBank = Math.max(...destinationBanks) * 16;
  while (palette.length < destinationBank + 16) palette.push([0, 0, 0, 255]);
  for (let index = 0; index < 16; index += 1) {
    const color = planmPalettes[sourceBase + index] ?? planmPalettes[index] ?? [0, 0, 0, 255];
    for (const bank of destinationBanks) palette[bank * 16 + index] = color;
  }
  return palette;
}

function drawDefaultBattleBackdrop(context: CanvasRenderingContext2D, width: number, height: number, cameraState: BattleCameraState): void {
  context.save();
  const focusX = width * cameraState.backdropFocus[0];
  const focusY = height * cameraState.backdropFocus[1];
  context.translate(width / 2 + cameraState.backdropOffset[0] * width + cameraState.shake[0] * width, height / 2 + cameraState.backdropOffset[1] * height + cameraState.shake[1] * height);
  context.scale(cameraState.backdropZoom, cameraState.backdropZoom);
  context.translate(-focusX, -focusY);
  const sky = context.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#5f88e6");
  sky.addColorStop(0.38, "#bbc8e8");
  sky.addColorStop(0.56, "#8aa16d");
  sky.addColorStop(1, "#2d6251");
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
  drawDefaultBattlePlatforms(context, width, height);
  context.restore();
}

function drawBattleSceneBackdrop(
  context: CanvasRenderingContext2D,
  preview: MoveAnimationPreview,
  width: number,
  height: number,
  cameraState: BattleCameraState,
  cache: Map<string, HTMLCanvasElement>,
): void {
  const battleScene = preview.battleScene;
  if (!battleScene) {
    drawDefaultBattleBackdrop(context, width, height, cameraState);
    return;
  }
  context.save();
  const focusX = width * cameraState.backdropFocus[0];
  const focusY = height * cameraState.backdropFocus[1];
  context.translate(width / 2 + cameraState.backdropOffset[0] * width + cameraState.shake[0] * width, height / 2 + cameraState.backdropOffset[1] * height + cameraState.shake[1] * height);
  context.scale(cameraState.backdropZoom, cameraState.backdropZoom);
  context.translate(-focusX, -focusY);
  context.imageSmoothingEnabled = false;
  if (battleScene.backdrop) {
    const backdropCanvas = canvasForRgbaLayer(cache, `backdrop:${battleScene.backdrop.datId}`, battleScene.backdrop.width, battleScene.backdrop.height, battleScene.backdrop.rgba);
    context.drawImage(backdropCanvas, 0, 0, Math.min(256, battleScene.backdrop.width), Math.min(192, battleScene.backdrop.height), 0, 0, width, height);
  } else {
    const sky = context.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#5f88e6");
    sky.addColorStop(0.38, "#bbc8e8");
    sky.addColorStop(0.56, "#8aa16d");
    sky.addColorStop(1, "#2d6251");
    context.fillStyle = sky;
    context.fillRect(0, 0, width, height);
  }
  if (battleScene.platforms.length > 0) {
    for (const layer of battleScene.platforms) {
      const layerCanvas = canvasForRgbaLayer(cache, layer.id, layer.width, layer.height, layer.rgba);
      context.drawImage(
        layerCanvas,
        (layer.left / 256) * width,
        (layer.top / 192) * height,
        (layer.width / 256) * width,
        (layer.height / 192) * height,
      );
    }
  } else {
    drawDefaultBattlePlatforms(context, width, height);
  }
  context.restore();
}

function drawDefaultBattlePlatforms(context: CanvasRenderingContext2D, width: number, height: number): void {
  drawBattlePlatform(context, width * 0.67, height * 0.49, width * 0.29, height * 0.11, "#276e5a", "#18493c");
  drawBattlePlatform(context, width * 0.18, height * 0.86, width * 0.44, height * 0.15, "#1f6c61", "#164940");
}

function canvasForRgbaLayer(cache: Map<string, HTMLCanvasElement>, id: string, width: number, height: number, rgba: Uint8ClampedArray): HTMLCanvasElement {
  const key = `${id}:${width}:${height}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    const image = new ImageData(new Uint8ClampedArray(rgba), width, height);
    context.putImageData(image, 0, 0);
  }
  cache.set(key, canvas);
  return canvas;
}

function drawBattlePlatform(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  fill: string,
  shadow: string,
): void {
  context.fillStyle = shadow;
  context.beginPath();
  context.ellipse(x, y + radiusY * 0.28, radiusX * 1.04, radiusY * 1.08, 0, 0, Math.PI * 2);
  context.fill();
  const platform = context.createRadialGradient(x, y, radiusY * 0.2, x, y, radiusX);
  platform.addColorStop(0, "rgba(98, 190, 165, 0.7)");
  platform.addColorStop(0.54, fill);
  platform.addColorStop(1, "rgba(18, 65, 54, 0.95)");
  context.fillStyle = platform;
  context.beginPath();
  context.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
  context.fill();
}

function drawHgDiagonalBeamBackground(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: number,
  scrollX: number,
  scrollY: number,
  opacity: number,
): void {
  const phase = frame * 0.32;
  const pulse = Math.sin(phase) * 0.5 + 0.5;
  const bandWidth = height * (0.56 + pulse * 0.14);
  const axisScroll = frame * 18 + scrollX * 7 - scrollY * 4;

  context.save();
  context.globalAlpha = opacity;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate(-0.34);
  context.translate(-width / 2, -height / 2);

  const bandY = height * (0.48 + Math.sin(phase * 0.65) * 0.02);
  const gradient = context.createLinearGradient(0, bandY - bandWidth / 2, 0, bandY + bandWidth / 2);
  gradient.addColorStop(0, "rgba(245, 253, 255, 0.98)");
  gradient.addColorStop(0.08, "rgba(108, 211, 255, 0.72)");
  gradient.addColorStop(0.17, "rgba(8, 62, 162, 0.94)");
  gradient.addColorStop(0.5, "rgba(0, 24, 112, 0.98)");
  gradient.addColorStop(0.83, "rgba(8, 74, 170, 0.94)");
  gradient.addColorStop(0.92, "rgba(140, 226, 255, 0.76)");
  gradient.addColorStop(1, "rgba(255, 255, 255, 0.98)");
  context.fillStyle = gradient;
  context.fillRect(-width * 0.4, bandY - bandWidth / 2, width * 1.8, bandWidth);

  const core = context.createLinearGradient(0, bandY - bandWidth * 0.25, 0, bandY + bandWidth * 0.25);
  core.addColorStop(0, "rgba(53, 135, 228, 0)");
  core.addColorStop(0.48, "rgba(90, 237, 255, 0.24)");
  core.addColorStop(0.52, "rgba(255, 255, 255, 0.2)");
  core.addColorStop(1, "rgba(53, 135, 228, 0)");
  context.fillStyle = core;
  context.fillRect(-width * 0.4, bandY - bandWidth * 0.28, width * 1.8, bandWidth * 0.56);

  context.globalCompositeOperation = "screen";
  for (let index = -2; index < 9; index += 1) {
    const x = mod(index * 180 + axisScroll, width + 360) - 180;
    const streakAlpha = 0.08 + (index % 3 === 0 ? 0.08 : 0);
    const streakWidth = 18 + (index % 2) * 16;
    const streak = context.createLinearGradient(x - streakWidth, 0, x + streakWidth, 0);
    streak.addColorStop(0, `rgba(255, 255, 255, 0)`);
    streak.addColorStop(0.5, `rgba(190, 244, 255, ${streakAlpha})`);
    streak.addColorStop(1, `rgba(255, 255, 255, 0)`);
    context.fillStyle = streak;
    context.fillRect(x - streakWidth, bandY - bandWidth * 0.48, streakWidth * 2, bandWidth * 0.96);
  }

  const glow = context.createRadialGradient(width * 0.38, bandY + bandWidth * 0.08, 0, width * 0.38, bandY + bandWidth * 0.08, bandWidth * 0.48);
  glow.addColorStop(0, `rgba(120, 48, 255, ${0.28 + pulse * 0.12})`);
  glow.addColorStop(0.45, "rgba(85, 83, 255, 0.16)");
  glow.addColorStop(1, "rgba(85, 83, 255, 0)");
  context.fillStyle = glow;
  context.fillRect(0, bandY - bandWidth * 0.45, width * 0.7, bandWidth * 0.9);
  context.restore();
}

function drawTiledBackground(
  context: CanvasRenderingContext2D,
  image: ImageData,
  width: number,
  height: number,
  scrollX: number,
  scrollY: number,
  tintColor: [number, number, number],
  tintAmount: number,
  opacity: number,
): void {
  const source = document.createElement("canvas");
  source.width = image.width;
  source.height = image.height;
  source.getContext("2d")?.putImageData(processEffectBackgroundImageData(image, tintColor, tintAmount, opacity), 0, 0);
  const viewportWidth = Math.min(256, image.width);
  const viewportHeight = Math.min(192, image.height);
  const sx = mod(scrollX, Math.max(1, image.width));
  const sy = mod(scrollY, Math.max(1, image.height));
  context.save();
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  drawTiledBackgroundPass(context, source, width, height, viewportWidth, viewportHeight, sx, sy);
  context.restore();
}

function drawLasterDistortedTiledBackground(
  context: CanvasRenderingContext2D,
  image: ImageData,
  width: number,
  height: number,
  scrollX: number,
  scrollY: number,
  tintColor: [number, number, number],
  tintAmount: number,
  opacity: number,
  distortion: { localFrame: number; amplitude: number; speed: number },
): void {
  const source = document.createElement("canvas");
  source.width = image.width;
  source.height = image.height;
  source.getContext("2d")?.putImageData(processEffectBackgroundImageData(image, tintColor, tintAmount, opacity), 0, 0);
  const viewportWidth = Math.min(256, image.width);
  const viewportHeight = Math.min(192, image.height);
  const sx = mod(scrollX, Math.max(1, image.width));
  const sy = mod(scrollY, Math.max(1, image.height));
  const rowHeight = Math.max(1, Math.ceil(height / 96));
  const phase = (distortion.localFrame * distortion.speed) / 192;
  const scaledAmplitude = (distortion.amplitude / viewportWidth) * width;

  context.save();
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  for (let y = 0; y < height; y += rowHeight) {
    const sourceRow = Math.floor((y / height) * viewportHeight);
    const sourceY = mod(sy + sourceRow, source.height);
    const sourceHeight = Math.min(source.height - sourceY, Math.max(1, Math.ceil((rowHeight / height) * viewportHeight)));
    const rowPhase = (sourceRow / 192) * Math.PI * 2 + phase;
    const dx = Math.sin(rowPhase) * scaledAmplitude;
    drawTiledBackgroundRowPass(context, source, width, y, rowHeight, viewportWidth, sourceY, sourceHeight, sx, dx);
  }
  context.restore();
}

function drawTiledBackgroundPass(
  context: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  sx: number,
  sy: number,
): void {
  for (let drawnY = 0; drawnY < viewportHeight; ) {
    const sourceY = (sy + drawnY) % source.height;
    const sourceHeight = Math.min(source.height - sourceY, viewportHeight - drawnY);
    for (let drawnX = 0; drawnX < viewportWidth; ) {
      const sourceX = (sx + drawnX) % source.width;
      const sourceWidth = Math.min(source.width - sourceX, viewportWidth - drawnX);
      const dx = (drawnX / viewportWidth) * width;
      const dy = (drawnY / viewportHeight) * height;
      const dw = (sourceWidth / viewportWidth) * width;
      const dh = (sourceHeight / viewportHeight) * height;
      context.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, dx, dy, dw, dh);
      drawnX += sourceWidth;
    }
    drawnY += sourceHeight;
  }
}

function drawTiledBackgroundRowPass(
  context: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  width: number,
  y: number,
  rowHeight: number,
  viewportWidth: number,
  sourceY: number,
  sourceHeight: number,
  sx: number,
  rowOffsetX: number,
): void {
  for (let drawnX = 0; drawnX < viewportWidth; ) {
    const sourceX = (sx + drawnX) % source.width;
    const sourceWidth = Math.min(source.width - sourceX, viewportWidth - drawnX);
    const dx = (drawnX / viewportWidth) * width + rowOffsetX;
    const dw = (sourceWidth / viewportWidth) * width;
    context.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, dx, y, dw, rowHeight);
    if (rowOffsetX > 0 && dx > 0) context.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, dx - width, y, dw, rowHeight);
    if (rowOffsetX < 0 && dx + dw < width) context.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, dx + width, y, dw, rowHeight);
    drawnX += sourceWidth;
  }
}

function tintImageData(image: ImageData, tintColor: [number, number, number], tintAmount: number, opacity: number): ImageData {
  const out = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
  for (let offset = 0; offset < out.data.length; offset += 4) {
    const alpha = out.data[offset + 3] / 255;
    if (alpha <= 0) continue;
    out.data[offset] = out.data[offset] + (tintColor[0] - out.data[offset]) * tintAmount;
    out.data[offset + 1] = out.data[offset + 1] + (tintColor[1] - out.data[offset + 1]) * tintAmount;
    out.data[offset + 2] = out.data[offset + 2] + (tintColor[2] - out.data[offset + 2]) * tintAmount;
    out.data[offset + 3] = Math.round(out.data[offset + 3] * opacity);
  }
  return out;
}

function processEffectBackgroundImageData(image: ImageData, tintColor: [number, number, number], tintAmount: number, opacity: number): ImageData {
  return tintImageData(image, tintColor, tintAmount, opacity);
}

function drawTintOverlay(context: CanvasRenderingContext2D, width: number, height: number, color: [number, number, number], amount: number): void {
  if (amount <= 0) return;
  context.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${amount})`;
  context.fillRect(0, 0, width, height);
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

type SpaTextureMapping = {
  repeatS: number;
  repeatT: number;
  flipS: boolean;
  flipT: boolean;
};

function spaTextureMapping(particle: SplFrameParticle): SpaTextureMapping {
  return {
    repeatS: particle.textureRepeatS || 1,
    repeatT: particle.textureRepeatT || 1,
    flipS: particle.textureFlipS ?? false,
    flipT: particle.textureFlipT ?? false,
  };
}

function textureFromSpa(THREE: ThreeModule, texture: SpaTexture, mapping: SpaTextureMapping): import("three").CanvasTexture {
  const canvas = document.createElement("canvas");
  const baked = bakeSpaTextureMapping(texture, mapping);
  canvas.width = baked.width;
  canvas.height = baked.height;
  const context = canvas.getContext("2d");
  if (context) {
    const image = context.createImageData(baked.width, baked.height);
    image.data.set(baked.rgba);
    context.putImageData(image, 0, 0);
  }
  const canvasTexture = new THREE.CanvasTexture(canvas);
  canvasTexture.magFilter = THREE.NearestFilter;
  canvasTexture.minFilter = THREE.NearestFilter;
  canvasTexture.generateMipmaps = false;
  canvasTexture.needsUpdate = true;
  return canvasTexture;
}

function bakeSpaTextureMapping(texture: SpaTexture, mapping: SpaTextureMapping): { width: number; height: number; rgba: Uint8ClampedArray } {
  const repeatS = Math.max(1, Math.round(mapping.repeatS));
  const repeatT = Math.max(1, Math.round(mapping.repeatT));
  if (repeatS === 1 && repeatT === 1 && !mapping.flipS && !mapping.flipT) {
    return { width: texture.width, height: texture.height, rgba: texture.rgba };
  }
  const width = texture.width * repeatS;
  const height = texture.height * repeatT;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const tileY = Math.floor(y / texture.height);
    const localY = y % texture.height;
    const sourceY = mirroredTileCoord(localY, texture.height, tileY, mapping.flipT);
    for (let x = 0; x < width; x += 1) {
      const tileX = Math.floor(x / texture.width);
      const localX = x % texture.width;
      const sourceX = mirroredTileCoord(localX, texture.width, tileX, mapping.flipS);
      const source = (sourceY * texture.width + sourceX) * 4;
      rgba.set(texture.rgba.subarray(source, source + 4), (y * width + x) * 4);
    }
  }
  return { width, height, rgba };
}

function mirroredTileCoord(local: number, size: number, tile: number, flipped: boolean): number {
  const mirror = tile % 2 === 1;
  return mirror !== flipped ? size - 1 - local : local;
}

function labelTexture(THREE: ThreeModule, label: string, color: number): import("three").CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#111827";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = `#${color.toString(16).padStart(6, "0")}`;
    context.lineWidth = 8;
    context.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    context.fillStyle = "#f8fafc";
    context.font = "bold 34px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, canvas.width / 2, canvas.height / 2);
  }
  return new THREE.CanvasTexture(canvas);
}

type RgbaCrop = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

function actorTextureKey(evy: number, color: readonly [number, number, number], mosaic: number): string {
  const normalizedColor = evy === 0 ? "0:0:0" : `${color[0]}:${color[1]}:${color[2]}`;
  return `${evy}:${normalizedColor}:${mosaic}`;
}

function transformActorImage(
  image: RgbaImageData,
  evyInput: number,
  color: readonly [number, number, number],
  mosaicInput: number,
): RgbaImageData {
  const pixels = new Uint8ClampedArray(image.pixels);
  const evy = Math.max(0, Math.min(16, Math.round(evyInput)));
  if (evy > 0) {
    for (let offset = 0; offset < pixels.length; offset += 4) {
      if (pixels[offset + 3] === 0) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        const before = Math.max(0, Math.min(31, Math.round((pixels[offset + channel] / 255) * 31)));
        const after = Math.max(0, Math.min(31, color[channel] ?? 0));
        const faded = before + (((after - before) * evy) >> 4);
        pixels[offset + channel] = Math.round((faded / 31) * 255);
      }
    }
  }

  const mosaic = Math.max(0, Math.min(15, Math.round(mosaicInput)));
  if (mosaic > 0) {
    const blockSize = mosaic + 1;
    const source = new Uint8ClampedArray(pixels);
    for (let blockY = 0; blockY < image.height; blockY += blockSize) {
      for (let blockX = 0; blockX < image.width; blockX += blockSize) {
        const blockWidth = Math.min(blockSize, image.width - blockX);
        const blockHeight = Math.min(blockSize, image.height - blockY);
        let sample = -1;
        for (let y = 0; y < blockHeight && sample < 0; y += 1) {
          for (let x = 0; x < blockWidth; x += 1) {
            const offset = ((blockY + y) * image.width + blockX + x) * 4;
            if (source[offset + 3] !== 0) {
              sample = offset;
              break;
            }
          }
        }
        const rgba = sample < 0 ? [0, 0, 0, 0] : [source[sample], source[sample + 1], source[sample + 2], source[sample + 3]];
        for (let y = 0; y < blockHeight; y += 1) {
          for (let x = 0; x < blockWidth; x += 1) {
            const offset = ((blockY + y) * image.width + blockX + x) * 4;
            pixels[offset] = rgba[0];
            pixels[offset + 1] = rgba[1];
            pixels[offset + 2] = rgba[2];
            pixels[offset + 3] = rgba[3];
          }
        }
      }
    }
  }
  return { width: image.width, height: image.height, pixels };
}

function rgbaCanvasTexture(
  THREE: ThreeModule,
  image: RgbaImageData,
  crop?: RgbaCrop,
): { texture: import("three").CanvasTexture; width: number; height: number; crop: RgbaCrop } {
  const source = document.createElement("canvas");
  source.width = image.width;
  source.height = image.height;
  const sourceContext = source.getContext("2d");
  sourceContext?.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);

  const { minX, minY, maxX, maxY } = crop ?? rgbaContentBounds(image);

  const contentWidth = Math.max(1, maxX - minX + 1);
  const contentHeight = Math.max(1, maxY - minY + 1);
  const canvas = document.createElement("canvas");
  canvas.width = contentWidth + 2;
  canvas.height = contentHeight + 2;
  canvas.getContext("2d")?.drawImage(source, minX, minY, contentWidth, contentHeight, 1, 1, contentWidth, contentHeight);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  return { texture, width: canvas.width, height: canvas.height, crop: { minX, minY, maxX, maxY } };
}

function rgbaContentBounds(image: RgbaImageData): RgbaCrop {
  let minX = image.width, minY = image.height, maxX = -1, maxY = -1;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if (image.pixels[(y * image.width + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < minX || maxY < minY
    ? { minX: 0, minY: 0, maxX: image.width - 1, maxY: image.height - 1 }
    : { minX, minY, maxX, maxY };
}

function fallbackTexture(THREE: ThreeModule): import("three").CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#ff00ff";
    context.fillRect(0, 0, 16, 16);
    context.fillRect(16, 16, 16, 16);
    context.fillStyle = "#111827";
    context.fillRect(16, 0, 16, 16);
    context.fillRect(0, 16, 16, 16);
  }
  return new THREE.CanvasTexture(canvas);
}

function circleTexture(THREE: ThreeModule): import("three").CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(16, 16, 1, 16, 16, 15);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.62, "rgba(255,255,255,0.92)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(16, 16, 15, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}
