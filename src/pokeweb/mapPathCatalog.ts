/**
 * The ground the path brush paints: route paths, the streets of the cities and towns on the main map, and plain grounds
 * to build on. Each is a surface texture and, for most, a border strip.
 */
export const PATH_GROUPS = ["Paths", "City streets", "Ground"] as const;
export type PathGroup = typeof PATH_GROUPS[number];
/** Straight borders follow the tiles, angled ones slant every corner, wavy ones wander, and rough ones are broken up like trampled ground; "none" is the bare surface. */
export const PATH_BORDERS = ["straight", "angled", "wavy", "rough", "none"] as const;
export type PathBorder = typeof PATH_BORDERS[number];

type PathEdge = {
  /** The strip's texture. */
  texture: string;
  /** How many units it is wide, and its texels per unit along the border. */
  width: number;
  along: number;
  /** The texture coordinate across the strip at the land and at the surface; 0 to 16 when absent. */
  across?: readonly [number, number];
  /** Where strips of one colour lengthwise are read along the border. */
  at?: number;
  /** The texture's size across the strip, where the game repeats it that way. */
  repeat?: number;
  /** The strip runs down the texture instead of across it. */
  down?: true;
  /** How many units from the land are partly see-through. */
  ragged?: number;
};
type PathFill = {
  texture: string;
  /** Texels per unit, and the texel at the middle of the map, as the game lays it. */
  scale?: number;
  shift?: readonly [number, number];
  /** Laid diagonally. */
  turned?: true;
  /** The surface has gaps that show the ground. */
  open?: true;
  /** Other textures the game mixes into the same surface: a painted path runs on into those too. */
  kin?: readonly string[];
};
export type PathArt = {
  label: string;
  group: PathGroup;
  /** A vanilla map with this art, and the areas its textures can come from: the one whose grass is closest to the map's is used. */
  map: number;
  areas: readonly number[];
  edge?: PathEdge;
  fill: PathFill;
  /** A plain texture showing through gaps in the surface and the strip. */
  glow?: string;
  note: string;
};

const WIDE = { width: 16, along: 2 } as const;
/**
 * Every material, by the ID its button uses. Painted tiles store the position in this list: only add at the end.
 * Donors are Black 2 and White 2 maps.
 */
const CATALOG = {
  dirt: { label: "Dirt path", group: "Paths", map: 66, areas: [38, 42], edge: { texture: "michi01a", ...WIDE }, fill: { texture: "michi01b" }, note: "The beige path of most routes." },
  road: { label: "Road", group: "Paths", map: 18, areas: [10], edge: { texture: "michi02a", width: 16, along: 1 }, fill: { texture: "michi02b" }, note: "Asphalt with a pale kerb." },
  grass: { label: "Grass path", group: "Paths", map: 11, areas: [6], edge: { texture: "michi03a", ...WIDE }, fill: { texture: "michi03b" }, note: "Short grass with a darker border." },
  cobble: { label: "Lacunosa cobbles", group: "City streets", map: 83, areas: [66], edge: { texture: "tg_michi02a", width: 8, along: 1.5 }, fill: { texture: "tg_michi02b" }, note: "Round grey cobbles with a dark kerb." },
  garden: { label: "Striaton garden", group: "City streets", map: 10, areas: [6], edge: { texture: "c01michi_c", width: 8, along: 1, across: [16, 0] }, fill: { texture: "c01michi_d" }, note: "The tan paving of Striaton's garden." },
  paver: { label: "Striaton pavers", group: "City streets", map: 10, areas: [6], edge: { texture: "c01michi_b", width: 8, along: 1 }, fill: { texture: "c01michi_a" }, note: "Striaton's round grey paving." },

  nimbasaStreet: { label: "Nimbasa street", group: "City streets", map: 38, areas: [26], edge: { texture: "out7yuk01_2", width: 12, along: 0, at: 2.25 }, fill: { texture: "out07_yuka01" }, note: "Grey herringbone between pink kerbs." },
  driftveilStreet: { label: "Driftveil street", group: "City streets", map: 49, areas: [34], edge: { texture: "out9_michi7", width: 16, along: 1 }, fill: { texture: "out9_michi6" }, note: "Cut stone with wide kerbs." },
  driftveilRoad: { label: "Driftveil road", group: "City streets", map: 48, areas: [34], edge: { texture: "out9_michi", ...WIDE }, fill: { texture: "out9_michi2" }, note: "The brown road to the market." },
  driftveilBrick: { label: "Driftveil brick", group: "City streets", map: 49, areas: [34], edge: { texture: "out9_yuka2", width: 8, along: 2, repeat: 32 }, fill: { texture: "out9_yuka1", scale: 2, shift: [16, 15] }, note: "Dark orange tiles, as around the Gym." },
  opelucidRoad: { label: "Opelucid road", group: "City streets", map: 75, areas: [50], edge: { texture: "c8_michi03b", ...WIDE }, fill: { texture: "c8_michi02b" }, glow: "c8_michi01b_s", note: "White 2's dark road with glowing kerbs." },
  virbankRoad: { label: "Virbank road", group: "City streets", map: 294, areas: [218], edge: { texture: "c13michi2a", ...WIDE }, fill: { texture: "c13michi2b" }, note: "Black asphalt with a stone kerb." },
  accumulaStreet: { label: "Accumula street", group: "City streets", map: 5, areas: [2], edge: { texture: "t02michi_b2", width: 8, along: 1, across: [8, 0], repeat: 8 }, fill: { texture: "t02michi_a" }, note: "Worn slabs with a white kerb." },
  aspertiaStreet: { label: "Aspertia street", group: "City streets", map: 279, areas: [210], edge: { texture: "C12_tile03", width: 6, along: 1.625, across: [13.6, 0.2] }, fill: { texture: "C12_tile02", kin: ["C12_tile02_b"] }, note: "Grey brick with a cream kerb." },
  aspertiaLookout: { label: "Aspertia lookout", group: "City streets", map: 280, areas: [210], edge: { texture: "C12_tile05", width: 11, along: 1 }, fill: { texture: "C12_tile07", kin: ["C12_tile07_b"] }, note: "Cream squares with a grey rim." },
  undellaPromenade: { label: "Undella promenade", group: "City streets", map: 93, areas: [70], edge: { texture: "out18_tile02", width: 4, along: 0, at: 8, across: [7.8, 0.2], repeat: 8 }, fill: { texture: "out18_tile04", shift: [23, 24] }, note: "The yellow and white seafront mosaic." },
  lentimasRunway: { label: "Lentimas runway", group: "City streets", map: 297, areas: [226], edge: { texture: "out57_michi2", ...WIDE }, fill: { texture: "out57_michi0", shift: [0, 8] }, note: "Dusty brown tarmac." },
  lentimasCobbles: { label: "Lentimas cobbles", group: "City streets", map: 297, areas: [226], fill: { texture: "out57_yuka03", open: true }, note: "Worn stones with the ground showing between them." },
  nacrenePlaza: { label: "Nacrene plaza", group: "City streets", map: 17, areas: [10], edge: { texture: "c2_road35", width: 11, along: 1.25, across: [1.7, 15.9] }, fill: { texture: "c2_road34", scale: 1.625, shift: [29, 1] }, note: "Star tiles with a blue brick rim." },
  floccesyDeck: { label: "Floccesy yard", group: "City streets", map: 283, areas: [214], edge: { texture: "54yuka_2", width: 8, along: 2 }, fill: { texture: "54yuka", scale: 0.5, shift: [8, 6] }, note: "Woven orange brick with a brick rim." },
  humilauTiles: { label: "Humilau tiles", group: "City streets", map: 300, areas: [230], edge: { texture: "out58_yuka03", width: 8, along: 0, at: 8, down: true }, fill: { texture: "out58_yuka01", scale: 0.6875, shift: [0, 1], turned: true }, note: "White tiles laid diagonally, as at the Gym." },

  lawn: { label: "Grass", group: "Ground", map: 0, areas: [38, 42], fill: { texture: "grass01ax" }, note: "The lawn of most routes and towns." },
  rock: { label: "Rocky dirt", group: "Ground", map: 76, areas: [50], edge: { texture: "c8_michi_naji", width: 6, along: 3, ragged: 3 }, fill: { texture: "gake_michi" }, note: "The brown ground of cliffs and building sites." },
  sand: { label: "Sand", group: "Ground", map: 93, areas: [70], fill: { texture: "sea_jimen" }, note: "Beach sand." },
  redEarth: { label: "Red earth", group: "Ground", map: 297, areas: [226], fill: { texture: "out57_yuka01" }, note: "The ground of Lentimas Town." },
  nimbasaPavement: { label: "Nimbasa pavement", group: "Ground", map: 38, areas: [26], edge: { texture: "out7yuk01_2", width: 12, along: 0, at: 2.25, across: [16, 0] }, fill: { texture: "out07_yuka02" }, note: "Large pink slabs." },
  nimbasaLawn: { label: "Nimbasa lawn", group: "Ground", map: 41, areas: [26], fill: { texture: "out07michi01", scale: 0.5 }, note: "Olive grass." },
  driftveilPavement: { label: "Driftveil pavement", group: "Ground", map: 48, areas: [34], edge: { texture: "out09_yuka4", width: 8, along: 0.125 }, fill: { texture: "out9_yuka3" }, note: "Tan square tiles." },
  opelucidPavement: { label: "Opelucid pavement", group: "Ground", map: 74, areas: [50], fill: { texture: "c8_michi01b" }, glow: "c8_michi01b_s", note: "White 2's teal tiles with glowing joints." },
  virbankPavement: { label: "Virbank pavement", group: "Ground", map: 294, areas: [218], edge: { texture: "c13_gawa01", width: 16, along: 1 }, fill: { texture: "c13_yuka01" }, note: "Grey crazy paving." },
  virbankQuay: { label: "Virbank quay", group: "Ground", map: 294, areas: [218], fill: { texture: "c13_shita01" }, note: "Mossy stone of the docks." },
  accumulaPavement: { label: "Accumula pavement", group: "Ground", map: 5, areas: [2], edge: { texture: "t02michi_b2", width: 8, along: 1, repeat: 8, across: [0, 8] }, fill: { texture: "t02michi_b", kin: ["t02michi_b3"] }, note: "Large white slabs." },
  accumulaSlabs: { label: "Accumula slabs", group: "Ground", map: 5, areas: [2], fill: { texture: "t02michi_b3", shift: [16, 15], kin: ["t02michi_b"] }, note: "Square slabs, as in the lower plaza." },
  lacunosaPavement: { label: "Lacunosa pavement", group: "Ground", map: 83, areas: [66], edge: { texture: "sio_fe02_r", width: 8, along: 1, across: [15.6, 0.4], down: true }, fill: { texture: "tg_02" }, note: "Pale stone blocks." },
  undellaPavement: { label: "Undella pavement", group: "Ground", map: 93, areas: [70], edge: { texture: "out18_tile02", width: 4, along: 0, at: 8, across: [7.8, 0.2], repeat: 8 }, fill: { texture: "out18_tile01", shift: [12, 2], kin: ["out18_tile03"] }, note: "White tiles with a diagonal cut." },
  aspertiaPavement: { label: "Aspertia pavement", group: "Ground", map: 279, areas: [210], edge: { texture: "C12_tile04", width: 4, along: 0, at: 8, across: [0.8, 7.2], repeat: 8 }, fill: { texture: "C12_tile", shift: [0, 16] }, note: "Cream tiles with round joints." },
  aspertiaSquares: { label: "Aspertia squares", group: "Ground", map: 280, areas: [210], edge: { texture: "C12_tile05", width: 11, along: 1 }, fill: { texture: "C12_tile06", kin: ["C12_tile06_b"] }, note: "Grey squares, as on the lookout's landings." },
  nacreneStones: { label: "Nacrene stones", group: "Ground", map: 18, areas: [10], edge: { texture: "c2_road11", width: 8, along: 0.625, across: [8, 0] }, fill: { texture: "c2_road04", kin: ["c2_road04_2", "c2_road18"] }, note: "Golden stone of mixed sizes." },
  nacreneMossy: { label: "Nacrene mossy stones", group: "Ground", map: 18, areas: [10], edge: { texture: "c2_road11", width: 8, along: 0.625, across: [8, 0] }, fill: { texture: "c2_road04_2", kin: ["c2_road04", "c2_road18"] }, note: "The same stone, cracked and overgrown." },
  nacreneBlocks: { label: "Nacrene blocks", group: "Ground", map: 18, areas: [10], fill: { texture: "c2_road18", shift: [20, 4], kin: ["c2_road04", "c2_road04_2"] }, note: "Large square golden blocks." },
  nacreneTerrace: { label: "Nacrene terrace", group: "Ground", map: 18, areas: [10], edge: { texture: "c2_road24", width: 8, along: 1, across: [0, 8], down: true, repeat: 8 }, fill: { texture: "c2_road03", shift: [16, 8] }, note: "Grey slabs of the café terrace." },
  striatonTiles: { label: "Striaton tiles", group: "Ground", map: 10, areas: [6], fill: { texture: "c01yuka_a" }, note: "Blue tiles with crossed joints." },
} as const satisfies Record<string, PathArt>;

export type PathMaterial = keyof typeof CATALOG;
export const PATHS: Readonly<Record<PathMaterial, PathArt>> = CATALOG;
export const PATH_MATERIALS = Object.keys(CATALOG) as PathMaterial[];
export type PathStyle = { material: PathMaterial; border: PathBorder; details: boolean };

/** Grounds lie under paths: a path painted over one keeps it below. */
export const isGround = (material: PathMaterial) => PATHS[material].group === "Ground";
/** Only the dirt path has rocks and worn spots of its own. */
export const hasPathDetails = (material: PathMaterial) => material === "dirt";
export const bordersOf = (material: PathMaterial): readonly PathBorder[] => PATHS[material].edge ? PATH_BORDERS : ["none"];
export const usablePathStyle = ({ material, border, details }: PathStyle): PathStyle => ({ material, border: PATHS[material].edge ? border : "none", details: details && hasPathDetails(material) });
/** The border a group of brushes starts with: how most of the game's own look. */
export const USUAL_BORDER: Readonly<Record<PathGroup, PathBorder>> = { Paths: "wavy", "City streets": "straight", Ground: "none" };

/** Rocks and worn spots lying on the dirt path, from the same donor. */
export const PATH_DETAILS = { rocks: "michi_isi", worn: "michi_hibi" } as const;

/** How wide a stroke is, in tiles; 0 fills a drawn outline, and -1 the whole map chunk under the pointer. */
export const PATH_WIDTHS = [1, 2, 3, 4, 5, 0, -1, -2] as const;
