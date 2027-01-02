// BW2. Keep real rain/sun in the field and in the client's weather display.
// Only the additional restrictions and the lifetime belong to this overlay.
#define PRIMAL_SUN 1
#define PRIMAL_RAIN 2
#define PRIMAL_FIRE_TYPE 9
#define PRIMAL_WATER_TYPE 10
#define PRIMAL_PERMANENT 0xff
#define PRIMAL_FAIL_WITH_MESSAGE 0x13

u32 BattleEventVar_GetValue(u32 variable);
void BattleEvent_CallHandlers(BtlServerFlow *, u32 event);
void BattleEvent_ForceCallHandlers(BtlServerFlow *, u32 event);
void BattleEvent_CallFactorHandlers(BtlServerFlow *, u32 event, u32 factor);
BattleMon *GetBattleMon(BtlServerFlow *, u8 id);
BOOL BtlServerFlow_IsSimulating(BtlServerFlow *);
void ServerDisplay_AbilityPopupAdd(BtlServerFlow *, BattleMon *);
void ServerDisplay_AbilityPopupRemove(BtlServerFlow *, BattleMon *);
void ServerDisplay_StandardMessage(BtlServerFlow *, u16 message, u32 count, const u32 *args);
void ServerControl_ClearMonDependentEffects(BtlServerFlow *, BattleMon *, BOOL rotation);
BOOL ServerControl_ChangeWeatherCheck(BtlServerFlow *, u8 weather, u8 turns);
void ServerControl_ChangeWeatherCore(BtlServerFlow *, u8 weather, u8 turns);
void ServerControl_ChangeWeatherAfter(BtlServerFlow *, u8 weather);
void FieldStatusSetWeather(u8 weather, u8 turns);
u8 GetFieldWeather(void);
u8 ServerEvent_GetWeather(BtlServerFlow *);
BOOL PML_MoveIsDamaging(u16 move);
BOOL ServerControl_CheckMoveFailLate(BtlServerFlow *, BattleMon *, u16 move);
void ServerControl_MoveFail(BtlServerFlow *, BattleMon *, u16 move, s32 cause);

// Track both sets even after replacement. A displaced weather does not resume
// automatically, but a new activation can still have multiple holders.
static u32 sPrimalHolders[3];
static u8 sPrimalWeather;

static void PrimalWeatherEnter(BtlServerFlow *flow, BattleMon *mon) {
    if (!mon || !gPwMegaConfig.primordialSea) return;
    u16 ability = MON_ABILITY(mon);
    u8 kind = ability == gPwMegaConfig.primordialSea ? PRIMAL_RAIN :
              ability == gPwMegaConfig.desolateLand ? PRIMAL_SUN : 0;
    if (!kind || MON_ID(mon) >= MON_IDS || !MON_HP(mon) || CheckCondition(mon, CONDITION_GASTRO_ACID) ||
        BtlServerFlow_IsSimulating(flow)) return;
    sPrimalHolders[kind] |= 1u << MON_ID(mon);
    if (sPrimalWeather == kind) return;
    sPrimalWeather = kind;
    ServerDisplay_AbilityPopupAdd(flow, mon);
    ServerControl_ChangeWeatherCore(flow, kind, PRIMAL_PERMANENT);
    ServerDisplay_AbilityPopupRemove(flow, mon);
}

static void PrimalWeatherLeave(BtlServerFlow *flow, u32 id) {
    if (id >= MON_IDS || !(sPrimalHolders[1] | sPrimalHolders[2]) || BtlServerFlow_IsSimulating(flow)) return;
    u32 keep = ~(1u << id);
    sPrimalHolders[PRIMAL_SUN] &= keep;
    sPrimalHolders[PRIMAL_RAIN] &= keep;
    u8 kind = sPrimalWeather;
    if (!kind || sPrimalHolders[kind]) return;
    sPrimalWeather = 0;
    if (GetFieldWeather() != kind) return;
    FieldStatusSetWeather(0, 0);
    BtlServerCmdQueue_Put(FLOW_QUEUE(flow), 0x40, kind);
    ServerControl_ChangeWeatherAfter(flow, 0);
}

// Variable 2 identifies the affected battler in each of these event frames.
static void PrimalDeparture(BtlServerFlow *flow, u32 event) {
    PrimalWeatherLeave(flow, BattleEventVar_GetValue(2));
    BattleEvent_CallHandlers(flow, event);
}
void HOOK_PRIMAL_LEAVE(BtlServerFlow *flow, u32 event) { PrimalDeparture(flow, event); }
void HOOK_PRIMAL_FAINT(BtlServerFlow *flow, u32 event) { PrimalDeparture(flow, event); }
void HOOK_PRIMAL_LOSE(BtlServerFlow *flow, u32 event) { PrimalDeparture(flow, event); }

void HOOK_PRIMAL_SUPPRESS(BtlServerFlow *flow, u32 event) {
    PrimalWeatherLeave(flow, BattleEventVar_GetValue(2));
    BattleEvent_ForceCallHandlers(flow, event);
}

void HOOK_PRIMAL_ROTATE(BtlServerFlow *flow, BattleMon *mon, BOOL rotation) {
    PrimalWeatherLeave(flow, MON_ID(mon));
    ServerControl_ClearMonDependentEffects(flow, mon, rotation);
}

void HOOK_PRIMAL_GAIN(BtlServerFlow *flow, u32 event) {
    PrimalWeatherEnter(flow, GetBattleMon(flow, BattleEventVar_GetValue(2)));
    BattleEvent_CallHandlers(flow, event);
}

void HOOK_PRIMAL_RECHECK(BtlServerFlow *flow, u32 event, u32 factor) {
    PrimalWeatherEnter(flow, GetBattleMon(flow, BattleEventVar_GetValue(2)));
    BattleEvent_CallFactorHandlers(flow, event, factor);
}

// The lock applies even under Cloud Nine/Air Lock. Primal activations go
// straight to ChangeWeatherCore, including upgrades of ordinary rain/sun.
BOOL HOOK_PRIMAL_FIELD(BtlServerFlow *flow, u8 weather, u8 turns) {
    return !sPrimalWeather && ServerControl_ChangeWeatherCheck(flow, weather, turns);
}
BOOL HOOK_PRIMAL_SETTER(BtlServerFlow *flow, u8 weather, u8 turns) {
    return !sPrimalWeather && ServerControl_ChangeWeatherCheck(flow, weather, turns);
}

BOOL HOOK_PRIMAL_ATTACK(BtlServerFlow *flow, BattleMon *mon, u16 move) {
    if (ServerControl_CheckMoveFailLate(flow, mon, move)) return TRUE;
    if (!sPrimalWeather) return FALSE;
    // Current move parameters after RewriteMoveType, including Tera Blast.
    const u8 *param = *(const u8 **)((u8 *)flow + 0x1ab0);
    u8 blocked = sPrimalWeather == PRIMAL_RAIN ? PRIMAL_FIRE_TYPE : PRIMAL_WATER_TYPE;
    if (!param || param[6] != blocked || !PML_MoveIsDamaging(move) || !ServerEvent_GetWeather(flow)) return FALSE;
    ServerDisplay_StandardMessage(flow, gPwMegaConfig.msgWeather + sPrimalWeather, 0, NULL);
    ServerControl_MoveFail(flow, mon, move, PRIMAL_FAIL_WITH_MESSAGE);
    return TRUE;
}
