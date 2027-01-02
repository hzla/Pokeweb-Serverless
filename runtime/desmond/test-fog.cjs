// Run with Chrome, playwright-core and the project's dev dependencies.
// node runtime/desmond/test-fog.cjs
// Exercises the real WebGL shaders on small synthetic scenes without a ROM.
const path = require("node:path");
const { buildSync } = require("esbuild");
const { chromium } = require("playwright-core");

function checkFog() {
  const canvas = new OffscreenCanvas(8, 8);
  const renderer = new Desmond.DesmondWebGL(message => { throw Error(message); }, canvas);
  renderer.enabled = true;
  const heap = new Uint8Array(65536);
  const batches = 256, vertices = 1024, table = 4096, output = 40960;
  const words = new Uint32Array(heap.buffer), floats = new Float32Array(heap.buffer);
  const opaque = 31 << 16, fog = 1 << 15, translucent = 15 << 16;
  const blue = 63 << 16 | 31 << 24, red = 63 | 31 << 24;
  const far = { attr: opaque | fog, z: .75 };
  const near = { attr: translucent | fog, z: .25 };
  let checks = 0;

  function draw(polygons, { flags = 2, clear = red, color = blue, edges = 0, enabled = true } = {}) {
    for (const [i, { attr, z, w = 1 }] of polygons.entries()) {
      words.set([0, 1, 1, 0, attr, 3], batches / 4 + i * 6);
      let p = vertices / 4 + i * 30;
      // One oversized red triangle with a constant depth and no texture.
      for (const [x, y] of [[-8, -8], [248, -8], [-8, 248]]) {
        floats.set([x, y, z, w, 0, 0, 63, 0, 0], p);
        words[p + 9] = attr | 8;
        p += 10;
      }
    }
    renderer.submit(heap, 8, 8, clear, 0xffffff, flags, 0, vertices, polygons.length * 120,
      batches, polygons.length, edges, 0, enabled ? table : 0, color);
    renderer.finish(heap, output, 8 * 8 * 4);
    const error = canvas.getContext("webgl2").getError();
    if (error) throw Error("WebGL error " + error);
  }

  function expect(label, expected, pixel = 27) {
    const p = output + 4 * pixel;
    const actual = [heap[p], heap[p + 1], heap[p + 2], heap[p + 3] >> 3];
    if (actual.some((v, i) => v !== expected[i])) {
      throw Error(label + " expected " + expected + " got " + actual);
    }
    checks++;
  }

  const unchanged = [63, 0, 0, 31], half = [31, 0, 31, 31];
  heap.fill(64, table, table + 32768);
  draw([]);
  expect("Clear without fog", unchanged);
  draw([], { flags: 4 });
  expect("Fogged clear", half);
  draw([far]);
  expect("Opaque", half);
  draw([{ ...far, attr: opaque }], { flags: 4 });
  expect("Opaque replaces clear fog", unchanged);
  draw([far], { flags: 8, color: 63 << 16 });
  expect("Alpha only", [63, 0, 0, 15]);
  draw([far, near]);
  expect("Translucent preserves fog", half);
  draw([far, { ...near, attr: translucent }]);
  expect("Translucent disables fog", unchanged);
  draw([{ ...far, attr: opaque }, near]);
  expect("Translucent cannot enable fog", unchanged);
  draw([far, { ...near, attr: translucent, z: .875 }]);
  expect("Rejected fragment leaves fog intact", half);

  // Quarter and three-quarter Z are quantized to 22 bits before the
  // 15-bit lookup. W depth uses floor(4096 * w) instead.
  heap.fill(0, table, table + 32768);
  heap[table + 8191] = 128;
  heap[table + 8192] = 64;
  draw([far, near]);
  expect("Translucent preserves depth", unchanged);
  draw([far, { ...near, attr: near.attr | 2048 }]);
  expect("Translucent writes depth", [0, 0, 63, 31]);
  draw([{ ...far, w: 1024 }], { flags: 1 });
  expect("W depth", half);

  heap.fill(64, table, table + 32768);
  heap.set([0, 63, 0, 31], 128);
  draw([{ ...far, attr: far.attr | (1 << 24) }], { edges: 128 });
  expect("Edge marking before fog", [0, 31, 31, 31], 0);
  expect("Interior with edge marking", half);
  draw([far], { enabled: false });
  expect("Next scene has no stale fog", unchanged);
  return checks;
}

async function main() {
  const { outputFiles } = buildSync({
    absWorkingDir: path.resolve(__dirname, "../.."),
    entryPoints: ["src/pokeweb/desmondWebGL.ts"], bundle: true, write: false, globalName: "Desmond",
  });
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, args: ["--disable-background-networking"] });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.addScriptTag({ content: outputFiles[0].text });
    console.log(await page.evaluate(checkFog), "WebGL fog checks passed");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
