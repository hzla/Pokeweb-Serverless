#include <stdint.h>

typedef struct GameData GameData;
typedef struct PartyPkm PartyPkm;
typedef struct PokeParty PokeParty;
typedef struct BoxSaveAccessor BoxSaveAccessor;
typedef struct BoxPkm BoxPkm;
typedef struct Pokedex Pokedex;

// The same creation parameters and defaults used by the retail party gift.
typedef struct {
    uint16_t heap_id;
    uint16_t padding;
    uint32_t species, form, level, item, ability, sex, shiny, ball, hidden_ability;
} GiftParams;

#ifdef BLACK2
#define ADDR(w2, b2) (b2)
#else
#define ADDR(w2, b2) (w2)
#endif
#define CALL(w2, b2, result, ...) ((result (*)(__VA_ARGS__))(ADDR(w2, b2) | 1u))
#define ReadVar CALL(0x02154928, 0x021548e8, uint16_t *, void *, void *)
#define ReadAny CALL(0x02154950, 0x02154910, uint16_t, void *, void *)
#define GetGameData CALL(0x021551b4, 0x02155174, GameData *, void *)
#define GetHeap CALL(0x0215519c, 0x0215515c, uint16_t, void *)
#define HeapAvailable CALL(0x02039fbc, 0x02039f90, uint32_t, uint16_t)
#define MakeGift CALL(0x021572f0, 0x021572b0, PartyPkm *, GameData *, GiftParams *)
#define FreeGift CALL(0x0203a278, 0x0203a24c, void, PartyPkm *)
#define SetNature CALL(0x0201d60c, 0x0201d5e0, void, PartyPkm *, uint32_t)
#define SetParam CALL(0x0201cd48, 0x0201cd1c, void, PartyPkm *, uint32_t, uint32_t)
#define SetMove CALL(0x0201d250, 0x0201d224, void, PartyPkm *, uint16_t, uint8_t)
#define RecalcStats CALL(0x0201d620, 0x0201d5f4, void, PartyPkm *)
#define GetParty CALL(0x0201735c, 0x0201735c, PokeParty *, GameData *)
#define PartyCount CALL(0x0201fe24, 0x0201fdf8, int, PokeParty *)
#define PartyCapacity CALL(0x0201fe20, 0x0201fdf4, int, PokeParty *)
#define AddToParty CALL(0x0201fd98, 0x0201fd6c, int, PokeParty *, PartyPkm *)
#define GetBoxes CALL(0x02017364, 0x02017364, BoxSaveAccessor *, GameData *)
#define AsBoxPokemon CALL(0x0201d650, 0x0201d624, BoxPkm *, PartyPkm *)
#define AddToBox CALL(0x02007794, 0x02007794, int, BoxSaveAccessor *, BoxPkm *)
#define GetDex CALL(0x0200d190, 0x0200d190, Pokedex *, GameData *)
#define RegisterGift CALL(0x0200d568, 0x0200d568, void, Pokedex *, PartyPkm *)

enum { FAILED, PARTY, PC };
enum { KEEP_GENERATED = 0x3fff, HP_IV_FIELD = 70, LAST_RETAIL_SPECIES = 649, LAST_RETAIL_MOVE = 559 };

int ScriptPokeAdd(void *vm, void *env) {
    uint16_t *result = ReadVar(vm, env);
    const uint16_t species = ReadAny(vm, env);
    const uint16_t level = ReadAny(vm, env);
    const uint16_t nature = ReadAny(vm, env);
    uint16_t ivs[6], moves[4];

    for (unsigned i = 0; i < 6; ++i) ivs[i] = ReadAny(vm, env);
    for (unsigned i = 0; i < 4; ++i) moves[i] = ReadAny(vm, env);
    if (!result) return 0;
    *result = FAILED;
    if (!species || species > LAST_RETAIL_SPECIES || !level || level > 100
        || (nature > 24 && nature != KEEP_GENERATED)) return 0;
    for (unsigned i = 0; i < 6; ++i)
        if (ivs[i] > 31 && ivs[i] != KEEP_GENERATED) return 0;
    for (unsigned i = 0; i < 4; ++i)
        if (moves[i] > LAST_RETAIL_MOVE && moves[i] != KEEP_GENERATED) return 0;

    GameData *data = GetGameData(env);
    const uint16_t heap = GetHeap(env);
    // The retail constructor assumes its temporary Pokémon allocation succeeds.
    if (!data || HeapAvailable(heap) < 0x200) return 0;
    GiftParams params = { heap, 0, species, 0, level, 0, 2, 2, 2, 4, 0 };
    PartyPkm *pokemon = MakeGift(data, &params);
    if (!pokemon) return 0;

    if (nature != KEEP_GENERATED) SetNature(pokemon, nature);
    for (unsigned i = 0; i < 6; ++i)
        if (ivs[i] != KEEP_GENERATED) SetParam(pokemon, HP_IV_FIELD + i, ivs[i]);
    for (unsigned i = 0; i < 4; ++i)
        if (moves[i] != KEEP_GENERATED) SetMove(pokemon, moves[i], i);
    RecalcStats(pokemon);

    PokeParty *party = GetParty(data);
    if (PartyCount(party) < PartyCapacity(party)) {
        if (AddToParty(party, pokemon)) *result = PARTY;
    } else if (AddToBox(GetBoxes(data), AsBoxPokemon(pokemon))) {
        *result = PC;
    }
    if (*result != FAILED) RegisterGift(GetDex(data), pokemon);
    FreeGift(pokemon);
    return 0;
}
