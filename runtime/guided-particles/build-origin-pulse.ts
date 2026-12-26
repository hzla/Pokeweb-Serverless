// Run with vite-node. Draw indexed particle brushes directly at DS texture resolution.
import { readFileSync, writeFileSync } from "node:fs";
import { createOrbitEmitter, TIDE_LAYERS } from "../../src/pokeweb/guidedParticles";
import { originPulseTiming } from "../../src/pokeweb/originPulsePreset";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive, serializeSpaArchive, type SpaTexture } from "../../src/pokeweb/nitroSpa";

const dir = "src/assets/codeinjection/";
const bank = parseSpaArchive(new Uint8Array(readFileSync(dir + "orbit.spa")));
const template = bank.resources[0];
const textures: SpaTexture[] = [];
const palette = [0x061450,0x092886,0x1039b5,0x1558ed,0x2486ff,0x35c5ff,0x7bf6ff,0xffffff];
const { sin, cos, abs, hypot, exp, round } = Math;
const falloff = (x: number) => exp(-x*x);
const clamp = (v: number) => Math.max(0,Math.min(1,v));
type Paint = (x:number, y:number, r:number, angle:number) => [number, number];
function brush(width: number, height: number, paint: Paint, format = 6) {
  const rgba = new Uint8ClampedArray(width*height*4);
  for (let v=0;v<height;v++) for (let u=0;u<width;u++) {
    const x=(2*u+1)/width-1, y=(2*v+1)/height-1;
    const [ink,alpha]=paint(x,y,hypot(x,y),Math.atan2(y,x));
    const c=palette[Math.max(0,Math.min(7,round(ink)))];
    rgba.set([c>>16,c>>8&255,c&255,255*clamp(alpha)],(v*width+u)*4);
  }
  const index=textures.length;
  textures.push({...bank.textures[0], index, width, height, format, rgba, rawBytes:undefined, sourceChanged:true});
  return index;
}
const basin = brush(128,128,(x,y,r,a)=>{
  const s=a*6+20*r+0.7*sin(3*a+r*5)+0.25*sin(17*a-11*r);
  const flow=0.5+0.5*sin(s);
  const wake=falloff(5*sin(1.5*s+sin(a*9+4*r)));
  return [0.4+flow*2.5+1.9*wake+1.3*flow**5+0.5*sin(17*r-5*a),clamp((1-r)*6)*clamp(r*4)*(0.77+flow*0.22)];
});
const gate = brush(64,64,(x,y,r,a)=>{
  const u=r+0.026*sin(5*a+9*r)+0.014*cos(13*a-27*r);
  const w=abs(u-0.77);
  const ridge=falloff((r-.69+.047*sin(4*a+24*r))*44);
  const light=falloff(w*27)+ridge*0.83;
  return [4.6+2.7*light+0.55*cos(11*a+17*r),light+falloff(8*w)*.54+0.19*falloff(5*w)];
});
const orb = brush(32,32,(x,y,r,a)=>{
  const curl=falloff(sin(a*2+9*r+0.6*cos(a*4-r*3))*3.2);
  const rim=falloff(16*(r-0.71+0.035*sin(3*a+14*r)));
  const hot=falloff(2.55*r);
  return [4.5+hot*3.3+rim*2.8+curl*2.45+0.5*cos(7*a),clamp((.84-r)*15)+.44*falloff((r-.74)*6.4)];
});
const flare = brush(64,64,(x,y,r,a)=>{
  const core=falloff(r*2.85);
  const ray=falloff(9*sin(2*a)*r)*falloff(1.65*r);
  const glow=falloff(1.86*r);
  return [4+core*6+ray*3,clamp((1-r)*8)*(core*1.3+ray+.67*glow)];
});
const filament = brush(32,16,(x,y)=>{
  const t=abs(y+0.022*sin(9*x+11*y));
  const striation=falloff((t-.49+.063*sin(3*x))*18);
  return [4+3.8*falloff(t*3)+1.8*striation,clamp((1-abs(x))*8)*(1.2*falloff(2*t)+.3*striation)];
});
const star = brush(16,16,(x,y,r)=>[4+5*falloff(3*r),clamp((1-r)*3)*(.58*falloff(2*r)+falloff(abs(x*y)*44))]);
const globe = brush(64,64,(x,y,r,a)=>{
  const flow=y*17-5*x+5*r*r+0.7*sin(10*x+3*a);
  const light=falloff(4*sin(flow))+falloff(11*(r-.93));
  return [4+0.9*cos(flow)+light*2.8+falloff(r*2)*1.6,clamp((.995-r)*30)*(.84+.2*light)];
});
const foam = brush(32,16,(x,y)=>{
  const t=y+.13*sin(5*x+8*y)+.18*x*x;
  const edges=falloff((t-.35)*14);
  return [5.7-1.5*t+1.4*edges+.72*sin(6*t+4*x),clamp((1-abs(x))*5)*(falloff(2*t)*1.27+edges)];
});
const spray = brush(16,16,(x,y,r)=>{
  const t=hypot(x+.3,y*1.4);
  return [6.7-2*r+sin(8*y),clamp((1-r)*5)*(falloff(t*2.5)+falloff((y-.2*x*x)*7))];
});
const ripple = brush(32,32,(x,y,r,a)=>[6.2+cos(a*5),falloff((r-.81)*16)+.46*falloff((r-.62)*22)]);
// Air-filled splash rings. Keep holes in the faces so the target is visible.
const contact = brush(32,32,(x,y,r,a)=>{
  const edge=r+.045*sin(6*a+5*r)+.054*cos(4*a-3*r);
  const lip=falloff((edge-.76)*11);
  const foam=falloff((y+.25*sin(5*x+4*y)+.44*x)*8);
  const holes=.5+.5*sin(8*x+2*sin(4*y)-cos(a*3))*cos(9*y-2*x);
  const inside=clamp((.8-edge)*9)*clamp((holes-.37)*3);
  const crown=clamp((sin(8*a+3*r)-.53)*3)*clamp((1-r)*12)*clamp((r-.69)*9);
  return [5.55+1.05*lip+1.4*foam+.48*sin(a*5),.9*lip+.57*inside+.8*crown+.74*foam*clamp((.89-r)*12)];
});
// A continuous white centre, broken cyan foam and a translucent blue fringe.
// The central stripe spans the overlap between segments. A curved leading
// edge and a few irregular foam fingers break up the end of the last quad.
const jet = brush(64,32,(x,y)=>{
  const dist=abs(y);
  const flow=sin(x*2.9 + y*28 + .8*sin(x*4+y*7));
  const rim=.53+.043*flow+.027*cos(6*x-10*y);
  const core=clamp((.4-dist+.04*flow)*10);
  const froth=falloff((dist-rim)*19);
  const mist=falloff((dist-.52)*4.2);
  const body=clamp((.62-dist+.03*flow)*9);
  const front=clamp((1-x-.68*dist*dist+.05*flow+.04*cos(37*y))*12);
  const back=clamp((1+x-.29*dist*dist)*10);
  const alpha=clamp(body+.42*mist+.42*froth)*clamp((1-dist)*10)*front*back;
  return [3.35+2.5*body+1.75*core+1.75*froth+.5*flow,alpha];
});
// texture, particle count, nominal radius, brush scale, opacity (0..31)
const layers = [
  [basin,2,33,64,29], [gate,2,33,64,29], [flare,2,33,64,31], [orb,7,33,64,31],
  [filament,35,33,64,26], [jet,42,33,64,31], [star,13,33,64,31],
  [globe,1,43,64,30], [foam,36,43,64,31], [spray,27,43,64,31],
  [ripple,7,43,64,25], [flare,2,43,64,31], [contact,7,43,64,31],
];
const resources=layers.map(([textureIndex,emissionCount,radius,size,alpha], index)=>{
  const r=createOrbitEmitter(template);
  delete r.orbit;
  r.tide={kind:"tide",layer:index,radius,size,arc:0,turns:1.25,phase:0};
  if (index>=7) r.emitterBasePos=[0,1.85,0];
  r.index=index;
  r.textureIndex=textureIndex;
  r.baseAlpha=alpha/31;
  r.emissionCount=emissionCount;
  Object.assign(r,originPulseTiming(index));
  return r;
});
const bytes=serializeSpaArchive({...bank,textures,resources});
if (getGen5BattleSpaWorkspaceBytes(bytes)>0x4800 || resources.length!==TIDE_LAYERS.length ||
    resources.reduce((n,r)=>n+r.emissionCount,0)>200) throw Error("Origin Pulse exceeds the native particle budget.");
writeFileSync(dir+"originPulse.spa",bytes);
