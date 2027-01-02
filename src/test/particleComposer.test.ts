import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readU32, writeU32 } from "../nds/binary";
import { compileMoveAnimation, formatMoveAnimationScriptParameters } from "../pokeweb/moveAnimationModel";
import { buildMoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import type { MoveAnimationBattleEnvironment } from "../pokeweb/moveAnimationBattleEnvironment";
import { getGen5BattleSpaWorkspaceBytes, hasExperimentalSpaTags, parseSpaArchive, serializeSpaArchive } from "../pokeweb/nitroSpa";
import { originPulseScript } from "../pokeweb/originPulsePreset";
import {
  addLayer, blankParticleBank, editLayer, isBlankScript, layerBudget, layerOrder, loadBrushLibrary, removeLayer,
  scheduleLayers, startLayerScript, validateLayers, writeLayerScript,
} from "../pokeweb/particleComposer";
import { LAYER_NAMES, LAYER_TAG, TIDE_TAG, readTide } from "../pokeweb/particleLayers";
import type { ProjectState } from "../pokeweb/projectStore";
import { simulateSplPreview } from "../pokeweb/splEmitterSimulator";

const read = (name: string) => new Uint8Array(readFileSync(new URL("../assets/codeinjection/" + name, import.meta.url)));
const project = { session: { baseRom: "BW2", baseVersion: "W2" }, romInfo: { idCode: "IRDO" } } as ProjectState;
const library = parseSpaArchive(read("guidedBrushes.spa"));
const id = 739;
afterEach(() => vi.unstubAllGlobals());

function compose(types: number[], initial = startLayerScript(id)) {
  const bank = blankParticleBank(library);
  let script = initial;
  for (const type of types) {
    const before = structuredClone(bank);
    addLayer(bank,library,type);
    script = writeLayerScript(script,id,before,bank);
  }
  return {bank,script};
}

describe("Guided layers", () => {
  it("authors all thirteen layers from an empty list and a library of ordinary textures", () => {
    expect(library.resources.some(r=>r.orbit || r.tide)).toBe(false);
    expect(blankParticleBank(library).resources).toEqual([]);
    const cues = originPulseScript(id).split("\n").filter(s=>!s.startsWith("Emit ")).join("\n");
    const {bank,script} = compose(Array.from({length:13},(_,i)=>i),cues);
    expect(serializeSpaArchive(bank)).toEqual(read("originPulse.spa"));
    expect(script).toBe(originPulseScript(id));
    expect(layerBudget(bank)).toEqual({emitters:13,peak:141});
    expect(getGen5BattleSpaWorkspaceBytes(serializeSpaArchive(bank))).toBe(18076);
    expect(compileMoveAnimation(project,352,script)).toEqual(compileMoveAnimation(project,352,originPulseScript(id)));
  });

  it("plays a four-site volley from a different slot with a separate destination and timing",async () => {
    const {bank,script}=compose([5,12,3,15,13]);
    const beam=bank.resources[0].tide!;
    for (const [k,v] of Object.entries({sites:4,segments:3,shape:1,arc:9,fire:96,travel:12,stagger:3}))
      editLayer(bank,beam,k as keyof typeof beam,v);
    validateLayers(bank);
    const saved=parseSpaArchive(serializeSpaArchive(bank));
    expect(saved.resources.map(r=>r.emissionCount)).toEqual([12,4,4,1,20]);
    expect(saved.resources[3].tide?.clock).toBe(true);
    expect(saved.resources[3].particleLifeFrames).toBe(195);
    expect(layerBudget(saved)).toEqual({emitters:5,peak:41});
    layerOrder(saved).reverse().forEach((r,lead) => {
      expect(r.startDelayFrames+r.particleLifeFrames-lead).toBeLessThanOrEqual(195);
    });
    expect(saved.resources[1].tide).toMatchObject({start:107,travel:12,sites:4,shape:1,fire:96,stagger:3});
    vi.stubGlobal("fetch",async()=>new Response(read("guidedParticles.wasm")));
    const preview=await buildMoveAnimationPreview(project,352,script,{loadSpaArchive:async()=>saved});
    preview.battleEnvironment={swappedSides:false} as MoveAnimationBattleEnvironment;
    const visible=(frame:number,slot:number)=>simulateSplPreview(preview,frame).filter(p=>p.resourceIndex===slot && p.alpha>0);
    expect(visible(94,2)).toHaveLength(4);
    expect(visible(96,0)).toHaveLength(0);
    expect(visible(100,0)).toHaveLength(12);
    expect(visible(107,1)).toHaveLength(0);
    expect(visible(108,1)).toHaveLength(2);
    expect(visible(111,1)).toHaveLength(4);
    const sites=visible(94,2);
    expect(Math.max(...sites.map(p=>p.position[1]))-Math.min(...sites.map(p=>p.position[1]))).toBeLessThan(0.02);
  });

  it("preserves native commands, rejects ambiguous script rewrites and renumbers only managed layers",() => {
    const original = formatMoveAnimationScriptParameters(startLayerScript(id),"numeric");
    expect(isBlankScript(original,id)).toBe(true);
    const {bank,script}=compose([3,7,5],original);
    const next=structuredClone(bank);
    removeLayer(next,1);
    expect(next.resources.map(r=>r.index)).toEqual([0,1]);
    expect(next.resources.filter(r=>r.tide!.clock)).toHaveLength(1);
    const rewritten=writeLayerScript(script,id,bank,next);
    expect(rewritten.match(/^Emit /gm)).toHaveLength(2);
    expect(rewritten.endsWith(original.split("\n").slice(1).join("\n"))).toBe(true);
    expect(()=>writeLayerScript(script.replace(/\nEmit/g,"\nWait 4\nEmit"),id,bank,next)).toThrow(/uninterrupted/);
    expect(()=>writeLayerScript(script.replace("1x","2x"),id,bank,next)).toThrow(/custom/);
    expect(()=>writeLayerScript(script+"\nLoadSPA 739",id,bank,next)).toThrow();
  });

  it("round trips independent behaviors, validates links, slots and clock ownership",() => {
    for(let i=0;i<LAYER_NAMES.length;++i){
      const {bank}=compose([i]);
      const bytes=serializeSpaArchive(bank);
      expect(hasExperimentalSpaTags(bytes)).toBe(true);
      expect(hasExperimentalSpaTags(bytes,true)).toBe(false);
      expect(serializeSpaArchive(parseSpaArchive(bytes))).toEqual(bytes);
      expect(readU32(bytes,32+84)&0xfff00000).toBe(LAYER_TAG);
    }
    const {bank}=compose([3,5]);
    bank.resources[1].tide!.clock=true;
    expect(()=>validateLayers(bank)).toThrow(/one layer/);
    bank.resources[1].tide!.clock=false;
    editLayer(bank,bank.resources[0].tide!,"sites",9);
    expect(()=>validateLayers(bank)).toThrow(/48 particles/);
    const over=compose([9,9,9,9,9]).bank;
    for (const r of over.resources) r.emissionCount=48;
    scheduleLayers(over);
    expect(()=>validateLayers(over)).toThrow(/240\/200/);
  });

  it("recognizes legacy tags without overwriting a user's radius or spin",()=>{
    const b=read("originPulse.spa");
    for(let i=0;i<13;i++) writeU32(b,32+i*88+84,TIDE_TAG+i);
    b[32+58]=55;
    b[32+78]=248;
    expect(hasExperimentalSpaTags(b,true)).toBe(true);
    const converted=serializeSpaArchive(parseSpaArchive(b));
    expect(hasExperimentalSpaTags(converted,true)).toBe(false);
    expect(readTide(converted.subarray(32))).toMatchObject({radius:55,turns:-2});
    converted[32+54]=0;
    expect(()=>parseSpaArchive(converted)).toThrow(/timing/);
  });

  it("requires opt-in before loading or composing a brush bank",async()=>{
    vi.stubGlobal("location",{hostname:"example.invalid",search:""});
    const fetch=vi.fn();
    vi.stubGlobal("fetch",fetch);
    await expect(loadBrushLibrary()).rejects.toThrow(/locked/);
    expect(()=>blankParticleBank(library)).toThrow(/locked/);
    expect(()=>addLayer(library,library,5)).toThrow(/locked/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
