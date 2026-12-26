// Browser adapter. Give the actual wait hook one transient SPL list. The
// editor supplies the emitter origin, lifetime, textures and draw settings.
#define NULL ((void *)0)
typedef signed int s32;
typedef unsigned int u32;
typedef unsigned short u16;
typedef unsigned char u8;
enum { FALSE = 0, TRUE = 1 };
static short trig[8192];
static void *previewSystems;
#include "mega_particles.h"

_Static_assert(sizeof(MegaParticle) == 56, "preview particle stride");
static MegaParticle pool[256];
static MegaHeader header;
static MegaEmitter emitter;
static typeof(*emitter.resource) resource;
static MegaSystem system;
static typeof(*system.manager) manager;
static MegaSystem *slots[16];

short *trig_table(void) { return trig; }

MegaParticle *guide(u32 tag, u32 count, u32 age, u32 texture, u32 frames,
                    u32 frameCount, s32 scale, u32 rgb) {
    if ((tag & 0xffffff00) != 0x4d47a100 || (tag & 255) > 34 ||
        !count || count > 256 || age > 65535) return NULL;
    static u8 animation[9];
    for (int i = 0; i < 4; ++i) animation[i] = frames >> (8 * i);
    animation[8] = frameCount;
    for (u32 i = 0; i < count; ++i) {
        pool[i] = (MegaParticle){
            .next = i + 1 < count ? &pool[i + 1] : NULL,
            .age = age, .tex = texture, .scale = scale, .stretch = 4096, .rgb = rgb,
        };
    }
    header.tag = tag;
    resource.header = &header;
    resource.textureAnim = frameCount ? animation : NULL;
    emitter.resource = &resource;
    emitter.first = pool;
    manager.active = &emitter;
    system.manager = &manager;
    slots[0] = &system;
    previewSystems = slots;
    AnimateMegaParticles();
    return pool;
}
