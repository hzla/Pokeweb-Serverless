// node runtime/desmond/benchmark-worker.cjs GAME.nds SAVE.dsv battle 600 480 3
// Use field 900 320 4 for the walking test, or battle 1700 480 3 --advance-trainer for BW1.
// Use a build.py --profile core and pass --profile to sample a separate
// uncapped worker replay. Use release builds without profiling for timing.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { openPlayer } = require("./benchmark.cjs");

async function prepare({ boot, advanceTrainer }) {
  const emu = self.benchmarkRuntime();
  emu.configure({ ...emu.settings, paused: true });
  self.restart();
  if (emu.frame >= (advanceTrainer ? 630 : boot)) throw Error("Missed boot input window");
  while (emu.frame < boot) {
    const f = emu.frame + 1;
    emu.input.keys = advanceTrainer && f > 630 && f <= 1350 && f % 26 < 4 ? 128 : 0;
    emu.batch(1);
  }
  emu.input.keys = 0;
  self.seed = emu.save();
  if (emu.settings.frameSkip || emu.settings.jit || !emu.webgl.gen5) throw Error("Expected Gen 5 interpreter without skips");
  emu.configure({ ...emu.settings, webgl: true, speed: 4, scale: 4 });
  emu.batch(4);
}

async function measure({ mode, frames, uncapped, round, profile }) {
  const emu = self.benchmarkRuntime();
  const { core, webgl } = emu;
  const channel = new MessageChannel();
  const yieldTask = () => new Promise(resolve => {
    channel.port1.onmessage = resolve;
    channel.port2.postMessage(null);
  });
  const run = emu.batch.bind(emu);
  try {
    emu.restore(self.seed);
    emu.input.keys = 0;
    for (let n = 0; n < 120; n += 4) {
      run(4);
      if ((n + 4) % 16 === 0) await yieldTask();
    }
    if (!(webgl.canvas instanceof OffscreenCanvas) || webgl.canvas.width !== 1024 || webgl.canvas.height !== 1536 ||
        !webgl.enabled || emu.settings.frameSkip || emu.settings.jit || emu.settings.speed !== 4) throw Error("Wrong render settings");
    const gl = webgl.canvas.getContext("webgl2");
    async function drain() {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) throw Error("No WebGL fence");
      gl.flush();
      try {
        const deadline = performance.now() + 5000;
        for (;;) {
          await yieldTask();
          const status = gl.clientWaitSync(fence, 0, 0);
          if (status === gl.CONDITION_SATISFIED || status === gl.ALREADY_SIGNALED) break;
          if (status === gl.WAIT_FAILED || performance.now() > deadline) throw Error("GPU drain failed");
        }
      } finally {
        gl.deleteSync(fence);
      }
    }
    await drain();
    const first = emu.frame, draws = webgl.submitted, reads = webgl.readbacks, presents = webgl.presented;
    let start, elapsed;
    const times = [];
    function batch(count) {
      emu.input.keys = mode === "field" ? 8 : (emu.frame - first) % 40 === 0 ? 128 : 0;
      const t = performance.now();
      run(count);
      times.push(performance.now() - t);
    }
    if (uncapped) {
      if (profile) console.profile("DS replay");
      start = performance.now();
      for (let n = 0; n < frames; n += 4) {
        batch(4);
        await yieldTask();
      }
      if (profile) console.profileEnd("DS replay");
      await drain();
      elapsed = performance.now() - start;
    } else {
      // Let the actual worker clock schedule the entire replay. End at the
      // next batch boundary to include the last update's pacing interval.
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error("Worker stalled")), 30000);
        emu.batch = count => {
          if (start === undefined) start = performance.now();
          if (emu.frame - first >= frames) {
            elapsed = performance.now() - start;
            emu.settings.paused = true;
            clearTimeout(timeout);
            resolve();
          } else batch(count);
        };
        emu.settings.paused = false;
        self.restart();
      });
    }
    emu.input.keys = 0;
    const blocks = new Uint32Array(core.HEAPU8.buffer, core._browserJitStats(0), 4)[3];
    if (emu.frame - first !== frames || webgl.presented - presents !== frames / 4 ||
        webgl.submitted === draws || !webgl.enabled || !webgl.gen5 || emu.settings.frameSkip || blocks) {
      throw Error("Unexpected CPU, frame count or rendering fallback");
    }
    const digest = async (p, size) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
      core.HEAPU8.subarray(p, p + size))), b => b.toString(16).padStart(2, "0")).join("");
    const arm9 = await digest(core._browserJitStats(1), 88);
    const arm7 = await digest(core._browserJitStats(2), 88);
    const ram = await digest(core._getSymbol(7), 4194304);
    // One four-frame update per native DS frame period at 4x speed.
    const budgetMs = 1000 * 2130 * 263 / 33513982;
    times.sort((a, b) => a - b);
    return { uncapped, round, frames, elapsed, fps: 1000 * frames / elapsed,
      busyMs: times.reduce((a, b) => a + b, 0), p95TickMs: times[Math.ceil(times.length * .95) - 1],
      p99TickMs: times[Math.ceil(times.length * .99) - 1], maxTickMs: times[times.length - 1],
      overBudget: times.filter(t => t > budgetMs).length, presented: webgl.presented - presents,
      submitted: webgl.submitted - draws, readbacks: webgl.readbacks - reads, digests: { arm9, arm7, ram } };
  } finally {
    delete emu.batch;
    emu.settings.paused = true;
    self.restart();
    channel.port1.close();
    channel.port2.close();
  }
}

async function screens() {
  // Sample the actual transferred display once the compositor has received it.
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  const source = document.querySelector("desmond-player").shadowRoot.querySelector("#display");
  if (source.hidden || source.width !== 1024 || source.height !== 1536) throw Error("Incorrect display size");
  const copy = document.createElement("canvas");
  copy.width = 1024;
  copy.height = 768;
  const ctx = copy.getContext("2d", { willReadFrequently: true });
  const hash = async y => {
    ctx.drawImage(source, 0, y, 1024, 768, 0, 0, 1024, 768);
    const data = ctx.getImageData(0, 0, 1024, 768).data;
    const sha = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(sha), b => b.toString(16).padStart(2, "0")).join("");
  };
  return { top: await hash(0), bottom: await hash(768) };
}

// Playwright's page CDP session cannot see WASM executing in a dedicated
// worker. Attach to the isolated test worker, then mark the replay interval
// inside it, excluding launch, warm-up, screen checks and state restoration.
async function profileReplay(browser, worker, options) {
  const { on } = require("node:events");
  const { summarizeProfile } = require("./benchmark-jit.cjs");
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { targetInfos } = await cdp.send("Target.getTargets");
    const targets = targetInfos.filter(t => t.type === "worker" && t.url === worker.url());
    assert.equal(targets.length, 1, "Profile one emulator worker at a time");
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: targets[0].targetId, flatten: false });
    const messages = on(cdp, "Target.receivedMessageFromTarget", { signal: AbortSignal.timeout(30000) });
    try {
      async function receive(match) {
        for (;;) {
          const { value: [event] } = await messages.next();
          if (event.sessionId !== sessionId) continue;
          const reply = JSON.parse(event.message);
          if (reply.error) throw Error(reply.error.message);
          if (match(reply)) return reply;
        }
      }
      async function command(id, method, params) {
        await cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) });
        await receive(reply => reply.id === id);
      }
      await command(1, "Profiler.enable");
      await command(2, "Profiler.setSamplingInterval", { interval: 160 });
      const pass = await worker.evaluate(measure, { ...options, uncapped: true, profile: true });
      const { params } = await receive(r => r.method === "Profiler.consoleProfileFinished" && r.params.title === "DS replay");
      return { samples: summarizeProfile(params.profile), digests: pass.digests };
    } finally {
      await messages.return();
    }
  } finally {
    await cdp.detach();
  }
}

async function benchmarkWorker(context, rom, save, options) {
  const { frames, rounds, mode, boot, advanceTrainer } = options;
  assert(["field", "battle"].includes(mode) && Number.isSafeInteger(boot) && boot > 0 &&
    Number.isSafeInteger(frames) && frames > 0 && frames % 4 === 0 && Number.isSafeInteger(rounds) && rounds > 0);
  const page = await openPlayer(context, rom, save, mode, { worker: true, workerEntry: "runtime/desmond/benchmarkWorker.ts" });
  const worker = page.workers().find(w => w.url().endsWith("/desmondWorker.ts"));
  assert(worker, "Expected emulation in a dedicated worker");
  await worker.evaluate(prepare, { boot, advanceTrainer });
  const passes = [];
  for (let round = 0; round < rounds; round++) {
    for (const uncapped of (round % 2 ? [true, false] : [false, true])) {
      const pass = await worker.evaluate(measure, { mode, frames, round, uncapped });
      Object.assign(pass.digests, await page.evaluate(screens));
      if (passes.length) assert.deepEqual(pass.digests, passes[0].digests, "Replay mismatch");
      passes.push(pass);
    }
  }
  const env = await worker.evaluate(() => {
    const gl = self.benchmarkRuntime().webgl.canvas.getContext("webgl2");
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return { gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      simd: performance.getEntriesByType("resource").some(e => new URL(e.name).pathname.endsWith("/desmond.wasm")) };
  });
  const summary = [false, true].map(uncapped => {
    const rows = passes.filter(r => r.uncapped === uncapped);
    const sum = k => rows.reduce((s, r) => s + r[k], 0);
    const fps = 1000 * sum("frames") / sum("elapsed");
    return { uncapped, fps, speed: fps * 2130 * 263 / 33513982, updatesPerSecond: fps / 4,
      busyMsPerFrame: sum("busyMs") / sum("frames"), readbacks: sum("readbacks"), presentations: sum("presented"),
      overBudgetPercent: 100 * sum("overBudget") / sum("presented"), maxTickMs: Math.max(...rows.map(r => r.maxTickMs)) };
  });
  let samples;
  if (options.profile) {
    const result = await profileReplay(context.browser(), worker, { mode, frames });
    const { arm9, arm7, ram } = passes[0].digests;
    assert.deepEqual(result.digests, { arm9, arm7, ram }, "Profiler replay mismatch");
    samples = result.samples;
  }
  return { ...options, samples, scale: 4, speed: 4, skip: false, renderer: "WebGL 2", cpu: "interpreter", warmup: 120, env, summary, passes };
}

async function main() {
  const args = process.argv.slice(2);
  const profile = args.includes("--profile");
  const [rom, save, mode, boot, count = "480", repeats = "3", flag, extra] = args.filter(arg => arg !== "--profile");
  assert(rom && save && !extra && (!flag || (flag === "--advance-trainer" && mode === "battle")),
    "Expected GAME.nds SAVE.dsv battle|field BOOT_FRAMES [FRAMES] [ROUNDS] [--advance-trainer] [--profile]");
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, args: ["--disable-background-networking"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1536, height: 960 }, serviceWorkers: "block" });
    const result = await benchmarkWorker(context, rom, save, { mode, boot: Number(boot), frames: Number(count),
      rounds: Number(repeats), advanceTrainer: !!flag, profile });
    console.log(JSON.stringify({ browser: browser.version(), ...result }, null, 2));
  } finally {
    await browser.close();
  }
}
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = { benchmarkWorker };
