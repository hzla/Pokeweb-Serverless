// Optional BW2 battle extension. The config and the records below exist only
// in the Terastallization build. Activation and usage are battle-local.
// The shard menu owns the individual type override in PK5 byte 0x85.
#define TERA_CHOICE 31
#define TERA_LIMIT 128
#define TERA_TYPES 18
#define TYPE_A(m) (*(u8 *)((u8 *)(m)+0xf8))
#define TYPE_B(m) (*(u8 *)((u8 *)(m)+0xf9))
typedef struct { u16 key; u8 type, slot; } TeraRule;
// One record per opted-in trainer. Each position can override the team default.
#define TERA_INHERIT 253
#define TERA_TRAINER_ENABLED 0x80
#define TERA_NATURAL 255
typedef struct { u16 key; u8 fallback, slots[6], permissions; } TeraTrainer;
typedef struct {
    u32 magic;
    u16 orb, message, blast, types, overrides, trainers;
    u16 effects[TERA_TYPES];
    TeraRule bySpecies[TERA_LIMIT];
    TeraTrainer byTrainer[TERA_LIMIT];
    u16 shards[TERA_TYPES];
} TeraConfig;
_Static_assert(sizeof(TeraConfig) == 1880, "Tera table must match teraConfig.ts");
__attribute__((used, section(".data.pw_tera_config"))) TeraConfig gPwTera = { .magic = 0x41524554 }; // TERA
typedef struct {
    u8 active, type, a, b;
    u8 queue, visible, position, retry;
    u32 pid;
    u16 species, age;
} TeraState;
static TeraState sTera[MON_IDS];
static u8 sTeraUsed;
static u8 sTeraOrb;
static u8 sTeraClient;
static u8 sTeraButton;
static u8 sTeraVisual;
u16 GetClientTrainerID(void *,u8);
u32 BattleRandom(u32 limit);
void BattleMon_ClearForSwitchIn(BattleMon *);
void Clear_ForFainted(BattleMon *);
u32 GetBattleMonStat(const BattleMon *,u32);
s32 PML_MoveGetParam(u16,u32);
u16 PML_MoveGetBasePower(u16);
void BtlvEffect_Main(void);
void *BtlvEffect_GetMcss(void);
void MCSS_BlendPalette(void *,void *,u8,u32);
typedef struct { u16 move, original, pair; u8 type,pad; u32 category,target,flags; } TeraMove;
u32 ServerEvent_SameTypeAttackBonus(BtlServerFlow *, BattleMon *,u8);
u16 ServerEvent_GetMovePower(BtlServerFlow *, BattleMon *,BattleMon *,const TeraMove *);
void ServerEvent_RewriteMoveType(BtlServerFlow *,BattleMon *,TeraMove *);
static TeraState *TeraOf(BattleMon *m) {
    if (!m || MON_ID(m)>=MON_IDS || !sTera[MON_ID(m)].active) return NULL;
    return &sTera[MON_ID(m)];
}
static BOOL TeraAvailable(BattleMon *m) {
    return gPwTera.orb && m && MON_SRC(m) && MON_ID(m)<MON_IDS && MON_HP(m) && !TeraOf(m)
        && !sRecords[MON_ID(m)].active && !(sTeraUsed & (1<<TrainerOf(m)));
}
static BOOL HasOrb(BtlvCore *core) {
    if (!gPwTera.orb) return FALSE;
    if (!sTeraOrb) {
        void *bag=GetBagSave(CORE_MAIN_MODULE(core));
        sTeraOrb=bag && BagSave_CheckAmount(bag,gPwTera.orb,1,HEAPID_BATTLE) ? 1 : 2;
    }
    return sTeraOrb==1;
}
static u8 NaturalTera(BattleMon *m) {
    u8 stored=PokeParty_GetParam(MON_SRC(m),0x9b,NULL)&31;
    if (stored && stored<=gPwTera.types) return stored-1;
    u16 species=PokeParty_GetParam(MON_SRC(m),5,NULL);
    for (int i=0;i<gPwTera.overrides && i<TERA_LIMIT;i++) {
        TeraRule *rule=&gPwTera.bySpecies[i];
        if (rule->key==species) return rule->type;
    }
    return PokeParty_GetParam(MON_SRC(m),0xae,NULL);
}
static int TrainerTera(BtlServerFlow *flow,BattleMon *m) {
    u16 trainer=GetClientTrainerID(FLOW_MAIN_MODULE(flow),TrainerOf(m));
    if (!trainer || IsWildOpponent(flow,MON_ID(m))) return -1;
    // IDs are grouped in sixes by side and party. The opposing trainer
    // in a local battle is client 1 but owns IDs 12..17.
    u8 slot=MON_ID(m)%6;
    for (int i=0;i<gPwTera.trainers && i<TERA_LIMIT;i++) {
        const TeraTrainer *rule=&gPwTera.byTrainer[i];
        if (rule->key!=trainer) continue;
        if (!(rule->permissions & TERA_TRAINER_ENABLED) || !(rule->permissions & (1u << slot))) return -1;
        u8 type=rule->slots[slot];
        if (type==TERA_INHERIT) type=rule->fallback;
        if (type==TERA_NATURAL) type=NaturalTera(m);
        if (type>=gPwTera.types || type>=TERA_TYPES || !gPwTera.effects[type]) return -1;
        return type;
    }
    return -1;
}

#include "tera_ai.h"

static void Terastallize(BtlServerFlow *flow,BattleMon *m,u8 type) {
    if (type>=gPwTera.types || type>=TERA_TYPES || !gPwTera.effects[type]) return;
    u32 id=MON_ID(m),args[]={id,type};
    TeraState *t=&sTera[id];
    t->type=type; t->a=TYPE_A(m); t->b=TYPE_B(m);
    t->pid=PokeParty_GetParam(MON_SRC(m),0,NULL);
    t->species=MON_SPECIES(m);
    t->queue=t->active=1;
    TYPE_A(m)=TYPE_B(m)=type;
    sTeraUsed|=1<<TrainerOf(m);
    sSelection[id]=0;
    // Each message has player, wild and opposing trainer variants. BW2
    // substitutes the battler's display name and the selected type.
    if (gPwTera.message) ServerDisplay_SetMessage(flow,gPwTera.message,1,args);
    // Reuse the local form-change display command. Its client handler consumes
    // our pending entry before the game can change a form or reroll stats.
    BtlServerCmdQueue_Put(FLOW_QUEUE(flow),0x4f,id,MON_FORM(m));
    if (gPwTera.message) ServerDisplay_SetMessage(flow,gPwTera.message+3,2,args);
}
static BOOL ConsumeTera(BattleMon *m) {
    TeraState *t=TeraOf(m);
    if (!t || !t->queue) return FALSE;
    t->queue=0; sTeraClient=1+MON_ID(m);
    TYPE_A(m)=TYPE_B(m)=t->type;
    return TRUE;
}
// Split at the retail type query so Transform, form resets, and Roost cannot
// replace a Tera defensive type. Keep retail Roost behavior for everyone else.
void HOOK_TERA_TYPES(BattleMon *m,u8 *a,u8 *b) {
    TeraState *t=TeraOf(m);
    if (t) { *a=*b=t->type; return; }
    u8 x=TYPE_A(m),y=TYPE_B(m),none=gPwTera.types;
    if (CheckCondition(m,0x18)) {
        if (x==2) x=none;
        if (y==2) y=none;
    }
    if (x==none) x=y==none?0:y;
    if (y==none) y=x;
    *a=x; *b=y;
}
void HOOK_TERA_CHANGE_TYPE(BattleMon *m,u16 pair) {
    if (!TeraOf(m)) { TYPE_A(m)=pair>>8; TYPE_B(m)=pair; }
}
void HOOK_TERA_SWITCH(BattleMon *m) {
    BattleMon_ClearForSwitchIn(m);
    TeraState *t=TeraOf(m);
    if (!t) return;
    t->a=TYPE_A(m); t->b=TYPE_B(m);
    TYPE_A(m)=TYPE_B(m)=t->type;
}
void HOOK_TERA_FAINT(BattleMon *m) {
    TeraState *t=TeraOf(m);
    if (t) {
        t->active=t->visible=t->queue=0;
        TYPE_A(m)=PokeParty_GetParam(MON_SRC(m),0xae,NULL);
        TYPE_B(m)=PokeParty_GetParam(MON_SRC(m),0xaf,NULL);
    }
    Clear_ForFainted(m);
}
u32 HOOK_TERA_STAB(BtlServerFlow *flow,BattleMon *m,u8 type) {
    TeraState *t=TeraOf(m);
    u32 ratio=ServerEvent_SameTypeAttackBonus(flow,m,type);
    if (!t) return ratio;
    BOOL original=type==t->a || type==t->b;
    if (type!=t->type) return original?0x1800:ratio;
    if (!original) return ratio;
    return ratio==0x2000?0x2400:0x2000;
}
static BOOL VariablePower(u16 id) {
    switch (id) {
    case 67: case 69: case 101: case 149: case 162: case 175: case 179:
    case 216: case 217: case 218: case 222: case 237: case 243: case 255:
    case 283: case 284: case 323: case 360: case 363: case 368: case 374:
    case 378: case 386: case 447: case 462: case 484: case 486: case 500:
    case 535: return TRUE;
    default: return FALSE;
    }
}
u16 HOOK_TERA_POWER(BtlServerFlow *flow,BattleMon *m,BattleMon *foe,const TeraMove *p) {
    u16 value=ServerEvent_GetMovePower(flow,m,foe,p);
    TeraState *t=TeraOf(m);
    if (!t || t->type!=p->type || !value || value>=60 || VariablePower(p->move)
        || PML_MoveGetParam(p->move,6)>0 || PML_MoveGetParam(p->move,8)>1
        || p->move==167 || p->move==251 || p->move==530) return value;
    return 60;
}
void HOOK_TERA_BLAST(BtlServerFlow *flow,BattleMon *m,TeraMove *p) {
    ServerEvent_RewriteMoveType(flow,m,p);
    TeraState *t=TeraOf(m);
    if (t && gPwTera.blast && p->move==gPwTera.blast) {
        p->type=t->type;
        p->category=*(u16 *)((u8 *)m+0xee)>*(u16 *)((u8 *)m+0xf2)?1:2;
    }
}
#include "tera_visual.h"
