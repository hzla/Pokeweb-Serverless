import { readU16 } from "../nds/binary";

export const MISSING_WARP = 0xffff;

/** Warp destination numbers are positions in the destination event file. */
export function warpLinks(bytes: Uint8Array) {
  const links: { index: number; zone: number; slot: number }[] = [];
  let at = 8 + bytes[4] * 20 + bytes[5] * 36;
  for (let index = 0; index < bytes[6] && at + 20 <= bytes.length; index++, at += 20) {
    links.push({ index, zone: readU16(bytes, at), slot: readU16(bytes, at + 2) });
  }
  return links;
}

export function warpProblem(zone: number, slot: number, events: number | undefined, count: number | undefined) {
  if (zone === 0xffff && slot === 0xffff) return;
  if (events === undefined) return `Zone ${zone} is missing.`;
  if (count === undefined) return `Zone ${zone} has no event file ${events}.`;
  if (!count) return `Zone ${zone} has no warps.`;
  if (slot >= count) {
    const range = count === 1 ? "0" : `0–${count - 1}`;
    return `Zone ${zone} has no warp ${slot}. Choose ${range}.`;
  }
}

export function invalidWarpLinks(zones: readonly { zone: number; events: number }[], files: Uint8Array[]) {
  const destinations = new Map(zones.map(z => [z.zone, z.events]));
  const errors: string[] = [];
  const checked = new Set<number>();
  for (const { zone, events } of zones) {
    if (!files[events] || checked.has(events)) continue;
    checked.add(events);
    for (const link of warpLinks(files[events])) {
      const target = destinations.get(link.zone);
      const issue = warpProblem(link.zone, link.slot, target, target === undefined ? undefined : files[target]?.[6]);
      if (issue) errors.push(`Zone ${zone}, warp ${link.index} → ${issue}`);
    }
  }
  return errors;
}
