import { describe, expect, it } from "vitest";
import { DesmondWebGL } from "../pokeweb/desmondWebGL";

// Record WebGL state at each draw. The geometry data itself comes from
// the worker replay tests, which also check the rendered pixels.
function device() {
  const heap = new Uint8Array(4096);
  const draws: { start: number; count: number; mode: number; textures: number[] }[] = [];
  const bindings: number[] = [];
  let unit = 0, mode = -1, id = 0;
  const gl = new Proxy({
    TEXTURE0: 0,
    FRAMEBUFFER_COMPLETE: 1,
    checkFramebufferStatus: () => 1,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getUniformLocation: (_: unknown, name: string) => name,
    createTexture: () => ++id,
    activeTexture: (slot: number) => { unit = slot; },
    bindTexture: (_: unknown, texture: number) => { bindings[unit] = texture; },
    uniform1i: (name: string, value: number) => { if (name === "mode") mode = value; },
    drawArrays: (_: unknown, start: number, count: number) => {
      draws.push({ start, count, mode, textures: bindings.slice(4, 12) });
    },
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
  const canvas = { getContext: () => gl, addEventListener() {} } as unknown as OffscreenCanvas;
  const renderer = new DesmondWebGL(message => { throw Error(message); }, canvas);
  function submit(...entries: number[][]) {
    new Uint32Array(heap.buffer, 256, entries.length * 6).set(entries.flat());
    draws.length = 0;
    expect(renderer.submit(heap, 256, 192, 0, 0xffffff, 0, 0, 512, 360, 256, entries.length, 0, 0)).toBe(1);
  }
  return { heap, draws, renderer, submit };
}

const opaque = 31 << 16;
const alphaFormat = 1 << 26;

describe("Desmond WebGL submission", () => {
  it("binds adjacent opaque textures together and keeps the next translucent draw separate", () => {
    const { submit, draws } = device();
    submit([64, 1, 1, 0, opaque, 0], [68, 1, 1, 0, opaque, 6], [72, 1, 1, 0, 15 << 16, 3]);
    expect(draws).toMatchObject([{ start: 0, count: 6, mode: 0 }, { start: 6, count: 3, mode: 2 }]);
    expect(draws[0].textures[0]).not.toBe(draws[0].textures[1]);
    expect(draws[1].textures[0]).not.toBe(draws[0].textures[0]);
  });

  it("rechecks partial alpha after texture invalidation and restores opaque drawing", () => {
    const { submit, draws, renderer, heap } = device();
    const alpha = [64, 2, 1, alphaFormat, opaque, 3];
    heap[67] = 31;
    submit(alpha);
    expect(draws.map(d => d.mode)).toEqual([0]);
    const original = draws[0].textures[0];
    heap[71] = 12;
    renderer.invalidate(64);
    submit(alpha, [0, 1, 1, 0, opaque, 3]);
    expect(draws.map(d => [d.mode, d.start])).toEqual([[1, 0], [2, 0], [0, 3]]);
    expect(draws[0].textures[0]).not.toBe(original);
  });
});
