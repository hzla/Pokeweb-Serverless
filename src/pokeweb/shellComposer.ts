import { unzipSync } from "fflate";
import { requireAnimationAccess } from "./aiFeatureAccess";
import { megaParticleTag } from "./guidedParticles";
import { decompileMoveAnimationBytes, parseMoveAnimationScript } from "./moveAnimationModel";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive, serializeSpaArchive, type SpaArchive, type SpaResource } from "./nitroSpa";
import { BANKS, NATIVE, SHELL_STYLES, isPressure, shellDefaults, shellStyle, validateShell, type ShellField } from "./shellLayers";

export interface ShellLibrary { brushes: SpaArchive[]; choreography: string }
export type ShellBanks = Map<number,SpaArchive>;
export const shellBank = (bank: SpaArchive) => shellStyle(bank.resources[0]).bank;
export function shellEntries(banks: ShellBanks) {
  return [...banks].filter(([,bank])=>bank.resources.length && bank.resources.every(r=>r.shell))
    .sort(([,a],[,b])=>shellBank(a)-shellBank(b));
}

// Old Mega archives identify the motion, but have no picker slots. Match the
// complete emitter layout, including the untagged SPL emitters. SPA numbers
// vary by project. Keep the installed textures, curves and script references.
export function editableMegaBanks(banks: ShellBanks): ShellBanks {
  if (banks.size !== BANKS.length || ![...banks.values()].some(b => b.resources.some(r => !r.shell && megaParticleTag(r) !== undefined))) return banks;
  requireAnimationAccess();
  const next = new Map<number, SpaArchive>();
  const seen = new Set<number>();
  for (const [id, bank] of banks) {
    if (bank.resources.length && bank.resources.every(r => r.shell)) {
      seen.add(shellBank(bank));
      next.set(id, bank);
      continue;
    }
    const slots = BANKS.map((_, i) => SHELL_STYLES.filter(s => s.bank === i)).find(group =>
      group.length === bank.resources.length && group.every(({kind, source}) => {
        const r = bank.resources[source];
        const tag = megaParticleTag(r);
        return !r.shell && !r.orbit && !r.tide && (tag === undefined ? NATIVE : tag & 255) === kind;
      }));
    if (!slots) return banks;
    seen.add(slots[0].bank);
    const resources = bank.resources.map((r, i) => ({
      ...r, shell: shellDefaults(SHELL_STYLES.indexOf(slots[i])),
      selfMaintaining: slots[i].kind !== NATIVE || r.selfMaintaining,
    }));
    const converted = {...bank, resources};
    try { validateShell(converted); } catch { return banks; }
    next.set(id, converted);
  }
  return seen.size === BANKS.length ? next : banks;
}

// Use the shipped brush and native-curve library. No SPA IDs, emitters or
// script events are inherited by a new composition until layers are added.
export function decodeShellLibrary(bytes: Uint8Array): ShellLibrary {
  requireAnimationAccess();
  const files=unzipSync(bytes);
  const choreography=decompileMoveAnimationBytes(files["animation/script.bin"]);
  const brushes=[...choreography.matchAll(/^LoadSPA (\d+)/gm)]
    .map(m=>parseSpaArchive(files["animation/spa_"+m[1]+".bin"]));
  for (const {source,bank,kind} of SHELL_STYLES) {
    const h=brushes[bank]?.resources[source]?.rawHeader;
    if (!h || (h[85]===0xa1 ? h[84] : NATIVE)!==kind) throw new Error("Unexpected shell library revision.");
  }
  return {brushes,choreography};
}

export async function loadShellLibrary() {
  requireAnimationAccess();
  const response=await fetch(new URL("../assets/mega/megaAnimationBW2.zip",import.meta.url));
  if (!response.ok) throw new Error("Could not load the shell brushes.");
  return decodeShellLibrary(new Uint8Array(await response.arrayBuffer()));
}

export function checkShellBank(bank: SpaArchive) {
  validateShell(bank);
  if (getGen5BattleSpaWorkspaceBytes(serializeSpaArchive(bank))>0x4800)
    throw new Error("The particle bank exceeds the BW2 manager workspace.");
}

export const pressureFields: ShellField[]=["first","second","push","burst","period","pulse","kick","growth1","growth2","growth3"];
function linkedLayers(banks: ShellBanks) {
  return shellEntries(banks).flatMap(([,b])=>b.resources).filter(r=>isPressure(shellStyle(r).kind));
}

// The source library starts the fracture group at delay 149. All release
// emitters (including the orthographic wash) use offsets from its final tick.
const SOURCE_BREAK=149+shellDefaults(0).burst;
export function shellBreak(banks:ShellBanks) {
  const pressure=linkedLayers(banks);
  const main=pressure.find(r=>shellStyle(r).kind!==26);
  if (main) return main.startDelayFrames+main.shell!.burst;
  const ground=pressure[0];
  if (ground) return ground.startDelayFrames+ground.shell!.lead+ground.shell!.burst;
  return SOURCE_BREAK;
}

function shiftRelease(r:SpaResource,delta:number) {
  const {phase,kind}=shellStyle(r);
  if (phase>=4) r.startDelayFrames+=delta;
  if (kind===26) r.particleLifeFrames=Math.max(1,r.particleLifeFrames+delta);
  if (r.startDelayFrames<0 || r.startDelayFrames>65535) throw new Error("Release falls outside the animation.");
}

// Insert in draw order irrespective of the order in which the user chose the
// brushes. Bank IDs are allocated on demand, including for a one-layer move.
export function addShellLayers(banks: ShellBanks, lib: ShellLibrary, firstId: number, slots: number[]) {
  requireAnimationAccess();
  const next=new Map(banks);
  const links=linkedLayers(banks);
  const release=shellBreak(banks);
  for (const slot of slots) {
    const layer=shellDefaults(slot);
    const {bank,kind,source}=SHELL_STYLES[slot];
    const template=lib.brushes[bank];
    const entry=shellEntries(next).find(([,b])=>shellBank(b)===bank);
    const id=entry?.[0] ?? Math.max(firstId,...[...next.keys()].map(i=>i+1));
    if (!Number.isInteger(id) || id<0 || id>65535) throw new Error("No free shell bank.");
    const archive: SpaArchive=entry ? {...entry[1],resources:entry[1].resources.map(r=>({...r}))}
      : {...structuredClone(template),resources:[],resourceCount:0};
    const r=structuredClone(template.resources[source]);
    r.shell=layer;
    if (isPressure(kind) && links.length) {
      for (const k of pressureFields) layer[k]=links[0].shell![k];
      if (kind===26) layer.lead=release-layer.burst-r.startDelayFrames;
      else {
        r.startDelayFrames=release-layer.burst;
        r.particleLifeFrames=layer.burst;
      }
    }
    shiftRelease(r,release-SOURCE_BREAK);
    if (kind!==NATIVE) r.selfMaintaining=true;
    archive.resources.push(r);
    archive.resources.sort((a,b)=>a.shell!.slot-b.shell!.slot);
    archive.resources.forEach((e,i)=>e.index=i);
    archive.resourceCount=archive.resources.length;
    next.set(id,archive);
  }
  for (const [,archive] of shellEntries(next)) checkShellBank(archive);
  return next;
}

export function removeShellLayer(banks: ShellBanks, id: number,index: number) {
  const next=new Map(banks);
  const bank=banks.get(id)!;
  if (!bank.resources[index]?.shell || !bank.resources.every(r=>r.shell)) throw new Error("Choose a managed shell layer.");
  const resources=bank.resources.filter(r=>r.index!==index).map((r,i)=>({...r,index:i}));
  if (resources.length) next.set(id,{...bank,resources,resourceCount:resources.length});
  else next.delete(id);
  return next;
}

export function shellScript(banks: ShellBanks,library: ShellLibrary,cues: boolean) {
  requireAnimationAccess();
  const entries=shellEntries(banks);
  const loads=entries.map(([id])=>"LoadSPA "+id);
  const emits=entries.flatMap(([id,bank])=>{
    const layers=bank.resources.slice().sort((a,b)=>Number(shellStyle(b).kind===13)-Number(shellStyle(a).kind===13));
    return layers.map(r=>{
      const ortho=shellStyle(r).kind===33;
      const side=r.shell!.defender?"DEFENDER":"ATTACKER";
      return `${ortho?"EmitOrtho":"Emit"} ${id}, ${r.index}, ${side}, NONE, ${ortho?"0, 2px":"2px, 0"}, 0, 1x, 1x, 1x, 1x`;
    });
  });
  if (!cues) return [...loads,"AudioContainer CONTINUE",...emits,"AudioContainer SUSPEND","LetCMDsFinish ALL","TerminateMoveScript"].join("\n");
  // Keep the stock visibility, wash and palette release in step with the
  // particle burst. Preserve at least a tick between every dispatch.
  let delta=shellBreak(banks)-SOURCE_BREAK;
  let script=library.choreography;
  for (const wait of [22,32,47,71]) {
    const offset=Math.max(1-wait,delta);
    script=script.replace(new RegExp("^Wait "+wait+"$","m"),"Wait "+(wait+offset));
    delta-=offset;
    if (!delta) break;
  }
  if (delta) throw new Error("Leave enough time for the Mega reveal cues or remove them.");
  return script.replace(/^(?:LoadSPA [^\n]+\n)+/m,()=>loads.length ? loads.join("\n")+"\n" : "")
    .replace(/^(?:Emit(?:Ortho)? [^\n]+\n)+/m,()=>emits.length ? emits.join("\n")+"\n" : "");
}

function signature(text: string) {
  return JSON.stringify([...parseMoveAnimationScript(text).scripts.values()].map(group=>group.map(c=>[c.name,c.params])));
}

// Preserve custom sound, camera, waits and reveal edits. Never renumber Emit
// indices across interleaved script commands or discard a manual placement.
export function rewriteShellScript(text:string,before:ShellBanks,after:ShellBanks,lib:ShellLibrary,cues?:boolean) {
  const original=[false,true].find(mode=>{
    if (text.includes("@")) return false;
    try { return signature(text)===signature(shellScript(before,lib,mode)); }
    catch { return false; }
  });
  if (original!==undefined) return shellScript(after,lib,cues??original);
  if (cues!==undefined || !before.size) throw new Error("Choose the reveal cues before customizing the script.");
  let result=text;
  for (const re of [/^\s*LoadSPA\s/i,/^\s*(?:Emit(?:Ortho)?|DoSPAAnimation2?)\s/i]) {
    const block=(banks:ShellBanks)=>shellScript(banks,lib,false).split("\n").filter(l=>re.test(l));
    const lines=result.split(/\r?\n/);
    const loc=lines.flatMap((l,i)=>re.test(l)?[i]:[]);
    const old=block(before);
    if (!loc.length || loc.length!==old.length || loc.some((l,i)=>l!==loc[0]+i || lines[l].includes("@") ||
        signature(lines[l]+"\nTerminateMoveScript")!==signature(old[i]+"\nTerminateMoveScript")))
      throw new Error("Keep each LoadSPA and Emit group together with its original arguments to edit the layer list.");
    lines.splice(loc[0],loc.length,...block(after));
    result=lines.join("\n");
  }
  return result;
}

export function setShellField(banks:ShellBanks, resource:SpaResource, key:ShellField|"startDelayFrames"|"particleLifeFrames"|"emissionCount", value:number,
    beforePublish?: (next:ShellBanks)=>void) {
  const linked=linkedLayers(banks);
  const group=linked.includes(resource);
  const targets=group && pressureFields.includes(key as ShellField) ? linked : [resource];
  const changes=new Map<SpaResource,SpaResource>();
  const copy=(r:SpaResource)=>{
    if (!changes.has(r)) changes.set(r,{...r,shell:{...r.shell!}});
    return changes.get(r)!;
  };
  if (!Number.isInteger(value) || value<0 || value>4095) throw new Error("Enter whole ticks or particle counts.");
  for (const target of targets) {
    const r=copy(target);
    if (key==="startDelayFrames" || key==="particleLifeFrames" || key==="emissionCount") r[key]=value;
    else r.shell![key]=value;
  }
  if (group && (key==="burst" || key==="startDelayFrames")) {
    const main=linked.find(r=>shellStyle(r).kind!==26);
    const start=key==="startDelayFrames" && shellStyle(resource).kind!==26 ? value : main ? copy(main).startDelayFrames : resource.shell!.lead+resource.startDelayFrames;
    for (const r of linked) {
      if (shellStyle(r).kind===26) copy(r).shell!.lead=start-copy(r).startDelayFrames;
      else {
        if (key==="startDelayFrames" && shellStyle(resource).kind!==26) copy(r).startDelayFrames=value;
        copy(r).particleLifeFrames=copy(r).shell!.burst;
      }
    }
  }
  const next=()=>new Map([...banks].map(([id,b])=>[id,{...b,resources:b.resources.map(r=>changes.get(r)??r)}]));
  if (group && (key==="burst" || key==="startDelayFrames")) {
    const delta=shellBreak(next())-shellBreak(banks);
    if (delta) for (const [,b] of shellEntries(banks)) for (const r of b.resources) {
      if (shellStyle(r).phase>=4 || shellStyle(r).kind===26) shiftRelease(copy(r),delta);
    }
  }
  const affected=shellEntries(banks).filter(([,b])=>b.resources.some(r=>changes.has(r)));
  const draft=next();
  for (const [id] of affected) validateShell(draft.get(id)!);
  beforePublish?.(draft);
  for (const [r,next] of changes) Object.assign(r,next);
  return affected.map(([id])=>id);
}
