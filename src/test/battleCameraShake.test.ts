import { describe, it, expect } from "vitest";
import { cameraEventDuration, simulateBattleCamera } from "../pokeweb/battleCameraSimulator";
import type { MoveAnimationTimelineEvent } from "../pokeweb/moveAnimationPreviewModel";

const shake = (axis: number, wait = 0, cycles = 1) => ({
  frame: 10, command: "ShakeScreen", params: [axis, 1024, 0, 2, wait, cycles],
} as MoveAnimationTimelineEvent);

describe("battle camera shake", () => {
  it("moves both camera points, reverses twice and returns to the original view", () => {
    const rest = simulateBattleCamera([], 0);
    const motion = [shake(0)];
    expect(cameraEventDuration(motion[0])).toBe(8);
    for (const [i, dy] of [0, 1, 2, 1, 0, -1, -2, -1, 0].entries()) {
      const state = simulateBattleCamera(motion, 10 + i);
      expect(state.position[1]).toBeCloseTo(rest.position[1] + dy / 8);
      expect(state.lookAt[1]).toBeCloseTo(rest.lookAt[1] + dy / 8);
      expect(state.position[0]).toBe(rest.position[0]);
    }
  });

  it("holds horizontal steps, repeats and scrubs without drift", () => {
    const motion = [shake(1, 1, 5)];
    const x = (f: number) => simulateBattleCamera(motion, f).position[0];
    expect(x(14)).toBeCloseTo(x(9) + 0.25);
    expect(x(14)).toBe(x(15));
    expect(x(14)).toBe(x(14 + 4 * 16));
    expect(x(22)).toBeCloseTo(x(9) - 0.25);
    expect(x(90)).toBe(x(9));
  });
});
