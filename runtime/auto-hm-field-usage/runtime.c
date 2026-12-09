#include <stddef.h>
#include <stdint.h>
#include "addresses.h"

#define CALL(address, type) ((type)(uintptr_t)(address))

enum {
    PARTY_SIZE = 6, FIRST_HM = 420, NO_MACHINE = 128, EGG = 0x4c, MOVE_1 = 0x36,
    MENU_END = 16, MENU_BACK = 6, MENU_CAPACITY = 8,
    FIELD_HMS = 0x100, FIRST_HM_CHOICE = 0x101,
    MENU_CHOICE_READY = 2, OVERFLOW_LABEL_CAPACITY = 64
};

typedef struct {
    uint16_t move;
    uint8_t event;
} HiddenMove;

// HM01 through HM06. The event is the native field action index.
static const HiddenMove hiddenMoves[] = {
    {15, 0}, {19, 4}, {57, 1}, {70, 3}, {127, 2}, {291, 10},
};
enum { HM_COUNT = sizeof(hiddenMoves) / sizeof(hiddenMoves[0]) };

static unsigned hiddenMoveIndex(unsigned move) {
    for (unsigned i = 0; i < HM_COUNT; ++i) {
        if (hiddenMoves[i].move == move) return i;
    }
    return HM_COUNT;
}

static unsigned monParam(void *mon, unsigned param) {
    return CALL(AH_MON_PARAM, unsigned (*)(void *, unsigned, void *))(mon, param, 0);
}

static unsigned ownedHmMachine(void *bag, unsigned index, unsigned heap) {
    unsigned item = FIRST_HM + index;
    if (!bag || !CALL(AH_HAS_ITEM, unsigned (*)(void *, unsigned, unsigned, unsigned))(bag, item, 1, heap))
        return NO_MACHINE;
    unsigned machine = CALL(AH_MACHINE_BIT, unsigned (*)(unsigned))(item);
    return machine < NO_MACHINE ? machine : NO_MACHINE;
}

static unsigned monCanUseMachine(void *mon, unsigned machine) {
    return mon && !monParam(mon, EGG) &&
        CALL(AH_CAN_LEARN, unsigned (*)(void *, unsigned))(mon, machine);
}

static unsigned firstHmUser(void *party, unsigned machine) {
    if (!party || machine == NO_MACHINE) return PARTY_SIZE;
    unsigned count = CALL(AH_PARTY_COUNT, unsigned (*)(void *))(party);
    for (unsigned i = 0; i < count && i < PARTY_SIZE; ++i) {
        void *mon = CALL(AH_PARTY_MEMBER, void *(*)(void *, unsigned))(party, i);
        if (monCanUseMachine(mon, machine)) return i;
    }
    return PARTY_SIZE;
}

static unsigned firstKnownUser(void *party, unsigned move) {
    unsigned count = CALL(AH_PARTY_COUNT, unsigned (*)(void *))(party);
    for (unsigned i = 0; i < count && i < PARTY_SIZE; ++i) {
        void *mon = CALL(AH_PARTY_MEMBER, void *(*)(void *, unsigned))(party, i);
        if (monParam(mon, EGG)) continue;
        for (unsigned slot = 0; slot < 4; ++slot) {
            if (monParam(mon, MOVE_1 + slot) == move) return i;
        }
    }
    return PARTY_SIZE;
}

static unsigned findFieldUser(void *gameData, unsigned move) {
    void *party = CALL(AH_GET_PARTY, void *(*)(void *))(gameData);
    unsigned index = hiddenMoveIndex(move);
    if (index == HM_COUNT) return firstKnownUser(party, move);
    void *bag = CALL(AH_GET_BAG, void *(*)(void *))(gameData);
    return firstHmUser(party, ownedHmMachine(bag, index, 4));
}

// Native callers still decide whether the terrain allows Surf or Waterfall.
unsigned AH_TERRAIN_HOOK(void *gameData, uint16_t move) {
    return findFieldUser(gameData, move);
}

// The script receives the same party index and uses its own prompt and cut-in.
unsigned AH_SCRIPT_HOOK(void *vm, void *env) {
    void *gameData = CALL(AH_SCRIPT_GAME, void *(*)(void *))(env);
    uint16_t *result = CALL(AH_SCRIPT_OUT, uint16_t *(*)(void *, void *))(vm, env);
    unsigned move = CALL(AH_SCRIPT_VALUE, unsigned (*)(void *, void *))(vm, env);
    *result = findFieldUser(gameData, move);
    return 0;
}

typedef struct {
    uint16_t capacity;
    uint16_t length;
    uint32_t magic;
    uint16_t text[];
} NativeString;

typedef struct {
    NativeString *label;
    uint16_t color;
    uint32_t type;
} NativeMenuEntry;

typedef struct {
    uint8_t count;
    uint16_t items[MENU_CAPACITY + 1];
    NativeMenuEntry entries[MENU_CAPACITY];
} NativeMenu;

_Static_assert(offsetof(NativeMenu, entries) == 0x14, "native menu entries");
_Static_assert(sizeof(NativeMenuEntry) == 12, "native menu entry size");

// The native menu frees its strings when it closes. Keep a copy of the one command
// that moves into the Field HMs submenu when the main menu is already full.
static struct {
    void *work;
    uint16_t command, color, length;
    uint32_t type;
    uint16_t text[OVERFLOW_LABEL_CAPACITY];
} overflow;

static void *loadPtr(void *base, unsigned offset) {
    return *(void **)((uint8_t *)base + offset);
}

static unsigned loadWord(void *base, unsigned offset) {
    return *(uint32_t *)((uint8_t *)base + offset);
}

static unsigned workHeap(void *work) {
    return *(uint16_t *)work;
}

static void *fieldPartyParams(void *work) {
    void *params = loadPtr(work, AH_WORK_PARAM);
    if (!params || loadWord(params, AH_PARAM_MODE) != 0 || ((uint8_t *)params)[AH_PARAM_EXIT] ||
        !loadPtr(params, AH_PARAM_ACTION + 8))
        return 0;
    return params;
}

static unsigned menuAllowsHm(void *params, void *mon, unsigned index, unsigned heap) {
    unsigned event = hiddenMoves[index].event;
    if (CALL(AH_CHECK_FIELD, unsigned (*)(unsigned, void *))(event, (uint8_t *)params + AH_PARAM_ACTION))
        return 0;
    unsigned machine = ownedHmMachine(loadPtr(params, 4), index, heap);
    return machine != NO_MACHINE && monCanUseMachine(mon, machine);
}

static void insertEntry(NativeMenu *menu, unsigned at, unsigned item, NativeString *label) {
    for (unsigned i = menu->count; i > at; --i) {
        menu->items[i] = menu->items[i - 1];
        menu->entries[i] = menu->entries[i - 1];
    }
    menu->items[at] = item;
    menu->entries[at].label = label;
    menu->entries[at].color = 0x35e0;
    menu->entries[at].type = 0;
    ++menu->count;
}

static void removeEntry(NativeMenu *menu, unsigned at) {
    CALL(AH_STRING_FREE, void (*)(NativeString *))(menu->entries[at].label);
    --menu->count;
    for (unsigned i = at; i < menu->count; ++i) {
        menu->items[i] = menu->items[i + 1];
        menu->entries[i] = menu->entries[i + 1];
    }
}

static NativeString *submenuLabel(unsigned heap) {
    static const uint16_t text[] = {'F', 'i', 'e', 'l', 'd', ' ', 'H', 'M', 's', 0xffff};
    unsigned length = sizeof(text) / sizeof(text[0]);
    NativeString *label = CALL(AH_STRING_CREATE, NativeString *(*)(unsigned, unsigned))(length, heap);
    if (!label) return 0;
    for (unsigned i = 0; i < length; ++i) label->text[i] = text[i];
    label->length = length - 1;
    return label;
}

static unsigned isMainMenu(const unsigned *items) {
    if (items[0] != 0 || items[1] != 1 || items[2] != 3 || (items[3] != 4 && items[3] != 5))
        return 0;
    // Menu Evolution can add Relearn (7) and Evolve (11) before Back.
    for (unsigned i = 4; i < 7; ++i) {
        if (items[i] == MENU_BACK) return items[i + 1] == MENU_END;
        if (items[i] != 7 && items[i] != 11) return 0;
    }
    return 0;
}

static unsigned saveOverflow(void *work, NativeMenu *menu) {
    // Keep the four base commands on the main menu. Any ready-made extra
    // command retains its original ID, text and color in the submenu.
    int row = menu->count - 2;
    while (row >= 0 && menu->items[row] <= MENU_BACK) --row;
    if (row < 0) return 0;
    NativeMenuEntry *entry = &menu->entries[row];
    NativeString *label = entry->label;
    if (!label || label->length >= OVERFLOW_LABEL_CAPACITY) return 0;
    overflow.work = work;
    overflow.command = menu->items[row];
    overflow.color = entry->color;
    overflow.type = entry->type;
    overflow.length = label->length;
    for (unsigned i = 0; i <= overflow.length; ++i) overflow.text[i] = label->text[i];
    removeEntry(menu, row);
    return 1;
}

static void appendOverflow(void *work, NativeMenu *menu, unsigned heap) {
    if (overflow.work != work) return;
    NativeString *label = CALL(AH_STRING_CREATE, NativeString *(*)(unsigned, unsigned))(overflow.length + 1, heap);
    if (!label) return;
    for (unsigned i = 0; i <= overflow.length; ++i) label->text[i] = overflow.text[i];
    label->length = overflow.length;
    unsigned row = menu->count - 1;
    insertEntry(menu, row, overflow.command, label);
    menu->entries[row].color = overflow.color;
    menu->entries[row].type = overflow.type;
}

static void buildHmMenu(void *work, NativeMenu *menu, void *params) {
    const unsigned back[] = {MENU_BACK, MENU_END};
    CALL(AH_SET_ITEMS, void (*)(void *, NativeMenu *, const unsigned *))(work, menu, back);
    if (!params) return;
    unsigned heap = workHeap(work);
    void *mon = loadPtr(work, AH_WORK_MON);
    void *names = CALL(AH_LOAD_MSG, void *(*)(unsigned, unsigned, unsigned, unsigned))(0, 2, AH_MOVE_NAMES_BANK, heap);
    if (names) {
        for (unsigned i = 0; i < HM_COUNT; ++i) {
            if (!menuAllowsHm(params, mon, i, heap)) continue;
            NativeString *label = CALL(AH_LOAD_STRING, NativeString *(*)(void *, unsigned))(names, hiddenMoves[i].move);
            if (label) insertEntry(menu, menu->count - 1, FIRST_HM_CHOICE + i, label);
        }
        CALL(AH_FREE_MSG, void (*)(void *))(names);
    }
    appendOverflow(work, menu, heap);
}

void AH_SET_ITEMS_HOOK(void *work, NativeMenu *menu, const unsigned *items) {
    void *params = fieldPartyParams(work);
    if (items[0] == FIELD_HMS) {
        buildHmMenu(work, menu, params);
        return;
    }
    CALL(AH_SET_ITEMS, void (*)(void *, NativeMenu *, const unsigned *))(work, menu, items);
    if (!params || !isMainMenu(items)) return;
    overflow.work = 0;
    void *mon = loadPtr(work, AH_WORK_MON);
    if (!mon || monParam(mon, EGG)) return;
    for (unsigned row = 0; row < menu->count;) {
        unsigned slot = menu->items[row] - MENU_END;
        if (slot < 4) {
            if (hiddenMoveIndex(monParam(mon, MOVE_1 + slot)) != HM_COUNT) {
                removeEntry(menu, row);
                continue;
            }
        }
        ++row;
    }
    unsigned heap = workHeap(work);
    for (unsigned i = 0; i < HM_COUNT; ++i) {
        if (!menuAllowsHm(params, mon, i, heap)) continue;
        NativeString *label = submenuLabel(heap);
        if (!label) return;
        if (menu->count == MENU_CAPACITY && !saveOverflow(work, menu)) {
            CALL(AH_STRING_FREE, void (*)(NativeString *))(label);
            return;
        }
        insertEntry(menu, 1, FIELD_HMS, label);
        return;
    }
}

void AH_CHOOSE_HOOK(void *work) {
    // Intercept ready HM choices before the game's menu update reaches the
    // lower-level selection call used by Menu Evolution and Learnset Viewer.
    if (((uint8_t *)work)[AH_WORK_MENU_STATE] != MENU_CHOICE_READY) {
        CALL(AH_UPDATE_MENU, void (*)(void *))(work);
        return;
    }
    uint32_t *choice = (uint32_t *)((uint8_t *)work + AH_WORK_CHOICE);
    if (*choice == FIELD_HMS) {
        void *params = fieldPartyParams(work);
        if (params) {
            const unsigned items[] = {FIELD_HMS, MENU_END};
            CALL(AH_CLOSE_MENU, void (*)(void *))(work);
            CALL(AH_DIM_MENU, void (*)(void *))(work);
            CALL(AH_OPEN_MENU, void (*)(void *, NativeMenu *, const unsigned *))(work, loadPtr(work, AH_WORK_MENU), items);
            return;
        }
        *choice = MENU_BACK;
    } else if (*choice >= FIRST_HM_CHOICE && *choice < FIRST_HM_CHOICE + HM_COUNT) {
        unsigned i = *choice - FIRST_HM_CHOICE;
        void *params = fieldPartyParams(work);
        unsigned slot = loadWord(work, AH_WORK_SLOT);
        if (params && slot < PARTY_SIZE && menuAllowsHm(params, loadPtr(work, AH_WORK_MON), i, workHeap(work))) {
            CALL(AH_CLOSE_MENU, void (*)(void *))(work);
            *(uint32_t *)((uint8_t *)params + AH_PARAM_INDEX) = slot;
            *(uint32_t *)((uint8_t *)params + AH_PARAM_RESULT) = hiddenMoves[i].event + 11;
            ((uint8_t *)work)[0x0c] = 19;
            return;
        }
        *choice = MENU_BACK;
    }
    CALL(AH_UPDATE_MENU, void (*)(void *))(work);
}
