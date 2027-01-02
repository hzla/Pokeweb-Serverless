// Requires Chrome, playwright-core and the project's dev dependencies.
// node runtime/desmond/benchmark.cjs GAME.nds SAVE.dsv battle 600 180 1
// Use a quick-launch pair and a frame that has reached a 3D scene.
// All requests are handled in memory. No files are served or modified.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");

const root = path.resolve(__dirname, "../..");
const origin = "http://127.0.0.1:4173";

function playerAssets(workerEntry = "src/pokeweb/desmondWorker.ts") {
  const { outputFiles } = buildSync({
    absWorkingDir: root, entryPoints: ["src/testBattleEmulatorMain.ts", "src/pokeweb/desmondJitWorker.ts", workerEntry],
    bundle: true, format: "esm", write: false, outdir: "mock",
  });
  const html = fs.readFileSync(path.join(root, "test-battle-emulator.html"), "utf8");
  return new Map([
    ["/", ["text/html", "<input type=file multiple>"]],
    ["/test-battle-emulator.html", ["text/html", html.replace("</head>", '<link rel="stylesheet" href="/main.css"></head>')]],
    ["/src/testBattleEmulatorMain.ts", ["text/javascript", outputFiles.find(f => f.path.endsWith("testBattleEmulatorMain.js")).text]],
    ["/src/desmondJitWorker.ts", ["text/javascript", outputFiles.find(f => f.path.endsWith("desmondJitWorker.js")).text]],
    ["/src/desmondWorker.ts", ["text/javascript", outputFiles.find(f => f.path.endsWith(path.basename(workerEntry, ".ts") + ".js")).text]],
    ["/desmond/audio.js", ["text/javascript", fs.readFileSync(path.join(root, "public/desmond/audio.js"))]],
    ["/main.css", ["text/css", outputFiles.find(f => f.path.endsWith(".css")).text]],
    ["/desmond/desmond.js", ["text/javascript", fs.readFileSync(path.join(root, "public/desmond/desmond.js"))]],
    ["/desmond/desmond.wasm", ["application/wasm", fs.readFileSync(path.join(root, "public/desmond/desmond.wasm"))]],
    ["/desmond/desmond-scalar.wasm", ["application/wasm", fs.readFileSync(path.join(root, "public/desmond/desmond-scalar.wasm"))]],
  ]);
}

// Keep benchmark boot conditions independent of the player defaults.
async function openPlayer(context, rom, save, mode, { worker = false, workerEntry, settings = { renderScale: 1, useWebGL: false } } = {}) {
  const assets = playerAssets(workerEntry);
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    const asset = url.origin === origin && assets.get(url.pathname);
    return asset ? route.fulfill({ contentType: asset[0], body: asset[1] }) : route.abort();
  });
  const parent = await context.newPage();
  await parent.goto(origin);
  await parent.locator("input").setInputFiles([rom, save]);
  await parent.evaluate(async ({ mode, settings }) => {
    const [rom, save] = document.querySelector("input").files;
    const romBuffer = await rom.arrayBuffer(), saveBuffer = await save.arrayBuffer();
    const key = mode === "field" ? "field" : "testBattle";
    localStorage.setItem("pokeweb." + key + "Emulator.settings.v1", JSON.stringify({ speedMultiplier: 1, audioVolume: 0, ...settings }));
    window.addEventListener("message", event => {
      if (event.origin !== location.origin || event.data.type !== "pokeweb-test-battle-ready") return;
      event.source.postMessage({
        type: "pokeweb-test-battle-load", sessionId: "bench", trainerId: 2, romBuffer, saveBuffer,
      }, location.origin, [romBuffer, saveBuffer]);
    }, { once: true });
  }, { mode, settings });
  // Drive the real player loop one browser refresh at a time, with a fixed frame count.
  if (!worker) await context.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    let timestamp = 0;
    window.requestAnimationFrame = fn => {
      if (fn.name !== "emuLoop") return request(fn);
      // Supply a deterministic DS-period timestamp to the clock while the
      // measured loop below still waits for real browser refreshes.
      window.tick = () => fn(timestamp += 1000 * 2130 * 263 / 33513982);
      return 0;
    };
  });
  const pending = parent.waitForEvent("popup");
  await parent.evaluate(({ mode, worker }) => {
    window.open("/test-battle-emulator.html?mode=" + mode + (worker ? "" : "&thread=main") + "#session=bench");
  }, { mode, worker });
  const page = await pending;
  if (worker) {
    await page.waitForFunction(() => document.querySelector("#pokeweb-pause")?.disabled === false ||
      document.querySelector("#pokeweb-status")?.classList.contains("-error"));
    assert(await page.evaluate(() => !!document.querySelector("desmond-player").shadowRoot?.querySelector("#display") &&
      !document.querySelector("#pokeweb-pause").disabled), await page.locator("#pokeweb-debug-log").textContent());
    return page;
  }
  await page.waitForFunction(() => window.emuIsRunning && !!window.tick);
  await page.evaluate(() => window.tick());
  await page.waitForFunction(() => !document.querySelector("#pokeweb-pause").disabled);
  return page;
}

async function measure({ mode, boot, frames, speed = 1, renderer = "both" }) {
  const picker = document.querySelector("#pokeweb-renderer");
  const gpu = window.POKEWEB_TEST_BATTLE.webgl;
  const core = window.Module;
  const select = document.querySelector("#pokeweb-resolution");
  const slider = document.querySelector("#pokeweb-speed");
  function setSpeed(value) {
    slider.value = String(value);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const top = document.querySelector("desmond-player").shadowRoot.querySelector("#top");
  const bottom = top.getRootNode().querySelector("#bottom");
  const width = top.clientWidth;
  if (select.value !== "1" || core._setRenderScale(5) !== 0) throw Error("Invalid scale handling");
  for (let i = 0; i < boot && window.frameCount < boot && window.emuIsRunning; i++) window.tick();
  if (window.frameCount !== boot) throw Error("Boot stalled");
  const size = core._saveState(1), ptr = core._stateGetPointer(0);
  if (size <= 0) throw Error("Save failed");
  const state = core.HEAPU8.slice(ptr, ptr + size);
  const results = [];
  // Reverse the order of both resolution and backend on the second pass.
  const order = [1, 2, 3, 4].flatMap(scale => ["software", "webgl"]
    .filter(name => renderer === "both" || renderer === name)
    .map(name => ({ scale, name })));
  const reference = new Map();
  for (const { scale, name } of [...order, ...order.reverse()]) {
    picker.value = name;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    select.value = String(scale);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    window.tick();
    const dest = core._stateGetPointer(size);
    core.HEAPU8.set(state, dest);
    if (!core._loadState(dest)) throw Error("Reload failed");
    for (let i = 0; i < 15; i++) window.tick();
    for (const screen of [top, bottom]) {
      if (screen.width !== 256 * scale || screen.height !== 192 * scale || screen.clientWidth !== width) {
        throw Error("Incorrect framebuffer or display size at " + scale);
      }
    }
    const copy = document.createElement("canvas");
    copy.width = top.width;
    copy.height = top.height * 2;
    const ctx = copy.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(top, 0, 0);
    ctx.drawImage(bottom, 0, top.height);
    const snapshot = ctx.getImageData(0, 0, copy.width, copy.height).data;
    const pixels = new Uint32Array(snapshot.buffer, 0, top.width * top.height);
    if (new Set(pixels).size < 16) throw Error("No visible game scene");
    // A nearest-neighbor enlargement would be constant inside every scale-by-scale block.
    if (scale > 1 && !pixels.some((p, i) => i % scale !== 0 && p !== pixels[i - 1])) {
      throw Error("No additional 3D detail. Choose a different start frame.");
    }
    // Compare the two screens at a matching emulated frame, outside the timed section.
    let meanAbsoluteRGBError = null;
    if (name === "software") reference.set(scale, snapshot.slice());
    else if (reference.has(scale)) {
      const other = reference.get(scale);
      let error = 0;
      for (let i = 0; i < snapshot.length; i++) if ((i & 3) !== 3) error += Math.abs(snapshot[i] - other[i]);
      meanAbsoluteRGBError = error / (snapshot.length * 0.75);
    }
    const startFrame = window.frameCount;
    const submissions = gpu.submitted, completions = gpu.completed;
    const times = [];
    setSpeed(speed);
    if (mode === "field") window.emuKeyState[3] = true; // Walk north.
    await new Promise(requestAnimationFrame);
    const start = performance.now();
    let busy = 0;
    for (let i = 0; i < frames; i += speed) {
      const before = performance.now();
      window.tick();
      const dt = performance.now() - before;
      times.push(dt);
      busy += dt;
      await new Promise(requestAnimationFrame);
    }
    const elapsed = performance.now() - start;
    const submitted = gpu.submitted - submissions, completed = gpu.completed - completions;
    if (name === "webgl" && (!gpu.enabled || !submitted || !completed)) throw Error("No WebGL rendering at " + scale);
    if (name === "software" && (submitted || completed)) throw Error("Unexpected WebGL rendering");
    times.sort((a, b) => a - b);
    results.push({ renderer: name, scale, frames, presentations: frames / speed, elapsed, busy,
      p95BusyMs: times[Math.ceil(times.length * 0.95) - 1], submitted, completed, meanAbsoluteRGBError });
    setSpeed(1);
    if (mode === "field") window.emuKeyState[3] = false;
    if (!window.emuIsRunning || window.frameCount !== startFrame + frames) throw Error("Frame count mismatch");
  }
  return results;
}

// Programmatic changes used during timing bypass pointer release and focus handling.
async function checkResolutionMenu(page) {
  const select = page.locator("#pokeweb-resolution");
  // Native OS menus are outside the headless page on older browsers.
  if (!await select.evaluate(el => getComputedStyle(el).appearance === "base-select")) return;
  await select.click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
    window.tick();
    requestAnimationFrame(() => resolve());
  })));
  assert(await select.evaluate(el => el.matches(":open")), "Resolution picker closed on mouse release");
  await select.locator('option[value="4"]').click();
  await page.waitForFunction(() => !document.activeElement.closest("#pokeweb-resolution"));
  assert.equal(await select.inputValue(), "4");
  await select.click();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.activeElement.closest("#pokeweb-resolution"));
  assert.equal(await select.inputValue(), "4");
}

function summarize(passes) {
  return [...new Set(passes.map(p => p.renderer))].flatMap(renderer => [1, 2, 3, 4].map(scale => {
    const rows = passes.filter(r => r.scale === scale && r.renderer === renderer);
    const sum = key => rows.reduce((n, row) => n + row[key], 0);
    return { renderer, scale, fps: sum("frames") * 1000 / sum("elapsed"),
      presentationsPerSecond: sum("presentations") * 1000 / sum("elapsed"), msPerFrame: sum("busy") / sum("frames") };
  }));
}

async function main() {
  const [rom, save, mode, start, count = "180", multiplier = "1", renderer = "both"] = process.argv.slice(2);
  const boot = Number(start), frames = Number(count), speed = Number(multiplier);
  assert(["both", "webgl", "software"].includes(renderer));
  assert(rom && save && ["battle", "field"].includes(mode), "Expected ROM.nds SAVE.dsv battle|field BOOT_FRAMES [FRAMES] [SPEED] [both|webgl|software]");
  assert(Number.isSafeInteger(boot) && boot > 0 && Number.isSafeInteger(frames) && frames > 0);
  assert(Number.isInteger(speed) && speed >= 1 && speed <= 8 && frames % speed === 0, "Use a whole speed from 1 to 8 that divides FRAMES");
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, args: ["--disable-background-networking"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1536, height: 960 }, serviceWorkers: "block" });
    const page = await openPlayer(context, rom, save, mode);
    const passes = await page.evaluate(measure, { mode, boot, frames, speed, renderer });
    await checkResolutionMenu(page);
    const summary = summarize(passes);
    console.log(JSON.stringify({ browser: browser.version(), mode, boot, speed, summary, passes }, null, 2));
  } finally {
    await browser.close();
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { openPlayer, measure, summarize, checkResolutionMenu };
