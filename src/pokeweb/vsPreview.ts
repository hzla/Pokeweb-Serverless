import type { NativeFont, Image } from "../customUi/assets";
import type { AnimatedNitroPrimitive } from "./nitroAnimatedModel";
import type { VsScene } from "./vsBackground";

function nameTexture(font: NativeFont, name: string, right: boolean): Image {
  const glyphs = Array.from(name, c => font.glyph(c));
  const width = glyphs.reduce((sum, g) => sum + (g?.advance ?? 0), 0);
  let x = right ? Math.max(0, 16 - Math.floor(width / 2)) : Math.max(0, 56 - Math.floor(width / 2));
  const pixels = new Uint8ClampedArray(128 * 16 * 4);
  for (const glyph of glyphs) {
    if (!glyph) continue;
    for (let i = 0; i < glyph.pixels.length; i++) {
      const dx = x + i % glyph.width, dy = Math.floor(i / glyph.width);
      const level = glyph.pixels[i];
      if (level && dx < 128 && dy < 16) pixels.set(level === 1 ? [255, 255, 255, 255] : [165, 165, 165, 255], (dy * 128 + dx) * 4);
    }
    x += glyph.advance;
  }
  return { pixels, width: 128, height: 16 };
}

export function vsCaptions(font: NativeFont, player: string, opponent: string) {
  return { name_down: nameTexture(font, player, false), name_up: nameTexture(font, opponent, true) };
}

function coordinate(n: number, size: number, repeat?: boolean, flip?: boolean) {
  const x = Math.floor(n * size);
  if (!repeat) return Math.min(size - 1, Math.max(0, x));
  return (flip && (x & size) ? ~x : x) & (size - 1);
}

// These cut-ins use an orthographic camera spanning 128×96 model units.
// Sample the original triangles, including the seam and the logo geometry.
function paint(out: Uint8ClampedArray, p: AnimatedNitroPrimitive, replacements: Record<string, Image>) {
  const { positions: v, indices, uvs: uv, material: mat } = p;
  const tex = mat.texture;
  if (!tex || !uv || p.visible === false || !mat.alpha) return;
  const image = replacements[tex.name];
  const { width, height } = image ?? tex;
  const rgba = image?.pixels ?? tex.rgba;
  for (let k = 0; k < indices.length; k += 3) {
    const i = indices[k], j = indices[k + 1], l = indices[k + 2];
    const ax = 128 + 2 * v[i * 3], ay = 96 - 2 * v[i * 3 + 1];
    const bx = 128 + 2 * v[j * 3], by = 96 - 2 * v[j * 3 + 1];
    const cx = 128 + 2 * v[l * 3], cy = 96 - 2 * v[l * 3 + 1];
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(256, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(192, Math.ceil(Math.max(ay, by, cy)));
    const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(det) < 1e-6) continue;
    for (let y = y0; y < y1; y++)for (let x = x0; x < x1; x++) {
      const dx = x + .5 - ax, dy = y + .5 - ay;
      const b = (dx * (cy - ay) - dy * (cx - ax)) / det, c = ((bx - ax) * dy - (by - ay) * dx) / det, a = 1 - b - c;
      if (a < -1e-7 || b < -1e-7 || c < -1e-7) continue;
      const s = coordinate(a * uv[i * 2] + b * uv[j * 2] + c * uv[l * 2], width, mat.repeatS, mat.flipS);
      const t = coordinate(a * uv[i * 2 + 1] + b * uv[j * 2 + 1] + c * uv[l * 2 + 1], height, mat.repeatT, mat.flipT);
      const src = (t * width + s) * 4, dst = (y * 256 + x) * 4, alpha = mat.alpha * rgba[src + 3] / 255;
      if (!alpha) continue;
      const under = out[dst + 3] * (1 - alpha) / 255;
      for (let ch = 0; ch < 3; ch++)out[dst + ch] = (rgba[src + ch] * alpha + out[dst + ch] * under) / (alpha + under);
      out[dst + 3] = (alpha + under) * 255;
    }
  }
}

export function renderVsFrame(scene: VsScene, frame: number, replacements: Record<string, Image>): Image {
  const pixels = new Uint8ClampedArray(256 * 192 * 4);
  for (const m of scene.models) m.sample(Math.min(frame, m.frameCount - 1));
  const surfaces = scene.models.flatMap(m => m.primitives).sort((a, b) => a.positions[2] - b.positions[2]);
  for (const p of surfaces) paint(pixels, p, replacements);
  return { width: 256, height: 192, pixels };
}
