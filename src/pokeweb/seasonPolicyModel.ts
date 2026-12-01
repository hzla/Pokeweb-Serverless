import { readU32, writeU16, writeU32 } from "../nds/binary";
import { recordGenericChange } from "./actionChangelog";
import { listCodeInjectionDlls } from "./pmcModel";
import type { ProjectState } from "./projectStore";

export const LOCKED_SEASONS = ["Spring", "Summer", "Autumn", "Winter"] as const;
type LockedSeason = (typeof LOCKED_SEASONS)[number];
export type SeasonPolicy = "original" | "real-world" | LockedSeason;
const SEASON_POLICIES: readonly SeasonPolicy[] = ["original", "real-world", ...LOCKED_SEASONS];

const ORIGINAL_ROUTINE_LENGTH = 28;
const ORIGINAL_ROUTINE_TAIL = [
  0x9801, 0x1e41, 0x2003, 0x4008, 0x0600, 0x0e00, 0xb004, 0xbd08, 0x0000,
];

// Offsets in decompressed US revision-0 ARM9, whose load address is 0x02004000.
const PROFILES = {
  IRBO: { offset: 0x2a888, getDateCall: [0xf010, 0xee2a] },
  IRAO: { offset: 0x2a8a0, getDateCall: [0xf010, 0xee2a] },
  IREO: { offset: 0x30f6c, getDateCall: [0xf00f, 0xf96b] },
  IRDO: { offset: 0x30f98, getDateCall: [0xf00f, 0xf96b] },
} as const;

type Profile = (typeof PROFILES)[keyof typeof PROFILES];

function profileFor(project: ProjectState): Profile | undefined {
  const id = project.romInfo.idCode;
  const rom = project.originalRomBytes;
  if (rom && (rom[0x1e] !== 0 || readU32(rom, 0x28) !== 0x02004000
    || String.fromCharCode(...rom.subarray(0x0c, 0x10)) !== id)) return;
  return Object.hasOwn(PROFILES, id) ? PROFILES[id as keyof typeof PROFILES] : undefined;
}

function routineFor(profile: Profile, policy: SeasonPolicy): Uint8Array {
  const routine = new Uint8Array(ORIGINAL_ROUTINE_LENGTH);
  const original = [0xb508, 0xb084, 0xa800, ...profile.getDateCall, ...ORIGINAL_ROUTINE_TAIL];
  original.forEach((word, index) => writeU16(routine, index * 2, word));

  if (policy === "real-world") {
    const mappingCode = [
      0x0040, // lsls r0, r0, #1      Shift by two bits per month.
      0x4902, // ldr r1, [pc, #8]    Packed season table at routine + 24.
      0x4081, // lsls r1, r0         Shift the selected season to the top.
      0x0f88, // lsrs r0, r1, #30    Extract its two bits.
      0xb004, // add sp, #16
      0xbd08, // pop {r3, pc}
    ];
    mappingCode.forEach((word, index) => writeU16(routine, 12 + index * 2, word));
    // Index 0 is unused. The RTC supplies months 1 through 12.
    const months = [0, 3, 3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3];
    const table = months.reduce((packed, season, month) => packed | (season << (30 - month * 2)), 0);
    writeU32(routine, 24, table);
  } else if (policy !== "original") {
    writeU16(routine, 0, 0x2000 | LOCKED_SEASONS.indexOf(policy)); // movs r0, #season
    writeU16(routine, 2, 0x4770); // bx lr
  }
  return routine;
}

type SeasonPolicyStatus = {
  supported: boolean;
  policy?: SeasonPolicy;
  conflict?: string;
};

export function getSeasonPolicyStatus(project: ProjectState): SeasonPolicyStatus {
  const profile = profileFor(project);
  if (!profile) return { supported: false };

  const actual = project.arm9.subarray(profile.offset, profile.offset + ORIGINAL_ROUTINE_LENGTH);
  if (actual.length !== ORIGINAL_ROUTINE_LENGTH) return { supported: true };
  const policy = SEASON_POLICIES.find(choice => routineFor(profile, choice).every((byte, index) => byte === actual[index]));
  const conflict = listCodeInjectionDlls(project).find(module =>
    /^(?:FieldSeasonW2|ToggleableSeasons(?:[-_.].*)?)\.dll$/iu.test(module.fileName),
  )?.path;
  return { supported: true, policy, conflict };
}

export function setSeasonPolicy(project: ProjectState, policy: SeasonPolicy): boolean {
  if (!SEASON_POLICIES.includes(policy)) throw new Error("Choose a valid season policy.");
  const profile = profileFor(project);
  if (!profile) throw new Error("Season settings support US revision-0 Black, White, Black 2, and White 2.");
  const current = getSeasonPolicyStatus(project);
  if (current.policy === undefined) throw new Error("The ARM9 season routine has an unrecognized layout.");
  if (policy !== "original" && current.conflict) throw new Error(`Season settings conflict with ${current.conflict}.`);
  if (policy === current.policy) return false;

  const arm9 = project.arm9.slice();
  arm9.set(routineFor(profile, policy), profile.offset);
  project.arm9 = arm9;
  project.arm9Dirty = true;
  const text = policy === "original" ? "Restored the original season cycle."
    : policy === "real-world" ? "Enabled the real-world season calendar."
    : `Locked the season to ${policy.toLowerCase()}.`;
  recordGenericChange(project, "patches", text, "Season", { key: "patch:seasonPolicy" });
  return true;
}
