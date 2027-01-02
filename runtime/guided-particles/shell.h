// The same geometry drives the stock transformation wait hook and these
// self-contained SPL bursts. Editable banks work during ordinary moves too.
// Only read the current list. No shared lifetime or per-move resident state.
#define GUIDED_SHELL
#define TRIG_TABLE TRIG
#define NULL ((void *)0)
enum { FALSE = 0, TRUE = 1 };
typedef Particle MegaParticle;
#include "particle_constants.h"
#include "../mega-evolution/src/shell_motion.h"
#define SHELL_TAG 0x53480000u

static int shell_kind(const Header *h) {
    return h && (h->tag >> 16) == (SHELL_TAG >> 16) && (h->tag & 255) <= 34;
}

static void shell_list(const Header *h, Particle *p, const u8 *textures) {
    // Point billboards leave their volume, spin and directional fields free.
    // See shellLayers.ts. Use byte addressing for unaligned colour data.
    const u8 *raw = (const u8 *)h;
    int kind = raw[84], age = ((p->age * raw[55] + 32) >> 6) + h->keyB;
    int tint = raw[34] | (raw[35] << 8);
    int spread = raw[53], size = raw[54], alpha = raw[56];
    Pressure timing;
    ShellPose pose;
    int pressureAge = age - (kind == 26 ? h->keyA : 0);
    if (kind >= 16 && kind <= 26 && pressureAge >= 0) {
        if (!h->rise || !h->begin || h->begin >= h->until || h->until >= h->fire || h->fire >= h->stop) return;
        timing = (Pressure){
            {CRACK_BEGIN, CRACK_BEGIN+h->begin, CRACK_BEGIN+h->until, CRACK_BEGIN+h->fire},
            CRACK_BEGIN+h->stop, {0, 894*raw[59] >> 6, 1650*raw[73] >> 6, 2100*raw[74] >> 6},
            h->rise, h->fade, raw[52]
        };
        ShellPressure(&pose, pressureAge, &timing);
    }
    // The script may pause simulation or draw a manager twice. Always start
    // from absolute age and the original tint. Never scale last frame's pose.
    for (int i = 0; p; p = p->next, ++i) {
        if (!p->age || !age) { Intensity(p,0); continue; }
        // Native SPL reads the initial angle even with spin disabled.
        p->angle = 0;
        p->rgb = 0x7fff;
        p->stretch = 4096;
        Intensity(p,0);
        if (kind >= 27) {
            BurstLayer(p, kind, i, age);
        } else if (kind == 26) {
            GroundStroke(p, i, age, pressureAge < 0 ? NULL : &pose);
        } else if (kind >= 16) {
            FractureLayer(p, kind, i, textures, &pose);
        } else {
            GuideParticle(p, kind, i, textures, age, raw[57]*256, raw[58]*256);
        }
        if (!(p->alphaAndId & 31)) continue;
        if (kind != 33) {
            if (spread != 64) {
                p->position.x = (p->position.x * spread) >> 6;
                p->position.y = (p->position.y * spread) >> 6;
                p->position.z = (p->position.z * spread) >> 6;
            }
            if (size != 64 || spread != 64) p->scale = (p->scale * spread * size) >> 12;
        }
        if (alpha != 31) p->alphaAndId = (p->alphaAndId & ~31) | (((p->alphaAndId & 31)*alpha+15)/31);
        if (tint != 0x7fff) {
            int c = p->rgb;
            p->rgb = (((c&31)*(tint&31)+15)/31) |
                (((((c>>5)&31)*((tint>>5)&31)+15)/31)<<5) |
                (((((c>>10)&31)*((tint>>10)&31)+15)/31)<<10);
        }
    }
}
