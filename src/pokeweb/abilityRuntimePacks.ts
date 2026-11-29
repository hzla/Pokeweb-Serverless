// Keep the generated packs compact and decode only the one needed by a build or verification.
export const packedTemplates = import.meta.glob<string>("../assets/data/abilityRuleRuntime*.json", {
    eager: true,
    import: "default",
    query: "?raw&packed",
});
