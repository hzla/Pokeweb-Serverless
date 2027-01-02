import { megaRouteAnimation, type MegaAnimationStyle } from "./megaEvolutionModel";
import { writeShell } from "./shellLayers";
import animation from "../assets/data/megaAnimationBW2.json";
import { requireAnimationAccess } from "./aiFeatureAccess";
import fracture from "../../runtime/mega-evolution/content/fractures.json";
import { loadMoveAnimationActor } from "./moveAnimationBattleEnvironment";
import type { MoveAnimationPreview } from "./moveAnimationPreviewModel";
import type { SpaResource } from "./nitroSpa";
import type { ProjectState } from "./projectStore";
import { megaParticleTag, type SplParticlePose } from "./splEmitterSimulator";

type Controller = {
  memory: WebAssembly.Memory;
  trig_table(): number;
  resource(): number;
  shell(count:number, age:number, texture:number, frames:number, length:number, scale:number): number;
  guide(tag: number, count: number, age: number, texture: number, frames: number, length: number, scale: number, rgb: number): number;
};

export type MegaParticlePreview = {
  editRevision?: number;
  guide: ReturnType<typeof createMegaGuide>;
  managerOrder: Map<number, number>;
  refresh: number;
  refreshDuration: number;
  form?: ReturnType<typeof loadMoveAnimationActor>;
};

export function createMegaGuide(module: WebAssembly.Module) {
  const controller = new WebAssembly.Instance(module).exports as unknown as Controller;
  const trig = new Int16Array(controller.memory.buffer, controller.trig_table(), 8192);
  for (let i = 0; i < 4096; ++i) {
    const angle = i * Math.PI / 2048;
    trig[2 * i] = Math.round(4096 * Math.sin(angle));
    trig[2 * i + 1] = Math.round(4096 * Math.cos(angle));
  }
  const view = new DataView(controller.memory.buffer);
  return (tag: number, resource: SpaResource, age: number, particles: SplParticlePose[]) => {
    const first = particles[0];
    if (!first) return;
    const anim = resource.texAnim;
    const frames = anim?.textures.slice(0, 4).reduce((word, id, i) => word | (id << (i * 8)), 0) ?? 0;
    const rgb = first.color.reduce((word, channel, i) => word | (Math.round(channel * 31) << (i * 5)), 0);
    let ptr: number;
    if (resource.shell) {
      const header = new Uint8Array(controller.memory.buffer,controller.resource(),88);
      writeShell(header,resource.shell);
      view.setUint16(header.byteOffset+34,rgb,true);
      ptr=controller.shell(particles.length,age,resource.textureIndex,frames,anim?.textureCount ?? 0,Math.round(first.baseScale*4096));
    } else {
      ptr=controller.guide(tag,particles.length,age,resource.textureIndex,frames,anim?.textureCount ?? 0,Math.round(first.baseScale*4096),rgb);
    }
    if (!ptr) return;
    // Copy the transient wasm32 SPL records immediately. Only the controller
    // owns the scratch space, so two preview instances can scrub independently.
    for (const particle of particles) {
      particle.position = [view.getInt32(ptr + 8, true) / 4096, view.getInt32(ptr + 12, true) / 4096, view.getInt32(ptr + 16, true) / 4096];
      particle.rotation = view.getUint16(ptr + 32, true) * Math.PI / 32768;
      particle.textureIndex = view.getUint8(ptr + 44);
      particle.baseAlpha = (view.getUint16(ptr + 46, true) & 31) / 31;
      particle.animAlpha = 1;
      particle.baseScale = view.getInt32(ptr + 48, true) / 4096;
      particle.animScale = view.getInt16(ptr + 52, true) / 4096;
      const color = view.getUint16(ptr + 54, true);
      particle.color = [(color & 31) / 31, ((color >> 5) & 31) / 31, ((color >> 10) & 31) / 31];
      ptr += 56;
    }
  };
}

let sharedGuide: Promise<ReturnType<typeof createMegaGuide>> | undefined;
let shellGuide: typeof sharedGuide;
async function loadGuide(editable=false) {
  const response = await fetch(editable ? new URL("../assets/codeinjection/guidedParticles.wasm", import.meta.url)
    : new URL("../assets/mega/megaParticles.wasm", import.meta.url));
  if (!response.ok) throw new Error(`Mega particle controller unavailable (${response.status}).`);
  return createMegaGuide(await WebAssembly.compile(await response.arrayBuffer()));
}

export async function prepareMegaPreview(project: ProjectState, preview: MoveAnimationPreview, module?: WebAssembly.Module, style?: MegaAnimationStyle): Promise<void> {
  if (preview.mega || project.session.baseRom !== "BW2") return;
  const transformation=preview.moveId===-1;
  const layers=preview.timeline.flatMap(event=>event.spaId!==undefined && event.resourceId!==undefined
    ? [preview.spaArchives.get(event.spaId)?.resources[event.resourceId]] : []);
  const editable=layers.some(r=>r?.shell);
  const original=transformation && layers.some(r=>!r?.shell && megaParticleTag(r)!==undefined);
  if (!editable && !original) return;
  requireAnimationAccess();
  const supplied=module && createMegaGuide(module);
  const old=original && (supplied || await (sharedGuide ??= loadGuide().catch(error=>{sharedGuide=undefined; throw error;})));
  const current=editable && (supplied || await (shellGuide ??= loadGuide(true).catch(error=>{shellGuide=undefined; throw error;})));
  const guide: MegaParticlePreview["guide"] = (tag,r,age,particles)=>{
    const sample = r.shell ? current : old;
    if (sample) sample(tag,r,age,particles);
  };
  const config = transformation ? project.codeInjection?.megaEvolution : undefined;
  // Clock origin is the first wide-camera frame. The BW2 singles effect
  // starts eight display ticks earlier. The form refresh holds SPL for three.
  const revealFrame = style && style !== "mega" ? config?.primalAnimations?.revealFrame : config?.revealFrame;
  const refresh = Math.max(0, (revealFrame ?? animation.revealFrame) - 8);
  const managerOrder = new Map<number, number>();
  for (const event of preview.timeline) {
    if (event.command === "LoadSPA" && event.spaId !== undefined && !managerOrder.has(event.spaId)) {
      managerOrder.set(event.spaId, managerOrder.size);
    }
  }
  const mega: MegaParticlePreview = { guide, editRevision: editable ? 0 : undefined, managerOrder, refresh, refreshDuration: transformation ? fracture.refreshTicks : 0 };
  const env = preview.battleEnvironment;
  const routes = config?.routes.filter(r => r.species === env?.userSpeciesId && r.sourceForm === 0);
  const route = routes?.find(r => megaRouteAnimation(r) === style) ?? routes?.[0];
  if (transformation && env && !route) preview.warnings.push({ message: "No Mega route for this attacker. Showing the base form." });
  if (env && route) {
    try {
      mega.form = loadMoveAnimationActor(project, route.species, env.swappedSides ? "front" : "back", route.targetForm);
    } catch {
      preview.warnings.push({ message: "Mega form sprite unavailable. Showing the base form." });
    }
  }
  preview.mega = mega;
  // Calibrated against BW2 singles. Account for the startup barrier and VM
  // wait dispatches without baking the script's individual cue times into JS.
  // The camera barrier can precede the opening shot. In that case the editor
  // puts the first load on tick zero, but the managers still start on tick 17.
  const firstLoad = preview.timeline.find(event => event.command === "LoadSPA");
  const staged = preview.timeline.some(e=>e.command==="AdjustCamera");
  const startup = !staged && editable ? 0 : firstLoad?.frame === 0 ? 17 : 16;
  const waitDispatch = 2;
  let waits = 0;
  let lastFrame = 0;
  let loading = false;
  for (const event of preview.timeline) {
    if (event === firstLoad) loading = true;
    if (event.frame > 0 || loading) {
      event.frame += startup + waitDispatch * waits;
      if (event.frame > refresh) event.frame += mega.refreshDuration;
      // Visibility updates on dispatch. Palette changes first appear on the next tick.
      if (event.command === "ChangeVisibility" && event.params[1] === 0) event.frame--;
      if (event.command === "ChangeColor" && event.params[2] === 0) event.frame++;
      // The native delay task counts its dispatch tick as the first tick.
      if (event.command === "PlayPokemonCry" && event.params[6] > 0) event.frame--;
    }
    if (event.command === "Wait") ++waits;
    lastFrame = Math.max(lastFrame, event.frame);
  }
  preview.frameCount = Math.max(lastFrame + 1, preview.frameCount + startup + mega.refreshDuration + waitDispatch * waits);
}
