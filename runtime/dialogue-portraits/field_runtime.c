#include <stdbool.h>
#include <stdint.h>

typedef struct ArcTool ArcTool;
typedef struct Unit Unit;
typedef struct Actor Actor;
typedef struct {
    int16_t x, y;
    uint16_t sequence;
    uint8_t priority, bg_priority;
} ActorSetup;

#define CALL(address, result, ...) ((result (*)(__VA_ARGS__))(address))
#define Read16 CALL(0x020159e9, uint16_t, void *)
#define ScriptWork CALL(0x021551c5, void *, void *)
#define ScriptActors CALL(0x021551bd, void *, void *)
#define FindActor CALL(0x02167a55, const uint8_t *, void *, unsigned)
#define FieldWork CALL(0x02153ee9, void **, void *)
#define FieldHeap CALL(0x02180501, uint16_t, void *)
#define OpenArchive CALL(0x0204aa5d, ArcTool *, unsigned, unsigned)
#define ArchiveCount CALL(0x0204adad, unsigned, ArcTool *)
#define CloseArchive CALL(0x0204ab39, void, ArcTool *)
#define LoadChars CALL(0x0204b849, unsigned, ArcTool *, unsigned, int, unsigned, unsigned)
#define CharsAddress CALL(0x0204bbad, unsigned, unsigned, int)
#define FreeChars CALL(0x0204b9b9, void, unsigned)
#define LoadPalette CALL(0x0204bbcd, unsigned, ArcTool *, unsigned, unsigned, unsigned, unsigned)
#define FreePalette CALL(0x0204bcfd, void, unsigned)
#define LoadCells CALL(0x0204be0d, unsigned, ArcTool *, unsigned, unsigned, unsigned)
#define FreeCells CALL(0x0204be91, void, unsigned)
#define CreateUnit CALL(0x0204bf49, Unit *, unsigned, unsigned, unsigned)
#define DeleteUnit CALL(0x0204bfc5, void, Unit *)
#define CreateActor CALL(0x0204c06d, Actor *, Unit *, unsigned, unsigned, unsigned, const ActorSetup *, unsigned, unsigned)
#define DeleteActor CALL(0x0204c135, void, Actor *)
#define SetActorVisible CALL(0x0204c151, void, Actor *, int)
#define SetActorFlip CALL(0x0204c2dd, void, Actor *, unsigned, int)
#define GetExtBanks CALL(0x02076f25, unsigned, void)
#define GetLcdcBanks CALL(0x02076f3d, unsigned, void)
#define SetExtBanks CALL(0x02076821, void, unsigned)
#define ResetExtBanks CALL(0x02076cad, unsigned, void)
#define DisableExtBanks CALL(0x02076e49, unsigned, void)
#define SetupMessage CALL(0x021a8e01, int, void *, void *, unsigned, unsigned, unsigned)
#define CloseActorMessage CALL(0x021a9131, int, void *, void *)
#define CloseAllMessages CALL(0x021a9739, int, void *, void *)
#define FreeVm CALL(0x020158f9, void, void *)
#define DeleteCellSystem CALL(0x0204b785, void, void)
#define OpenYesNo CALL(0x02188115, void *, void *, unsigned)
#define OpenScriptList CALL(0x02155435, void, void *)
#define OpenChoiceWindow CALL(0x0218a639, void *, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned)
#define DeleteChoiceWindow CALL(0x0218a6a9, void, void *)

enum {
    BANK_F = 32, SPRITE_ARCHIVE = 50, STATIC_ANIMATION = 4, MAIN = 0,
    PLAYER_ID = 255, FACE_LEFT = 2, SCREEN_TILES = 32,
    PORTRAIT_TOP = 66, PORTRAIT_BOTTOM = 146, PORTRAIT_CENTER_Y = 106,
    RIGHT_CENTER = 168, LEFT_MARGIN = 8, HORIZONTAL = 1
};
#define BANK_F_CONTROL (*(volatile uint8_t *)0x04000245)
#define BANK_F_LCDC ((volatile uint16_t *)0x06890000)
#define MAIN_DISPCNT (*(volatile uint32_t *)0x04000000)

static struct {
    void *owner;
    void *env;
    Unit *unit;
    Actor *actor;
    void *covering_window;
    unsigned chars, palette, cells, member;
    int screen_left, screen_right;
    bool was_lcdc, on_left, opening_choice;
    uint16_t saved_palette[256];
} portrait;

static unsigned read_u16(const uint8_t *data, unsigned offset) {
    return *(const uint16_t *)(data + offset);
}

static bool approached_from_right(void *env, const uint8_t *work) {
    const uint8_t *target = *(const uint8_t *const *)(work + 8);
    void *actors = ScriptActors(env);
    const uint8_t *player = actors ? FindActor(actors, PLAYER_ID) : 0;
    return target && player && target != player
        && read_u16(player, 0x18) == FACE_LEFT
        && read_u16(player, 0x40) == read_u16(target, 0x40)
        && (int16_t)read_u16(player, 0x3c) > (int16_t)read_u16(target, 0x3c);
}

static const uintptr_t *cell_records(const uint8_t *system) {
    return *(const uintptr_t *const *)(system + 0x114);
}

// Retail's cell loader requires an available record and does not check on exhaustion.
static bool has_cell_slot(void) {
    const uint8_t *system = *(uint8_t *const *)0x0214197c;
    if (!system) return false;
    const uintptr_t *records = cell_records(system);
    unsigned count = read_u16(system, 0x11c);
    for (unsigned i = 0; i < count; ++i) if (records[i * 5 + 4]) return true;
    return false;
}

// Derive the occupied columns from the native 32x16 OBJ pieces. Their
// transparent padding gives the choice-window frame a little clearance.
static void portrait_bounds(unsigned id, int *left, int *right) {
    const uint8_t *system = *(uint8_t *const *)0x0214197c;
    const uint8_t *cell = (const uint8_t *)cell_records(system)[id * 5];
    *left = -80;
    *right = 80;
    if (!cell || *(const uint32_t *)cell != 0x4e434552) return; // RECN
    unsigned size = *(const uint32_t *)(cell + 8);
    if (size < 62 || read_u16(cell, 24) != 1) return;
    unsigned count = read_u16(cell, 48);
    if (!count || count > 25 || size < 56 + count * 6) return;
    int min = 80, max = -80;
    for (unsigned i = 0; i < count; ++i) {
        unsigned offset = 56 + i * 6;
        unsigned attr = read_u16(cell, offset + 2);
        int x = (int)(attr & 255) - (int)(attr & 256);
        if (read_u16(cell, offset) >> 8 != 0x60 || attr >> 9 != 0x40 || x < -80 || x > 48) return;
        if (x < min) min = x;
        if (x + 32 > max) max = x + 32;
    }
    *left = min;
    *right = max;
}

static void release_bank(void) {
    ResetExtBanks();
    for (unsigned i = 0; i < 256; ++i) BANK_F_LCDC[i] = portrait.saved_palette[i];
    if (!portrait.was_lcdc) {
        SetExtBanks(BANK_F);
        DisableExtBanks();
    }
}

static void clear_portrait(void) {
    if (!portrait.owner) return;
    DeleteActor(portrait.actor);
    DeleteUnit(portrait.unit);
    FreeCells(portrait.cells);
    FreeChars(portrait.chars);
    FreePalette(portrait.palette);
    release_bank();
    portrait.owner = 0;
    portrait.covering_window = 0;
}

static bool show_portrait(void *vm, void *env, unsigned member, unsigned heap, bool on_left) {
    if ((MAIN_DISPCNT & 0x00300010) != 0x00100010 || !has_cell_slot()) return false;
    portrait.was_lcdc = (GetLcdcBanks() & BANK_F) != 0;
    if (GetExtBanks() || BANK_F_CONTROL != (portrait.was_lcdc ? 0x80 : 0)) return false;

    ArcTool *arc = OpenArchive(SPRITE_ARCHIVE, heap);
    if (!arc) return false;
    if (member < 9 || member + 2 >= ArchiveCount(arc)) goto fail_archive;
    portrait.chars = LoadChars(arc, member, 0, MAIN, heap);
    if (portrait.chars == UINT32_MAX) goto fail_archive;
    if (CharsAddress(portrait.chars, MAIN) == UINT32_MAX) goto fail_chars;
    SetExtBanks(BANK_F);
    ResetExtBanks();
    for (unsigned i = 0; i < 256; ++i) portrait.saved_palette[i] = BANK_F_LCDC[i];
    SetExtBanks(BANK_F);
    portrait.palette = LoadPalette(arc, member + 1, MAIN, 0x200, heap);
    if (portrait.palette == UINT32_MAX) goto fail_bank;
    portrait.cells = LoadCells(arc, member + 2, STATIC_ANIMATION, heap);
    int left, right;
    portrait_bounds(portrait.cells, &left, &right);
    int center = on_left ? LEFT_MARGIN + right : RIGHT_CENTER;
    const ActorSetup setup = {center, PORTRAIT_CENTER_Y, 0, 0, 0};
    portrait.unit = CreateUnit(1, 0, heap);
    portrait.actor = CreateActor(portrait.unit, portrait.chars, portrait.palette, portrait.cells, &setup, MAIN, heap);
    if (!portrait.actor) {
        DeleteUnit(portrait.unit);
        FreeCells(portrait.cells);
        FreePalette(portrait.palette);
        goto fail_bank;
    }
    if (on_left) SetActorFlip(portrait.actor, HORIZONTAL, true);
    CloseArchive(arc);
    portrait.owner = vm;
    portrait.env = env;
    portrait.member = member;
    portrait.on_left = on_left;
    portrait.screen_left = center + (on_left ? -right : left);
    portrait.screen_right = center + (on_left ? -left : right);
    return true;

fail_bank:
    release_bank();
fail_chars:
    FreeChars(portrait.chars);
fail_archive:
    CloseArchive(arc);
    return false;
}

int SetDialoguePortrait(void *vm, void *env) {
    unsigned member = Read16(vm);
    if (portrait.owner && portrait.owner != vm) return 0;
    if (portrait.owner && member == portrait.member) return 0;
    void *work = member ? ScriptWork(env) : 0;
    bool on_left = portrait.owner ? portrait.on_left : work && approached_from_right(env, work);
    clear_portrait();
    void **field_work = work ? FieldWork(work) : 0;
    if (field_work && field_work[0] && field_work[1])
        show_portrait(vm, env, member, FieldHeap(field_work[1]), on_left);
    return 0;
}

void *PortraitOpenYesNo(void *system, unsigned cursor, void **prompt) {
    portrait.opening_choice = portrait.owner && portrait.env == prompt[0];
    void *menu = OpenYesNo(system, cursor);
    portrait.opening_choice = false;
    return menu;
}

void THUMB_BRANCH_LINK_36_0x021a8404(void *env) {
    portrait.opening_choice = portrait.owner && portrait.env == env;
    OpenScriptList(env);
    portrait.opening_choice = false;
}

void *THUMB_BRANCH_LINK_36_0x02187de0(unsigned bg, unsigned heap, unsigned x, unsigned y,
    unsigned width, unsigned height, unsigned palette) {
    bool covers_portrait = false;
    if (portrait.opening_choice) {
        if (width < SCREEN_TILES - 1)
            x = portrait.on_left ? SCREEN_TILES - 1 - width : 1;
        // Coordinates describe the content tiles. The native border adds one tile.
        int left = ((int)x - 1) * 8;
        int right = (int)(x + width + 1) * 8;
        covers_portrait = (int)(y + height + 1) * 8 > PORTRAIT_TOP
            && ((int)y - 1) * 8 < PORTRAIT_BOTTOM
            && right > portrait.screen_left && left < portrait.screen_right;
    }
    void *window = OpenChoiceWindow(bg, heap, x, y, width, height, palette);
    if (covers_portrait && window) {
        SetActorVisible(portrait.actor, false);
        portrait.covering_window = window;
    }
    return window;
}

void THUMB_BRANCH_LINK_36_0x02187ef6(void *window) {
    DeleteChoiceWindow(window);
    if (portrait.owner && portrait.covering_window == window) {
        portrait.covering_window = 0;
        SetActorVisible(portrait.actor, true);
    }
}

// The portrait meets the rim of the bottom dialogue box. Override position
// only for the VM that owns the active portrait.
int THUMB_BRANCH_LINK_36_0x021a8f46(void *env, void *text, unsigned actor, unsigned pos, unsigned style) {
    if (portrait.owner && portrait.env == env) pos = 2;
    return SetupMessage(env, text, actor, pos, style);
}

__attribute__((alias("THUMB_BRANCH_LINK_36_0x021a8f46")))
int THUMB_BRANCH_LINK_36_0x021a8f08(void *env, void *text, unsigned actor, unsigned pos, unsigned style);

int PortraitCloseActorMessage(void *vm, void *env) {
    if (portrait.owner == vm) clear_portrait();
    return CloseActorMessage(vm, env);
}

int PortraitCloseAllMessages(void *vm, void *env) {
    if (portrait.owner) clear_portrait();
    return CloseAllMessages(vm, env);
}

void THUMB_BRANCH_LINK_12_0x02153c50(void *vm) {
    if (portrait.owner == vm) clear_portrait();
    FreeVm(vm);
}

void THUMB_BRANCH_LINK_36_0x02180396(void) {
    clear_portrait();
    DeleteCellSystem();
}
