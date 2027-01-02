/** The still water the water brush paints: which edges and kinds there are, and the vanilla maps they come from. */
export const WATER_BORDERS = ["puddle", "grass", "cliff"] as const;
export type WaterBorder = typeof WATER_BORDERS[number];
export const WATER_KINDS = ["shallow", "marsh", "deep"] as const;
export type WaterKind = typeof WATER_KINDS[number];
export type WaterStyle = { border: WaterBorder; kind: WaterKind; sky: boolean };
/** The waters each border can hold. A pond below a bank can't be waded into, and only the marsh has art for a deep middle. */
export const WATER_KINDS_FOR: Readonly<Record<WaterBorder, readonly WaterKind[]>> = { puddle: ["shallow", "marsh"], grass: ["shallow", "marsh", "deep"], cliff: ["deep"] };
/** The style as the game can draw it: a pond's pane always needs its hole. */
export const usableWaterStyle = ({ border, kind, sky }: WaterStyle): WaterStyle =>
  ({ border, kind: WATER_KINDS_FOR[border].includes(kind) ? kind : WATER_KINDS_FOR[border][0], sky: sky || border === "cliff" });

/** A vanilla map the water art is cut from, and the area whose textures it uses. */
export type WaterDonor = { map: number; area: number };
export const PINWHEEL: WaterDonor = { map: 21, area: 10 }, ROUTE_8: WaterDonor = { map: 68, area: 42 }, ROUTE_3: WaterDonor = { map: 16, area: 6 };

/** The donor art one swatch shows. */
export const WATER_PREVIEWS: Readonly<Record<WaterBorder, WaterDonor & { materials: string[]; box: { x0: number; x1: number; z0: number; z1: number } }>> = {
  puddle: { ...PINWHEEL, materials: ["mizutama01"], box: { x0: 0, x1: 128, z0: 96, z1: 224 } },
  grass: { map: 65, area: 42, materials: ["sp_marsh", "sp_o11m", "sp_o11m2", "sp_marsh2", "sp_o11m4", "sp_o11m5"], box: { x0: 80, x1: 224, z0: -32, z1: 96 } },
  cliff: { map: 12, area: 6, materials: ["ike01", "gake1_1", "shore01"], box: { x0: 40, x1: 104, z0: -192, z1: -96 } },
};
