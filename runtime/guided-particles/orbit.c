// Same fixed-point controller in the PMC draw hook and in the move editor.
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef int s32;
typedef struct { s32 x, y, z; } Vec;
typedef struct Particle {
    struct Particle *next, *prev;
    Vec position, velocity;
    u16 angle, spin, life, age, loopFactor, lifeFactor;
    union { u8 texture, tex; };
    u8 offset;
    u16 alphaAndId;
    s32 scale;
    short stretch;
    union { u16 color, rgb; };
} Particle;
typedef struct {
    u8 prefix[20];
    u16 begin, until, fire, stop, keyA, keyB;
    u8 rise, fade, native[18], sites, segments, travel, stagger, inner, outer;
    u8 start, end, middle[13], sweep, order, flags[2];
    signed char tilt, turns;
    u8 widthEase, polygon[4];
    u32 tag;
} Header;
typedef struct Emitter {
    struct Emitter *next, *prev;
    Particle *first;
    u32 count;
    Particle *last;
    u32 children[3];
    struct { const Header *header; void *scale, *color, *alpha; const u8 *textureAnim; } *resource;
    u32 flags;
    Vec origin;
} Emitter;
typedef struct { void *alloc; Emitter *active; } Manager;

_Static_assert(__builtin_offsetof(Emitter, resource) == 32, "SPL emitter layout");
_Static_assert(__builtin_offsetof(Header, begin) == 20, "SPL point shape");
_Static_assert(__builtin_offsetof(Header, sites) == 52, "SPL spin fields");
_Static_assert(__builtin_offsetof(Header, sweep) == 73, "SPL directional scale");
_Static_assert(__builtin_offsetof(Header, tag) == 84, "SPL header layout");
_Static_assert(__builtin_offsetof(Particle, stretch) == 52, "SPL particle layout");
#ifdef GUIDED_BASE_ONLY
#include "particle_constants.h"
#endif
#include "tables.h"
#define ORBIT_V1 0x4f475001u
#define COUNT 48

#ifdef __wasm__
static short trig[8192];
#define TRIG trig
#else
#include "addresses.h"
#endif

#ifndef GUIDED_BASE_ONLY
#include "shell.h"
#endif

static inline s32 mul(s32 a, s32 b) { return (a * b) >> 12; }
static inline s32 sine(u16 phase) { return TRIG[(phase >> 4) * 2]; }
static inline s32 cosine(u16 phase) { return sine(phase + 16384); }
static inline int unit(int x) { return x < 0 ? 0 : x > 4096 ? 4096 : x; }

// SPL stores particle positions relative to their emitter. Project from view
// space with the transpose of the current FX32 view rotation. Never retain a
// manager or emitter across draws, and never advance the game's simulation.
static void orbit(const Header *h, Particle *p, const s32 *m) {
    int life = p->life, age = p->age;
    if (life < 2 || age > life || !age) return;
    int t = ((age - 1) * 4096) / (life - 1);
    int ease = h->widthEase >> 5;
    int u = ease == 1 ? mul(mul(t, t), 12288 - 2*t) : ease == 2 ? (t < 2048 ? 0 : 4096) : t;
    int radius = 256 * h->start + mul(256 * (h->end - h->start), u);
    int roll = -(int)h->tilt * 65536 / 360;
    int co = cosine(roll), si = sine(roll);
    int width = (h->widthEase & 31) * 128;
    int fade = unit(age * 820) * unit((life + 1 - age) * 685) >> 12;
    // Each brush overlaps its neighbours. The projected tangent shortens
    // near the left and right limbs, while the brush width varies with phase.
    for (int j = 0; p && j < COUNT; p = p->next, ++j) {
        int phase = (j * 65536 + COUNT/2) / COUNT;
        u16 a = t * h->turns * 4 - phase;
        int c = cosine(a), s = sine(a);
        int x = mul(radius, c), y = mul(radius, s) >> 2;
        int z = mul(radius, s) * 5 >> 3;
        int right = mul(x, co) + mul(y, si);
        int up = mul(x, si) - mul(y, co);
        p->position.x = mul(m[0], right) + mul(m[1], up) + mul(m[2], z);
        p->position.y = mul(m[3], right) + mul(m[4], up) + mul(m[5], z);
        p->position.z = mul(m[6], right) + mul(m[7], up) + mul(m[8], z);
        int q = (u16)(a + 256) >> 9;
        int weight = 2790 + mul(1120, cosine(phase*2)) + mul(650, sine(phase*5 + 1400));
        int height = 40 + mul(width, weight);
        int length = 64 + mul(mul(radius, 422), ellipse[q].speed);
        int stretch = (length * 4096) / height;
        p->scale = height;
        p->stretch = stretch > 32767 ? 32767 : stretch;
        p->angle = roll + ellipse[q].rotation;
        // Keep the native polygon ID and animated alpha. Derive base opacity
        // from the header each draw, including when playback is paused.
        int alpha = h->middle[9];
        if (alpha > 31) alpha = 31;
        p->alphaAndId = (p->alphaAndId & ~31) | ((alpha * fade + 2048) >> 12);
    }
}

#include "motion.h"
_Static_assert(__builtin_offsetof(Emitter, origin) == 40, "SPL origin");
#ifdef __wasm__
static Header header;
static s32 matrix[12];
static Particle particles[COUNT];
short *trig_table(void) { return trig; }
Header *resource(void) { return &header; }
s32 *view(void) { return matrix; }
static void prepare(int age, int life) {
    for (int i = 0; i < COUNT; ++i) particles[i].next = i + 1 < COUNT ? &particles[i+1] : 0;
    particles[0].age = age;
    particles[0].life = life;
}
Particle *guide(int age, int life) {
    if (header.tag != ORBIT_V1 || age < 1 || age > life || life < 2 || life > 65535) return 0;
    prepare(age,life);
    orbit(&header, particles, matrix);
    return particles;
}
Particle *formation(int age, int life, int count, int x, int y, int z, int tx, int ty, int tz) {
    if (!guided(&header) || age < 1 || age > life || life < 2 || life > 65535) return 0;
    prepare(age,life);
    animate(&header,particles,matrix,(Vec){x,y,z},(Vec){tx,ty,tz},count,age);
    return particles;
}
// WASM-only temporary list. Game particles are allocated by SPL.
Particle *shell(int count, int age, int texture, u32 frames, int length, int scale) {
    static Particle list[200];
    if (!shell_kind(&header) || count < 1 || count > 200 || age < 1 || age > 65535) return 0;
    u8 anim[9];
    for (int i=0; i<4; ++i) anim[i] = frames >> (8*i);
    anim[8] = length;
    for (int i=0; i<count; ++i) {
        list[i] = (Particle){ .next = i+1<count ? list+i+1 : NULL, .age=age, .tex=texture, .scale=scale };
    }
    shell_list(&header,list,length ? anim : NULL);
    return list;
}
#else
void DRAW_HOOK(Manager *manager, const s32 *matrix) {
    // The linked group borrows the designated anchor's live position and age.
    Emitter *endpoint = 0;
    for (Emitter *e = manager->active; e; e = e->next) {
        if (e->resource && guided(e->resource->header) && (e->resource->header->tag & 16)) {
            endpoint = e;
            break;
        }
    }
    for (Emitter *e = manager->active; e; e = e->next) {
        if (!e->first || !e->resource) continue;
        const Header *h = e->resource->header;
        if (h && h->tag == ORBIT_V1) orbit(h, e->first, matrix);
#ifndef GUIDED_BASE_ONLY
        else if (shell_kind(h)) shell_list(h, e->first, e->resource->textureAnim);
#endif
        else if (guided(h))
            animate(h,e->first,matrix,e->origin,endpoint ? endpoint->origin : e->origin,e->count,
                 endpoint && endpoint->first ? endpoint->first->age : 0);
    }
    ((void (*)(Manager *, const s32 *))DRAW)(manager, matrix);
}
#endif
