// DeSmuME's ARM7 clock, cycles per scanline and scanlines per DS frame.
export const DS_FPS = 33_513_982 / (2130 * 263);
const FRAME_MS = 1000 / DS_FPS;

export class DesmondClock {
  private last?: number;
  private credit = 0;
  private sampleStart?: number;
  private emulated = 0;
  private presented = 0;
  private cost = 0;

  constructor(private readonly report: (fps: number, presentedFps: number) => void) {}

  reset(): void {
    this.last = this.sampleStart = undefined;
    this.emulated = this.presented = this.credit = this.cost = 0;
  }

  framesDue(timestamp: number, speed: number): number {
    const elapsed = this.last === undefined ? Infinity : timestamp - this.last;
    this.last = timestamp;
    // Start immediately. Never replay time spent suspended in a background tab.
    if (elapsed > 150 || elapsed < 0) {
      // Round to the closest refresh instead of immediately skipping the
      // second frame when running on a 60 Hz display.
      this.credit = 0.5;
      return 1;
    }
    this.credit += elapsed * speed / FRAME_MS;
    const due = Math.floor(this.credit + 1e-8);
    this.credit -= due;
    // Bound catch-up work. If the core is already CPU-bound, prioritize
    // presenting each frame over batching an ever-growing backlog.
    const limit = this.cost > FRAME_MS ? 1 : 2;
    return Math.min(due, Math.max(limit, Math.ceil(speed)));
  }

  completed(frames: number, start: number, end: number): void {
    this.cost += (Math.max(0, end - start) / frames - this.cost) * 0.2;
    if (this.sampleStart === undefined) {
      this.sampleStart = end;
      return;
    }
    this.emulated += frames;
    this.presented++;
    const elapsed = end - this.sampleStart;
    if (elapsed >= 1000) {
      this.report(1000 * this.emulated / elapsed, 1000 * this.presented / elapsed);
      this.sampleStart = end;
      this.emulated = this.presented = 0;
    }
  }
}

// One display update per DS period at normal and accelerated speeds.
// A late batch borrows time from the next one, without skipping DS frames
// or trying to make up a suspended tab's entire backlog.
export class DesmondWorkerClock {
  private deadline?: number;
  private fraction = 0;

  reset(): void {
    this.deadline = undefined;
    this.fraction = 0;
  }

  begin(now: number, speed: number): number {
    const period = FRAME_MS / Math.min(1, speed);
    this.deadline = Math.max(this.deadline ?? now, now - 2 * period) + period;
    this.fraction += Math.max(1, speed);
    const frames = Math.floor(this.fraction + 1e-8);
    this.fraction -= frames;
    return frames;
  }

  delay(now: number): number {
    return Math.max(0, (this.deadline ?? now) - now);
  }
}
