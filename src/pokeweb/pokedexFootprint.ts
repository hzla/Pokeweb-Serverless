import { readAscii, readU32 } from "../nds/binary";
import { recordGenericChange } from "./actionChangelog";
import { parseNitroPalette } from "./nitroBg";
import { decompressNitro, parsePokemonCellBank } from "./pokemonSpriteModel";
import { replaceDexMember } from "./pokedexRoster";
import { decodeRecord, type ProjectState } from "./projectStore";
import { encodeW2AnimLz10 } from "./w2animCodec";

const BW1_FORMS = [[487, 1], [492, 1]];
const BW2_FORMS = [...BW1_FORMS, [646, 1], [646, 2], [647, 1], [641, 1], [642, 1], [645, 1]];
const WIDTH = 16;
const HEIGHT = 16;

type FootprintMember = { archive: "pokemon_footprints" | "pokemon_form_footprints"; index: number; shared: boolean };

export function dexFootprintMember(project: ProjectState, species: number, form: number): FootprintMember {
  const forms = project.session.baseRom === "BW" ? BW1_FORMS : BW2_FORMS;
  const index = forms.findIndex(([id, variant]) => id === species && variant === form);
  if (index >= 0) return { archive: "pokemon_form_footprints", index, shared: false };
  const formCount = decodeRecord(project, "personal", species).raw?.num_forms ?? 1;
  const dedicatedForms = forms.filter(([id]) => id === species).length;
  return { archive: "pokemon_footprints", index: species + 5, shared: form > 0 || formCount - 1 > dedicatedForms };
}

function footprintData(project: ProjectState, species: number, form: number) {
  const member = dexFootprintMember(project, species, form);
  const raw = project.narcs[member.archive]?.rawFiles[member.index];
  const base = project.narcs.pokemon_footprints?.rawFiles;
  if (!raw?.length || !base?.[0]) throw new Error("No footprint graphic is available.");
  const bytes = unwrapNitro(raw);
  const cellFile = base[species <= 493 && member.archive === "pokemon_form_footprints" ? 2 : 4];
  const bank = parsePokemonCellBank(unwrapNitro(cellFile));
  const [lower, upper] = bank.cells[0]?.oams ?? [];
  if (readAscii(bytes, 0, 4) !== "RGCN" || readAscii(bytes, 16, 4) !== "RAHC" ||
      readU32(bytes, 28) !== 3 || readU32(bytes, 40) !== 256 || bytes.length !== 304 ||
      bank.mappingMode !== 2 || bank.cells[0]?.oams.length !== 2 ||
      !lower || !upper || lower.x !== -8 || upper.x !== -8 || lower.y !== 0 || upper.y !== -8 ||
      lower.characterName !== 0 || upper.characterName !== 1 ||
      [lower, upper].some((oam) => oam.width !== 16 || oam.height !== 8 || oam.flipX || oam.flipY || oam.palette !== 0 || oam.characterBits !== 4)) {
    throw new Error("This footprint’s native 16 × 16 layout could not be verified.");
  }
  return { member, raw, bytes, palette: parseNitroPalette(unwrapNitro(base[0])).slice(0, 16) };
}

function unwrapNitro(bytes: Uint8Array): Uint8Array {
  return bytes[0] === 0x10 || bytes[0] === 0x11 ? decompressNitro(bytes) : bytes;
}

const pixelByte = (x: number, y: number) => 48 + (y < 8 ? 128 : 0) + (x >= 8 ? 32 : 0) + (y % 8) * 4 + (x % 8 >> 1);

export function readDexFootprint(project: ProjectState, species: number, form: number): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer>; shared: boolean } {
  const { member, bytes, palette } = footprintData(project, species, form);
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const index = bytes[pixelByte(x, y)] >> ((x & 1) * 4) & 15;
      if (index && palette[index]) data.set(palette[index], (y * WIDTH + x) * 4);
    }
  }
  return { width: WIDTH, height: HEIGHT, data, shared: member.shared };
}

export function importDexFootprint(project: ProjectState, species: number, form: number, image: { width: number; height: number; data: Uint8ClampedArray }): void {
  if (image.width !== WIDTH || image.height !== HEIGHT || image.data.length !== WIDTH * HEIGHT * 4) {
    throw new Error("Choose a 16 × 16 PNG.");
  }
  const { member, bytes, palette } = footprintData(project, species, form);
  const next = bytes.slice();
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const pixel = (y * WIDTH + x) * 4;
      let index = 0;
      if (image.data[pixel + 3] >= 128) {
        let nearest = Infinity;
        for (let color = 1; color < palette.length; color++) {
          const [r, g, b] = palette[color];
          const distance = (image.data[pixel] - r) ** 2 + (image.data[pixel + 1] - g) ** 2 + (image.data[pixel + 2] - b) ** 2;
          if (distance < nearest) { nearest = distance; index = color; }
        }
      }
      const at = pixelByte(x, y), shift = (x & 1) * 4;
      next[at] = (next[at] & ~(15 << shift)) | index << shift;
    }
  }
  if (!next.every((value, index) => value === bytes[index])) putFootprint(project, species, member, encodeW2AnimLz10(next));
}

export function copyDexFootprint(project: ProjectState, species: number, form: number, donor: number): void {
  const { member, bytes } = footprintData(project, species, form);
  const source = footprintData(project, donor, 0);
  if (!source.bytes.every((value, index) => value === bytes[index])) putFootprint(project, species, member, source.raw.slice());
}

function putFootprint(project: ProjectState, species: number, member: FootprintMember, bytes: Uint8Array): void {
  replaceDexMember(project, member.archive, member.index, bytes);
  recordGenericChange(project, "pokemon_footprints", `Species ${species} footprint edited.`, undefined, { key: `footprint:${member.archive}:${member.index}` });
}
