// Host regression test for the shared BW2 Primal ability handlers.
#include <assert.h>
#include "src/mega.h"
#define MON_IDS 24
#undef FLOW_QUEUE
#define FLOW_QUEUE(f) ((void *)(f))
struct BtlServerFlow {
    u8 pad[0x1ab0];
    const u8 *move;
};
struct BattleMon { u16 data[0xa4]; };
#include "src/primal_weather.h"

PwMegaConfig gPwMegaConfig = { .primordialSea = 183, .desolateLand = 184, .msgWeather = 221 };
static BattleMon party[MON_IDS];
static u32 subject, starts, ends, failures, message, dispatched;
static u8 weather;
static BOOL cloudNine, simulation, suppressed;

BOOL CheckCondition(BattleMon *m, u32 condition) { assert(condition == CONDITION_GASTRO_ACID); return suppressed; }
BOOL BtlServerFlow_IsSimulating(BtlServerFlow *f) { return simulation; }
u32 BattleEventVar_GetValue(u32 var) { assert(var == 2); return subject; }
BattleMon *GetBattleMon(BtlServerFlow *f, u8 id) { return &party[id]; }
void BattleEvent_CallHandlers(BtlServerFlow *f, u32 event) { ++dispatched; }
void BattleEvent_ForceCallHandlers(BtlServerFlow *f, u32 event) { ++dispatched; }
void BattleEvent_CallFactorHandlers(BtlServerFlow *f, u32 event, u32 factor) { ++dispatched; }
void ServerDisplay_AbilityPopupAdd(BtlServerFlow *f, BattleMon *m) {}
void ServerDisplay_AbilityPopupRemove(BtlServerFlow *f, BattleMon *m) {}
void ServerControl_ClearMonDependentEffects(BtlServerFlow *f, BattleMon *m, BOOL rotation) { assert(rotation); }
void ServerDisplay_StandardMessage(BtlServerFlow *f, u16 msg, u32 count, const u32 *args) { message = msg; }
void ServerControl_ChangeWeatherCore(BtlServerFlow *f, u8 w, u8 turns) {
    assert(turns == 255);
    ++starts;
    weather = w;
}
void FieldStatusSetWeather(u8 w, u8 turns) { assert(!w && !turns); weather = w; }
void BtlServerCmdQueue_Put(void *queue, u32 event, ...) { assert(event == 0x40); ++ends; }
void ServerControl_ChangeWeatherAfter(BtlServerFlow *f, u8 w) { assert(w == weather); }
BOOL ServerControl_ChangeWeatherCheck(BtlServerFlow *f, u8 w, u8 turns) { return w != weather; }
u8 GetFieldWeather(void) { return weather; }
u8 ServerEvent_GetWeather(BtlServerFlow *f) { return cloudNine ? 0 : weather; }
BOOL PML_MoveIsDamaging(u16 move) { return move != 241 && move != 240; }
BOOL ServerControl_CheckMoveFailLate(BtlServerFlow *f, BattleMon *m, u16 move) { return move == 0; }
void ServerControl_MoveFail(BtlServerFlow *f, BattleMon *m, u16 move, s32 cause) {
    assert(cause == 0x13);
    ++failures;
}

int main(void) {
    u8 param[8] = {0};
    BtlServerFlow flow = { .move = param };
    BattleMon *a = &party[0], *b = &party[12], *c = &party[13];
    MON_ID(b) = 12;
    MON_ID(c) = 13;
    MON_HP(a) = MON_HP(b) = MON_HP(c) = 1;
    MON_ABILITY(a) = MON_ABILITY(b) = 183;
    MON_ABILITY(c) = 184;
    simulation = TRUE;
    PrimalWeatherEnter(&flow, a);
    simulation = FALSE;
    suppressed = TRUE;
    PrimalWeatherEnter(&flow, a);
    suppressed = FALSE;
    assert(!starts);
    weather = 2; // ordinary rain must still upgrade
    PrimalWeatherEnter(&flow, a);
    PrimalWeatherEnter(&flow, b);
    assert(starts == 1 && weather == 2);
    assert(!HOOK_PRIMAL_FIELD(&flow, 1, 5) && !HOOK_PRIMAL_SETTER(&flow, 3, 255));
    param[6] = 9;
    assert(!HOOK_PRIMAL_ATTACK(&flow, a, 241)); // status
    assert(HOOK_PRIMAL_ATTACK(&flow, a, 53) && message == 223 && failures == 1);
    assert(HOOK_PRIMAL_ATTACK(&flow, b, 0) && failures == 1); // earlier rejection wins
    cloudNine = TRUE;
    assert(!HOOK_PRIMAL_ATTACK(&flow, a, 53) && !HOOK_PRIMAL_FIELD(&flow, 1, 5));
    cloudNine = FALSE;
    subject = 0;
    HOOK_PRIMAL_LEAVE(&flow, 0x54);
    assert(weather == 2 && !ends);
    subject = 13;
    HOOK_PRIMAL_GAIN(&flow, 0x8a);
    assert(starts == 2 && weather == 1);
    param[6] = 10;
    assert(HOOK_PRIMAL_ATTACK(&flow, b, 352) && message == 222 && failures == 2);
    assert(!HOOK_PRIMAL_ATTACK(&flow, b, 240));
    HOOK_PRIMAL_SUPPRESS(&flow, 0x6a);
    assert(!weather && ends == 1); // displaced rain does not return
    assert(HOOK_PRIMAL_SETTER(&flow, 2, 255) && HOOK_PRIMAL_FIELD(&flow, 4, 5));
    subject = 12;
    HOOK_PRIMAL_RECHECK(&flow, 0x55, 4);
    assert(weather == 2);
    HOOK_PRIMAL_FAINT(&flow, 0xa3);
    assert(!weather && ends == 2);
    HOOK_PRIMAL_GAIN(&flow, 0x8a);
    HOOK_PRIMAL_LOSE(&flow, 0x89);
    assert(!weather && ends == 3 && dispatched == 7);
    PrimalWeatherEnter(&flow, c);
    HOOK_PRIMAL_ROTATE(&flow, c, TRUE);
    assert(!weather && ends == 4);
    return 0;
}
