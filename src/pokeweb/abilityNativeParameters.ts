import { readU16, writeU16, writeU32 } from "../nds/binary";
import hpHelper from "../assets/data/abilityHpPercentHelper.json";
import type { RpmModule } from "./rpm";
export type AbilityParameterSite = {
  handler: string; offset: number; mode: "argument" | "store" | "immediate" | "smallImmediate" | "shiftMultiplier" | "hpPercent" | "hpAtLeast" | "resultMap" | "forecastForm";
  argument?: number; field?: number; width?: 1 | 4; scale?: number; minimum?: number; shiftBase?: number; original?: number; expected?: number;
};
export type NativeAbilityParameter = {
  key: string; label: string; kind: "ability" | "type" | "status" | "majorStatus" | "stat" | "weather" | "category" | "number" | "conditionSet" | "typeSet" | "damageSet";
  original: number; min: number; max: number; step: number; choices?: number[]; nonzero?: boolean;
  sites: AbilityParameterSite[];
  labels?: Record<number,string>; when?: {key:string;value:number|number[]}; hidden?: boolean;
};

const FORECAST_LOOKUP_START = 0x24;
const FORECAST_LOOKUP_END = 0x4c;
const FORECAST_FORM_TABLE = 0x34;
const FORECAST_NATIVE_LOOKUP = [
  0x2c03, 0xd810, 0x1921, 0x4479, 0x88c9, 0x0409, 0x1409, 0x448f,
  0x0006, 0x0008, 0x000c, 0x0010, 0xe005, 0x2501, 0xe004, 0x2502,
  0xe002, 0x2503, 0xe000, 0x2500,
];
export const forecastFormParameters: NativeAbilityParameter[] = [
  { key: "sunForm", label: "Sun form", weather: 1, original: 1 },
  { key: "rainForm", label: "Rain form", weather: 2, original: 2 },
  { key: "hailForm", label: "Hail / Snow form", weather: 3, original: 3 },
  { key: "sandstormForm", label: "Sandstorm form", weather: 4, original: 0 },
].map(({ weather, ...field }) => ({
  ...field, kind: "number", min: 0, max: 31, step: 1,
  sites: [{ handler: "CommonForecastFormChange", offset: FORECAST_FORM_TABLE + weather, mode: "forecastForm" }],
}));

export function applyForecastFormLookup(code: Uint8Array, edits: Array<{ site: AbilityParameterSite; value: number }>): void {
  if (code.length < FORECAST_LOOKUP_END || FORECAST_NATIVE_LOOKUP.some((word, i) => readU16(code, FORECAST_LOOKUP_START + i * 2) !== word))
    throw new Error("Unrecognized native Forecast form lookup.");
  // Weather is in r4. Use form zero for clear or unrecognized weather.
  // Keep r0 (current form) intact for the native change check and popup.
  const lookup = [
    0x2c04, // cmp r4, #4
    0xd900, // bls lookup
    0x2400, // movs r4, #0
    0xa102, // lookup: adr r1, form table at 0x34
    0x5d0d, // ldrb r5, [r1, r4]
    0xe00d, // b 0x4c (native form comparison)
  ];
  code.fill(0, FORECAST_LOOKUP_START, FORECAST_LOOKUP_END);
  lookup.forEach((word, i) => writeU16(code, FORECAST_LOOKUP_START + i * 2, word));
  for (const parameter of forecastFormParameters) code[parameter.sites[0].offset] = parameter.original;
  for (const { site, value } of edits) code[site.offset] = value;
}

/** Tail-call adapter: preserve the caller's stack and r4 while changing typed arguments/fields. */
export function abilityArgumentAdapter(rpm: RpmModule, edits: Array<{ site: AbilityParameterSite; value: number }>, target: number): Uint8Array {
  const instructions: number[] = [0xb410], literals: Array<{ at: number; register: number; value: number; target?: boolean }> = [];
  const literal = (register: number, value: number, target = false) => { literals.push({ at: instructions.length * 2, register, value, target }); instructions.push(0); };
  for (const { site, value } of edits) if (site.mode === "store") {
    literal(4, value);
    const offset = site.field!;
    if (site.argument !== 1 || offset < 0 || (site.width === 4 ? offset % 4 || offset > 124 : offset > 31)) throw new Error("Unsupported native field adapter.");
    instructions.push((site.width === 4 ? 0x6000 | (offset / 4 << 6) : 0x7000 | offset << 6) | 1 << 3 | 4);
  }
  for (const { site, value } of edits) if (site.mode === "argument") literal(site.argument!, Math.round(value * (site.scale ?? 1)));
  literal(4, 0, true); instructions.push(0x46a4, 0xbc10, 0x4760); // mov ip,r4; pop {r4}; bx ip
  const pool = (instructions.length * 2 + 3) & ~3, bytes = new Uint8Array(pool + literals.length * 4);
  instructions.forEach((ins, i) => writeU16(bytes, i * 2, ins));
  literals.forEach((entry, i) => {
    const at = pool + i * 4, delta = at - ((entry.at + 4) & ~3);
    if (delta < 0 || delta > 1020 || !Number.isInteger(entry.register) || entry.register < 0 || entry.register > 7) throw new Error("Invalid native argument adapter.");
    writeU16(bytes, entry.at, 0x4800 | entry.register << 8 | delta / 4);
    writeU32(bytes, at, entry.value >>> 0);
    if (entry.target) {
      // Caller appends this helper next, aligned exactly like all owned symbols.
      const start = (rpm.code.length + 3) & ~3;
      rpm.relocations.push({ target: { module: "base", address: start + at, type: "OFFSET" }, sourceSymbolIndex: target });
    }
  });
  return bytes;
}
export function abilityHpPercentAdapter(value: number, minimum: number): Uint8Array {
  const bytes = Uint8Array.from(hpHelper.code);
  writeU32(bytes, hpHelper.percentOffset, Math.round(value * 100));
  writeU32(bytes, hpHelper.minimumOffset, minimum);
  return bytes;
}
export function abilityHpAtLeastAdapter(value:number):Uint8Array {
  const bytes=Uint8Array.from(hpHelper.atLeastCode);writeU32(bytes,hpHelper.atLeastPercentOffset,Math.round(value*100));return bytes;
}
export function abilityResultMapAdapter(rpm: RpmModule, edits: Array<{site:AbilityParameterSite;value:number}>, target:number):Uint8Array {
  const instructions=[0xb510,0,0x47a0], exits:number[]=[];
  for(const {site,value} of edits){instructions.push(0x2800|value,0xd101,0x2000|site.original!);exits.push(instructions.length*2);instructions.push(0);}
  instructions.push(0x20ff);const end=instructions.length*2;instructions.push(0xbd10);
  const pool=(instructions.length*2+3)&~3, bytes=new Uint8Array(pool+4);
  instructions.forEach((ins,i)=>writeU16(bytes,i*2,ins));
  writeU16(bytes,2,0x4c00|(pool-4)/4);
  for(const at of exits)writeU16(bytes,at,0xe000|((end-at-4)>>1)&0x7ff);
  rpm.relocations.push({target:{module:"base",address:((rpm.code.length+3)&~3)+pool,type:"OFFSET"},sourceSymbolIndex:target});
  return bytes;
}
export function applyAbilityImmediate(code: Uint8Array, site: AbilityParameterSite, value: number): void {
  const instruction = readU16(code, site.offset);
  if(site.expected!==undefined&&instruction!==site.expected)throw new Error("Changed native ability operand.");
  if(site.mode === "smallImmediate") {
    if((instruction & 0xfe00)!==0x1c00 || value<0 || value>7 || !Number.isInteger(value))throw new Error("Unrecognized small native operand.");
    writeU16(code,site.offset,(instruction&~0x1c0)|value<<6);return;
  }
  if(site.mode === "shiftMultiplier") {
    const shift=Math.log2(value)+(site.shiftBase??0);if((instruction&0xf800)!==0 || !Number.isInteger(shift)||shift<0||shift>31)throw new Error("Invalid native shift multiplier.");
    writeU16(code,site.offset,(instruction&~0x7c0)|shift<<6);return;
  }
  if (![0x2000, 0x2800, 0x3000, 0x3800].includes(instruction & 0xf800) || value < 0 || value > 255 || !Number.isInteger(value)) throw new Error("Unrecognized native operand edit.");
  code[site.offset] = value;
}
