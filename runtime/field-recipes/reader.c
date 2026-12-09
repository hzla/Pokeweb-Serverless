#include <stdint.h>
// Installed in a recipe DLL only when it tests a custom field. The list is
// native battle state, so a ROM without a field observer simply returns false.
unsigned fieldReader(unsigned id) {
    if (id < 16) return ((unsigned (*)(unsigned))(uintptr_t)0x11335577)(id);
    uint8_t *item=((uint8_t *(*)(unsigned,unsigned))(uintptr_t)0x22446689)(3,31);
    for (;item;item=*(uint8_t **)(item+4)) {
        if (*(uint32_t *)(item+16)==3 && *(uint16_t *)(item+56)==65532 &&
            item[58]==31 && *(uint32_t *)(item+32)==0x464c4452)
            return *(uint32_t *)(item+28)==id;
    }
    return 0;
}
