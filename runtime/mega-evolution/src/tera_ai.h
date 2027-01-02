// Included by tera.h. All predictions run in BW2's battle AI simulator.
u8 BtlServerFlow_GetOpposingMonIDs(BtlServerFlow *, u8, u8 *);
BattleMon *GetPokeParam(void *, u8);
u8 MonIDToBattlePos(void *, void *, u8);
BOOL IsTargetOutOfRange(BtlServerFlow *, BattleMon *, BattleMon *, u16);
BOOL IsUnselectableMove(void *, BattleMon *, u16, void *);
BOOL PML_MoveIsDamaging(u16);
u16 GetMovePP(BattleMon *, u8);
u16 MoveGetID(BattleMon *, u8);
u32 AICalcDamage(BtlServerFlow *, u8, u8, u16, BOOL, u32);
u32 CalcMoveEffectiveness(BtlServerFlow *, u8, u8, u16);
u32 GetTypeEffectiveness(u8, u8);
u16 GetPokeType(BattleMon *);
s32 BtlCalc_GetTypePairEffectiveness(u8, u16);
void BattleAction_SetFightParam(BattleAction *, u16, u8);
void HOOK_TERA_TYPES(BattleMon *, u8 *, u8 *);

typedef struct {
    u16 move; // Only an offensive choice replaces the NPC's fight command.
    u8 target;
    u8 typePlusOne;
} TeraChoice;

static BOOL TeraGainsResistance(u8 attack, u16 currentTypes, u8 teraType) {
    // BW2 ranks immunity and resistance below neutral. A weakness on one
    // current type can cancel a resistance on the other.
    enum { NEUTRAL = 3 };
    return attack < gPwTera.types && GetTypeEffectiveness(attack, teraType) < NEUTRAL
        && BtlCalc_GetTypePairEffectiveness(attack, currentTypes) >= NEUTRAL;
}

static BOOL TeraGainsStabResistance(BattleMon *mon, BattleMon *foe, u8 type) {
    u16 current = GetPokeType(mon);
    u8 a, b;
    TeraState *t = TeraOf(foe);
    HOOK_TERA_TYPES(foe, &a, &b);
    if (TeraGainsResistance(a, current, type) || TeraGainsResistance(b, current, type)) return TRUE;
    // An already Terastallized opponent still has its original STABs.
    return t && (TeraGainsResistance(t->a, current, type) || TeraGainsResistance(t->b, current, type));
}

static BOOL TeraFindKO(BtlServerFlow *flow, BattleMon *mon, BattleMon **foes, u8 count,
                       const u16 moves[4], TeraChoice *choice) {
    void *main = FLOW_MAIN_MODULE(flow);
    for (u8 j = 0; j < 4; ++j) {
        u16 move = moves[j];
        if (!move) continue;
        for (u8 k = 0; k < count; ++k) {
            BattleMon *foe = foes[k];
            if (IsTargetOutOfRange(flow, mon, foe, move)) continue;
            u8 id = MON_ID(foe);
            // USE_MIN_DAMAGE, as in the native AI's CheckCanFaint.
            u32 damage = AICalcDamage(flow, MON_ID(mon), id, move, TRUE, 0);
            if (damage < MON_HP(foe)) continue;
            // The damage routine can floor an ineffective hit to 1 HP.
            if (!CalcMoveEffectiveness(flow, MON_ID(mon), id, move)) continue;
            u8 pos = MonIDToBattlePos(main, FLOW_POKECON(flow), id);
            if (pos >= 6) continue;
            if (choice) {
                choice->move = move;
                choice->target = pos;
            }
            return TRUE;
        }
    }
    return FALSE;
}

static BOOL TeraUnlocksKO(BtlServerFlow *flow, BattleMon *mon, BattleMon **foes, u8 count,
                          u8 type, TeraChoice *choice) {
    // The client owns the move selection restrictions, including Encore,
    // Disable, Choice items and Imprison. Never redirect a forced continuation.
    void *client = ((void **)((u8 *)FLOW_MAIN_MODULE(flow) + 0x10))[TrainerOf(mon)];
    if (!client || CheckCondition(mon, 25) || CheckCondition(mon, 26)) return FALSE;
    u16 moves[4] = {0};
    u8 n = 0;
    for (u8 j = 0; j < MON_MOVE_COUNT(mon) && j < 4; ++j) {
        u16 move = MoveGetID(mon, j);
        if (move && GetMovePP(mon, j) && PML_MoveIsDamaging(move) && !IsUnselectableMove(client, mon, move, NULL))
            moves[n++] = move;
    }
    if (!n || TeraFindKO(flow, mon, foes, count, moves, NULL)) return FALSE;

    // Let the same hooks apply STAB, Tera Blast, and the power floor to the
    // estimate. No Orb consumption, type-change event, message, or animation.
    TeraState *state = &sTera[MON_ID(mon)];
    TeraState saved = *state;
    u8 a = TYPE_A(mon), b = TYPE_B(mon);
    state->a = a;
    state->b = b;
    state->active = 1;
    state->type = TYPE_A(mon) = TYPE_B(mon) = type;
    BOOL found = TeraFindKO(flow, mon, foes, count, moves, choice);
    TYPE_A(mon) = a;
    TYPE_B(mon) = b;
    *state = saved;
    return found;
}

// Rank a newly available KO above a defensive Tera. The defensive check
// samples one live opponent only, independently of the chosen move's target.
enum { TERA_DEFENSE = 1, TERA_KO = 2 };

static u8 TeraPriority(BtlServerFlow *flow, BattleMon *mon, u8 type, TeraChoice *choice) {
    u8 ids[6], count = 0;
    BattleMon *foes[3];
    u8 n = BtlServerFlow_GetOpposingMonIDs(flow, MON_ID(mon), ids);
    for (u8 j = 0; j < n && count < 3; ++j) {
        BattleMon *foe = GetPokeParam(FLOW_POKECON(flow), ids[j]);
        if (foe && MON_HP(foe) && !IsFainted(foe)) foes[count++] = foe;
    }
    if (!count) return 0;
    if (TeraUnlocksKO(flow, mon, foes, count, type, choice)) return TERA_KO;
    if (2u * MON_HP(mon) <= GetBattleMonStat(mon, 14)) return 0;
    return TeraGainsStabResistance(mon, foes[count == 1 ? 0 : BattleRandom(count)], type) ? TERA_DEFENSE : 0;
}

static void PlanTrainerTera(BtlServerFlow *flow, u32 start, u32 count, TeraChoice choices[6]) {
    if (!gPwTera.trainers) return;
    u8 best[4] = {0}, sizes[4] = {0}, candidates[4][6];
    for (u32 i = start; i < count && i < 6; ++i) {
        ActionOrderEntry *entry = (ActionOrderEntry *)((u8 *)FLOW_ACTION_ORDER(flow) + i * AOE_SIZE);
        BattleMon *mon = AOE_MON(entry);
        if (AOE_DONE(entry) || ACTION_KIND(AOE_ACTION(entry)) != 1 || !TeraAvailable(mon)) continue;
        u8 client = TrainerOf(mon);
        if (!IsClientNPCTrainer(FLOW_MAIN_MODULE(flow), client)) continue;
        int type = TrainerTera(flow, mon);
        if (type < 0) continue;
        u8 priority = TeraPriority(flow, mon, type, &choices[i]);
        if (!priority || priority < best[client]) continue;
        if (priority > best[client]) {
            best[client] = priority;
            sizes[client] = 0;
        }
        choices[i].typePlusOne = type + 1;
        candidates[client][sizes[client]++] = i;
    }
    // Only the winner may change its action. Ties use the battle RNG.
    u8 winners = 0;
    for (u8 client = 0; client < 4; ++client) {
        u8 n = sizes[client];
        if (!n) continue;
        // One coin flip per trainer, even when several teammates qualify.
        if (best[client] == TERA_DEFENSE && BattleRandom(2)) continue;
        winners |= 1u << candidates[client][n == 1 ? 0 : BattleRandom(n)];
    }
    for (u8 i = 0; i < 6; ++i)
        if (!(winners & (1u << i))) choices[i].typePlusOne = 0;
}
