import type { DsInput, WorkerCommand, WorkerEvent, WorkerRequest, WorkerSettings } from "./desmondWorkerProtocol";

type Pending = { resolve: (value?: Uint8Array) => void; reject: (error: Error) => void };
const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "ShiftLeft", "Enter",
  "KeyZ", "KeyX", "KeyA", "KeyS", "KeyQ", "KeyW", "", "Backspace"];
const padButtons = [15, 14, 13, 12, 9, 16, 0, 1, 2, 3, 4, 5];

export class DesmondWorkerClient {
  private readonly worker = new Worker(new URL("./desmondWorker.ts", import.meta.url), { type: "module" });
  private readonly pending = new Map<number, Pending>();
  private sequence = 0;
  private readonly display = document.createElement("canvas");
  private readonly software = document.createElement("canvas");
  private readonly listeners = new AbortController();
  private audio?: AudioContext;
  private gain?: GainNode;
  private volume = 0;
  private active = false;
  private stopped = false;

  constructor(private readonly notify: (event: WorkerEvent) => void) {
    this.worker.onmessage = ({ data }: MessageEvent<WorkerEvent>) => {
      if (data.type === "reply") {
        const call = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) call?.reject(Error(data.error));
        else call?.resolve(data.bytes);
      } else if (data.type === "display") {
        this.display.hidden = !data.webgl;
        this.software.hidden = data.webgl;
      } else if (data.type === "fatal") this.fail(data.message);
      else this.notify(data);
    };
    this.worker.onerror = event => this.fail(event.message || "Emulation worker failed.");
    this.worker.onmessageerror = () => this.fail("Could not receive emulator data.");
  }

  private fail(message: string): void {
    if (this.stopped) return;
    this.close(message);
    if (this.active) this.notify({ type: "fatal", message });
  }

  close(message = "Emulator closed."): void {
    this.stopped = true;
    this.worker.terminate();
    this.listeners.abort();
    void this.audio?.close();
    for (const call of this.pending.values()) call.reject(Error(message));
    this.pending.clear();
  }

  private send(command: WorkerCommand, transfer: Transferable[] = []): void {
    this.worker.postMessage(command, transfer);
  }

  request(request: WorkerRequest, transfer: Transferable[] = []): Promise<Uint8Array | undefined> {
    if (this.stopped) return Promise.reject(Error("Emulator unavailable."));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.send({ request, id }, transfer);
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async init(player: HTMLElement, loader: string, wasm: string): Promise<void> {
    this.display.id = "display";
    this.software.id = "software";
    this.display.hidden = true;
    for (const canvas of [this.display, this.software]) {
      canvas.width = 256;
      canvas.height = 384;
      canvas.style.touchAction = "none";
    }
    const display = this.display.transferControlToOffscreen();
    const software = this.software.transferControlToOffscreen();
    const timeout = window.setTimeout(() => this.fail("Worker initialization timed out."), 15000);
    try {
      await this.request({ type: "init", loader, wasm, display, software }, [display, software]);
    } finally {
      clearTimeout(timeout);
    }
    // Wait until the worker and WASM are ready before claiming the host or
    // transferring the ROM. The classic player can still boot on failure.
    const container = document.createElement("div");
    container.id = "player";
    container.append(this.display, this.software);
    player.attachShadow({ mode: "open" }).append(container);
    this.active = true;
    this.installInput(container);
  }

  configure(settings: WorkerSettings): void {
    this.send({ type: "settings", settings });
  }

  step(): void {
    this.send({ type: "step" });
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.gain) this.gain.gain.value = volume;
    if (volume && navigator.userActivation?.isActive) void this.enableAudio();
  }

  private async enableAudio(): Promise<void> {
    if (!this.volume || this.stopped) return;
    try {
      if (this.audio) {
        if (this.audio.state === "suspended") await this.audio.resume();
        return;
      }
      const audio = this.audio = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
      this.gain = audio.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(audio.destination);
      await audio.resume();
      await audio.audioWorklet.addModule(new URL("./desmond/audio.js", window.location.href));
      if (this.stopped) return;
      const node = new AudioWorkletNode(audio, "desmond-output", { outputChannelCount: [2] });
      node.connect(this.gain);
      // Audio flows straight from WASM to the audio thread.
      this.send({ type: "audio", port: node.port }, [node.port]);
    } catch (error) {
      console.warn("Emulator audio unavailable", error);
      void this.audio?.close();
      this.audio = undefined;
    }
  }

  private installInput(container: HTMLElement): void {
    const { signal } = this.listeners;
    const input: DsInput = { keys: 0, touched: 0, x: 0, y: 0 };
    let keyboard = 0, gamepad = 0;
    const update = () => {
      const mask = keyboard | gamepad;
      input.keys = mask | ((mask & (1 << 11)) ? 1 << 14 : 0);
      this.send({ type: "input", input });
    };
    const key = (event: KeyboardEvent) => {
      const i = keys.indexOf(event.code === "ShiftRight" ? "ShiftLeft" : event.code);
      if (i < 0 || !event.code) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.type === "keydown") {
        keyboard |= 1 << i;
        void this.enableAudio();
      } else keyboard &= ~(1 << i);
      update();
    };
    window.addEventListener("keydown", key, { signal });
    // A key pressed in the game can be released after a control takes focus.
    window.addEventListener("keyup", event => {
      if (keyboard) key(event);
    }, { signal, capture: true });
    window.addEventListener("blur", () => {
      keyboard = gamepad = input.touched = 0;
      update();
    }, { signal });
    const pointer = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      if (event.type === "pointerdown") {
        void this.enableAudio();
        container.setPointerCapture(event.pointerId);
      } else if (!container.hasPointerCapture(event.pointerId)) return;
      const r = (this.display.hidden ? this.software : this.display).getBoundingClientRect();
      const x = Math.floor((event.clientX - r.left) * 256 / r.width);
      const y = Math.floor((event.clientY - r.top) * 384 / r.height) - 192;
      input.touched = Number(event.type !== "pointerup" && event.type !== "pointercancel" &&
        x >= 0 && x < 256 && y >= 0 && y < 192);
      input.x = input.touched ? x : 0;
      input.y = input.touched ? y : 0;
      update();
    };
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) {
      container.addEventListener(type, pointer, { signal });
    }
    let polling = false;
    const poll = () => {
      if (signal.aborted) return;
      let pad: Gamepad | null | undefined;
      try {
        pad = navigator.getGamepads?.().find(Boolean);
      } catch {
        // Embedded previews may have gamepad access disabled.
      }
      let mask = 0;
      if (pad) {
        padButtons.forEach((button, bit) => { if (pad.buttons[button]?.pressed) mask |= 1 << bit; });
        if (pad.axes[0] > 0.5) mask |= 1;
        if (pad.axes[0] < -0.5) mask |= 2;
        if (pad.axes[1] > 0.5) mask |= 4;
        if (pad.axes[1] < -0.5) mask |= 8;
        requestAnimationFrame(poll);
      }
      polling = !!pad;
      if (gamepad !== mask) {
        gamepad = mask;
        update();
      }
    };
    window.addEventListener("gamepadconnected", () => { if (!polling) poll(); }, { signal });
    poll();
  }
}
