import {EFFECT_HEAP_PATHS} from "./pmcEffectsHeap";
import {NintendoDSRom} from "../nds/rom";
import {getPmcHeapExpansionStatus,listCodeInjectionDlls} from "./pmcModel";
import {FIVE_BOX_PMC_ESTIMATE_KIB,fiveBoxPmcEnabled} from "./pmcFiveBoxRuntime";
import type {ProjectState} from "./projectStore";
import {estimateRpmMemory,type RpmMemoryEstimate} from "./rpmMemory";

// Initial allocator block and HeapArea object, including the legacy 4 KiB work heap.
export const PMC_BASE_ALLOCATION_BYTES=4176;
export type PmcPhaseMemory={residentBytes:number;loadingPeakBytes:number;modules:string[]};
export type PmcMemoryEstimate={capBytes:number;battle:PmcPhaseMemory;overworld:PmcPhaseMemory;modules:Array<RpmMemoryEstimate&{path:string;scope:"resident"|"battle"|"overworld"|"menu"|"uncertain";order:number;gameHeapBytes?:number}>;unknown:string[];issues:Record<string,string>;conservative:string[]};
const roms=new WeakMap<ProjectState,{bytes:Uint8Array;rom:NintendoDSRom}>();
const estimates=new WeakMap<Uint8Array,RpmMemoryEstimate>();
function sourceRom(project:ProjectState):NintendoDSRom|undefined {
  const bytes=project.originalRomBytes;if(!bytes)return;
  let cached=roms.get(project);if(cached?.bytes!==bytes){cached={bytes,rom:new NintendoDSRom(bytes,{fileData:"view"})};roms.set(project,cached);}return cached.rom;
}
export function getPmcMemoryEstimate(project:ProjectState):PmcMemoryEstimate {
  const rom=sourceRom(project),modules:PmcMemoryEstimate["modules"]=[],unknown:string[]=[],conservative:string[]=[],issues:Record<string,string>={};
  const baseAllocation = PMC_BASE_ALLOCATION_BYTES + ((project.codeInjection?.pmc?.workHeapKiB ?? 4) - 4) * 1024;
  const battle=new Set(project.session.baseRom==="BW"?[93,95]:[167,168,169]);
  const field=new Set(project.session.baseRom==="BW"?[21]:[36,79,265,284,298,307]);
  const menus=new Set(project.session.baseRom==="BW"?[]:[165,166,207,258]);
  for(const entry of listCodeInjectionDlls(project)){
    try{
      const id=rom?.filenames.idOf(entry.path);
      const bytes=project.fileSystem?.additions?.[entry.path]??(id===undefined?undefined:project.fileSystem?.replacements?.[id]??rom!.files[id]);
      if(!bytes)throw Error("Missing DLL");
      if(bytes.length===4&&["PWAR","PWMR"].includes(new TextDecoder().decode(bytes)))continue;
      let estimate=estimates.get(bytes);if(!estimate){estimate=estimateRpmMemory(bytes);estimates.set(bytes,estimate);}
      const overlays=estimate.overlays;
      // BW2's field/menu engine remains mounted throughout a battle. A hook
      // into overlay 12 pins its DLL even when its own UI is not visible.
      const resident=!overlays.length||overlays.some(id=>["ARM9","ARM7","0",...(project.session.baseRom==="BW2"?["12"]:[])].includes(id));
      const scope=resident?"resident":overlays.every(id=>battle.has(Number(id)))?"battle":overlays.every(id=>field.has(Number(id)))?"overworld":overlays.every(id=>menus.has(Number(id)))?"menu":"uncertain";
      if(scope==="uncertain"||entry.target==="lib")conservative.push(entry.path);
      const gameHeapBytes = project.codeInjection?.pmc?.effectsGameHeap && EFFECT_HEAP_PATHS.has(entry.path)
        ? estimate.loadBytes + 7 : undefined;
      modules.push({...estimate,gameHeapBytes,path:entry.path,order:id??(rom?.files.length??0)+Object.keys(project.fileSystem?.additions??{}).sort().indexOf(entry.path),scope:entry.target==="lib"?"uncertain":scope});
    }catch(error){unknown.push(entry.path);issues[entry.path]=error instanceof Error?error.message:String(error);}
  }
  // Preserve the loader's priority and NitroFS order, including staged additions.
  modules.sort((a,b)=>a.priority-b.priority||a.order-b.order);
  // Native images keep their expanded backing storage through unload.
  const pmcModules = modules.filter(m => !m.gameHeapBytes);
  const phase=(name:"battle"|"overworld"):PmcPhaseMemory=>{
    const selected=pmcModules.filter(m=>m.scope==="resident"||m.scope==="uncertain"||m.scope===name);
    const residentBytes=baseAllocation+selected.reduce((n,m)=>n+m.residentAllocationBytes,0);
    // Common modules are already resident before either phase starts. Unknown
    // lifetimes are conservatively treated as common rather than omitted.
    const common=selected.filter(m=>m.scope==="resident"||m.scope==="uncertain");
    let loaded=baseAllocation+common.reduce((n,m)=>n+m.residentAllocationBytes,0);
    let loadingPeakBytes=loaded+Math.max(0,...common.map(m=>m.loadAllocationBytes-m.residentAllocationBytes));
    for(const module of selected.filter(m=>m.scope===name)){loadingPeakBytes=Math.max(loadingPeakBytes,loaded+module.loadAllocationBytes);loaded+=module.residentAllocationBytes;}
    // Party, Bag, Summary and the viewer load on demand. Keep their possible
    // load in the peak, rather than counting every screen as always resident.
    for(const overlay of menus){
      let menuLoaded=loaded;
      for(const module of pmcModules.filter(m=>m.scope==="menu"&&m.overlays.includes(String(overlay)))){
        loadingPeakBytes=Math.max(loadingPeakBytes,menuLoaded+module.loadAllocationBytes);
        menuLoaded+=module.residentAllocationBytes;
      }
    }
    // Startup scans every patch DLL, including patches inactive in this phase.
    // Resident modules can remain expanded until the scan has finished.
    const residentLoads=pmcModules.filter(m=>m.scope==="resident").reduce((n,m)=>n+m.loadAllocationBytes,0);
    const startupPeak=baseAllocation+residentLoads+Math.max(0,...pmcModules.filter(m=>m.scope!=="resident").map(m=>m.loadAllocationBytes));
    return {residentBytes,loadingPeakBytes:Math.max(loadingPeakBytes,startupPeak),modules:selected.map(m=>m.path)};
  };
  const capKiB=fiveBoxPmcEnabled(project)?FIVE_BOX_PMC_ESTIMATE_KIB:getPmcHeapExpansionStatus(project).capKiB;
  return {capBytes:capKiB*1024,battle:phase("battle"),overworld:phase("overworld"),modules,unknown,issues,conservative};
}
