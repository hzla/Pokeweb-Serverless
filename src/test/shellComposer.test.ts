import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import profiles from "../assets/codeinjection/guidedParticles.json";
import { sha256Hex } from "../nds/sha256";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMegaGuide, prepareMegaPreview } from "../pokeweb/megaParticlePreview";
import { compileMoveAnimation, formatMoveAnimationScriptParameters } from "../pokeweb/moveAnimationModel";
import { buildMoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import { hasExperimentalSpaTags, parseSpaArchive, serializeSpaArchive } from "../pokeweb/nitroSpa";
import type { ProjectState } from "../pokeweb/projectStore";
import { addShellLayers, decodeShellLibrary, editableMegaBanks, loadShellLibrary, removeShellLayer, rewriteShellScript, setShellField,
  shellEntries, shellScript, type ShellBanks } from "../pokeweb/shellComposer";
import { NATIVE, PHASES, SHELL_STYLES, shellCapacity, shellSlots, shellStyle, validateShell } from "../pokeweb/shellLayers";
import { simulateSplPreview, type SplParticlePose } from "../pokeweb/splEmitterSimulator";

const asset=(name:string)=>new Uint8Array(readFileSync(new URL("../assets/"+name,import.meta.url)));
const archive=asset("mega/megaAnimationBW2.zip");
const library=decodeShellLibrary(archive);
const legacy=new WebAssembly.Module(asset("mega/megaParticles.wasm"));
const wasm=asset("codeinjection/guidedParticles.wasm");
const current=new WebAssembly.Module(wasm);
const project={session:{baseRom:"BW2",baseVersion:"W2"},romInfo:{idCode:"IRDO"}} as ProjectState;
const slots=SHELL_STYLES.map((_,i)=>i);
const full=()=>addShellLayers(new Map(),library,810,slots);
const roundtrip=(banks:ShellBanks)=>new Map([...banks].map(([id,b])=>[id,parseSpaArchive(serializeSpaArchive(b))]));
afterEach(()=>vi.unstubAllGlobals());

describe("Guided shells",()=>{
  it("opens the installed Mega banks as editable layers without reallocating or mutating them",()=>{
    const ids = [744, 750, 747, 763, 759];
    const saved = new Map(library.brushes.map((bank, i) => [ids[i], structuredClone(bank)] as const));
    const opened = editableMegaBanks(saved);
    expect([...opened.keys()]).toEqual(ids);
    const expected = full();
    for (const [i, id] of ids.entries()) {
      expect(serializeSpaArchive(opened.get(id)!)).toEqual(serializeSpaArchive(expected.get(810 + i)!));
      expect(saved.get(id)!.resources.every(r => !r.shell)).toBe(true);
    }
    const pressure = opened.get(750)!.resources[2];
    expect(shellStyle(pressure).name).toBe("Pressure shell");
    setShellField(opened, pressure, "size", 77);
    saved.set(750, parseSpaArchive(serializeSpaArchive(opened.get(750)!)));
    saved.get(744)!.resources[0].baseScale = 1.5;
    const reopened = editableMegaBanks(saved);
    expect(reopened.get(750)!.resources[2].shell?.size).toBe(77);
    expect(reopened.get(744)!.resources[0].baseScale).toBe(1.5);
    expect(shellEntries(reopened)).toHaveLength(5);
    expect(editableMegaBanks(reopened)).toBe(reopened);
  });

  it("leaves incompatible custom emitter layouts and saved compositions alone",()=>{
    const custom = new Map(library.brushes.map((b,i) => [744+i, structuredClone(b)] as const));
    custom.get(746)!.resources.reverse();
    expect(editableMegaBanks(custom)).toBe(custom);
    const composed = roundtrip(full());
    expect(editableMegaBanks(composed)).toBe(composed);
  });

  it("recreates the entire choreography and all native brushes from six independently added groups",()=>{
    let banks:ShellBanks=new Map();
    let text=shellScript(banks,library,false);
    text=rewriteShellScript(text,banks,banks,library,true);
    for(let i=0;i<PHASES.length;i++){
      const next=addShellLayers(banks,library,810,shellSlots(i));
      text=rewriteShellScript(text,banks,next,library);
      banks=next;
    }
    const remap=[765,767,770,771,783];
    const ordered=shellEntries(roundtrip(banks));
    expect(ordered).toHaveLength(5);
    expect(ordered.flatMap(([,b])=>b.resources)).toHaveLength(42);
    const ids=new Map(ordered.map(([id],i)=>[id,remap[i]]));
    const restored=text.replace(/^(LoadSPA|Emit|EmitOrtho) (\d+)/gm,(_,op,id)=>op+" "+ids.get(Number(id)));
    expect(compileMoveAnimation(project,-1,restored)).toEqual(unzipSync(archive)["animation/script.bin"]);
    for(const [i,[,bank]] of ordered.entries()){
      expect(shellCapacity(bank).particles).toBeLessThanOrEqual(200);
      expect(hasExperimentalSpaTags(serializeSpaArchive(bank))).toBe(true);
      expect(serializeSpaArchive(bank)).toEqual(serializeSpaArchive(full().get(810+i)!));
      for (const r of bank.resources) {
        const original=library.brushes[i].resources[r.index];
        expect(r.textureIndex).toBe(original.textureIndex);
        expect(r.startDelayFrames).toBe(original.startDelayFrames);
        expect(r.particleLifeFrames).toBe(original.particleLifeFrames);
      }
    }
  });

  it("matches every visible legacy controller pose at every age, including the 128-dab surface",()=>{
    const reference=createMegaGuide(legacy), editable=createMegaGuide(current);
    let count=0;
    for(const [id,b] of roundtrip(full())) for (const r of b.resources) {
      const {kind,source}=shellStyle(r);
      if (kind===NATIVE) continue;
      count++;
      const original=library.brushes[id-810].resources[source];
      const brush=():SplParticlePose=>({position:[0,0,0],rotation:0,baseScale:r.baseScale,baseAlpha:r.baseAlpha,
        animAlpha:1,animScale:1,textureIndex:r.textureIndex,color:[1,1,1]});
      for(let age=1;age<=r.particleLifeFrames;age++){
        const a=Array.from({length:r.emissionCount},brush),b=Array.from({length:r.emissionCount},brush);
        reference(0x4d47a100+kind,original,age,a);
        editable(kind,r,age,b);
        const visible=(p:SplParticlePose)=>p.baseAlpha?p:null;
        expect(b.map(visible),kind+" at "+age).toEqual(a.map(visible));
      }
    }
    expect(count).toBe(31);
  });

  it("allows arbitrary combinations, script targets and safe insertion around edited sound cues",()=>{
    const start=addShellLayers(new Map(),library,906,[15,25,27]);
    const text=formatMoveAnimationScriptParameters(shellScript(start,library,true),"numeric").replace(/^Wait \d+$/m,"Wait 165");
    const next=addShellLayers(start,library,908,[23,25]);
    next.get(907)!.resources[0].shell!.defender=true;
    const after=rewriteShellScript(text,start,next,library);
    expect(after).toContain("Wait 165");
    expect(after).toContain("DEFENDER");
    const removed=removeShellLayer(next,907,0);
    expect(removed.get(907)!.resources.map(r=>r.index)).toEqual([0,1,2]);
    expect(rewriteShellScript(after,next,removed,library)).not.toContain("DEFENDER");
    expect(()=>rewriteShellScript(after.replace(/\nEmit /g,"\nWait 1\nEmit "),next,removed,library)).toThrow();
  });

  it("shares pressure controls across managers and rejects invalid or over-budget edits atomically",()=>{
    const b=full(),r=b.get(811)!.resources[2];
    setShellField(b,r,"first",15);
    setShellField(b,r,"period",14);
    setShellField(b,r,"growth2",80);
    expect(()=>setShellField(b,r,"second",14)).toThrow(/order/);
    const saved=roundtrip(b);
    expect(saved.get(814)!.resources[5].shell).toMatchObject({first:15,second:79,period:14,growth2:80});
    expect(saved.get(812)!.resources[10].shell?.period).toBe(14);
    expect(()=>addShellLayers(b,library,815,[17])).toThrow(/200/);
    expect(b.get(811)!.resources.length).toBe(8);
    const broken=saved.get(811)!;
    broken.resources[2].texAnim!.textureCount=3;
    expect(()=>validateShell(broken)).toThrow(/four valid/);
  });

  it("plays in an ordinary move without a form change, and includes the refresh pause on a Mega route",async()=>{
    vi.stubGlobal("fetch",async()=>new Response(wasm));
    const banks=roundtrip(full());
    const preview=(move:number)=>buildMoveAnimationPreview(project,move,shellScript(banks,library,true),{
      loadSpaArchive:async(_,id)=>banks.get(id)!,
    });
    const ordinary=await preview(352), mega=await preview(-1);
    await prepareMegaPreview(project,mega,current);
    expect(ordinary.mega?.refreshDuration).toBe(0);
    expect(ordinary.mega?.form).toBeUndefined();
    expect(mega.mega?.refreshDuration).toBe(3);
    for(const p of [ordinary,mega]){
      expect(p.timeline.filter(e=>e.command==="AdjustCamera")).toHaveLength(1);
      const t=p===mega?300:297;
      expect(simulateSplPreview(p,t-1).some(p=>p.screenWash)).toBe(false);
      expect(simulateSplPreview(p,t).find(p=>p.screenWash)?.alpha).toBe(1);
    }
  });

  it("links rupture, wash, trails, crest and native reveal timing even when the burst is added last",()=>{
    const b=full(),shell=b.get(811)!.resources[2];
    setShellField(b,shell,"burst",148);
    expect(b.get(813)!.resources[0].startDelayFrames).toBe(296);
    expect(b.get(814)!.resources[0].startDelayFrames).toBe(350);
    expect(b.get(811)!.resources[6].startDelayFrames).toBe(297);
    expect(b.get(812)!.resources[10].particleLifeFrames).toBe(333);
    expect(shellScript(b,library,true)).toContain("Wait 39");
    const partial=addShellLayers(new Map(),library,903,[14]);
    setShellField(partial,partial.get(903)!.resources[0],"burst",148);
    const finished=addShellLayers(partial,library,904,[31]);
    expect(finished.get(904)!.resources[0].startDelayFrames).toBe(296);
  });

  it("ships distinct verified base and extended controllers under the same project filename",()=>{
    for (const profile of Object.values(profiles)) {
      const base=asset("codeinjection/"+profile.fileName);
      const shell=asset("codeinjection/shell/"+profile.fileName);
      expect(sha256Hex(base)).toBe(profile.sha256);
      expect(sha256Hex(shell)).toBe(profile.shellSha256);
      expect(base.length).toBeLessThan(shell.length);
    }
  });

  it("locks creation, loading and script generation before opt-in",async()=>{
    vi.stubGlobal("location",{hostname:"example.invalid",search:"?okWithAI=0"});
    const fetch=vi.fn();
    vi.stubGlobal("fetch",fetch);
    expect(()=>full()).toThrow(/locked/);
    expect(()=>shellScript(new Map(),library,true)).toThrow(/locked/);
    await expect(loadShellLibrary()).rejects.toThrow(/locked/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
