/* The regional number map determines membership. The order member provides
 * valid species IDs, including installed Species Expansion entries. */
#include "hooks.h"

typedef unsigned short u16;
typedef unsigned int u32;

#ifdef PW_BW1
#define LOAD_MAP POKE_PERSONAL_LoadFormTable
#define LOAD_ARCHIVE ARC_UTIL_LoadMemberWithSize
#define SEEN ZUKAN_SAVE_IsSeen
#define CAUGHT ZUKAN_SAVE_IsCaught
#define ELIGIBLE ZUKAN_SAVE_IsCountedForRegionalCompletion
#define SEARCH_ARCHIVE 98
#define FREE GFL_HEAP_Free
typedef u16 ArchiveHeap;
#else
#define LOAD_MAP PML_PersonalLoadRegionalDexTable
#define LOAD_ARCHIVE GFL_ArcSysReadHeapNewLZGetLen
#define SEEN PokeDex_IsSeen
#define CAUGHT PokeDex_IsCaught
/* Despite the symbol name, this predicate returns true for eligible species. */
#define ELIGIBLE PML_PkmIsRegionalDexExclude
#define SEARCH_ARCHIVE 97
#define FREE GFL_HeapFree
typedef u32 ArchiveHeap;
#endif

extern u16 *LOAD_MAP(u32 heap, u16 *count);
extern void *LOAD_ARCHIVE(u32 archive, u32 member, u32 compressed, ArchiveHeap heap, u32 *size);
extern u32 SEEN(void *dex, u16 species);
extern u32 CAUGHT(void *dex, u16 species);
extern u32 ELIGIBLE(u32 species);
extern void FREE(void *memory);

static u32 regional(void *dex, u32 heap, u32 caught, u32 require_eligible, u32 check_complete)
{
    u32 length, i, count = 0, required = 0;
    u16 *numbers = LOAD_MAP(heap, 0);
    u16 *order = LOAD_ARCHIVE(SEARCH_ARCHIVE, 4, 0, heap, &length);
    for (i = 0; i < length / sizeof(u16); i++) {
        u16 species = order[i];
        if (numbers[species] == 999 || (require_eligible && !ELIGIBLE(species))) continue;
        required++;
        if (caught ? CAUGHT(dex, species) : SEEN(dex, species)) count++;
    }
    FREE(order);
    FREE(numbers);
    return check_complete ? required != 0 && count == required : count;
}

u16 HOOK_REGIONAL_SEEN(void *dex, u32 heap) { return regional(dex, heap, 0, 0, 0); }
u16 HOOK_REGIONAL_CAUGHT(void *dex, u32 heap) { return regional(dex, heap, 1, 0, 0); }
u16 HOOK_REGIONAL_SEEN_ELIGIBLE(void *dex, u32 heap) { return regional(dex, heap, 0, 1, 0); }
u16 HOOK_REGIONAL_CAUGHT_ELIGIBLE(void *dex, u32 heap) { return regional(dex, heap, 1, 1, 0); }
u32 HOOK_REGIONAL_SEEN_COMPLETE(void *dex, u32 heap) { return regional(dex, heap, 0, 1, 1); }
u32 HOOK_REGIONAL_CAUGHT_COMPLETE(void *dex, u32 heap) { return regional(dex, heap, 1, 1, 1); }
