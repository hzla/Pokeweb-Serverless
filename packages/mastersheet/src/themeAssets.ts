import { assetKeys, GAME_FONTS, MOVE_FRAME_PARTS, type AssetProvider } from "./assetKeys";

/**
 * The viewer's theme pieces that come as files: the move buttons' frames and the game's fonts. Both are optional; a
 * bundle without them shows plain move chips and the viewer's own fonts.
 */

/**
 * Sets each move frame that loads on the viewer as --msv-move-<type>-<l|m|r> (an empty slot's as --msv-move-none-*),
 * and marks the viewer `-move-frames` so the stylesheet draws moves with them. Without any, moves keep the plain frame.
 */
export async function installMoveFrames(shell: HTMLElement, assets: AssetProvider, types: number[]): Promise<boolean> {
  const wanted = (["none", ...types] as Array<number | "none">).flatMap((type) => MOVE_FRAME_PARTS.map((part) => ({ type, part })));
  const loaded = await Promise.all(wanted.map(({ type, part }) => assets.url(assetKeys.moveFrame(type, part)).then((url) => ({ type, part, url }), () => undefined)));
  const frames = loaded.filter((frame) => frame !== undefined);
  if (!frames.length) return false;
  for (const { type, part, url } of frames) shell.style.setProperty(`--msv-move-${type}-${part}`, `url("${url}")`);
  shell.classList.add("-move-frames");
  return true;
}

let fontsLoaded: Promise<boolean> | undefined;

/**
 * Adds the game's fonts to the page as "Gen5 Text" and "Gen5 Small" (font faces only work on the document, not inside
 * a shadow root). All four files or none: half a font family would mix two looks. False when they can't be had.
 */
export function loadGameFonts(assets: AssetProvider): Promise<boolean> {
  fontsLoaded ??= (async () => {
    try {
      const faces = await Promise.all(GAME_FONTS.map(async (font) => new FontFace(font.family, `url("${await assets.url(font.key)}")`, { weight: font.weight })));
      await Promise.all(faces.map((face) => face.load()));
      for (const face of faces) document.fonts.add(face);
      return true;
    } catch (error) {
      console.warn("The game's fonts couldn't be loaded; the viewer keeps its own.", error);
      return false;
    }
  })();
  return fontsLoaded;
}
