import { requireAnimationAccess } from "./aiFeatureAccess";
import { createOrbitEmitter } from "./guidedParticles";
import { layerStyle, styles, type Tide } from "./particleLayers";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive, serializeSpaArchive, type SpaArchive, type SpaResource } from "./nitroSpa";
import { moveAnimationScriptCommandLines, parseMoveAnimationScript } from "./moveAnimationModel";
import { emitOrbit } from "./orbitPreset";

export async function loadBrushLibrary() {
  requireAnimationAccess();
  const response = await fetch(new URL("../assets/codeinjection/guidedBrushes.spa", import.meta.url));
  if (!response.ok) throw new Error("Could not load the guided brushes.");
  return parseSpaArchive(new Uint8Array(await response.arrayBuffer()));
}

export function blankParticleBank(library: SpaArchive): SpaArchive {
  requireAnimationAccess();
  return { ...structuredClone(library), resources: [], resourceCount: 0 };
}

export function layerOrder(bank: SpaArchive) {
  return bank.resources.filter(r => r.tide).sort((a,b) => Number(a.tide!.clock) - Number(b.tide!.clock)
    || a.tide!.order - b.tide!.order || a.index - b.index);
}

// Native SPL draws in reverse creation order. Keep its 49 translucent IDs
// stable when a delayed batch appears or an earlier batch is recycled.
function polygonIds(layers: SpaResource[]) {
  const stride = layers.reduce((n,r) => n + r.emissionCount,0) % 49;
  let offset = 0;
  for (const r of layers.slice().reverse()) {
    Object.assign(r.tide!, { stride, offset });
    offset = (offset + r.emissionCount) % 49;
  }
}

const paths = ["sites","segments","travel","stagger","fire","stop","inner","outer","shape","sweep","phase","arc"] as const;
const followsSites = (t: Tide) => [3,4,5,12,13].includes(t.layer);
function batchSize(t: Tide) {
  return t.sites * (t.layer === 5 ? t.segments : t.layer === 4 || t.layer === 13 ? 5 : 1);
}

// Allocation margins around each visibility envelope, in native ticks.
// Preserve the tested overlap and retirement order of existing layer styles.
const padding = [[0,3],[5,5],[2,7],[3,10],[2,9],[2,7],[1,9],[0,0],[5,7],
  [0,13],[0,2],[-1,16],[-1,15]] as const;

// The emitter can precede its clock by up to 23 script ticks. Keep it alive
// through its last visible frame, and stagger allocations on the native side.
export function scheduleLayers(bank: SpaArchive) {
  const layers = layerOrder(bank);
  const clock = layers.at(-1);
  if (!clock) return;
  const visible = layers.filter(r => r.tide!.layer !== 15);
  const end = Math.max(1,...visible.map(r => r.tide!.end)) + 2;
  for (const r of layers) if (r.tide!.layer === 15) r.tide!.end = end - 2;
  layers.forEach((r,i) => {
    const t = r.tide!;
    const lead = layers.length - 1 - i;
    const [preRoll,tail] = padding[t.layer] ?? [2,2];
    const delay = r === clock ? 0 : Math.max(0,t.start-preRoll);
    // Retire trailing transparent particles with the clock even on short
    // compositions. Surface strips fade out before their envelope closes.
    const last = t.end + Math.max(tail, t.layer === 8 ? lead-2 : lead+1);
    const finish = r === clock ? end : Math.min(last,end+lead-1);
    r.startDelayFrames = delay;
    r.particleLifeFrames = finish - delay;
    if (followsSites(t)) r.emissionCount = batchSize(t);
  });
  polygonIds(layers);
}

export function layerBudget(bank: SpaArchive) {
  const events = new Map<number,number>();
  const add = (frame: number,n: number) => events.set(frame,(events.get(frame) ?? 0)+n);
  const layers = layerOrder(bank);
  layers.slice().reverse().forEach((r,i) => {
    const start = r.startDelayFrames-i;
    add(start,r.emissionCount);
    add(start+r.particleLifeFrames-(r.startDelayFrames ? 0 : 1),-r.emissionCount);
  });
  let peak = 0, used = 0;
  for (const [,n] of [...events].sort(([x],[y]) => x-y)) peak = Math.max(peak,used+=n);
  return { peak, emitters: layers.length };
}

export function validateLayers(bank: SpaArchive) {
  const layers = layerOrder(bank);
  if (!layers.length) return;
  const {peak,emitters} = layerBudget(bank);
  if (emitters > 24 || peak > 200) throw new Error(`Guided layers need ${emitters}/24 emitters and ${peak}/200 particles. Shorten the overlap or reduce counts.`);
  if (layers.filter(r => r.tide!.clock).length !== 1) throw new Error("Choose one layer as the clock and destination.");
  for (const r of layers) {
    const t = r.tide!;
    if (r.emissionCount > 48 || r.emissionCount < 1 || (followsSites(t) && batchSize(t) !== r.emissionCount))
      throw new Error("Each layer supports 1–48 particles. Reduce sites or segments.");
    if (r.emitterLifeFrames !== 1 || r.emissionType || r.drawType || r.hasRotation || r.randomInitAngle || r.childResource || r.behaviors.length)
      throw new Error("Guided layers require a single point-billboard burst.");
    if (!bank.textures[r.textureIndex]) throw new Error("Choose a valid texture for each layer.");
  }
}

export function syncFormation(archive: SpaArchive, source: Tide, field: string) {
  const all = archive.resources.flatMap(r => r.tide ? [r.tide] : []);
  for (const t of all) {
    if (paths.some(k => k === field)) Object.assign(t, { [field]: source[field as keyof Tide] });
    if ((field === "radius" || field === "turns") && t.defender === source.defender) t[field] = source[field];
    if ((field === "keyA" || field === "keyB") && [7,8].includes(t.layer) && [7,8].includes(source.layer))
      t[field] = source[field];
  }
}

/** Shift launch-relative and contact-relative envelopes with the shared cues. */
export function editLayer(bank: SpaArchive, t: Tide, field: keyof Tide, value: number) {
  const delta = value - Number(t[field]);
  if (field === "fire" || field === "stop" || field === "travel") {
    const fire = field === "fire" ? delta : 0;
    const contact = field === "travel" ? delta : fire;
    const stop = field === "stop" ? delta : contact;
    for (const r of bank.resources) {
      const m = r.tide;
      if (!m) continue;
      m.fire += fire;
      m.travel += field === "travel" ? delta : 0;
      m.stop += field === "stop" ? delta : fire;
      if (m.layer <= 2) {
        m.end += fire;
        if (m.layer) m.keyB += fire;
      } else if (m.layer <= 6 || m.layer === 13 || m.layer === 14) {
        m.end += stop;
        if ([5,13,14].includes(m.layer)) m.start += fire;
        if ([3,5,13].includes(m.layer)) m.keyA += fire;
        if ([3,4].includes(m.layer)) m.keyB += fire;
      } else if (m.layer !== 15) {
        m.start += contact; m.end += contact;
        if (m.layer !== 12) m.keyA += contact;
        if ([7,8,11].includes(m.layer)) m.keyB += contact;
      }
    }
  } else {
    Object.assign(t, { [field]: value });
    syncFormation(bank,t,field);
  }
  scheduleLayers(bank);
}

export function addLayer(bank: SpaArchive, library: SpaArchive, layer: number) {
  requireAnimationAccess();
  const t = layerStyle(layer);
  const [,,,,,,brush,count,alpha] = styles[layer];
  const r = createOrbitEmitter(library.resources[0]);
  delete r.orbit;
  const src = library.textures[brush];
  const match = bank.textures.find(tex => tex.rawBytes && !tex.sourceChanged && tex.rawBytes.length === src.rawBytes?.length &&
    tex.rawBytes.every((v,i) => v === src.rawBytes![i]));
  const textures = match ? bank.textures : [...bank.textures,{...structuredClone(src),index:bank.textures.length}];
  const textureIndex = match?.index ?? bank.textures.length;
  if (textureIndex > 255) throw new Error("No free brush slots.");
  const next: SpaArchive = { ...bank, textures, resources:bank.resources.map(e => e.tide ? {...e,tide:{...e.tide}} : e) };
  const others = layerOrder(next);
  const clock = others.find(e => e.tide!.clock)?.tide;
  const peer = others.find(e => e.tide!.defender === t.defender)?.tide;
  if (peer) { t.radius=peer.radius; t.turns=peer.turns; }
  if (clock) {
    const single = { ...next,resources:[r] };
    r.tide=t;
    for (const k of ["fire","stop","travel"] as const) editLayer(single,t,k,clock[k]);
    for (const k of paths) t[k]=clock[k];
  }
  const surface = others.find(e => [7,8].includes(e.tide!.layer))?.tide;
  if (surface && [7,8].includes(layer)) {
    t.keyA = surface.keyA;
    t.keyB = surface.keyB;
  }
  if (!clock || (t.defender && !clock.defender) || (layer === 7 && clock.layer !== 15) || layer === 15) {
    if (clock) clock.clock=false;
    t.clock=true;
  }
  Object.assign(r,{tide:t,index:next.resources.length,textureIndex,baseAlpha:alpha/31,emissionCount:count});
  if (t.defender) r.emitterBasePos=[0,1.85,0];
  next.resources.push(r);
  next.resourceCount=next.resources.length;
  next.textureCount=textures.length;
  scheduleLayers(next);
  validateLayers(next);
  if (getGen5BattleSpaWorkspaceBytes(serializeSpaArchive(next)) > 0x4800) throw new Error("This SPA has no room for another layer.");
  Object.assign(bank,next);
  return r;
}

export function startLayerScript(id: number) {
  return `LoadSPA ${id}\nLetCMDsFinish ALL\nTerminateMoveScript`;
}

/** Only replace a single contiguous group of simple Emit commands. Preserve
 * camera, sounds, waits, native emitters, comments and custom script bodies. */
export function writeLayerScript(text: string, id: number, before: SpaArchive, next: SpaArchive) {
  const commands = [...parseMoveAnimationScript(text).scripts.values()].flat();
  const lines = moveAnimationScriptCommandLines(text);
  const loads = commands.filter(c => c.name === "LoadSPA" && c.params[0] === id);
  const emits = commands.filter(c => c.name === "DoSPAAnimation" && c.params[0] === id && before.resources[c.params[1]]?.tide);
  const locations = emits.map(c => c.index === undefined ? NaN : (lines.get(c.label)?.[c.index] ?? 0) - 1);
  const load = loads[0];
  let start = locations[0] ?? (load?.index !== undefined ? lines.get(load.label)?.[load.index] : undefined);
  if (loads.length !== 1 || start == null || !Number.isInteger(start) ||
      locations.some((line,i) => line !== start+i) || emits.length !== layerOrder(before).length ||
      new Set(emits.map(e => e.params[1])).size !== emits.length)
    throw new Error("Keep one LoadSPA and an uninterrupted group of layer Emits to edit the layer list.");
  const source = text.split(/\r?\n/u);
  if (!emits.length && commands.some(c => c.name === "ChangeBackgroundColor" && c.label === load.label && c.index === load.index! + 1)
      && /^\s*ChangeBackgroundColor\b/iu.test(source[start] ?? "")) ++start;
  for (const [i,e] of emits.entries()) {
    const r = before.resources[e.params[1]];
    const expected = parseMoveAnimationScript(emitOrbit(id,r.index,r.tide!.defender ? "DEFENDER" : "ATTACKER")+"\nTerminateMoveScript");
    if (source[locations[i]].includes("@") || String([...expected.scripts.values()][0][0].params) !== String(e.params))
      throw new Error("A layer Emit has custom parameters or a comment. Restore it before changing the layer list.");
  }
  const indent = source[start-1]?.match(/^\s*/u)?.[0] ?? "";
  const group = layerOrder(next).map(r => indent+emitOrbit(id,r.index,r.tide!.defender ? "DEFENDER" : "ATTACKER"));
  source.splice(start,emits.length,...group);
  return source.join(text.includes("\r\n") ? "\r\n" : "\n");
}

/** Allow structural edits only where all affected script indices are managed. */
export function removeLayer(bank: SpaArchive, index: number) {
  if (!bank.resources[index]?.tide || bank.resources.slice(index+1).some(r => !r.tide))
    throw new Error("Removing this layer would renumber a native emitter.");
  bank.resources.splice(index,1);
  bank.resources.forEach((r,i) => r.index=i);
  bank.resourceCount=bank.resources.length;
  const remaining=layerOrder(bank);
  if (remaining.length && !remaining.some(r => r.tide!.clock))
    (remaining.find(r => r.tide!.defender) ?? remaining[0]).tide!.clock=true;
  scheduleLayers(bank);
}

export function isBlankScript(text: string, id: number) {
  const commands = (s: string) => JSON.stringify([...parseMoveAnimationScript(s).scripts.values()].map(group => group.map(c=>[c.name,c.params])));
  return !text.includes("@") && commands(text) === commands(startLayerScript(id));
}
