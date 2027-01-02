import { initialTemplates } from "virtual:pokeweb-ability-templates";
import { strFromU8, unzlibSync } from "fflate";
import type { RpmModule } from "./rpm";

let packedTemplates = initialTemplates;
let pendingTemplates: Promise<void> | undefined;

export function prepareAbilityRuntimeTemplates(): Promise<void> {
    if (packedTemplates) return Promise.resolve();
    pendingTemplates ??= import("./abilityRuntimePacks").then((module) => {
        packedTemplates = module.packedTemplates;
    }).finally(() => { pendingTemplates = undefined; });
    return pendingTemplates;
}

const decodedTemplates = new Map<string, unknown>();

function unpackTemplate(packed: string): unknown {
    const binary = atob(packed);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return JSON.parse(strFromU8(unzlibSync(bytes)));
}

function loadTemplate<T>(name: string): T {
    if (!decodedTemplates.has(name)) {
        const packed = packedTemplates?.[`../assets/data/${name}`];
        if (packed === undefined) throw new Error(`Missing ability runtime template ${name}.`);
        decodedTemplates.set(name, unpackTemplate(packed));
    }
    return decodedTemplates.get(name) as T;
}

type TemplateName = ReturnType<typeof pickTemplateName>;
type TemplateJson = { code: readonly number[] };
type WorkSlots = 4 | 8 | 16;
type LegacyPack = Partial<Record<TemplateName, TemplateJson>>;
type CompactPack<T = TemplateJson> = Partial<Record<TemplateName | `${TemplateName}-form`, Partial<Record<WorkSlots, T>>>>;

type RuntimeTemplateOptions = {
    // Features used by the recipes in this build.
    actions: boolean;
    scoped: boolean;
    weatherGuard: boolean;
    traps: boolean;
    shadowTag: boolean;
    leanTraps: boolean;
    recipes: boolean;
    library: boolean;
    priority: boolean;
    needsFormConversion: boolean;
    needsZenModeMessages: boolean;
    needsFieldConditions: boolean;
    needsFieldForms: boolean;
    needsEffectConditions: boolean;
    setsCustomFields?: boolean;
    needsStatStageConditions: boolean;
    needsMoveFlagConditions: boolean;
    needsEditableStatAbilities: boolean;

    // New builds use the builder's current defaults. The recipe reader supplies
    // these capabilities from DLL metadata when reproducing a saved build.
    popupGroups: boolean;
    optimizedDispatch: boolean;
    powerRatio: boolean; // Also marks the first Expanded Flags runtime in saved DLLs.
    battleMessages: boolean;
    customMoveFlags: boolean;
    actionResults: boolean;
    statSource: boolean;
    compactExecution: boolean;
    nativeMoveFlags: boolean;
    environment: boolean;
    strikes: boolean;
    protectionBypass: boolean;
    weatherMoves: boolean;
    statusExtensions: boolean;
    workSlots: WorkSlots;
};

/** Trapping on its own doesn't need the recipe engine the client templates are built on. */
function usesLeanTraps(options: RuntimeTemplateOptions): boolean {
    return options.leanTraps && options.traps && !options.recipes && !options.actions && !options.scoped && !options.weatherGuard &&
        !options.needsEditableStatAbilities;
}

function pickTemplateName(options: RuntimeTemplateOptions) {
    const { actions, scoped, weatherGuard, popupGroups, recipes, library, priority } = options;
    const traps = options.traps && !usesLeanTraps(options);
    if (actions) return traps ? "abilityRuleRuntimeClientActions.json" : "abilityRuleRuntimeRecipesActions.json";
    if (scoped) return traps ? "abilityRuleRuntimeClientScoped.json" : "abilityRuleRuntimeRecipesScoped.json";
    if (weatherGuard) return traps ? "abilityRuleRuntimeClientWeather.json" : "abilityRuleRuntimeRecipesWeather.json";

    if (traps) return popupGroups ? "abilityRuleRuntimeClientGrouped.json" : "abilityRuleRuntimeClient.json";
    if (recipes) return popupGroups ? "abilityRuleRuntimeRecipesGrouped.json" : "abilityRuleRuntimeRecipes.json";
    if (library) return popupGroups ? "abilityRuleRuntimeLibraryGrouped.json" : "abilityRuleRuntimeLibrary.json";
    if (priority) return popupGroups ? "abilityRuleRuntimePriorityGrouped.json" : "abilityRuleRuntimePriority.json";
    return popupGroups ? "abilityRuleRuntimeGrouped.json" : "abilityRuleRuntime.json";
}

function pickLegacyTemplate(name: TemplateName, options: RuntimeTemplateOptions): TemplateJson | undefined {
    if (!options.powerRatio) return options.optimizedDispatch
        ? loadTemplate<LegacyPack>("abilityRuleRuntimeOptimized.json")[name]
        : loadTemplate<TemplateJson>(name);

    // Only grouped variants shipped with Expanded Flags and its successors.
    let pack: string;
    if (!options.battleMessages) pack = "abilityRuleRuntimeMoveClasses.json";
    else if (!options.customMoveFlags) pack = "abilityRuleRuntimeMessages.json";
    else if (!options.actionResults) pack = "abilityRuleRuntimeCustomFlags.json";
    else if (!options.statSource) pack = "abilityRuleRuntimeActionResults.json";
    else pack = "abilityRuleRuntimeStatSource.json";
    return loadTemplate<LegacyPack>(pack)[name];
}

function pickCompactPack(options: RuntimeTemplateOptions): string {
    // Form and Zen Mode variants are picked when the recipes use those features.
    // Otherwise the saved runtime's capabilities select the pack.
    if (options.needsZenModeMessages) return "abilityRuleRuntimeZenModeMessages.json";
    if (options.needsFormConversion) return "abilityRuleRuntimeFormConversion.json";
    if (options.statusExtensions) return "abilityRuleRuntimeStatusExtensions.json";
    if (options.weatherMoves) return "abilityRuleRuntimeWeatherMoves.json";
    if (options.protectionBypass) return "abilityRuleRuntimeProtect.json";
    if (options.strikes) return "abilityRuleRuntimeStrikes.json";
    if (options.environment) return "abilityRuleRuntimeEnvironment.json";
    if (options.nativeMoveFlags) return "abilityRuleRuntimeNativeFlags.json";
    return "abilityRuleRuntimeCompact.json";
}

function pickCompactTemplate(name: TemplateName, options: RuntimeTemplateOptions): TemplateJson | undefined {
    // The compact builds are variants of the templates in the stat-source pack.
    if (!loadTemplate<LegacyPack>("abilityRuleRuntimeStatSource.json")[name]) return undefined;
    const { workSlots, needsEffectConditions, needsFieldConditions, needsFormConversion, needsStatStageConditions } = options;
    if (options.needsFieldForms) {
        const packed = loadTemplate<CompactPack<string>>("abilityRuleRuntimeFieldForms.json")[
            `${name}-form`
        ]?.[workSlots];
        return packed ? unpackTemplate(packed) as TemplateJson : undefined;
    }
    if (options.needsEditableStatAbilities) {
        const key = needsFormConversion ? `${name}-form` as const : name;
        const packed = loadTemplate<CompactPack<string>>("abilityRuleRuntimeEditableStatAbilities.json")[key]?.[workSlots];
        return packed ? unpackTemplate(packed) as TemplateJson : undefined;
    }
    if (usesLeanTraps(options)) {
        const packed = loadTemplate<CompactPack<string>>("abilityRuleRuntimeTraps.json")[name]?.[workSlots];
        return packed ? unpackTemplate(packed) as TemplateJson : undefined;
    }
    if (options.needsMoveFlagConditions || options.shadowTag) {
        const key = needsFormConversion ? `${name}-form` as const : name;
        const pack = options.needsMoveFlagConditions ? "abilityRuleRuntimeMoveFlagConditions.json" : "abilityRuleRuntimeShadowTag.json";
        const packed = loadTemplate<CompactPack<string>>(pack)[key]?.[workSlots];
        return packed ? unpackTemplate(packed) as TemplateJson : undefined;
    }
    if (options.setsCustomFields || needsEffectConditions || needsFieldConditions || needsStatStageConditions) {
        const pack = options.setsCustomFields ? "abilityRuleRuntimeCustomFieldSetters.json" : needsStatStageConditions ? "abilityRuleRuntimeStatStageConditions.json"
            : needsEffectConditions ? "abilityRuleRuntimeEffectConditions.json"
                : "abilityRuleRuntimeFieldConditions.json";
        const key = needsFormConversion ? `${name}-form` as const : name;
        const packedTemplate = loadTemplate<CompactPack<string>>(pack)[key]?.[workSlots];
        return packedTemplate ? unpackTemplate(packedTemplate) as TemplateJson : undefined;
    }
    return loadTemplate<CompactPack>(pickCompactPack(options))[name]?.[workSlots];
}

/** Pick a bundled runtime and return a fresh copy for the DLL builder to link. */
export function createAbilityRuntimeModule(options: RuntimeTemplateOptions): RpmModule {
    if (options.powerRatio && (!options.optimizedDispatch || !options.popupGroups))
        throw new Error("Expanded Flags require the current ability runtime.");

    const name = pickTemplateName(options);
    const selected = options.compactExecution ? pickCompactTemplate(name, options) : pickLegacyTemplate(name, options);
    if (!selected) throw new Error("Missing optimized ability runtime.");

    const module = structuredClone(selected) as unknown as RpmModule;
    module.code = Uint8Array.from(selected.code);
    return module;
}
