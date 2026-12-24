import { readCalcAbilityEffects } from "../pokeweb/abilityEffectsModel";
import { defaultMoveDllFlags, MOVE_DLL_FLAGS } from "../pokeweb/abilityMoveClasses";
import { PROPERTIES } from "../pokeweb/constants";
import { supportsMoveRecipes } from "../pokeweb/moveEffectsModel";
import { titleize, type MoveRecord } from "../pokeweb/moveItemModel";
import type { ProjectState } from "../pokeweb/projectStore";

export type MoveListFilters = {
  searchText: string;
  categories: Set<string>;
  types: Set<string>;
  generations: Set<number>;
  flags: Set<string>;
};

const filtersByProject = new WeakMap<ProjectState, MoveListFilters>();

export function getMoveListFilters(project: ProjectState): MoveListFilters {
  let filters = filtersByProject.get(project);
  if (!filters) {
    filters = { searchText: "", categories: new Set(), types: new Set(), generations: new Set(), flags: new Set() };
    filtersByProject.set(project, filters);
  }
  return filters;
}

const MOVE_FLAG_LABELS: Record<string, string> = {
  contact: "Makes contact",
  requires_charge: "Charges first",
  recharge_turn: "Needs recharge",
  blocked_by_protect: "Blocked by Protect",
  reflected_by_magic_coat: "Reflected by Magic Coat",
  stolen_by_snatch: "Stolen by Snatch",
  copied_by_mirror_move: "Copied by Mirror Move",
  punch_move: "Punch move",
  sound_move: "Sound move",
  grounded_by_gravity: "Grounded by Gravity",
  defrosts_targets: "Defrosts targets",
  "hits_non-adjacent_opponents": "Hits non-adjacent foes",
  healing_move: "Healing move",
  hits_through_substitute: "Hits through Substitute",
};

export function moveFlagLabel(prop: string): string {
  return MOVE_FLAG_LABELS[prop] ?? titleize(prop.replace(/[_-]/gu, " "));
}

export type MoveFlagFilter = {
  key: string;
  label: string;
  matches: (move: MoveRecord) => boolean;
};

export type MoveFlagGroup = { label: string; flags: MoveFlagFilter[] };

// Read the verified runtime once per refresh, never once per row or keystroke.
function readExpandedFlags(project: ProjectState) {
  try {
    return readCalcAbilityEffects(project, true);
  } catch {
    // Match the read-only defaults shown by the move detail panel.
    return { flags: [], customFlags: [] };
  }
}

export function getMoveFlagGroups(project: ProjectState): MoveFlagGroup[] {
  const groups: MoveFlagGroup[] = [{
    label: "Native",
    flags: PROPERTIES.map(prop => ({
      key: prop,
      label: moveFlagLabel(prop),
      matches: move => Number(move.readable[prop]) > 0,
    })),
  }];
  if (supportsMoveRecipes(project)) {
    const { flags, customFlags } = readExpandedFlags(project);
    groups.push({
      label: "Expanded",
      flags: MOVE_DLL_FLAGS.map(({ key, label, mask }) => ({
        key: `expanded:${key}`,
        label,
        matches: move => Boolean((flags[move.id] ?? defaultMoveDllFlags(move.id)) & mask),
      })),
    });
    if (customFlags.length) groups.push({
      label: "Custom",
      flags: customFlags.map(({ id, name, moves }) => {
        const members = new Set(moves);
        return { key: `custom:${id}`, label: name, matches: move => members.has(move.id) };
      }),
    });
  }
  const selected = getMoveListFilters(project).flags;
  const available = new Set(groups.flatMap(group => group.flags.map(flag => flag.key)));
  for (const key of selected) if (!available.has(key)) selected.delete(key);
  return groups;
}
