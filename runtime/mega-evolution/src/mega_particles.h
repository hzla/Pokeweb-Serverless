// BW2 only. Retail SPL owns the lists, particles, textures and lifetime. The
// Mega wait hook adjusts billboard transforms after emission. Nothing in
// these lists is retained across ticks, including during script cancellation.
#include "particle_constants.h"

typedef struct { s32 x, y, z; } MegaVec;
typedef struct MegaParticle {
    struct MegaParticle *next, *prev;
    MegaVec position, velocity;
    u16 angle, spin, life, age, loopFactor, lifeFactor;
    u8 tex, offset;
    u16 alphaAndId;
    s32 scale;
    short stretch;
    u16 rgb;
} MegaParticle;
typedef struct {
    u8 reserved[84];
    u32 tag;
} MegaHeader;
typedef struct MegaEmitter {
    struct MegaEmitter *next, *prev;
    MegaParticle *first;
    u32 count;
    MegaParticle *last;
    u32 children[3];
    struct {
        MegaHeader *header;
        void *scale, *color, *alpha;
        const u8 *textureAnim;
    } *resource;
} MegaEmitter;
typedef struct {
    struct { void *alloc; MegaEmitter *active; } *manager;
} MegaSystem;

_Static_assert(__builtin_offsetof(MegaEmitter, resource) == 32, "SPL resource");
_Static_assert(__builtin_offsetof(MegaParticle, scale) == 48, "SPL billboard scale");

#include "shell_motion.h"

static void AnimateMegaParticles(void) {
    MegaSystem **systems = *(MegaSystem ***)PARTICLE_GLOBAL;
    if (systems == NULL) return;
    for (int j = 0; j < 16; j++) {
        MegaSystem *sys = systems[j];
        if (!sys || !sys->manager) continue;
        for (MegaEmitter *e = sys->manager->active; e; e = e->next) {
            if (!e->first || !e->resource || !e->resource->header) continue;
            u32 tag = e->resource->header->tag;
            if ((tag & 0xffffff00) != 0x4d47a100) continue;
            int i = 0, kind = tag & 255;
            const u8 *textures = e->resource->textureAnim;
            if (kind >= 27 && kind <= 34) {
                for (MegaParticle *p = e->first; p; p = p->next) {
                    BurstLayer(p, kind, i++, p->age);
                }
            } else if (kind == 26) {
                int age = e->first->age - (CRACK_BEGIN - 20);
                ShellPose pose;
                if (age >= 0) ShellPressure(&pose, age, &defaultPressure);
                for (MegaParticle *p = e->first; p; p = p->next) {
                    GroundStroke(p, i++, p->age, age < 0 ? NULL : &pose);
                }
            } else if (kind >= 16 && kind <= 25) {
                ShellPose pose;
                ShellPressure(&pose, e->first->age, &defaultPressure);
                for (MegaParticle *p = e->first; p; p = p->next) {
                    FractureLayer(p, kind, i++, textures, &pose);
                }
            } else {
                for (MegaParticle *p = e->first; p; p = p->next) {
                    GuideParticle(p, kind, i++, textures, p->age, 0, 0);
                }
            }
        }
    }
}
