import { battleBranchTarget, type BattleRuntimeSignature, type battleRuntimeResolver } from "./battleRuntimeBindings";

const actor = "BattleEventVar_GetValue";
const active = "IsFieldEffectActive";
const push = "BattleHandler_PushWork";
const pop = "BattleHandler_PopWork";
const text = "BattleHandler_StrSetup";
const timed = "SetConditionTurns";
const related = "MakeConditionDependPoke";

type FieldHandler = {
  name: string;
  pattern: string;
  calls: ReadonlyArray<readonly [number, string]>;
  durationCall?: number;
};

// These six native move callbacks share their instruction layout across US BW and BW2.
const room = (name: string, id: string, message: string): FieldHandler => ({
  name,
  pattern: `78b581b003200c1c151c........854226d1${id}20${id}26........002816d1201c1b212a1c........051c6e600520........a860281c10300121${message}22........201c291c........01b078bd201c1c212a1c........011c201c4e60........01b078bd`,
  calls: [[10, actor], [22, active], [36, push], [46, timed], [60, text], [68, pop], [82, push], [92, pop]],
  durationCall: 46,
});

const sport = (name: string, id: string, message: string): FieldHandler => ({
  name,
  pattern: `78b581b003200d1c161c........864215d1281c1b21321c........041c${id}206060301c........a060201c10300121${message}22........281c211c........01b078bd`,
  calls: [[10, actor], [24, push], [36, related], [50, text], [58, pop]],
});

const handlers: Readonly<Record<number, FieldHandler>> = {
  1: {
    name: "MoveStartTrickRoom",
    pattern: "f8b503200d1c161c........86422ad101200127........00281ad1281c1b21321c........041c67600520........a060201c0c4a10300221........201c1030311c........281c211c........f8bd281c1c21321c........011c281c4f60........f8bd59030000",
    calls: [[8, actor], [20, active], [34, push], [44, timed], [58, text], [68, "BattleHandler_AddArg"], [76, pop], [88, push], [98, pop]],
    durationCall: 44,
  },
  2: {
    name: "MoveStartGravity",
    pattern: "f8b503200d1c161c........864221d102200227........00281bd1281c1b21321c........041c67600520........a060618aff20814301200843608275202082281c211c........281c3521321c........f8bd",
    calls: [[8, actor], [20, active], [34, push], [44, timed], [70, pop], [80, "BattleHandler_PushRun"]],
    durationCall: 44,
  },
  4: sport("MoveStartWaterSport", "04", "72"),
  5: sport("MoveStartMudSport", "05", "73"),
  6: room("MoveStartWonderRoom", "06", "b2"),
  7: room("MoveStartMagicRoom", "07", "b4"),
};

export function moveNativeFieldSignatures(module: string): Record<string, BattleRuntimeSignature> {
  return Object.fromEntries(Object.values(handlers).map(({name, pattern, calls}) => [name, {
    hex: pattern.replaceAll(".", "0"), mask: pattern.match(/../gu)!.map(byte => byte === ".." ? "00" : "ff").join(""),
    module, calls: calls.map(([offset, target]) => ({offset, target})),
  }]));
}

export function resolveMoveNativeFieldSetter(resolver: ReturnType<typeof battleRuntimeResolver>, field: number,
    check: (name: string, address: number, size: number, durationCall?: number) => void): number {
  const profile = handlers[field];
  if (!profile) throw Error("Choose a supported native field condition.");
  const {address, code} = resolver.resolve(profile.name);
  for (const [offset, name] of profile.calls) {
    const target = battleBranchTarget(code, offset, address), dependency = resolver.resolve(name);
    if (target !== dependency.address || !resolver.matches(name, target)) throw Error(`Unrecognized native field setter dependency: ${name}.`);
    check(name, target, dependency.code.length);
  }
  check(profile.name, address, code.length, profile.durationCall === undefined ? undefined : address + profile.durationCall);
  return address | 1;
}
