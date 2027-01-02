/** Stairs and bridges: which of the game's artwork each style is drawn with, and how it lies on it. Measured on Black 2 and White 2's own. */
type SpanArt = { texture: string; map: number; area: number };
export const SPAN_ART = {
  woodStairs: { texture: "kaidan01a", map: 99, area: 38 }, clayStairs: { texture: "out57_kaidan", map: 297, area: 226 }, stoneStairs: { texture: "out36_kaidan", map: 121, area: 142 }, caveStairs: { texture: "d0kaidan_01", map: 486, area: 282 },
  rockSide: { texture: "yamagake01", map: 20, area: 38 }, claySide: { texture: "out57_gake01a", map: 297, area: 226 },
  plankBridge: { texture: "hashi01a", map: 307, area: 38 }, roadBridge: { texture: "hashi02a", map: 72, area: 38 },
  railBridge: { texture: "c7_hashi", map: 64, area: 42 }, railBridgeRail: { texture: "c7_tesuri", map: 64, area: 42 },
  boardwalk: { texture: "out58_hashi02", map: 301, area: 230 }, boardwalkPost: { texture: "out58_hashi05", map: 301, area: 230 },
} as const satisfies Record<string, SpanArt>;
export type SpanMaterial = keyof typeof SPAN_ART;

type StairArt = {
  kind: "stairs"; label: string; note: string; steps: SpanMaterial;
  /** Texels across from the middle to the edge, mirrored; without a middle the steps run on across, one texel per unit. */
  across?: readonly [middle: number, edge: number];
  /** Texels along at the front of the landing and where the steps start, and per unit from there. */
  along: readonly [landing: number, start: number, perUnit: number];
  /** How the railing's plates sit on the texture: its plain spot, its foot and its top edge. */
  rail?: { plain: number; end: readonly [number, number]; edge: readonly [number, number] };
  /** What closes the sides below the steps. */
  side: SpanMaterial; sidePlain?: readonly [number, number];
};
type BridgeArt = {
  kind: "bridge"; label: string; note: string; deck: SpanMaterial;
  /** Planks repeat along the way at one texel per unit; across they are mirrored, or run once from side to side. */
  mirrored: boolean;
  rail?: SpanMaterial; posts?: SpanMaterial;
};
export const SPAN_STYLES = ["wood-stairs", "clay-stairs", "stone-stairs", "cave-stairs", "plank-bridge", "road-bridge", "rail-bridge", "boardwalk"] as const;
export type SpanStyle = typeof SPAN_STYLES[number];
export const SPANS: Readonly<Record<SpanStyle, StairArt | BridgeArt>> = {
  "wood-stairs": { kind: "stairs", label: "Wooden stairs", note: "The red-railed stairs of routes and towns.", steps: "woodStairs", across: [-12, -27], along: [0, 7, 169 / 48], rail: { plain: 14, end: [9, 11], edge: [7, 1] }, side: "rockSide" },
  "clay-stairs": { kind: "stairs", label: "Clay stairs", note: "From Lentimas Town.", steps: "clayStairs", across: [-12, -27], along: [0, 7, 169 / 48], rail: { plain: 14, end: [9, 11], edge: [7, 1] }, side: "claySide" },
  "stone-stairs": { kind: "stairs", label: "Stone stairs", note: "Blue-grey steps with yellow rails, from Nimbasa City.", steps: "stoneStairs", across: [-1, -26], along: [0, 14, 114 / 18], rail: { plain: 28, end: [18, 22], edge: [14, 2] }, side: "stoneStairs", sidePlain: [-62, 28] },
  "cave-stairs": { kind: "stairs", label: "Cave stairs", note: "Plain dark steps, as in most caves.", steps: "caveStairs", along: [-17, -17, 65 / 16], side: "caveStairs", sidePlain: [60, 1] },
  "plank-bridge": { kind: "bridge", label: "Plank bridge", note: "The wooden bridge of most routes.", deck: "plankBridge", mirrored: true },
  "road-bridge": { kind: "bridge", label: "Road bridge", note: "Pale concrete, as on Route 11.", deck: "roadBridge", mirrored: true },
  "rail-bridge": { kind: "bridge", label: "Railed bridge", note: "The white railed bridge of Icirrus City.", deck: "railBridge", mirrored: true, rail: "railBridgeRail" },
  boardwalk: { kind: "bridge", label: "Boardwalk", note: "Dark planks on posts, as in Humilau City.", deck: "boardwalk", mirrored: false, posts: "boardwalkPost" },
};
export const isStairs = (style: SpanStyle) => SPANS[style].kind === "stairs";
export const SPAN_WIDTHS = [1, 2, 3, 4, 5, 6, 8] as const;
/** Stairs: tiles up, or 0 for as high as the ground at the end. Bridges: how far the middle rises above the ends. */
export const SPAN_RISES = [0, 1, 2, 3, 4, 5, 6, 8, 10] as const;
/** How far the steps go for each unit they climb; 0 fits them between the two points. */
export const SPAN_SLOPES = [{ value: 1, label: "Steep" }, { value: 2, label: "Gentle" }, { value: 0, label: "Start to end" }] as const;
export const SPAN_TURNS = [{ value: "straight", label: "Straight" }, { value: "eighth", label: "45° steps" }, { value: "free", label: "Any angle" }] as const;
export type SpanTurn = typeof SPAN_TURNS[number]["value"];
