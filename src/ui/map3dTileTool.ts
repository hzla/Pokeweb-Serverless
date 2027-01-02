import * as THREE from "three";
import type { Map3dSceneData, Map3dTile } from "../pokeweb/map3dModel";

const TILE_SIZE = 16;
const CHUNK_TILES = 32;
/** The stroke being drawn: a bright line in a dark casing over a tint, so it stands out on grass, sand, paving and water alike. */
const STROKE_COLOR = 0xffe14a, CASING_COLOR = 0x14161c;
const STROKE_PIXELS = 3, CASING_PIXELS = 6.5;

type Cell = { x: number; z: number; width: number; depth: number };
/** The outline of the marked cells as flat bars `thickness` wide, and their tint. Single tiles share one outline; larger footprints keep their own. */
export function strokeOutline(cells: readonly Cell[], thickness: number) {
  const key = (x: number, z: number) => `${x},${z}`, half = thickness / 2;
  const single = new Set(cells.filter(cell => cell.width === 1 && cell.depth === 1).map(cell => key(cell.x, cell.z)));
  const outline: number[] = [], fill: number[] = [];
  const bar = (into: number[], x0: number, z0: number, x1: number, z1: number) => into.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x0, 0, z0, x1, 0, z1, x1, 0, z0);
  for (const { x, z, width, depth } of cells) {
    const x0 = x * TILE_SIZE, z0 = z * TILE_SIZE, x1 = x0 + width * TILE_SIZE, z1 = z0 + depth * TILE_SIZE;
    const open = (dx: number, dz: number) => width > 1 || depth > 1 || !single.has(key(x + dx, z + dz));
    bar(fill, x0, z0, x1, z1);
    if (open(0, -1)) bar(outline, x0 - half, z0 - half, x1 + half, z0 + half);
    if (open(0, 1)) bar(outline, x0 - half, z1 - half, x1 + half, z1 + half);
    if (open(-1, 0)) bar(outline, x0 - half, z0 - half, x0 + half, z1 + half);
    if (open(1, 0)) bar(outline, x1 - half, z0 - half, x1 + half, z1 + half);
  }
  return { outline, fill };
}

/** A strip `width` tiles wide from one tile to another, turned to the nearest step of `snap`: its outline as flat bars, and its tint. */
export type SpanGuide = { width: number; snap: number };
export function stripOutline(from: Hit, to: Hit, { width, snap }: SpanGuide, thickness: number) {
  const dx = to.x - from.x, dz = to.z - from.z, angle = Math.atan2(dz, dx), turned = snap ? Math.round(angle / snap) * snap : angle;
  const along = [Math.cos(turned), Math.sin(turned)], across = [-along[1], along[0]], straight = Math.abs(along[0] * along[1]) < 1e-6;
  // Straight ones fill whole tiles, so an even width lies half a tile to the side.
  const aside = straight && width % 2 === 0 ? TILE_SIZE / 2 : 0, x = (from.x + .5) * TILE_SIZE + (Math.abs(along[1]) > .5 ? aside : 0), z = (from.z + .5) * TILE_SIZE + (Math.abs(along[0]) > .5 ? aside : 0);
  const length = Math.max(0, (dx * along[0] + dz * along[1]) * TILE_SIZE), side = width * TILE_SIZE / 2, half = thickness / 2, end = TILE_SIZE / 2;
  const quad = (a0: number, c0: number, a1: number, c1: number) => {
    const spot = (a: number, c: number) => [x + along[0] * a + across[0] * c, 0, z + along[1] * a + across[1] * c], p = spot(a0, c0), q = spot(a1, c0), r = spot(a1, c1), s = spot(a0, c1);
    return [...p, ...s, ...r, ...p, ...r, ...q];
  };
  return {
    fill: quad(-end, -side, length + end, side),
    outline: [-1, 1].flatMap(way => [...quad(-end - half, side * way - half, length + end + half, side * way + half), ...(way < 0 ? quad(-end - half, -side - half, -end + half, side + half) : quad(length + end - half, -side - half, length + end + half, side + half))]),
  };
}

type View = {
  scene: THREE.Scene;
  tileCamera: THREE.OrthographicCamera;
  tileMode: boolean;
  terrainGroup: THREE.Group;
  currentData?: Map3dSceneData;
};
type Hit = { x: number; z: number };
/** Brush footprint in tiles. Larger footprints are centred on the cursor and kept inside one chunk; a stroke reports each footprint's top-left tile. */
type Footprint = () => number | readonly [width: number, depth: number];
const dims = (footprint: Footprint): [number, number] => {
  const value = footprint();
  return typeof value === "number" ? [Math.max(1, value), Math.max(1, value)] : [Math.max(1, value[0]), Math.max(1, value[1])];
};
/**
 * Line brushes draw one straight run of tiles from where the drag starts, along a row ("x"), a column ("z"), or whichever the drag
 * mostly follows ("auto"). "path" takes every tile the drag crosses, stepping only between edge-sharing tiles, so turns make corners;
 * with a larger footprint it takes all the tiles under it, also across chunks.
 */
type LineAxis = () => "x" | "z" | "auto" | "path" | undefined;
/** A copied piece of ground to paste: which tiles of its bounds it fills, the one held at the cursor, and what it looks like (16 pixels a tile). */
export type TileStamp = { width: number; depth: number; cells: readonly Hit[]; held: Hit; image: ImageData };
/** Where a stroke pasted its stamp (global tiles of the top-left corners) and the tile the drag ended on. */
export type StrokeDetail = { stamps: Hit[]; end?: Hit };

export function installMap3dTileTool(
  canvas: HTMLCanvasElement, view: View, brushEnabled: () => boolean, onStroke: (tiles: Map3dTile[], detail: StrokeDetail) => void,
  onEscape: () => void, pickingDestination: () => boolean, footprint: Footprint = () => 1, lineAxis: LineAxis = () => undefined, stamp: () => TileStamp | undefined = () => undefined,
  /** Brushes that run from one tile to another: drag between them, or click one and then the other. The stroke is those two tiles. */
  spanGuide: () => SpanGuide | undefined = () => undefined,
) {
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const overlay = new THREE.Group();
  overlay.visible = false;
  const grid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    color: 0xe1e8ed, opacity: .38, transparent: true, depthTest: false, depthWrite: false,
  }));
  grid.renderOrder = 41;

  const tileOutline = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(), new THREE.Vector3(TILE_SIZE, 0, 0),
    new THREE.Vector3(TILE_SIZE, 0, TILE_SIZE), new THREE.Vector3(0, 0, TILE_SIZE),
  ]);
  const hover = new THREE.Group();
  const hoverOutline = new THREE.LineLoop(tileOutline, new THREE.LineBasicMaterial({
    color: 0xf4ffbd, transparent: true, depthTest: false, depthWrite: false,
  }));
  hoverOutline.renderOrder = 44;
  const hoverFill = new THREE.Mesh(new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE), new THREE.MeshBasicMaterial({
    color: 0xb8f86b, opacity: .39, transparent: true, depthTest: false, depthWrite: false,
  }));
  hoverFill.rotation.x = -Math.PI / 2;
  hoverFill.position.set(TILE_SIZE / 2, 0, TILE_SIZE / 2);
  hoverFill.renderOrder = 43;
  hover.visible = false;
  hover.add(hoverOutline, hoverFill);

  const marks = new THREE.Group();
  const markLayer = (color: number, opacity: number, renderOrder: number, parent = marks) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    parent.add(mesh);
    return mesh;
  };
  const setPositions = (mesh: THREE.Mesh, positions: number[]) => {
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  };
  const markFill = markLayer(STROKE_COLOR, .3, 42), markCasing = markLayer(CASING_COLOR, 1, 45), markLine = markLayer(STROKE_COLOR, 1, 46);
  const marked: Cell[] = [];
  let drawnMarks = "";
  // The piece about to be pasted, drawn where it would land.
  const ghost = new THREE.Group(), ghostCasing = markLayer(CASING_COLOR, 1, 45, ghost), ghostLine = markLayer(STROKE_COLOR, 1, 46, ghost);
  const ghostArt = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }));
  ghostArt.rotation.x = -Math.PI / 2;
  ghostArt.renderOrder = 43;
  ghost.add(ghostArt);
  ghost.visible = false;
  let ghostOf: TileStamp | undefined, ghostPixel = 0;
  overlay.add(grid, hover, marks, ghost);
  view.scene.add(overlay);

  let data: Map3dSceneData | undefined;
  const editableChunks = new Set<string>();
  let active: number | undefined, last: Hit | undefined, cursor: { x: number; y: number } | undefined;
  const tiles = new Map<string, Map3dTile>();
  const anchors: Hit[] = [];
  let lineStart: Hit | undefined;
  let spanStart: Hit | undefined;
  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };

  /** One screen pixel in map units. */
  function pixelSize() {
    const { left, right, zoom } = view.tileCamera;
    return (right - left) / zoom / Math.max(1, canvas.clientWidth);
  }

  function drawGhost(piece: TileStamp) {
    const pixel = pixelSize();
    if (ghostOf !== piece) {
      const { data: pixels, width, height } = piece.image, texture = new THREE.DataTexture(new Uint8Array(pixels), width, height);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = true;
      texture.needsUpdate = true;
      ghostArt.material.map?.dispose();
      ghostArt.material.map = texture;
      ghostArt.material.needsUpdate = true;
      ghostArt.scale.set(piece.width * TILE_SIZE, piece.depth * TILE_SIZE, 1);
      ghostArt.position.set(piece.width * TILE_SIZE / 2, 0, piece.depth * TILE_SIZE / 2);
    } else if (Math.abs(pixel - ghostPixel) < 1e-3) return;
    ghostOf = piece;
    ghostPixel = pixel;
    const cells = piece.cells.map(cell => ({ ...cell, width: 1, depth: 1 }));
    setPositions(ghostLine, strokeOutline(cells, STROKE_PIXELS * pixel).outline);
    setPositions(ghostCasing, strokeOutline(cells, CASING_PIXELS * pixel).outline);
  }

  /** Redraw the stroke when it grew or the zoom changed, keeping its line the same width on screen. */
  function drawMarks() {
    const pixel = pixelSize(), guide = spanGuide();
    if (!guide) spanStart = undefined;
    if (guide && spanStart) {
      const to = (cursor && pick(cursor)) ?? spanStart, key = `span:${spanStart.x},${spanStart.z}:${to.x},${to.z}:${guide.width}:${guide.snap}:${pixel.toFixed(3)}`;
      if (key === drawnMarks) return;
      drawnMarks = key;
      const line = stripOutline(spanStart, to, guide, STROKE_PIXELS * pixel);
      setPositions(markFill, line.fill);
      setPositions(markLine, line.outline);
      setPositions(markCasing, stripOutline(spanStart, to, guide, CASING_PIXELS * pixel).outline);
      return;
    }
    const state = marked.length ? `${marked.length}:${marked[0].x},${marked[0].z}:${marked[marked.length - 1].x},${marked[marked.length - 1].z}:${pixel.toFixed(3)}` : "";
    if (state === drawnMarks) return;
    drawnMarks = state;
    const line = strokeOutline(marked, STROKE_PIXELS * pixel);
    setPositions(markFill, line.fill);
    setPositions(markLine, line.outline);
    setPositions(markCasing, strokeOutline(marked, CASING_PIXELS * pixel).outline);
  }

  function resetStroke() {
    const captured = active;
    active = undefined;
    if (captured !== undefined && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
    last = undefined;
    tiles.clear();
    anchors.length = 0;
    lineStart = undefined;
    marked.length = 0;
  }

  function updateGrid(next: Map3dSceneData) {
    const lines: number[] = [];
    editableChunks.clear();
    const span = TILE_SIZE * CHUNK_TILES;
    for (const { matrixX, matrixY, permissions } of next.chunks) {
      if (permissions?.width !== CHUNK_TILES || permissions.height !== CHUNK_TILES) continue;
      editableChunks.add(`${matrixX},${matrixY}`);
      const x0 = matrixX * span, z0 = matrixY * span;
      for (let step = 0; step <= span; step += TILE_SIZE) {
        lines.push(x0 + step, 0, z0, x0 + step, 0, z0 + span);
        lines.push(x0, 0, z0 + step, x0 + span, 0, z0 + step);
      }
    }
    grid.geometry.dispose();
    grid.geometry = new THREE.BufferGeometry();
    grid.geometry.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    data = next;
  }

  function tileUnder(at: { x: number; y: number }): Hit {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    ray.setFromCamera(pointer.set((at.x - left) / width * 2 - 1, 1 - (at.y - top) / height * 2), view.tileCamera);
    return { x: Math.floor(ray.ray.origin.x / TILE_SIZE), z: Math.floor(ray.ray.origin.z / TILE_SIZE) };
  }

  function pick(at: { x: number; y: number }): Hit | undefined {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    pointer.set((at.x - left) / width * 2 - 1, 1 - (at.y - top) / height * 2);
    if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return;
    ray.setFromCamera(pointer, view.tileCamera);
    // Orthographic rays point straight down, so every height projects to the
    // same tile. Picking and the overlay both use the native permission grid.
    const [spanX, spanZ] = dims(footprint), fx = ray.ray.origin.x / TILE_SIZE, fz = ray.ray.origin.z / TILE_SIZE;
    const x = Math.floor(fx), z = Math.floor(fz);
    if (!editableChunks.has(`${Math.floor(x / CHUNK_TILES)},${Math.floor(z / CHUNK_TILES)}`)) return;
    const piece = stamp();
    if (piece) return { x: x - piece.held.x, z: z - piece.held.z };
    if (spanX === 1 && spanZ === 1) return { x, z };
    if (lineAxis() === "path") return { x: Math.round(fx - spanX / 2), z: Math.round(fz - spanZ / 2) };
    // Centre the footprint on the cursor, inside the chunk under it.
    const clamp = (value: number, tile: number, size: number) => {
      const start = Math.floor(tile / CHUNK_TILES) * CHUNK_TILES;
      if (size === 1) return tile;
      return Math.min(Math.max(Math.round(value - size / 2), start), start + CHUNK_TILES - size);
    };
    return { x: clamp(fx, x, spanX), z: clamp(fz, z, spanZ) };
  }

  function update() {
    const next = view.currentData;
    overlay.visible = view.tileMode && view.terrainGroup.visible && !!next;
    if (!overlay.visible || !next) return;
    if (data !== next) updateGrid(next);
    drawMarks();
    const highlighted = cursor && (brushEnabled() || pickingDestination()) ? pick(cursor) : undefined;
    const piece = pickingDestination() ? undefined : stamp();
    hover.visible = !!highlighted && !piece;
    ghost.visible = !!highlighted && !!piece;
    if (highlighted && piece) {
      const { x, z } = active === undefined ? highlighted : onSteps(highlighted, piece);
      drawGhost(piece);
      ghost.position.set(x * TILE_SIZE, 0, z * TILE_SIZE);
    } else if (highlighted) {
      const [width, depth] = pickingDestination() ? [1, 1] : dims(footprint);
      hover.position.set(highlighted.x * TILE_SIZE, 0, highlighted.z * TILE_SIZE);
      hover.scale.set(width, 1, depth);
    }
  }

  function selection(x: number, z: number): Map3dTile {
    const matrixX = Math.floor(x / CHUNK_TILES), matrixY = Math.floor(z / CHUNK_TILES);
    return { matrixX, matrixY, tileX: x - matrixX * CHUNK_TILES, tileY: z - matrixY * CHUNK_TILES };
  }

  function addTile(x: number, z: number) {
    const key = `${x},${z}`, tile = selection(x, z);
    if (tiles.has(key) || !editableChunks.has(`${tile.matrixX},${tile.matrixY}`)) return;
    tiles.set(key, tile);
    marked.push({ x, z, width: 1, depth: 1 });
  }

  /** While dragging, a piece lands whole pieces away from where the drag began, so copies line up. */
  function onSteps(hit: Hit, { width, depth }: TileStamp): Hit {
    const start = anchors[0] ?? hit;
    return { x: start.x + Math.round((hit.x - start.x) / width) * width, z: start.z + Math.round((hit.z - start.z) / depth) * depth };
  }

  function addStamp(hit: Hit, piece: TileStamp) {
    if (anchors.some(other => other.x === hit.x && other.z === hit.z)) return;
    anchors.push(hit);
    for (const { x, z } of piece.cells) addTile(hit.x + x, hit.z + z);
  }

  /** Footprint brushes take each footprint the drag reaches that does not overlap one already in the stroke. */
  function addFootprint(hit: Hit, [width, depth]: [number, number]) {
    if (anchors.some(other => Math.abs(other.x - hit.x) < width && Math.abs(other.z - hit.z) < depth)) return;
    anchors.push(hit);
    const tile = selection(hit.x, hit.z);
    tiles.set(`${hit.x},${hit.z}`, tile);
    marked.push({ x: hit.x, z: hit.z, width, depth });
  }

  /** Replace the stroke with the straight run from where it started to the cursor, kept inside the starting chunk. */
  function drawLine(hit: Hit, lineAxis: "x" | "z" | "auto") {
    lineStart ??= hit;
    const start = lineStart;
    // "auto" follows the drag's main direction.
    const axis = lineAxis !== "auto" ? lineAxis : Math.abs(hit.x - start.x) >= Math.abs(hit.z - start.z) ? "x" : "z";
    const chunk = Math.floor((axis === "x" ? start.x : start.z) / CHUNK_TILES) * CHUNK_TILES;
    const target = Math.min(Math.max(axis === "x" ? hit.x : hit.z, chunk), chunk + CHUNK_TILES - 1);
    const from = axis === "x" ? start.x : start.z;
    tiles.clear();
    marked.length = 0;
    for (let step = Math.min(from, target); step <= Math.max(from, target); step++) {
      if (axis === "x") addTile(step, start.z);
      else addTile(start.x, step);
    }
  }

  function sample() {
    const hit = cursor && pick(cursor);
    const axis = lineAxis(), piece = stamp();
    if (piece) {
      if (hit) {
        const from = last ?? hit, steps = Math.max(1, Math.abs(hit.x - from.x), Math.abs(hit.z - from.z));
        for (let i = 0; i <= steps; i++) addStamp(onSteps({ x: Math.round(from.x + (hit.x - from.x) * i / steps), z: Math.round(from.z + (hit.z - from.z) * i / steps) }, piece), piece);
      }
      last = hit;
      return;
    }
    if (axis === "path") {
      const [width, depth] = dims(footprint);
      const add = (x: number, z: number) => { for (let dz = 0; dz < depth; dz++) for (let dx = 0; dx < width; dx++) addTile(x + dx, z + dz); };
      if (last && hit) {
        let { x, z } = last;
        while (x !== hit.x || z !== hit.z) {
          if (Math.abs(hit.x - x) >= Math.abs(hit.z - z)) x += Math.sign(hit.x - x);
          else z += Math.sign(hit.z - z);
          add(x, z);
        }
      } else if (hit) add(hit.x, hit.z);
      last = hit;
      return;
    }
    if (axis) {
      if (hit) drawLine(hit, axis);
      last = hit;
      return;
    }
    const size = dims(footprint);
    if (size[0] > 1 || size[1] > 1) {
      if (hit) addFootprint(hit, size);
      last = hit;
      return;
    }
    if (last && hit) {
      const dx = hit.x - last.x, dz = hit.z - last.z;
      const steps = Math.max(Math.abs(dx), Math.abs(dz));
      for (let i = 1; i < steps; i++) addTile(last.x + Math.round(dx * i / steps), last.z + Math.round(dz * i / steps));
    }
    if (hit) addTile(hit.x, hit.z);
    last = hit;
  }

  canvas.addEventListener("pointerenter", event => { cursor = { x: event.clientX, y: event.clientY }; }, capture);
  canvas.addEventListener("pointerleave", () => { cursor = undefined; }, capture);
  canvas.addEventListener("pointerdown", event => {
    if (!brushEnabled() || !event.isPrimary || event.button !== 0 || event.shiftKey) return;
    event.stopImmediatePropagation();
    canvas.focus({ preventScroll: true });
    active = event.pointerId;
    canvas.setPointerCapture(active);
    cursor = { x: event.clientX, y: event.clientY };
    if (spanGuide()) { spanStart ??= pick(cursor); return; }
    sample();
  }, capture);
  canvas.addEventListener("pointermove", event => {
    if (!event.isPrimary) return;
    cursor = { x: event.clientX, y: event.clientY };
    if (event.pointerId !== active) return;
    event.stopImmediatePropagation();
    if (!spanGuide()) sample();
  }, capture);
  canvas.addEventListener("pointerup", event => {
    if (event.pointerId !== active) return;
    event.stopImmediatePropagation();
    cursor = event.pointerType === "touch" ? undefined : { x: event.clientX, y: event.clientY };
    if (spanGuide()) {
      const from = spanStart, to = pick({ x: event.clientX, y: event.clientY });
      resetStroke();
      // A click only sets the start; the next click or the end of a drag finishes it.
      if (!from || !to || (from.x === to.x && from.z === to.z)) return;
      spanStart = undefined;
      if (brushEnabled()) onStroke([selection(from.x, from.z), selection(to.x, to.z)], { stamps: [], end: to });
      return;
    }
    if (cursor) sample();
    const stroke = [...tiles.values()], detail: StrokeDetail = { stamps: stamp() ? [...anchors] : [], end: cursor && tileUnder(cursor) };
    resetStroke();
    if (stroke.length && brushEnabled()) onStroke(stroke, detail);
  }, capture);
  canvas.addEventListener("pointercancel", () => { cursor = undefined; resetStroke(); }, capture);
  canvas.addEventListener("lostpointercapture", event => { if (event.pointerId === active) resetStroke(); }, capture);
  canvas.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !view.tileMode) return;
    if (spanStart) { spanStart = undefined; resetStroke(); event.stopImmediatePropagation(); }
    else onEscape();
  }, capture);

  return {
    pickTile(clientX: number, clientY: number) {
      const hit = pick({ x: clientX, y: clientY });
      return hit && selection(hit.x, hit.z);
    },
    update,
    reset() { spanStart = undefined; resetStroke(); },
    dispose() {
      listeners.abort();
      resetStroke();
      overlay.removeFromParent();
      grid.geometry.dispose();
      grid.material.dispose();
      tileOutline.dispose();
      hoverOutline.material.dispose();
      hoverFill.geometry.dispose();
      hoverFill.material.dispose();
      ghostArt.material.map?.dispose();
      ghostArt.geometry.dispose();
      ghostArt.material.dispose();
      for (const mesh of [markFill, markCasing, markLine, ghostLine, ghostCasing]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    },
  };
}
