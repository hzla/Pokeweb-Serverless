import { TIDE_LAYERS, type Tide } from "./guidedParticles";
import { requireAnimationAccess } from "./aiFeatureAccess";
import { parseSpaArchive, type SpaArchive } from "./nitroSpa";

export function syncFormation(archive: SpaArchive, source: Tide, field: string) {
  if (field !== "radius" && field !== "arc" && field !== "turns") return;
  for (const { tide } of archive.resources) {
    if (tide && (tide.layer < 7) === (source.layer < 7)) tide[field] = source[field];
  }
}

export const ORIGIN_PULSE_DURATION = 366;

// [start, end) in native ticks from each Emit. The dome supplies the clock.
// SPL emits one batch per tick in script order. Foam is emitted nine ticks
// before the dome, and a delayed batch draws for one extra tick at the end.
const windows = [
  [0, 184], [10, 184], [6, 186], [36, 240], [32, 240], [176, 238], [12, 240],
  [0, ORIGIN_PULSE_DURATION], [252, 365], [184, 358],
  [184, ORIGIN_PULSE_DURATION], [184, 318], [184, 284],
] as const;

export function originPulseTiming(layer: number) {
  const [start, end] = windows[layer];
  return { startDelayFrames: start, particleLifeFrames: end - start };
}

/** Only retime a complete legacy preset with its original all-at-once schedule. */
export function upgradeOriginPulseTiming(archive: SpaArchive): SpaArchive {
  if (archive.resources.length !== TIDE_LAYERS.length || !archive.resources.every((r, i) =>
    r.tide?.layer === i && !r.selfMaintaining && r.emitterLifeFrames === 1 &&
    r.particleLifeFrames === ORIGIN_PULSE_DURATION && r.startDelayFrames === 0)) return archive;
  return { ...archive, resources: archive.resources.map((r, i) => ({ ...r, ...originPulseTiming(i), selfMaintaining: true })) };
}

export async function loadOriginPulse() {
  requireAnimationAccess();
  const response = await fetch(new URL("../assets/codeinjection/originPulse.spa", import.meta.url));
  if (!response.ok) throw new Error("Could not load the Origin Pulse preset.");
  return parseSpaArchive(new Uint8Array(await response.arrayBuffer()));
}

export function originPulseScript(spaId: number) {
  if (!Number.isInteger(spaId) || spaId < 0 || spaId > 65535) throw new Error("Invalid Origin Pulse SPA slot.");
  const emit = (i: number) => `Emit ${spaId}, ${i}, ${i >= 7 ? "DEFENDER" : "ATTACKER"}, NONE, 0, 0, 0, 1x, 1x, 1x, 1x`;
  // SPL draws in reverse order of creation. The dome doubles as the endpoint.
  const order = [12, 11, 9, 8, 3, 4, 6, 2, 5, 1, 0, 10, 7];
  if (order.length !== TIDE_LAYERS.length) throw new Error("Incomplete Origin Pulse formation.");
  return [
    "MoveCamera INTERPOLATION, ATTACKER, 20, 0, 8",
    `LoadSPA ${spaId}`,
    "ChangeBackgroundColor 4, 0, 12, 1, 0, 0, 0",
    ...order.map(emit),
    "AudioContainer CONTINUE",
    "PlaySound 1480, SE1, 14, 0, 0, 108, 0, 0, 0",
    "PlaySound 1511, SE2, 14, 56, -300, 90, 0, 0, 0",
    "PlaySound 1376, SE1, 14, 90, 0, 0, 0, 0, 0",
    "PlaySound 1896, SE1, 14, 164, 0, 124, 0, 0, 0",
    "PlaySound 1461, SE2, 16, 184, 0, 120, 0, 0, 0",
    "PlaySound 1376, SE1, 16, 242, 0, 0, 0, 0, 0",
    "PlaySound 1452, SE2, 16, 271, -200, 120, 0, 0, 0",
    "AudioContainer SUSPEND",
    "Wait 148",
    "MoveCamera INTERPOLATION, INIT, 22, 0, 8",
    "Wait 32",
    "ChangeSpriteColor DEFENDER, 0, 9, 1, 5, 24, 31",
    "ToggleFreezeSprite DEFENDER, START",
    "ShakeSprite DEFENDER, 2, 1229, 0, 2, 1, 6",
    "Wait 17",
    "MoveCamera INTERPOLATION, DEFENDER, 30, 0, 8",
    "Wait 63",
    "ChangeSpriteColor DEFENDER, 9, 16, 1, 28, 31, 31",
    "Wait 14",
    "ShakeSprite DEFENDER, 2, 1638, 0, 2, 1, 4",
    "Wait 22",
    "ChangeSpriteColor DEFENDER, 16, 0, 1, 28, 31, 31",
    "Wait 24",
    "ToggleFreezeSprite DEFENDER, STOP",
    "ChangeBackgroundColor 4, 12, 0, 1, 0, 0, 0",
    "Wait 17",
    "MoveCamera INTERPOLATION, INIT, 25, 0, 8",
    "LetCMDsFinish ALL",
    "TerminateMoveScript",
  ].join("\n");
}
