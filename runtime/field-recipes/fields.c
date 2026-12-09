#include <stdint.h>

typedef uint32_t Word;
typedef uint8_t Byte;
typedef struct { Byte action, type; uint16_t value; } Rule;
typedef struct {
    uint16_t first, count, duration, animation, startMessage, endMessage;
} Field;
typedef struct { uint16_t id, field; } Setter;
typedef void (*Callback)(void *, void *, Byte, Word *);
typedef struct { Word event; Callback callback; } Event;

enum { INIT, REGISTER, GET, MULTIPLY, MON, STAT, TYPES, HAS_TYPE, FIELD_ACTIVE,
       SIMULATING, MATCHUP, PUSH, POP, MESSAGE, POSITION, DISPLAY, WEATHER_RATIO, REWRITE, WEATHER, CATEGORY, TYPE1, TYPE2, MOVE_PARAM_OFFSET };
const volatile Word FieldApi[23] = {0};
#define CALL(index, signature) ((signature)(uintptr_t)FieldApi[index])
#define VAR(id) CALL(GET, Word (*)(Word))(id)
#define BATTLE_MON(flow,id) CALL(MON, void *(*)(void *,Byte))(flow,id)
#define ATTRIBUTE(mon,id) CALL(STAT, Word (*)(void *,Word))(mon,id)
const volatile struct {
    uint16_t moves, abilities, events, nativeMask;
    Field fields[80];
    Setter setters[256];
    Rule rules[256];
} FieldBook = {0};
const volatile Event *FieldEvents = (const Event *)1;
static Word *observer;
static Byte active, turns, damageWeather, readingWeather;
enum { ALWAYS_HIT=5, ATTACK, DEFENSE, SPECIAL_ATTACK, SPECIAL_DEFENSE, SPEED };
// One mask per new modifier, limited to types that have a weather rule.
const volatile Word FieldWeatherTypes[6]={0};

static int matchesType(void *mon, Byte type) {
    return type == 255 || CALL(HAS_TYPE, Word (*)(Word,Word))(
        CALL(TYPES,Word (*)(void *))(mon),type);
}
static void announce(void *flow, Byte owner, unsigned message) {
    if (!message) return;
    Byte *work = CALL(PUSH, Byte *(*)(void *,Word,Byte))(flow,4,owner);
    if (work) {
        CALL(MESSAGE, void (*)(void *,Word,Word))(work+4,2,message);
        CALL(POP,void (*)(void *,void *))(flow,work);
    }
}
static int simulated(void *flow) {
    return CALL(SIMULATING,Word (*)(void *))(flow) || CALL(MATCHUP,Word (*)(void *))(flow);
}
static void startField(void *flow, Word owner, Word next, Word sourceMove) {
    if (next<16 || next>=80 || owner>=24 || simulated(flow)) return;
    if (active == next) return;
    if (active) announce(flow,owner,FieldBook.fields[active].endMessage);
    active = next;
    observer[7] = next;
    const volatile Field *field = &FieldBook.fields[next];
    turns = field->duration;
    if (field->animation && (field->animation != sourceMove)) {
        Word pos = CALL(POSITION,Word (*)(void *,Byte))(flow,owner);
        if (pos < 6) CALL(DISPLAY,void (*)(void *,Word,...))(
            *(void **)((Byte *)flow+12),0x30,pos,pos,(Word)field->animation,0u,0u);
    }
    announce(flow,owner,field->startMessage);
}
static void activate(void *flow, Byte owner, Word source, int ability) {
    unsigned lo = ability ? FieldBook.moves : 0;
    unsigned end = lo + (ability ? FieldBook.abilities : FieldBook.moves);
    unsigned hi = end;
    while (lo < hi) {
        unsigned mid = (lo + hi) / 2;
        if (FieldBook.setters[mid].id < source) lo = mid+1;
        else hi = mid;
    }
    if (lo == end || FieldBook.setters[lo].id != source || simulated(flow)) return;
    Byte next = FieldBook.setters[lo].field;
    startField(flow,owner,next,ability ? 0 : source);
}
void FieldMove(void *item,void *flow,Byte owner,Word *work) {
    Byte user = VAR(2);
    if (user < 24) activate(flow,user,VAR(0x12),0);
}
void FieldAbility(void *item,void *flow,Byte owner,Word *work) {
    Byte user = VAR(2);
    if (user < 24) activate(flow,user,ATTRIBUTE(BATTLE_MON(flow,user),17),1);
}
static Word portion(Word hp, unsigned divisor) {
    // HP is a u16. Long division avoids an imported compiler library on ARM9.
    Word result=0, remainder=0;
    for (int bit=15;bit>=0;--bit) {
        remainder=(remainder<<1)|((hp>>bit)&1);
        if (remainder>=divisor) { remainder-=divisor; result|=1u<<bit; }
    }
    return result ? result : 1;
}
static void evaluate(unsigned index, void *flow, Byte user, void *mon, int damage, Word moveType) {
    const volatile Field *field = &FieldBook.fields[index];
    for (unsigned i=field->first;i<field->first+field->count;i++) {
        const volatile Rule *rule=&FieldBook.rules[i];
        if (damage) {
            if ((rule->action==1 && (rule->type==255 || rule->type==moveType)) ||
                (rule->action==2 && matchesType(mon,rule->type)))
                CALL(MULTIPLY,void (*)(Word,Word))(0x35,rule->value);
        } else if ((rule->action==3 || rule->action==4) && matchesType(mon,rule->type)) {
            int heal=rule->action==4;
            Word hp=ATTRIBUTE(mon,13),max=ATTRIBUTE(mon,14);
            if (!hp || (heal && hp==max)) continue;
            Byte *record=CALL(PUSH,Byte *(*)(void *,Word,Byte))(flow,heal?5:7,user);
            if (record) {
                *(uint16_t *)(record+4)=portion(max,rule->value);
                record[6]=user;
                CALL(POP,void (*)(void *,void *))(flow,record);
            }
        }
    }
}
static void runField(void *flow,int damage) {
    Byte user=VAR(damage?3:2);
    if (user>=24 || (!damage && simulated(flow))) return;
    void *mon=BATTLE_MON(flow,user);
    Word moveType=damage?VAR(0x16):0;
    if (active) evaluate(active,flow,user,mon,damage,moveType);
    for (unsigned i=1;i<=7;i++) if ((FieldBook.nativeMask&(1u<<i)) &&
        CALL(FIELD_ACTIVE,Word (*)(Word))(i)) evaluate(i,flow,user,mon,damage,moveType);
}
void FieldDamage(void *item,void *flow,Byte owner,Word *work) {
    runField(flow,1);
    if (damageWeather>=1 && damageWeather<=4) {
        Byte user=VAR(3);
        if(user<24) evaluate(8+damageWeather,flow,user,BATTLE_MON(flow,user),1,VAR(0x16));
    }
}
Word FieldWeatherRatio(Word weather,Word moveType) {
    damageWeather=weather;
    return CALL(WEATHER_RATIO,Word (*)(Word,Word))(weather,moveType);
}
// Types are read at the calculation that uses them. Accuracy uses the live
// MoveParam after type conversion. Defensive modifiers use the defender.
static void applyModifier(unsigned field, unsigned action, Word types) {
    const volatile Field *f=&FieldBook.fields[field];
    for (unsigned i=f->first; i<f->first+f->count; ++i) {
        const volatile Rule *rule=&FieldBook.rules[i];
        if (rule->action!=action || (rule->type!=255 && !(types & (1u<<rule->type)))) continue;
        if (action==ALWAYS_HIT) {
            CALL(REWRITE,Word (*)(Word,Word))(0x51,1);
            return;
        }
        CALL(MULTIPLY,void (*)(Word,Word))(0x35,rule->value);
    }
}
static void fieldModifier(void *flow, unsigned action, Word types) {
    if (active) applyModifier(active,action,types);
    for (unsigned i=1;i<=7;i++) if ((FieldBook.nativeMask&(1u<<i)) &&
        CALL(FIELD_ACTIVE,Word (*)(Word))(i)) applyModifier(i,action,types);
    if (readingWeather || !(types & FieldWeatherTypes[action-ALWAYS_HIT])) return;
    readingWeather=1;
    Word weather=CALL(WEATHER,Word (*)(void *))(flow);
    readingWeather=0;
    if (weather>=1 && weather<=4) applyModifier(8+weather,action,types);
}
void FieldAccuracy(void *item,void *flow,Byte owner,Word *work) {
    const Byte *param=*(Byte **)((Byte *)flow+FieldApi[MOVE_PARAM_OFFSET]);
    if (param && param[6]<32) fieldModifier(flow,ALWAYS_HIT,1u<<param[6]);
}
static void statModifier(void *flow, Word user, Word action) {
    if (user>=24) return;
    Word pair=CALL(TYPES,Word (*)(void *))(BATTLE_MON(flow,user));
    Word first=CALL(TYPE1,Word (*)(Word))(pair), second=CALL(TYPE2,Word (*)(Word))(pair);
    Word types=(first<32?1u<<first:0) | (second<32?1u<<second:0);
    fieldModifier(flow,action,types);
}
void FieldAttack(void *item,void *flow,Byte owner,Word *work) {
    Word category=CALL(CATEGORY,Word (*)(Word))(VAR(0x12));
    if (category==1 || category==2) statModifier(flow,VAR(3),category==1?ATTACK:SPECIAL_ATTACK);
}
void FieldDefense(void *item,void *flow,Byte owner,Word *work) {
    Word category=VAR(0x1a);
    if (category==1 || category==2) statModifier(flow,VAR(4),category==1?DEFENSE:SPECIAL_DEFENSE);
}
void FieldSpeed(void *item,void *flow,Byte owner,Word *work) {
    statModifier(flow,VAR(2),SPEED);
}
void FieldResidual(void *item,void *flow,Byte owner,Word *work) { runField(flow,0); }
void FieldWeatherResidual(void *item,void *flow,Byte owner,Word *work) {
    Word weather=VAR(0x39),user=VAR(2);
    if(weather>=1 && weather<=4 && user<24 && !simulated(flow))
        evaluate(8+weather,flow,user,BATTLE_MON(flow,user),0,0);
}
void FieldTurn(void *item,void *flow,Byte owner,Word *work) {
    if (VAR(2)==31 && active && turns && !simulated(flow) && !--turns) {
        announce(flow,31,FieldBook.fields[active].endMessage);
        active=0;
        observer[7]=0;
    }
}
__attribute__((used,noinline)) void FieldSetup(void) {
    active=turns=damageWeather=readingWeather=0;
    observer=0;
    // Even a permanent field with no rules can be set and tested by recipes.
    observer=CALL(REGISTER,void *(*)(Word,Word,Word,Word,Word,const volatile Event *,Word))(
        3,65532,7,0,31,FieldEvents,FieldBook.events);
    if (observer) { observer[7]=0; observer[8]=0x464c4452; observer[9]=(Word)(uintptr_t)startField; }
}
__attribute__((naked)) void FieldInit(void) {
    __asm__ volatile("push {r0-r4,lr}\n bl FieldSetup\n pop {r0-r3}\n ldr r4,=FieldApi\n ldr r4,[r4]\n blx r4\n pop {r4,pc}");
}
