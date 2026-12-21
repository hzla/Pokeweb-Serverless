// The selector and preset getter are separate overlay calls. Retain only the
// pending override, never a pointer into an overlay that can be unloaded.
typedef unsigned int u32;
typedef unsigned short u16;
typedef unsigned char u8;
typedef struct { u16 trainer; u8 transition, custom; } Entry;
static volatile struct {
    u32 magic;
    u16 count;
    u8 first, slots;
    Entry entries[256];
} config = { .magic = 0x31534256 };
static u32 trainer, pending, custom, preset[5];
#define NAME_TOKEN 0x7ffe

void SELECT(u32 id, void *field, u32 *effect, u16 *music) {
    ((void (*)(u32,void*,u32*,u16*))NATIVE_SELECT)(id,field,effect,music);
    pending = custom = 0;
    for (unsigned i=0; i<config.count && i<256; ++i) {
        volatile Entry *e = &config.entries[i];
        if (e->trainer != id) continue;
        trainer = id;
        *effect = e->transition;
        pending = *effect != 5;
        if (e->custom && e->custom <= config.slots)
            custom = config.first + 2*(e->custom-1);
        break;
    }
}

const u32 *PRESET(u32 index) {
    const u32 *src = ((const u32 *(*)(u32))NATIVE_PRESET)(index);
    if (!pending) { custom = 0; return src; }
    pending = 0;
#if SEQUEL
    preset[0] = src[0];
    preset[1] = NAME_TOKEN;
    preset[2] = src[2];
#else
    preset[0] = src[0];
    preset[1] = custom ? custom : src[1];
    preset[2] = custom ? custom+1 : src[2];
    preset[3] = NAME_TOKEN;
    preset[4] = src[4];
#endif
    return preset;
}

#if SEQUEL
// Change only the heap copy of Cheren's texture binding. The original
// scene ID still selects the matching model, animation and heap budget.
u8 *BINDING(u32 arc,u32 member,u32 offset,u32 heap,u32 length) {
    u8 *data = ((u8 *(*)(u32,u32,u32,u32,u32))NATIVE_BINDING)(arc,member,offset,heap,length);
    if (data && custom && member==14 && length==48) {
        data[41] = custom;
        data[42] = custom+1;
        custom = 0;
    }
    return data;
}
#endif

void *NAME(void *bank,u32 index) {
    void *(*read)(void*,u32) = (void *(*)(void*,u32))NATIVE_READ;
    if (index != NAME_TOKEN) return read(bank,index);
    void *names = ((void *(*)(u32,u32,u32,u32))NATIVE_OPEN)(1,2,SEQUEL ? 382 : 190,4);
    if (!names) return read(bank,1);
    void *result = read(names,trainer);
    ((void (*)(void*))NATIVE_CLOSE)(names);
    return result;
}
