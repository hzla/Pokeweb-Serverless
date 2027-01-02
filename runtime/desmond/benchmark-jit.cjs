// NODE_PATH must include playwright-core. Example:
// node runtime/desmond/benchmark-jit.cjs GAME.nds SAVE.dsv battle 600 480 --both --compare
// BW1 trainer launch: use battle 1700 480 --advance-trainer to talk to the NPC.
// Add --uncapped --interpreter-only to measure 4x batches independently of
// display refresh. Each batch still composes both screens at 1024x768.
// For main-thread CPU samples, build with build.py --profile and add --profile
// here. Profiled timings include profiler overhead. Benchmark release builds separately.
const { chromium } = require("playwright-core");
const { openPlayer } = require("./benchmark.cjs");

async function measureJit({ mode, boot, frames, warmup = 120, rounds = 2, skip = false, compareDisplay = false,
  advanceTrainer = false, profile = false, uncapped = false, interpreterOnly = false }) {
  const core = window.Module;
  const { webgl, jit } = window.POKEWEB_TEST_BATTLE;
  const toggle = document.querySelector("#pokeweb-jit");
  const change = (selector, value, event = "change") => {
    const control = document.querySelector(selector);
    control.value = String(value);
    control.dispatchEvent(new Event(event, { bubbles: true }));
  };
  const fps = 33513982 / (2130 * 263);
  const speed = 4;
  const passes = [];
  // Yield to the browser between batches without waiting for vertical sync or
  // incurring nested-timer clamping. Only one continuation is outstanding.
  const channel = uncapped ? new MessageChannel() : null;
  const nextBatch = channel ? () => new Promise(resolve => {
    channel.port1.onmessage = resolve;
    channel.port2.postMessage(0);
  }) : () => new Promise(requestAnimationFrame);
  async function drainGpu() {
    const gl = webgl.canvas.getContext("webgl2");
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw Error("WebGL fence unavailable");
    gl.flush();
    try {
      const deadline = performance.now() + 5000;
      for (;;) {
        await nextBatch();
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) break;
        if (status === gl.WAIT_FAILED || performance.now() >= deadline) throw Error("WebGL fence failed");
      }
    } finally {
      gl.deleteSync(fence);
    }
  }
  const reference = new Map();
  const counters = () => Array.from(new Uint32Array(core.HEAPU8.buffer, core._browserJitStats(0), 7));
  function compare(key, ptr, length) {
    const data = typeof ptr === "number" ? core.HEAPU8.subarray(ptr, ptr + length) : ptr;
    if (!reference.has(key)) reference.set(key, data.slice());
    const expected = reference.get(key);
    let diff = 0;
    for (let i = 0; i < data.length; i++) if (data[i] !== expected[i]) diff++;
    return diff;
  }

  // Keep DS RTC reads identical across restores. Timing uses performance.now().
  const skipToggle = document.querySelector("#pokeweb-frame-skip");
  const gen5 = webgl.gen5;
  if (compareDisplay && !gen5) throw Error("Display comparison needs a Gen 5 ROM");
  const now = Date.now;
  const fixed = now();
  Date.now = () => fixed;
  try {
    while (window.frameCount < boot && window.emuIsRunning) {
      // The BW1 trainer fixture starts facing the inserted NPC.
      const frame = window.frameCount + 1;
      window.emuKeyState[7] = advanceTrainer && frame > 630 && frame <= 1350 && frame % 26 < 4;
      window.tick();
    }
    window.emuKeyState[7] = false;
    if (window.frameCount !== boot || toggle.disabled) throw Error("Player failed to boot");
    const size = core._saveState(1), ptr = core._stateGetPointer(0);
    if (size <= 0) throw Error("Save failed");
    const state = core.HEAPU8.slice(ptr, ptr + size);
    change("#pokeweb-renderer", "webgl");
    change("#pokeweb-resolution", 4);
    change("#pokeweb-speed", speed, "input");
    window.tick();
    const top = document.querySelector("desmond-player").shadowRoot.querySelector("#top");
    const bottom = top.getRootNode().querySelector("#bottom");
    const snapshot = document.createElement("canvas");
    snapshot.width = top.width;
    snapshot.height = top.height * 2;
    const ctx = snapshot.getContext("2d", { willReadFrequently: true });
    if ([top, bottom].some(s => s.width !== 1024 || s.height !== 768)) throw Error("Incorrect internal resolution");

    for (let round = 0; round < rounds; round++) {
      const order = (skip === "both" ? [false, true] : [skip]).flatMap(frameSkip => [
        ...(compareDisplay ? [{ enabled: false, frameSkip, compose: false }] : []),
        { enabled: false, frameSkip, compose: gen5 },
        ...(interpreterOnly ? [] : [{ enabled: true, frameSkip, compose: gen5 }]),
      ]);
      if (round % 2) order.reverse();
      for (const { enabled, frameSkip, compose } of order) {
        webgl.gen5 = compose;
        const dest = core._stateGetPointer(size);
        core.HEAPU8.set(state, dest);
        if (!core._loadState(dest)) throw Error("Reload failed");
        toggle.checked = enabled;
        toggle.dispatchEvent(new Event("change", { bubbles: true }));
        skipToggle.checked = frameSkip;
        skipToggle.dispatchEvent(new Event("change", { bubbles: true }));
        if (window.POKEWEB_TEST_BATTLE.frameSkip !== frameSkip) throw Error("Frame skip setting mismatch");
        const compiledBefore = jit.compiled, compileStart = jit.compileMs;
        const base = window.frameCount;
        for (let i = 0; i < warmup; i += speed) {
          window.tick();
          if ((i + speed) % 16 === 0) await new Promise(requestAnimationFrame);
        }
        if (window.frameCount !== base + warmup) throw Error("Warmup frame mismatch");
        const warmDiff = {
          warmArm9: compare("warmArm9", core._browserJitStats(1), 88),
          warmArm7: compare("warmArm7", core._browserJitStats(2), 88),
          warmRam: compare("warmRam", core._getSymbol(7), 4194304),
        };
        const before = counters(), compileWarm = jit.compileMs;
        const submitted = webgl.submitted, completed = webgl.completed;
        const reads = webgl.readbacks, presented = webgl.presented;
        const times = [];
        // Drain the refresh pending since synchronous boot/restore.
        await new Promise(requestAnimationFrame);
        const stamp = await new Promise(requestAnimationFrame);
        let last = stamp;
        for (let i = 0; i < 10; i++) last = await new Promise(requestAnimationFrame);
        const idleHz = 10000 / (last - stamp);
        if (uncapped) await drainGpu();
        if (profile) await window.startCpuProfile();
        const start = performance.now();
        for (let i = 0; i < frames; i += speed) {
          if (mode === "field") window.emuKeyState[3] = true;
          else window.emuKeyState[7] = i % 40 === 0; // Advance battle with A.
          const t = performance.now();
          window.tick();
          times.push(performance.now() - t);
          await nextBatch();
        }
        if (uncapped) await drainGpu();
        const elapsed = performance.now() - start;
        window.emuKeyState[3] = window.emuKeyState[7] = false;
        const samples = profile ? await window.stopCpuProfile() : undefined;
        if (window.frameCount !== base + warmup + frames || !window.emuIsRunning) throw Error("Frame mismatch");
        if (!webgl.enabled || webgl.submitted === submitted || webgl.completed === completed) throw Error("No WebGL frames");
        if (compose && webgl.presented - presented !== frames / speed) throw Error("GPU presentation count mismatch");
        if (!compose && webgl.presented !== presented) throw Error("Unexpected GPU composition in reference pass");
        const [interpreted, arm, thumb, blocks, idle9, idle7, invalidated] = counters().map((n, i) => n - before[i]);
        if (enabled !== toggle.checked || enabled !== (blocks > 0)) throw Error("Unexpected CPU fallback");
        // Only sample displayed pixels after timing. GPU composition leaves
        // the compatibility buffer untouched.
        ctx.drawImage(top, 0, 0);
        ctx.drawImage(bottom, 0, top.height);
        const pixels = ctx.getImageData(0, 0, snapshot.width, snapshot.height).data;
        const diff = {
          ...warmDiff,
          arm9: compare("arm9", core._browserJitStats(1), 88),
          arm7: compare("arm7", core._browserJitStats(2), 88),
          ram: compare("ram", core._getSymbol(7), 4194304),
          screens: compare("screens", pixels),
        };
        times.sort((a, b) => a - b);
        passes.push({
          compose, uncapped, idleHz, skip: frameSkip, cpu: enabled ? "jit" : "interpreter", round, frames, elapsed, samples,
          fps: frames * 1000 / elapsed, speed: frames * 1000 / elapsed / fps,
          presentedFps: times.length * 1000 / elapsed, submitted: webgl.submitted - submitted,
          readbacks: webgl.readbacks - reads, gpuPresentations: webgl.presented - presented,
          busyMs: times.reduce((a, b) => a + b, 0), p95TickMs: times[Math.ceil(times.length * 0.95) - 1],
          compiled: jit.compiled - compiledBefore, warmCompileMs: compileWarm - compileStart,
          compileMs: jit.compileMs - compileWarm, interpreted, arm, thumb, blocks, idle9, idle7, invalidated, diff,
          workerBatches: jit.workerBatches, cacheHits: jit.cacheHits,
        });
      }
    }
  } finally {
    channel?.port1.close();
    channel?.port2.close();
    webgl.gen5 = gen5;
    Date.now = now;
  }
  return passes;
}

function summarizeJit(passes) {
  const key = p => [p.cpu, p.skip, p.compose, p.uncapped].join("/");
  const groups = new Map();
  for (const pass of passes) {
    if (!groups.has(key(pass))) groups.set(key(pass), []);
    groups.get(key(pass)).push(pass);
  }
  return [...groups.values()].map(rows => {
    const { cpu, skip, compose, uncapped } = rows[0];
    const sum = key => rows.reduce((total, p) => total + p[key], 0);
    const fps = 1000 * sum("frames") / sum("elapsed");
    const compiled = sum("arm") + sum("thumb");
    return { skip, cpu, compose, uncapped, idleHz: sum("idleHz") / rows.length, fps, speed: fps * 2130 * 263 / 33513982, presentedFps: fps / 4,
      msPerFrame: sum("busyMs") / sum("frames"), jitCoverage: compiled / (compiled + sum("interpreted") + sum("idle9") || 1),
      readbacks: sum("readbacks"), gpuPresentations: sum("gpuPresentations"),
      instructionsPerBlock: compiled / (sum("blocks") || 1),
      matches: rows.every(p => Object.values(p.diff).every(n => n === 0)) };
  });
}

// Assign each self sample to just one subsystem. Inlined code with no
// identifiable caller stays in the frame/scheduler or other bucket.
function summarizeProfile({ nodes }) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const functions = new Map(), categories = {};
  let total = 0;
  function group(name, stack) {
    if (/^\((idle|program)\)$/.test(name)) return "idleOrProgram";
    if (/browserPresent|webglSubmit|webglRead|\/submit$|\/present$|drawImage|texSubImage2D/.test(stack)) return "browserPresentation";
    if (/GPUSubsystem|GPUEngine|NDSDisplay|browserLayer|BrowserSpriteRows/.test(stack)) return "layers2D";
    if (/gfx3d|GFX_|GXFIFO|GEM_|SetVertex|Clipper|Render3D|SoftRasterizer|TextureCache|MatrixMult|MatrixCopy/i.test(stack)) return "geometryAnd3D";
    if (/SPU_|SPU_struct|FetchADPCM/.test(stack)) return "audio";
    if (/browserInterpreter9|armInnerLoop|armcpu_exec|browserArm[79]|browserThumb9| OP_/.test(stack)) return "interpreter";
    if (/Sequencer|DmaController|triggerDma/.test(stack)) return "hardwareAndDMA";
    return name === "runFrame" ? "inlinedFrameAndScheduler" : "other";
  }
  function visit({ callFrame, hitCount = 0, children = [] }, parent = "") {
    const name = callFrame.functionName, stack = parent + "/" + name;
    if (hitCount) {
      const category = group(name, stack);
      categories[category] = (categories[category] ?? 0) + hitCount;
      functions.set(name, (functions.get(name) ?? 0) + hitCount);
      total += hitCount;
    }
    for (const id of children) visit(byId.get(id), stack);
  }
  visit(nodes[0]);
  const top = [...functions].sort((a, b) => b[1] - a[1]).slice(0, 25);
  return { total, categories, top };
}

async function enableProfiler(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 160 });
  await page.exposeFunction("startCpuProfile", () => cdp.send("Profiler.start"));
  await page.exposeFunction("stopCpuProfile", async () => summarizeProfile((await cdp.send("Profiler.stop")).profile));
}

async function main() {
  const args = process.argv.slice(2);
  const compareDisplay = args.includes("--compare");
  const advanceTrainer = args.includes("--advance-trainer");
  const profile = args.includes("--profile");
  const uncapped = args.includes("--uncapped");
  const interpreterOnly = args.includes("--interpreter-only");
  const [rom, save, mode, start, count = "480", option, extra] = args.filter(arg =>
    !["--compare", "--advance-trainer", "--profile", "--uncapped", "--interpreter-only"].includes(arg));
  const boot = Number(start), frames = Number(count), skip = option === "--both" ? "both" : option === "--skip";
  if (extra || (option && !skip) || !rom || !save || !["battle", "field"].includes(mode) || !Number.isSafeInteger(boot) || boot <= 0 ||
    !Number.isSafeInteger(frames) || frames <= 0 || frames % 4 || (advanceTrainer && mode !== "battle")) throw Error("Expected GAME.nds SAVE.dsv battle|field BOOT_FRAMES [FRAMES divisible by 4] [--skip|--both] [--compare] [--advance-trainer] [--profile] [--uncapped] [--interpreter-only]");
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, args: ["--disable-background-networking"] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1536, height: 960 }, serviceWorkers: "block" });
    const page = await openPlayer(ctx, rom, save, mode);
    if (profile) await enableProfiler(page);
    const passes = await page.evaluate(measureJit, { mode, boot, frames, skip, compareDisplay, advanceTrainer, profile, uncapped, interpreterOnly });
    const summary = summarizeJit(passes);
    console.log(JSON.stringify({ browser: browser.version(), mode, boot, frames, skip, summary, passes }, null, 2));
    if (summary.some(row => !row.matches)) throw Error("Replay mismatch");
  } finally {
    await browser.close();
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { measureJit, summarizeJit, enableProfiler, summarizeProfile };
