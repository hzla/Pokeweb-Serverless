// Shared by rule interpreters. A battle-local observer supplies the activation
// callback, so callers do not depend on another DLL's load address.
static unsigned setRecipeField(void *flow, unsigned owner, unsigned field, unsigned sourceMove) {
    typedef unsigned char Byte;
    typedef uint32_t Word;
    const volatile Word *api = CustomFieldSetterApi;
    Byte *item=((Byte *(*)(Word,Word))(uintptr_t)api[0])(3,31);
    for (;item;item=*(Byte **)(item+4)) {
        if (*(Word *)(item+16)!=3 || *(uint16_t *)(item+56)!=65532 ||
            item[58]!=31 || *(Word *)(item+32)!=0x464c4452) continue;
        if (*(Word *)(item+28)==field) return 0;
        if (*(Word *)(item+36)) ((void (*)(void *,Word,Word,Word))(uintptr_t)
            *(Word *)(item+36))(flow,owner,field,sourceMove);
        return *(Word *)(item+28)==field;
    }
    return 0;
}
