// Translate eye and aim together so the projection used by the guided
// billboards doesn't change. X/Z are the stock BW2 shell anchors in view
// position order A..F, alternating near and far. Work 17 is the attacker's
// live view position, which follows switches and shifts in triples.
export function openingCamera(wide = "AdjustCamera DIRECT, 36864, 31130, 86016, 0, 8806, 0, 1, 0, 0"): string[] {
  const lines = [wide];
  // Branch displacements are in bytes from the end of the instruction.
  const bytes = (params: number) => 2 + 4 * params;
  const shot = bytes(10) + bytes(1); // AdjustCamera and jump to the common tail
  let remaining = bytes(10);
  function addRule(rule: number, anchors: [number, number][]) {
    for (let i = anchors.length - 1; i >= 0; --i) {
      const [x, z] = anchors[i];
      const far = i % 2 === 1;
      const dx = Math.round((x - (far ? -0.55 : 1.6)) * 4096);
      const dz = Math.round((z - (far ? -2.25 : 4.7)) * 4096);
      lines.unshift(
        `CheckMoveuser SEQUENCE_WORK, NOT_EQUAL, ${i + 2}, ${shot}`,
        `AdjustCamera INTERPOLATION, ${36864 + dx}, 31130, ${86016 + dz}, ${dx}, 8806, ${dz}, 18, 0, 0`,
        `CheckMoveUserElse ${remaining}`,
      );
      remaining += bytes(4) + shot;
    }
    lines.unshift(`CheckMoveuser RULE, NOT_EQUAL, ${rule}, ${anchors.length * (bytes(4) + shot)}`);
    remaining += bytes(4);
  }
  addRule(2, [[-3.71, 7.3125], [4.79, -11.6875], [1.04, 5.0625], [1.028, -8.6875], [5.478, 6.5], [-4.097, -11.6875]]);
  addRule(1, [[-1.397, 6.6875], [2.715, -10.0625], [2.79, 7.9375], [-1.91, -11.25]]);
  return lines;
}
