import { describe, expect, it, vi } from "vitest";
import { DesmondClock, DesmondWorkerClock, DS_FPS } from "../pokeweb/desmondClock";

describe("Desmond worker clock", () => {
  for (const speed of [0.05, 0.5, 1, 1.25, 3.75, 4, 8]) {
    it(`sustains ${speed}× at the DS rate independent of page refresh`, () => {
      const clock = new DesmondWorkerClock();
      let time = 0, frames = 0;
      for (let i = 0; i < 600; i++) {
        const batch = clock.begin(time, speed);
        expect(batch).toBeGreaterThanOrEqual(1);
        frames += batch;
        time += batch * 1.5;
        time += clock.delay(time);
      }
      expect(1000 * frames / time).toBeCloseTo(DS_FPS * speed, 6);
    });
  }

  it("recovers from late batches, bounds catch-up and resets fractional credit", () => {
    const clock = new DesmondWorkerClock();
    const period = 1000 / DS_FPS;
    expect(clock.begin(0, 1.5)).toBe(1);
    expect(clock.delay(period + 2)).toBe(0);
    expect(clock.begin(period + 2, 1.5)).toBe(2);
    expect(clock.delay(period + 2)).toBeCloseTo(period - 2);
    for (let i = 0; i < 3; i++) clock.begin(60000, 1.5);
    expect(clock.delay(60000)).toBeCloseTo(period);
    clock.reset();
    expect(clock.delay(60000)).toBe(0);
    expect(clock.begin(60000, 1.5)).toBe(1);
  });
});

describe("Desmond clock", () => {
  for (const hz of [30, 60, 90, 120, 144, 240]) {
    it(`keeps native speed on a ${hz} Hz display`, () => {
      const clock = new DesmondClock(vi.fn());
      let count = 0;
      for (let n = 0; n < hz * 60; n++) count += clock.framesDue(n * 1000 / hz, 1);
      expect(Math.abs(count - 60 * DS_FPS)).toBeLessThan(2);
    });
  }

  it("preserves fractional speed and applies changes without discarding partial frames", () => {
    const clock = new DesmondClock(vi.fn());
    let count = 0;
    for (let n = 0; n < 600; n++) count += clock.framesDue(n * 1000 / 120, 0.5);
    expect(count).toBe(150);
    for (let n = 600; n < 1200; n++) count += clock.framesDue(n * 1000 / 120, 2);
    // Immediate startup frame, then the nearest frame after each elapsed interval.
    expect(count).toBe(1 + Math.round((599 * 0.5 + 600 * 2) * DS_FPS / 120));
  });

  it("drops suspended time, limits catch-up and resets on pause", () => {
    const clock = new DesmondClock(vi.fn());
    expect(clock.framesDue(10, 1)).toBe(1);
    expect(clock.framesDue(18, 1)).toBe(0);
    expect(clock.framesDue(30000, 1)).toBe(1);
    expect(clock.framesDue(30100, 1)).toBe(2);
    clock.reset();
    expect(clock.framesDue(30101, 1)).toBe(1);
  });

  it("measures completed emulated and displayed frames independently of the speed slider", () => {
    const report = vi.fn();
    const clock = new DesmondClock(report);
    for (let i = 0; i <= 50; i++) clock.completed(2, i * 20, i * 20 + 10);
    expect(report).toHaveBeenCalledWith(100, 50);
    clock.reset();
    clock.completed(1, 5000, 5010);
    expect(report).toHaveBeenCalledTimes(1);
  });
});
