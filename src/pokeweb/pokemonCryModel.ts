import { align, readAscii, readU32, writeU16, writeU32 } from "../nds/binary";
import { recordGenericChange } from "./actionChangelog";
import { decodeAudioBuffer } from "./audioFile";
import { setRomFileReplacement } from "./fileSystemModel";
import { findPokemonPersonalFormOwner, pokemonSpeciesLabel } from "./pokemonLabels";
import {
  getNitroWaveArchiveMetadata,
  invalidateNitroSdatCache,
  loadNitroSdatFromProject,
  renderNitroWaveArchivePcm,
  type NitroRenderedPcm,
  type NitroSdat,
  type NitroWaveArchiveMetadata,
} from "./nitroSound";
import { decodeRecord, type ProjectState } from "./projectStore";
import { FIRST_ADDED_SPECIES, isAddedSpecies, speciesExpansionConfig } from "./speciesExpansionIds";

const MAX_CRY_ARCHIVE_BYTES = 32 * 1024 * 1024;

export type PokemonCryInfo = NitroWaveArchiveMetadata & {
  requestedPersonalId: number;
  cryId: number;
  archiveId: number;
  archiveFileId: number;
  sdatFileId: number;
  sdatPath: string;
  bytes: Uint8Array;
  sharedCry: boolean;
};

export async function getPokemonCryInfo(project: ProjectState, requestedPersonalId: number): Promise<PokemonCryInfo> {
  if (project.session.generation !== "gen5") throw new Error("Pokemon cry editing is currently available for Black, White, Black 2, and White 2 ROMs.");
  const sdat = await loadNitroSdatFromProject(project);
  if (sdat.sourceFileId === undefined) throw new Error("The ROM's SDAT file could not be associated with a NitroFS file ID.");
  const cryId = resolvePokemonCryId(project, sdat, requestedPersonalId);
  const archive = sdat.waveArchiveInfos[cryId];
  const entry = archive && sdat.files[archive.fileId];
  if (!archive || !entry) throw new Error(`Cry archive ${cryId} is missing from the ROM's SDAT.`);
  const metadata = getNitroWaveArchiveMetadata(entry.data);
  return {
    requestedPersonalId,
    cryId,
    archiveId: archive.id,
    archiveFileId: archive.fileId,
    sdatFileId: sdat.sourceFileId,
    sdatPath: sdat.sourcePath ?? `ROM file ${sdat.sourceFileId}`,
    bytes: entry.data,
    sharedCry: isSharedCry(project, sdat, requestedPersonalId, cryId, archive.fileId),
    ...metadata,
  };
}

export async function renderPokemonCryPcm(project: ProjectState, requestedPersonalId: number): Promise<NitroRenderedPcm> {
  return renderNitroWaveArchivePcm((await getPokemonCryInfo(project, requestedPersonalId)).bytes);
}

export async function importPokemonCryFile(project: ProjectState, personalId: number, file: File): Promise<PokemonCryInfo> {
  if (!/\.(mp3|wav)$/iu.test(file.name)) {
    return importPokemonCryArchive(project, personalId, new Uint8Array(await file.arrayBuffer()));
  }
  const current = await getPokemonCryInfo(project, personalId);
  const context = new OfflineAudioContext(1, 1, current.sampleRate);
  const decoded = await decodeAudioBuffer(file, context);
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
  return importPokemonCryArchive(project, personalId, encodePokemonCryAudio(current.bytes, channels));
}

/** Replace wave zero with one-shot PCM8, keeping the native playback rate and timer. */
export function encodePokemonCryAudio(archive: Uint8Array, channels: Float32Array[]): Uint8Array {
  const frames = channels[0]?.length ?? 0;
  if (!frames || channels.some((channel) => channel.length !== frames)) throw new Error("The decoded cry has invalid channel data.");
  const waveCount = readU32(archive, 0x38);
  const wave = readU32(archive, 0x3c);
  const samples = wave + 12;
  if (!waveCount || wave < 0x3c + 4 * waveCount || samples > archive.length) throw new Error("The cry has an invalid wave header.");
  let end = archive.length;
  for (let i = 1; i < waveCount; i++) {
    const offset = readU32(archive, 0x3c + 4 * i);
    if (offset > wave) end = Math.min(end, offset);
  }
  if (samples > end) throw new Error("The cry has overlapping wave headers.");
  const paddedFrames = align(frames, 4);
  const delta = samples + paddedFrames - end;
  if (archive.length + delta > MAX_CRY_ARCHIVE_BYTES) throw new Error("The converted cry archive is larger than 32 MB.");
  const out = new Uint8Array(archive.length + delta);
  out.set(archive.subarray(0, samples));
  out.set(archive.subarray(end), samples + paddedFrames);
  writeU32(out, 0x08, out.length);
  writeU32(out, 0x14, out.length - 0x10);
  for (let i = 1; i < waveCount; i++) {
    const entry = 0x3c + 4 * i;
    const offset = readU32(archive, entry);
    if (offset >= end) writeU32(out, entry, offset + delta);
  }
  out[wave] = 0; // signed PCM8
  out[wave + 1] = 0; // one-shot
  writeU16(out, wave + 6, 0);
  writeU32(out, wave + 8, paddedFrames / 4);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    out[samples + i] = Math.max(-128, Math.min(127, Math.round(sum * 128 / channels.length)));
  }
  return out;
}

export async function importPokemonCryArchive(project: ProjectState, requestedPersonalId: number, bytes: Uint8Array): Promise<PokemonCryInfo> {
  validatePokemonCryArchive(bytes);
  const before = await getPokemonCryInfo(project, requestedPersonalId);
  const sdat = await loadNitroSdatFromProject(project);
  const nextSdat = replaceSdatFile(sdat.bytes, before.archiveFileId, bytes);
  setRomFileReplacement(project, before.sdatFileId, nextSdat);
  invalidateNitroSdatCache(project);
  const subject = pokemonSpeciesLabel(project, requestedPersonalId);
  recordGenericChange(project, "pokemon_cries", `${subject}'s cry archive was imported.`, subject, {
    key: `pokemon-cry:${before.cryId}`,
  });
  return getPokemonCryInfo(project, requestedPersonalId);
}

export function validatePokemonCryArchive(bytes: Uint8Array): NitroWaveArchiveMetadata {
  if (bytes.length > MAX_CRY_ARCHIVE_BYTES) throw new Error("The imported cry archive is larger than 32 MB.");
  if (bytes.length < 0x40 || readAscii(bytes, 0, 4) !== "SWAR" || readAscii(bytes, 0x10, 4) !== "DATA") {
    throw new Error("Choose an MP3, WAV, or Nintendo DS SWAR file.");
  }
  const declaredLength = readU32(bytes, 0x08);
  if (declaredLength !== bytes.length) throw new Error(`The SWAR header declares ${declaredLength} bytes, but the file contains ${bytes.length}.`);
  const dataLength = readU32(bytes, 0x14);
  if (dataLength + 0x10 !== bytes.length) throw new Error("The SWAR DATA block size does not match the file length.");
  if (bytes.length % 4 !== 0) throw new Error("The SWAR file length must be aligned to four bytes.");
  return getNitroWaveArchiveMetadata(bytes);
}

export function replaceSdatFile(sdatBytes: Uint8Array, fileId: number, replacement: Uint8Array): Uint8Array {
  if (readAscii(sdatBytes, 0, 4) !== "SDAT") throw new Error("The source sound archive is not a valid SDAT.");
  const fatOffset = readU32(sdatBytes, 0x20);
  const fileOffset = readU32(sdatBytes, 0x28);
  if (readAscii(sdatBytes, fatOffset, 4) !== "FAT " || readAscii(sdatBytes, fileOffset, 4) !== "FILE") {
    throw new Error("The SDAT FAT or FILE block is missing.");
  }
  const fileCount = readU32(sdatBytes, fatOffset + 8);
  if (!Number.isInteger(fileId) || fileId < 0 || fileId >= fileCount) throw new Error(`SDAT file ${fileId} is out of range.`);
  const targetFatOffset = fatOffset + 12 + fileId * 16;
  const oldOffset = readU32(sdatBytes, targetFatOffset);
  const oldLength = readU32(sdatBytes, targetFatOffset + 4);
  if (oldOffset < fileOffset || oldOffset + oldLength > sdatBytes.length) throw new Error(`SDAT file ${fileId} has invalid bounds.`);
  const oldEnd = oldOffset + oldLength;
  let nextOffset = sdatBytes.length;
  for (let id = 0; id < fileCount; id++) {
    const offset = readU32(sdatBytes, fatOffset + 12 + id * 16);
    if (offset > oldOffset) nextOffset = Math.min(nextOffset, offset);
  }
  // Retail SDATs pad each member to 32 bytes. Keep subsequent files aligned.
  const padded = oldOffset % 32 === 0 && align(oldEnd, 32) === nextOffset;
  const copyFrom = padded ? nextOffset : oldEnd;
  const newEnd = oldOffset + replacement.length;
  const copyTo = padded ? align(newEnd, 32) : newEnd;
  const delta = copyTo - copyFrom;
  const out = new Uint8Array(sdatBytes.length + delta);
  out.set(sdatBytes.subarray(0, oldOffset));
  out.set(replacement, oldOffset);
  out.set(sdatBytes.subarray(copyFrom), copyTo);

  for (let currentId = 0; currentId < fileCount; currentId += 1) {
    const entryOffset = fatOffset + 12 + currentId * 16;
    const dataOffset = readU32(sdatBytes, entryOffset);
    if (currentId === fileId) writeU32(out, entryOffset + 4, replacement.length);
    else if (dataOffset > oldOffset) writeU32(out, entryOffset, dataOffset + delta);
  }
  writeU32(out, 0x08, out.length);
  writeU32(out, 0x2c, readU32(sdatBytes, 0x2c) + delta);
  writeU32(out, fileOffset + 4, readU32(sdatBytes, fileOffset + 4) + delta);
  return out;
}

/** Retail BW2's six form overrides and BW1's Sky Shaymin override. */
const RETAIL_CRY_LAYOUTS = new Set(["IRBO", "IRAO", "IREO", "IRDO"]);
const BW2_FORM_CRIES = new Map([
  ["492:1", 685], ["646:1", 686], ["646:2", 687],
  ["641:1", 688], ["642:1", 689], ["645:1", 690],
]);

function nativeCryId(project: ProjectState, species: number, form: number): number {
  const config = speciesExpansionConfig(project);
  const donor = isAddedSpecies(project, species) ? config?.cries[species - FIRST_ADDED_SPECIES] ?? 1 : species;
  if (project.session.baseRom === "BW") return donor === 492 && form === 1 ? 650 : donor;
  return BW2_FORM_CRIES.get(`${donor}:${form}`) ?? donor;
}

function resolvePokemonCryId(project: ProjectState, sdat: NitroSdat, requestedPersonalId: number): number {
  const owner = findPokemonPersonalFormOwner(project, requestedPersonalId);
  const retailLayout = RETAIL_CRY_LAYOUTS.has(project.romInfo.idCode);
  if (!retailLayout && hasCryArchive(sdat, requestedPersonalId)) return requestedPersonalId;
  const cryId = retailLayout
    ? nativeCryId(project, owner?.speciesId ?? requestedPersonalId, owner?.formIndex ?? 0)
    : owner?.speciesId ?? requestedPersonalId;
  if (hasCryArchive(sdat, cryId)) return cryId;
  throw new Error(`No cry archive was found for Pokemon personal entry ${requestedPersonalId}.`);
}

function isSharedCry(project: ProjectState, sdat: NitroSdat, requestedPersonalId: number, cryId: number, archiveFileId: number): boolean {
  const owner = findPokemonPersonalFormOwner(project, requestedPersonalId);
  const species = owner?.speciesId ?? requestedPersonalId;
  if (isAddedSpecies(project, species)) return true;
  const formCount = decodeRecord(project, "personal", species).raw?.num_forms ?? 1;
  const form = owner?.formIndex ?? 0;
  for (let index = 0; index < formCount; index++) {
    if (index !== form && nativeCryId(project, species, index) === cryId) return true;
  }
  const config = speciesExpansionConfig(project);
  if (config?.cries.some((donor, index) => donor === cryId && config.sprites[index])) return true;
  return sdat.waveArchiveInfos.some((archive, index) => index !== cryId && archive?.fileId === archiveFileId);
}

function hasCryArchive(sdat: NitroSdat, cryId: number): boolean {
  const archive = sdat.waveArchiveInfos[cryId];
  const entry = archive && sdat.files[archive.fileId];
  return Boolean(entry && readAscii(entry.data, 0, 4) === "SWAR");
}
