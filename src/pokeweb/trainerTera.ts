import { requireAnimationAccess } from "./aiFeatureAccess";
import type { ProjectState } from "./projectStore";
import {
  TERA_INHERIT, TERA_NATURAL, TERA_TYPES, validateTeraConfig, type TeraConfig, type TeraTrainer,
} from "./teraConfig";

export function newTeraTrainer(trainer: number): TeraTrainer {
  return {
    trainer, enabled: false, type: TERA_NATURAL,
    slots: Array.from({ length: 6 }, () => ({ allowed: false, type: TERA_INHERIT })),
  };
}

export function trainerTeraRule(config: TeraConfig, trainer: number): TeraTrainer | undefined {
  return config.trainers.find(row => row.trainer === trainer);
}

export function trainerTeraType(config: TeraConfig, trainer: number, slot: number): number {
  return trainerTeraRule(config, trainer)?.slots[slot]?.type ?? TERA_INHERIT;
}

export function teraTypeLabel(type: number): string {
  if (type === TERA_NATURAL) return "Natural";
  if (type === TERA_INHERIT) return "Team default";
  return TERA_TYPES[type];
}

export function trainerTeraOptions(config: TeraConfig, trainer: number): Array<[string, string]> {
  const team = trainerTeraRule(config, trainer)?.type ?? TERA_NATURAL;
  const options: Array<[string, string]> = [[String(TERA_INHERIT), "Team · " + teraTypeLabel(team)]];
  options.push([String(TERA_NATURAL), "Natural"]);
  TERA_TYPES.slice(0, config.effects.length).forEach((name, i) => options.push([String(i), name]));
  return options;
}

function replaceRule(config: TeraConfig, trainer: number, next?: TeraTrainer): void {
  const trainers = config.trainers.filter(row => row.trainer !== trainer);
  if (next) trainers.push(next);
  validateTeraConfig({ ...config, trainers });
  config.trainers = trainers;
}

// Trainer permission, party permission and type are independent. Turning
// off a trainer preserves the individual settings for later re-enabling.
export function setTrainerTera(project: ProjectState, trainer: number,
  change: { enabled: boolean } | { slot: number; allowed: boolean } | { slot: number; type: number }): void {
  requireAnimationAccess();
  const config = project.codeInjection?.megaEvolution?.tera;
  if (!config) throw Error("Install Terastallization first.");
  const rule = trainerTeraRule(config, trainer);
  const next = rule ? { ...rule, slots: rule.slots.slice() } : newTeraTrainer(trainer);
  if ("enabled" in change) next.enabled = change.enabled;
  else {
    const { slot } = change;
    if (!Number.isInteger(slot) || slot < 0 || slot >= 6) throw Error("Invalid trainer party slot.");
    const old = next.slots[slot];
    next.slots[slot] = "allowed" in change ? { ...old, allowed: change.allowed } : { ...old, type: change.type };
  }
  replaceRule(config, trainer, next);
}

export function remapTrainerTera(project: ProjectState, source: number, target: number, order: readonly number[] | null): void {
  const config = project.codeInjection?.megaEvolution?.tera;
  if (!config) return;
  const rule = trainerTeraRule(config, source);
  if (!rule) return;
  if (!order) return replaceRule(config, target);
  const next = newTeraTrainer(target);
  next.enabled = rule.enabled;
  next.type = rule.type;
  order.forEach((previous, slot) => { next.slots[slot] = { ...rule.slots[previous] }; });
  replaceRule(config, target, next);
}
