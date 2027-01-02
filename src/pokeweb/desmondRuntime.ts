import { DesmondJit } from "./desmondJit";
import { DesmondWebGL } from "./desmondWebGL";
import { isSupportedGen5BattleGameCode, readTestBattleOpponentSnapshot } from "./testBattleOpponentStats";
import type { DsInput, WorkerEvent, WorkerRequest, WorkerSettings } from "./desmondWorkerProtocol";

type Core = {
  HEAPU8: Uint8Array<ArrayBuffer>;
  _setSampleRate(rate: number): void;
  _prepareRomBuffer(bytes: number): number;
  _savGetPointer(bytes: number): number;
  _savGetSize(): number;
  _savUpdateChangeFlag(): number;
  _loadROM(bytes: number): number;
  _setRenderScale(scale: number): number;
  _setBrowserJit(enabled: number): void;
  _browserJitStats(id: number): number;
  _getSymbol(id: number): number;
  _runFrame(draw: number, keys: number, touch: number, x: number, y: number): number;
  _fillAudioBuffer(count: number): number;
  _saveState(level: number): number;
  _stateGetPointer(size: number): number;
  _loadState(address: number): number;
};

type Init = Extract<WorkerRequest, { type: "init" }>;
type Load = Extract<WorkerRequest, { type: "load" }>;

export class DesmondRuntime {
  readonly webgl: DesmondWebGL;
  readonly jit: DesmondJit;
  core!: Core;
  settings!: WorkerSettings;
  input: DsInput = { keys: 0, touched: 0, x: 0, y: 0 };
  audio?: MessagePort;
  frame = 0;
  private game = "";
  private nextPoll = 0;
  private lastBattle?: number;
  private visibleGL?: boolean;
  private scale = 0;
  private pixels?: ImageData;
  private readonly ctx: OffscreenCanvasRenderingContext2D;

  constructor({ display, software }: Init, private readonly send: (event: WorkerEvent) => void) {
    const ctx = software.getContext("2d", { alpha: false });
    if (!ctx) throw Error("OffscreenCanvas 2D unavailable");
    this.ctx = ctx;
    this.webgl = new DesmondWebGL(message => this.send({ type: "webglFailure", message }), display);
    this.jit = new DesmondJit(error => {
      this.core._setBrowserJit(0);
      this.send({ type: "jitFailure", message: String(error) });
    });
  }

  async init({ loader, wasm }: Init): Promise<void> {
    const ready = new Promise<void>((resolve, reject) => {
      const module = {
        locateFile: () => wasm,
        onAbort: (reason: unknown) => reject(Error(String(reason))),
        print: (line: string) => {
          if (!/^MC[79]: Unverified Backup Memory command: 08 FROM /i.test(line)) console.log(line);
        },
      };
      Object.assign(globalThis, {
        Module: module,
        POKEWEB_TEST_BATTLE: { webgl: this.webgl, jit: this.jit },
        wasmReady: () => {
          this.core = module as unknown as Core;
          this.core._setSampleRate(47860);
          resolve();
        },
      });
    });
    await import(/* @vite-ignore */ loader);
    await ready;
  }

  load({ rom, save, game, opponents, settings }: Load): void {
    const core = this.core;
    const data = new Uint8Array(rom);
    if (data.length < 1024) throw Error("ROM is too small.");
    const capacity = 131072 * 2 ** data[0x14];
    const size = capacity > data.length && capacity <= 1024 ** 3 ? capacity : data.length;
    const ptr = core._prepareRomBuffer(size);
    this.range(ptr, size).set(data);
    if (size > data.length) core.HEAPU8.fill(255, ptr + data.length, ptr + size);
    if (save.length) this.range(core._savGetPointer(save.length), save.length).set(save);
    core._savUpdateChangeFlag();
    if (core._loadROM(size) !== 1) throw Error("Desmond rejected the ROM.");
    this.game = opponents && isSupportedGen5BattleGameCode(game) ? game : "";
    this.webgl.gen5 = /^IR[ABDE][DFIJKOS]$/.test(game);
    this.configure(settings);
  }

  configure(settings: WorkerSettings): void {
    if (this.settings?.jit !== settings.jit) this.core._setBrowserJit(Number(settings.jit));
    if (this.settings?.webgl !== settings.webgl) this.webgl.enabled = settings.webgl;
    this.settings = settings;
  }

  private range(offset: number, length: number): Uint8Array {
    const heap = this.core.HEAPU8;
    if (offset <= 0 || length <= 0 || offset + length > heap.length) throw Error("Invalid emulator buffer.");
    return heap.subarray(offset, offset + length);
  }

  save(): Uint8Array {
    const size = this.core._saveState(1);
    return this.range(this.core._stateGetPointer(0), size).slice();
  }

  battery(): Uint8Array | undefined {
    const size = this.core._savGetSize();
    return size > 0 ? this.range(this.core._savGetPointer(0), size).slice() : undefined;
  }

  restore(bytes: Uint8Array): void {
    const dest = this.core._stateGetPointer(bytes.length);
    this.range(dest, bytes.length).set(bytes);
    if (!this.core._loadState(dest)) throw Error("Desmond rejected the savestate.");
    this.scale = 0;
    this.lastBattle = undefined;
    this.nextPoll = 0;
    this.pollOpponent();
  }

  private pollOpponent(): void {
    if (!this.game || performance.now() < this.nextPoll) return;
    this.nextPoll = performance.now() + 150;
    const snapshot = readTestBattleOpponentSnapshot(this.range(this.core._getSymbol(7), 4194304), this.game,
      { lastKnownBattleMainAddress: this.lastBattle });
    if (snapshot) this.lastBattle = snapshot.battleMainAddress;
    this.send({ type: "opponent", snapshot });
  }

  // CPU, GPU and display are owned by this worker. In Gen 5 the composite
  // shader renders straight into the transferred, vertically stacked screens.
  batch(count: number): void {
    const { core, settings, input } = this;
    if (settings.scale !== this.scale) {
      if (!core._setRenderScale(settings.scale)) throw Error("Invalid DS resolution.");
      this.scale = settings.scale;
      this.pixels = undefined;
    }
    const skip = settings.frameSkip && count >= 3;
    let composed = false;
    for (let i = 0; i < count; i++) {
      // DeSmuME schedules 2D skips two frames ahead. Mode 2 still renders
      // intermediate frames when skipping is disabled.
      const last = i === count - 1;
      const omit = skip && i !== count - 3;
      const mode = last ? (omit ? 3 : 1) : (omit ? 0 : 2);
      composed = !!core._runFrame(mode, input.keys, input.touched, input.x, input.y);
      if (this.audio) {
        const samples = core._fillAudioBuffer(4096);
        if (samples > 0) {
          const pcm = new Int16Array(core.HEAPU8.buffer, core._getSymbol(6), samples * 2).slice();
          this.audio.postMessage(pcm, [pcm.buffer]);
        }
      }
    }
    if (!composed) {
      if (!this.pixels) {
        const canvas = this.ctx.canvas;
        canvas.width = 256 * this.scale;
        canvas.height = 384 * this.scale;
        const rgba = new Uint8ClampedArray(core.HEAPU8.buffer, core._getSymbol(4), canvas.width * canvas.height * 4);
        this.pixels = new ImageData(rgba, canvas.width, canvas.height);
      }
      this.ctx.putImageData(this.pixels, 0, 0);
    }
    if (this.visibleGL !== composed) {
      this.visibleGL = composed;
      this.send({ type: "display", webgl: composed });
    }
    const previous = this.frame;
    this.frame += count;
    if (!previous || Math.floor(this.frame / 15) !== Math.floor(previous / 15)) {
      this.send({ type: "frame", frame: this.frame });
      this.pollOpponent();
    }
  }
}
