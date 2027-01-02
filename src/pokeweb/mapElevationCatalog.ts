import { PATHS, type PathMaterial } from "./mapPathCatalog";

/** Raised ground: what its edges look like and what lies on top. Measured on Black 2 and White 2's own cliffs. */
type CliffArt = { texture: string; map: number; area: number };
const ROCK = 38, DESERT = 22, LENTIMAS = 226;
export const CLIFF_ART = {
  face: { texture: "gake01a", map: 20, area: ROCK }, foot: { texture: "gake01a2", map: 52, area: ROCK }, wall: { texture: "yamagake01", map: 20, area: ROCK },
  rimRock: { texture: "gake1_0", map: 1, area: ROCK }, rimGrass: { texture: "gake1_1", map: 20, area: ROCK }, rimDirt: { texture: "gake1_3", map: 55, area: ROCK }, topRock: { texture: "gake_futa", map: 1, area: ROCK },
  sandFace: { texture: "ga_s01a", map: 36, area: DESERT }, sandWall: { texture: "yamaga_s01", map: 36, area: DESERT }, sandRim: { texture: "ga_s1_0", map: 36, area: DESERT }, sandTop: { texture: "ga_s_futa", map: 36, area: DESERT },
  clayFace: { texture: "out57_gake01a", map: 297, area: LENTIMAS }, clayRim: { texture: "out57_gake1_0", map: 297, area: LENTIMAS }, clayRimEarth: { texture: "out57_gake1_3", map: 297, area: LENTIMAS }, clayTop: { texture: "out57_futa", map: 297, area: LENTIMAS },
  slope: { texture: "yamagrs01", map: 81, area: ROCK },
  foamFoot: { texture: "sea_gake01", map: 0, area: ROCK }, foam: { texture: "sea_gake02", map: 0, area: ROCK },
} as const satisfies Record<string, CliffArt>;
export type CliffMaterial = keyof typeof CLIFF_ART;

/** Painted tiles store the position in this list: only add at the end, up to four. */
export const ELEVATION_STYLES = ["rock", "sand", "clay", "slope"] as const;
export type ElevationStyle = typeof ELEVATION_STYLES[number];
export const ELEVATIONS: Readonly<Record<ElevationStyle, {
  label: string; note: string;
  face: CliffMaterial; foot: CliffMaterial; top: CliffMaterial; rim: CliffMaterial;
  /** The tall rock wall of a sheer cliff. Without one, higher ground climbs in steps. */
  wall?: CliffMaterial;
  /** Rims for certain grounds; the others get `rim`. */
  rims?: Partial<Record<PathMaterial, CliffMaterial>>;
}>> = {
  rock: { label: "Rocky cliff", note: "Brown rock, as on most routes.", face: "face", foot: "foot", wall: "wall", rim: "rimRock", rims: { lawn: "rimGrass", nimbasaLawn: "rimGrass", rock: "rimDirt", sand: "rimDirt", redEarth: "rimDirt" }, top: "topRock" },
  sand: { label: "Sandy cliff", note: "The pale rock of the Desert Resort.", face: "sandFace", foot: "sandFace", wall: "sandWall", rim: "sandRim", top: "sandTop" },
  clay: { label: "Clay cliff", note: "The red rock of Lentimas Town. It climbs in steps.", face: "clayFace", foot: "clayFace", rim: "clayRim", rims: { redEarth: "clayRimEarth" }, top: "clayTop" },
  slope: { label: "Grass slope", note: "A grassy bank the player can walk up and down, as on Route 12. It climbs one tile per tile.", face: "slope", foot: "slope", rim: "slope", top: "topRock" },
};

/** What can lie on top; "rocks" is bare rock in the cliff's own colour. Painted tiles store the position: only add at the end, up to 32. */
export const ELEVATION_TOPS = ["rocks", "lawn", "rock", "sand", "redEarth", "nimbasaPavement", "nimbasaLawn", "driftveilPavement", "opelucidPavement", "virbankPavement", "virbankQuay", "accumulaPavement", "accumulaSlabs",
  "lacunosaPavement", "undellaPavement", "aspertiaPavement", "aspertiaSquares", "nacreneStones", "nacreneMossy", "nacreneBlocks", "nacreneTerrace", "striatonTiles"] as const satisfies readonly ("rocks" | PathMaterial)[];
export type ElevationTop = typeof ELEVATION_TOPS[number];
export const topLabel = (top: ElevationTop) => top === "rocks" ? "Bare rock" : PATHS[top].label;
/** How many tiles up one stroke can go. */
export const ELEVATION_HEIGHTS = [1, 2, 3, 4, 5, 6, 8, 10] as const;
