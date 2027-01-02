import { readU32, writeU32 } from "../nds/binary";
import type { SpaArchive, SpaResource } from "./nitroSpa";
import { requireAnimationAccess } from "./aiFeatureAccess";

export function megaParticleTag(resource?: SpaResource): number | undefined {
  const h = resource?.rawHeader;
  if (h && h[85] === 0xa1 && h[86] === 0x47 && h[87] === 0x4d && h[84] <= 34) return 0x4d47a100 + h[84];
}

export function isExperimentalEmitter(resource?: SpaResource): boolean {
  return Boolean(resource?.orbit || resource?.shell || resource?.tide || megaParticleTag(resource) !== undefined);
}

export function checkParticleArchiveAccess(archive: SpaArchive): void {
  if (archive.resources.some(isExperimentalEmitter)) requireAnimationAccess();
}

export const ORBIT_TAG = 0x4f475001;
export const ORBIT_COUNT = 48;
export type Orbit = {
  kind: "orbit";
  start: number;
  end: number;
  tilt: number;
  turns: number;
  width: number;
  ease: number;
};

export const DEFAULT_ORBIT: Orbit = { kind: "orbit", start: 61, end: 53, tilt: -9, turns: 2, width: 12, ease: 1 };

// The spare halfword after the rotation and three bytes above offsetPos
// carry a versioned recipe. Do not normalize any untagged resource padding.
export function readOrbit(header: Uint8Array): Orbit | undefined {
  if (header.length < 88 || readU32(header, 84) !== ORBIT_TAG) return;
  const orbit: Orbit = { kind: "orbit", start: header[58], end: header[59], tilt: header[77] << 24 >> 24,
    turns: (header[78] << 24 >> 24) / 4, width: header[79] & 31, ease: header[79] >> 5 };
  validateOrbit(orbit);
  return orbit;
}

export function writeOrbit(header: Uint8Array, orbit?: Orbit) {
  if (!orbit) {
    if (readU32(header, 84) === ORBIT_TAG) {
      header.fill(0, 58, 60);
      header.fill(0, 77, 80);
      header.fill(0, 84, 88);
    }
    return;
  }
  validateOrbit(orbit);
  const { start, end, tilt, turns, width, ease } = orbit;
  header[58] = start;
  header[59] = end;
  header[77] = tilt;
  header[78] = turns * 4;
  header[79] = width | (ease << 5);
  writeU32(header, 84, ORBIT_TAG);
}

function validateOrbit({ start, end, tilt, turns, width, ease }: Orbit) {
  if (![start, end, tilt, turns * 4, width, ease].every(Number.isInteger)
    || start < 1 || start > 96 || end < 1 || end > 96 || Math.abs(tilt) > 90
    || Math.abs(turns) > 8 || width < 1 || width > 24 || ease < 0 || ease > 2) {
    throw new Error("Orbit settings exceed the supported range.");
  }
}

/** Normalize one burst of SPL billboards. Texture, tint, delay and index stay native. */
export function createOrbitEmitter(source: SpaResource): SpaResource {
  return {
    ...source, shell: undefined, orbit: { ...DEFAULT_ORBIT }, rawHeader: new Uint8Array(88), flags: 0,
    emissionType: 0, drawType: 0, emissionAxis: 0, emissionCount: ORBIT_COUNT, emissionIntervalFrames: 1,
    emitterLifeFrames: 1, particleLifeFrames: 56, emitterBasePos: [0, 2.5, 0],
    radius: 0, length: 0, axis: [0, 1, 0], initVelPosAmplifier: 0, initVelAxisAmplifier: 0,
    baseScale: 1, aspectRatio: 1, baseAlpha: 1, airResistance: 1, scaleAnimDir: 1,
    minRotation: 0, maxRotation: 0, initAngle: 0, hasRotation: false, randomInitAngle: false,
    selfMaintaining: true, followEmitter: false, hideParent: false, randomizeLoopedAnim: false,
    variance: { baseScale: 0, lifeTime: 0, initVel: 0 }, loopFrames: 20,
    cameraOffset: false, offsetPos: 0, polygonX: 0, polygonY: 0, dpolCenter: false,
    textureTileCountS: 0, textureTileCountT: 0, flipTextureS: false, flipTextureT: false,
    scaleAnim: undefined, colorAnim: undefined, alphaAnim: undefined, texAnim: undefined,
    childResource: undefined, behaviors: [],
  };
}

export { TIDE_LAYERS, TIDE_TAG, readTide, writeTide, type Tide } from "./particleLayers";
