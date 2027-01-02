// A single MCSS upload changes the native indexed sprite. The moving parts,
// UVs, depth, fades and playback rate stay under the battle renderer's control.
#include "tera_material.h"

typedef struct {
    u16 height, width;
    u32 format, mapping, layout, size;
    u8 *texels;
} TeraCharacters;
typedef struct {
    TeraCharacters *chars;
    void *palette;
    void *imageProxy, *paletteProxy, *charFile, *paletteFile;
    u32 charAddr, paletteAddr;
    void *system;
    u8 *sprite;
    BOOL managed;
} TeraUpload;
_Static_assert(sizeof(TeraUpload) == 44, "BW2 MCSS upload record");
_Static_assert(sizeof(TeraCharacters) == 24, "BW2 character image");
typedef void (*TeraTask)(void *, void *);
void MCSS_LoadTask(void *, void *);
void *GFL_VBlankTCBAdd(TeraTask, void *, u32);
void *GFL_TCBMgrAddTask(void *, TeraTask, void *, u32);
void *GFL_G2DIOReadBGNCGR(u32, u32, BOOL, TeraCharacters **, u16);
void *GFL_HeapAllocateCore(u16, u32);
void GFL_HeapFree(void *);
void MCSS_DrawSpindaSpots(void *, u32);
u32 GFL_HeapGetHighestAllocatableSize(u16);

static u8 *TeraActor(u8 *work, const TeraState *t) {
    for (int i = 0; i < 14; i++) {
        u8 *entry = work + 8 + i * 0x5c;
        u8 *sprite = *(u8 **)entry;
        // The renderer stores view positions here. Singles use 0..1,
        // doubles use 2..5 and the last pair in triples uses 6..7.
        if (sprite && *(u32 *)(entry + 0x48) < 8 && *(u32 *)(entry + 0x34) == t->pid &&
            *(u32 *)(entry + 0x2c) == t->species && *(u32 *)(entry + 4) == *(u32 *)(sprite + 0x150) &&
            *(u32 *)(entry + 8) == *(u32 *)(sprite + 0x154)) return entry;
    }
    return NULL;
}

// Load only the character sheet. Reloading the whole MCSS actor also
// reopens the skeleton and resets its animation. The native VBlank loader
// owns the new image, so a switch or teardown can cancel the transfer.
static BOOL TeraPrepareFaces(u8 *system, u8 *entry, int id) {
    u8 *sprite = *(u8 **)entry;
    u32 flags = *(u32 *)(sprite + 0x140);
    u32 width = *(u32 *)(sprite + 0xa8);
    u16 heap = *(u16 *)(sprite + 0x14c);
    u16 *palette = *(u16 **)(sprite + 0xd4);
    // Wait for the retail load, mosaic and palette fade to finish. Leave
    // room for a 16 KiB image, its compressed input and the transfer.
    if (*(void **)sprite || !(flags & (1 << 13)) || (flags & 0x0f001000) || !palette ||
        width > 5 || *(u32 *)(sprite + 0xb0) != 3 || *(u32 *)(sprite + 0xdc) != 32 ||
        *(void **)(system + 0xc) || GFL_HeapGetHighestAllocatableSize(heap) < 0x9000) return FALSE;

    TeraUpload *load = GFL_HeapAllocateCore(heap | 0x8000, sizeof(*load));
    if (!load) return FALSE;
    load->chars = NULL;
    load->palette = load->paletteProxy = load->paletteFile = NULL;
    load->paletteAddr = 0;
    load->charFile = GFL_G2DIOReadBGNCGR(*(u32 *)(entry + 4), *(u32 *)(entry + 8),
                                          TRUE, &load->chars, heap | 0x8000);
    TeraCharacters *chars = load->chars;
    u32 stride = 4u << width;
    if (!load->charFile || !chars || !chars->texels || chars->format != 3 || !chars->size ||
        chars->width * 4u != stride || chars->size > 0x4000 ||
        (chars->size & (stride - 1))) goto failed;
    const TeraState *t = &sTera[id];
    if (*(u32 *)(entry + 0x20) == 6548 && chars->size == 0x4000) {
        MCSS_DrawSpindaSpots(chars->texels, t->pid);
    }
    TeraCutFaces(chars->texels, chars->size, stride, palette, t->pid);
    load->system = system;
    load->sprite = sprite;
    load->imageProxy = sprite + 0x9c;
    load->charAddr = *(u32 *)(sprite + 0x9c);
    void *manager = *(void **)(system + 8);
    load->managed = manager != NULL;
    void *task = manager ? GFL_TCBMgrAddTask(manager, MCSS_LoadTask, load, 0)
                         : GFL_VBlankTCBAdd(MCSS_LoadTask, load, 0);
    if (!task) goto failed;
    *(void **)sprite = task;
    TeraRamp(palette, t->type, -4);
    MCSS_BlendPalette(system, sprite, t->visible ? 0 : 16, 0x7fff);
    return TRUE;
failed:
    if (load->charFile) GFL_HeapFree(load->charFile);
    GFL_HeapFree(load);
    return FALSE;
}

static void TeraPrime(int id) {
    u8 *work = BtlvEffect_GetMcss();
    if (!work || !*(void **)(work + 4)) return;
    u8 *entry = TeraActor(work, &sTera[id]);
    if (entry) TeraPrepareFaces(*(u8 **)(work + 4), entry, id);
}

void HOOK_TERA_VIEW(void) {
    BtlvEffect_Main();
    if (!sTeraUsed) return;
    u8 *work = BtlvEffect_GetMcss();
    if (!work || !*(void **)(work + 4)) return;
    u8 *system = *(u8 **)(work + 4);
    for (int id = 0; id < MON_IDS; id++) {
        TeraState *t = &sTera[id];
        if (!t->active || !t->visible) continue;
        u8 *entry = TeraActor(work, t);
        if (!entry) {
            t->retry = 0;
            continue;
        }
        u8 *sprite = *(u8 **)entry;
        u16 *pal = *(u16 **)(sprite + 0xd4);
        if (!pal || *(u32 *)(sprite + 0xdc) != 32 || *(void **)sprite) continue;
        if (pal[0] != TERA_PALETTE_TAG) {
            // Avoid repeating a file read every frame on unsupported
            // graphics or when a crowded battle temporarily lacks space.
            if (t->retry) t->retry--;
            else if (!TeraPrepareFaces(system, entry, id)) t->retry = 15;
            continue;
        }
        t->retry = 0;
        int age = t->age;
        if (age < 600) t->age++;
        // Keep the crystal effect in the texels and palette. Lowering the
        // actor's alpha puts it in the translucent pass with move particles.
        int sweep = age - 54;
        if (sweep >= 0 && sweep <= 84 && !(sweep & 3)) {
            TeraRamp(pal, t->type, sweep / 4 - 2);
            MCSS_BlendPalette(system, sprite, 0, 0);
        }
    }
}
