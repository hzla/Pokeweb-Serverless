#include <stdint.h>

#define RandomBelow ((unsigned (*)(unsigned)) (RANDOM_BELOW | 1))
#define SetHiddenAbility ((void (*)(void *, unsigned, unsigned)) (SET_HIDDEN_ABILITY | 1))
#define RecalculateStats ((void (*)(void *)) (RECALCULATE_STATS | 1))

// The wild constructor still holds the encounter parameters in r4 and the
// form-resolved personal data in r7 (BW) or at sp+0x18 (BW2).
__asm__(
    ".syntax unified\n"
    ".thumb\n"
    ".global WildHiddenAbilityHook\n"
    ".type WildHiddenAbilityHook, %function\n"
    ".thumb_func\n"
    "WildHiddenAbilityHook:\n"
#if CHANCE_OFFSET == 0x3b
    "movs r1, r7\n"
#else
    "ldr r1, [sp, #0x18]\n"
#endif
    "movs r2, r4\n"
    "b ApplyWildHiddenAbility\n"
);

void ApplyWildHiddenAbility(void *pokemon, const uint8_t *personal, const uint8_t *encounter)
{
    // Stock already applied a forced hidden ability before reaching this hook.
    unsigned species = encounter[0] | ((unsigned)encounter[1] << 8);
    if (species && !encounter[7] && personal[0x1a]) {
        unsigned chance = personal[CHANCE_OFFSET];
        if (chance == 100 || (chance > 0 && chance < 100 && RandomBelow(100) < chance)) {
            SetHiddenAbility(pokemon, species, encounter[5]);
        }
    }
    RecalculateStats(pokemon);
}
