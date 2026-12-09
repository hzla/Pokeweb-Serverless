import { encodeFollowerFrames, followerFramesFromSheet, type FollowerFrame } from "../pokeweb/followingPokemonModel";
import { downloadBytes } from "../pokeweb/fileSystemModel";
import { readPngImage } from "./readPngImage";

const templates = {
  32: new URL("../assets/following/template-32-8.btx", import.meta.url),
  64: new URL("../assets/following/template-64-8.btx", import.meta.url),
};

export async function encodeOverworldSpritePng(file: File): Promise<Uint8Array> {
  const image = await readPngImage(file);
  const frames = followerFramesFromSheet({ ...image, rgba: new Uint8Array(image.rgba.buffer, image.rgba.byteOffset, image.rgba.byteLength) });
  const response = await fetch(templates[frames[0].width as 32 | 64]);
  if (!response.ok) throw new Error("Missing overworld sprite template.");
  return encodeFollowerFrames(frames, new Uint8Array(await response.arrayBuffer()));
}

export function downloadOverworldSpritePng(image: FollowerFrame, name: string): void {
  const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
  canvas.toBlob(async blob => { if (blob) downloadBytes(new Uint8Array(await blob.arrayBuffer()), name); }, "image/png");
}
