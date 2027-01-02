enum { FIELD_FORM = 179, FIRST_WEATHER_FIELD = 9, LAST_WEATHER_FIELD = 12 };

static u32 fieldFormWeather(void *flow) {
#ifdef ABILITY_WEATHER_MOVES
    // Mega Sol only simulates weather for moves. The form uses actual weather.
    if (weatherScope) return WTX(u32(*)(void*))(flow);
#endif
    return FN(6,u32(*)(void*))(flow);
}

static void fieldForms(const volatile u8 *rule, ConditionContext *context, u32 event, u32 active) {
    u32 leaving = event == 0x54 || event == 0x6a || event == 0x89;
    if (leaving || event == 0x55 || event == 0x8a) {
        if (VALUE(2) != context->owner) return;
    } else if (event != 0x57 && event != 0x78 && event != 0x79 && event != 0x7e && event != 0xa4) return;

    const volatile u8 *first = effects(rule), *effect = first;
    u32 slot = 0;
    while (slot < rule[0] && effect[0] != FIELD_FORM) { ++slot; effect += 16; }
    if (slot == rule[0] || preview(context->flow)) return;
    u32 *work = nativeWork[context->owner][slot];
    // The native command and weather check can run nested battle events.
    if (work[2]) return;
    void *mon = context->mon;
    if (!mon || !STAT(mon,13)) return;
    u32 species = FN(29,u32(*)(void*))(mon), form = STAT(mon,0x13);
    if (work[0] != form + 1 || work[3] != species) work[0] = 0;
    u32 source = work[0] ? work[1] : form;
    u32 target = source, weather = 255;

    work[2] = 1;
    if (!leaving && active) {
        for (; slot < rule[0]; ++slot, effect += 16) {
            if (effect[0] != FIELD_FORM || (effect[1] | (u32)effect[4] << 8) != species || effect[5] != source)
                continue;
            u32 field = effect[8];
            if (field >= FIRST_WEATHER_FIELD && field <= LAST_WEATHER_FIELD) {
                if (weather == 255) weather = fieldFormWeather(context->flow);
                if (weather != field - 8) continue;
            } else if (!FIELD_API(0,u32(*)(u32))(field)) continue;
            if (!eligibleEffect(rule,effect,context,event)) continue;
            if (effect[6] >= abilityFormCount(species)) continue;
            target = effect[6];
            break;
        }
    }
    if (target != form && changeAbilityForm(context->flow,context->owner,mon,target,target == source,!leaving)) {
        work[0] = target == source ? 0 : target + 1;
        work[1] = source;
        work[3] = species;
    }
    work[2] = 0;
}
