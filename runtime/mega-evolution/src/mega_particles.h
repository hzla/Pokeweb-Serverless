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

// Coordinates use FX32, angles use a full 16-bit turn. Y is down in the
// concept. Transform the screen-plane basis back to the wide battle camera.
static inline s32 MulQ(s32 a, s32 b) { return (a * b) >> 12; }
static inline s32 SinQ(u16 a) { return ((const short *)TRIG_TABLE)[(a >> 4) * 2]; }
static inline s32 CosQ(u16 a) { return SinQ(a + 16384); }
static inline s32 Magnitude(s32 x) { return x < 0 ? -x : x; }
static inline s32 Unit(s32 x) { return x < 0 ? 0 : x > 4096 ? 4096 : x; }
static inline s32 Smooth(s32 x) {
    x = Unit(x);
    return MulQ(MulQ(x, x), 12288 - 2 * x);
}
static inline void Intensity(MegaParticle *p, s32 a) {
    p->alphaAndId = (p->alphaAndId & 0xfc00) | (31 << 5) | ((Unit(a) * 31 + 2048) >> 12);
}
static inline void Project(MegaParticle *p, s32 x, s32 y, s32 z, s32 roll) {
    s32 c = CosQ(roll), s = SinQ(roll);
    s32 u = MulQ(x, c) + MulQ(y, s), v = MulQ(x, s) - MulQ(y, c);
    p->position.x = MulQ(3765, u) - MulQ(374, v) + MulQ(1569, z);
    p->position.y = MulQ(3984, v) + MulQ(952, z);
    p->position.z = MulQ(-1614, u) - MulQ(871, v) + MulQ(3660, z);
}

#define BALL_R 9421
// Latitude in turn units, phase, first tick after f10, angular step
// between plates, initial span and angular half-height.
static const struct { short lat, phase, delay; u16 step, span, height; } plates[6] = {
    { 11369, 15020,  4, 21845, 15124, 2820 },
    {  6780,-13038, 12, 21845, 11370, 2350 },
    {  2608,  3755, 22, 32768, 13247, 2130 },
    { -1565, -6362, 20, 21845, 13872, 2200 },
    { -5841,  8552, 28, 32768, 13769, 2000 },
    {-10743, -7510, 38, 21845, 16480, 2620 }
};

static inline short Stretch(int width, int height) {
    if (height <= 0) return 0;
    int slot = (height + 8) >> 4;
    int q = (width * inverse[slot < 192 ? slot : 191]) >> 10;
    return q > 32767 ? 32767 : q;
}

// A plate consists of four contiguous texture slices. Project each at
// its own longitude, reversing its winding behind the battler.
static void Plate(MegaParticle *p, int row, int index, int age, const u8 *textures) {
    const typeof(*plates) *b = &plates[row];
    int i = index >> 2, slice = index & 3;
    int rise = Smooth((age - b->delay - (i == 1 ? 6 : i == 2 ? -4 : 0)) * 293);
    int close = Smooth((age - 50) * 108);
    int span = b->span + MulQ(b->step + 2200 - b->span, close);
    span = MulQ(span, 2048 + (rise >> 1));
    int offset = ((slice * 2 - 3) * span) >> 3;
    int a = b->phase + (age - 36) * 829 + i * b->step + offset;
    int c = CosQ(a), s = SinQ(a);
    int slope = MulQ(900, CosQ(b->lat)) + (i - 1) * 202;
    int lat = b->lat - MulQ(slope, offset);
    int radius = BALL_R - 360 - MulQ(close, 540);
    int r = MulQ(radius, CosQ(lat)), z = MulQ(r, c);
    int y = MulQ(radius, SinQ(lat)) + MulQ(400, z);
    int height = b->height + MulQ(3820 - b->height, close);
    int w = MulQ(MulQ(r, SinQ(span >> 3)), Magnitude(c));
    // Footprint narrows at the limb, especially as the gaps close.
    int foreshorten = Unit(1120 + MulQ(Magnitude(c), 3980));
    p->scale = MulQ(MulQ(height, CosQ(lat)), MulQ(rise, foreshorten));
    int stretch = Stretch(w + (w >> 3) + 126, p->scale);
    p->stretch = c < 0 ? -stretch : stretch;
    p->angle = 2190 + (c < 0 ? -slope * 3 : slope * 3) + MulQ(1140, s);
    p->tex = textures[slice];
    p->rgb = z < 0 ? 0x70d6 : 0x7fff;
    Project(p, MulQ(r, s), y, z >> 2, 2190);
    Intensity(p, MulQ(Unit(2 * rise), Smooth((93 - age) * 242)));
}

// Broken, tapered dry-brush strokes. Orient each section along the ellipse
// tangent. Opposite signs of sin(a) give the rear and foreground passes.
static void Stroke(MegaParticle *p, int kind, int i, int age) {
    // The descending orbit closes a whole turn. The short, finer paint
    // trails and the older brush emitters keep their open ends.
    int closed = kind == 4;
    int j = closed || (kind & 1), thin = !closed && kind >= 2;
    int phase = i * (closed ? 65536 / 48 : 2140);
    int a = (j ? 16167 : 46415) + age * (j ? 1095 : 1330) - phase - (thin ? 3960 : 0);
    int tilt = j ? -9283 + MulQ(1982, SinQ(age * 1147)) : 2295 - MulQ(939, CosQ(age * 1147));
    int alpha = MulQ(Unit(age * 410), Unit((56 - age) * 341));
    int radius = 10552 + MulQ(1413, alpha) + MulQ(330, SinQ(1825 * age)) + (thin ? 540 : 0);
    int w = thin ? 265 : (j ? 993 : 1210);
    int weight = 2850 + MulQ(1170, SinQ(i * 5215 + j * 6000)) + MulQ(520, CosQ(i * 15617));
    int s = SinQ(a), c = CosQ(a);
    int q = ((u16)(a + 256)) >> 9;
    int length = closed ? 295 + MulQ(1070, ellipse[q].speed) : MulQ(1860, ellipse[q].speed);
    weight = MulQ(weight, 4800 - MulQ(1970, MulQ(s, s)));
    int taper = 4096;
    if (closed) {
        taper = 2970 + MulQ(1125, CosQ(phase - 6800));
    } else {
        int tail = (thin ? 12 : 26) - i;
        if (tail <= 0) { Intensity(p, 0); return; }
        taper = Unit((i + 1) * 1250);
        if (tail * 650 < taper) taper = tail * 650;
    }
    p->scale = (closed ? 225 : 100) + MulQ(w, MulQ(weight, taper));
    p->stretch = Stretch(length, p->scale);
    p->angle = tilt + ellipse[q].rotation;
    // A continuous depth removes the screen-space jump where the ellipse
    // crosses the plane of the shell at the two ends of its long axis.
    int depth = closed ? MulQ(2900, s) : (s > 0 ? 2280 : -2480);
    Project(p, MulQ(radius, c), MulQ(radius, s) >> 2, depth, tilt);
    Intensity(p, alpha);
}

// Uneven pools of colour rotate on the sealed surface. Each record is an
// angular footprint, expressed as latitude, azimuth at seal, angular speed,
// spacing, half height, skew and brush. One splash uses eight overlapping
// dabs, each evaluated on the sphere before the wide camera transform.
static const struct {
    short latitude;
    u16 phase, speed, spacing, height, skew, brush;
} splashes[] = {
    { -11980, 11860, 1280, 2840, 2710,  460, 0 },
    { -10030, 45200, 1170, 1890, 2190,  320, 1 },
    {  -7480, 29400, 1220, 2370, 3020,  850, 0 },
    {  -5910, 63270, 1040, 1680, 1810,  670, 1 },
    {  -3900, 14720, 1090, 2260, 2820,  380, 1 },
    {  -3260, 49560, 1150, 2930, 2090,  850, 0 },
    {    280, 35060, 1000, 2140, 3450,  760, 1 },
    {    720,  3420, 1070, 2740, 2970,  570, 0 },
    {   3430, 17480, 1110, 1910, 2050,  310, 0 },
    {   5070, 50880, 1210, 2570, 3530,  670, 0 },
    {   7610, 64000, 1050, 1860, 2520,  810, 1 },
    {   9220, 31100, 1150, 2880, 2830,  420, 0 },
    {  12200, 50400, 1280, 2610, 2750,  540, 0 },
    {  -8420, 50120, 1100, 1590, 1310,  930, 3 },
    {    630, 23470, 1180, 2040, 1760, 1030, 2 },
    {   6400, 37470, 1320, 1700, 1470,  690, 2 }
};

static void SurfacePaint(MegaParticle *p, int index, int age, const u8 *textures) {
    static const u16 weight[] = { 430, 1180, 3420, 2830, 4096, 3910, 2880, 620 };
    int row = index >> 3, j = index & 7;
    if (!textures || textures[8] != 4 || (u32)row >= sizeof(splashes) / sizeof(splashes[0])) return;
    const typeof(*splashes) *b = &splashes[row];
    int offset = ((2 * j - 7) * b->spacing) >> 1;
    int lon = b->phase + (age - 18) * b->speed + offset;
    int lat = b->latitude - MulQ(b->skew, offset) + MulQ(960, SinQ(age * 762 + row * 11320 + j * 3450));
    int s = SinQ(lon), c = CosQ(lon), r = CosQ(lat), h = SinQ(lat);
    // Pitch the axis towards the camera so the patches curl around the
    // sides. Only the facing hemisphere contributes to the visible skin.
    int z = MulQ(3930, MulQ(r, c)) - MulQ(1155, h);
    if (z <= 0) { Intensity(p, 0); return; }
    int x = MulQ(r, s), y = MulQ(3930, h) + MulQ(1155, MulQ(r, c));
    int roll = 3230 + MulQ(620, SinQ(age * 725));
    int profile = weight[(row & 1) ? 7 - j : j];
    int width = MulQ(2 * b->spacing, MulQ(r, 880 + MulQ(3216, Magnitude(c))));
    int flutter = 4096 + MulQ(560, CosQ(1320 * age + row * 5010 + j * 12503));
    int height = MulQ(b->height, MulQ(profile, flutter));
    // Compress the radial component at the horizon. Keep the elongated
    // points and translucent edges attached to the same turning footprint.
    p->scale = 54 + MulQ(height, z);
    p->stretch = Stretch(MulQ(width, Unit(710 + z)), p->scale);
    p->angle = roll + 2 * b->skew + MulQ(2920, s);
    p->tex = textures[b->brush];
    Project(p, MulQ(x, 8850), MulQ(y, 8850), 560 + (z >> 3), roll);
    int fade = MulQ(Smooth(age * 300), Smooth((77 - age) * 195));
    Intensity(p, MulQ(fade, Unit(z * 4)));
}

#include "mega_fracture.h"
#include "mega_burst.h"

static void GroundStroke(MegaParticle *p, int i, int age, const ShellPose *pose) {
    if (i >= 30) return;
    // Keep the ground brush out of the three translucent overlay IDs at rupture.
    if (pose && pose->tick >= CRACK_BURST - 1) {
        p->alphaAndId = (p->alphaAndId & 1023) | ((51 + (i & 3)) << 10);
    }
    int part = i >= 20 ? i - 20 : i >= 10 ? i - 10 : i;
    int r = 5980 + MulQ(2740, Smooth(age * 51));
    int energy = pose ? Unit((pose->tick - CRACK_BEGIN) * 180) : 0;
    if (pose) r += MulQ(energy, (pose->radius - BALL_R) >> 1);
    int a = age * 1408 - i * 2185;
    int s = SinQ(a), c = CosQ(a);
    int x = MulQ(r, c), y = 8950 + MulQ(MulQ(r, 555), s);
    int q = ((u16)(a + 256)) >> 9;
    int alpha = MulQ(Unit(age * 92), Unit((316 - age) * 108));
    // The translucent shell does not always write depth. Clip the rear
    // arc against its footprint as it closes, and release it on rupture.
    if (s < 0) {
        int cover = MulQ(Smooth((age - 76) * 293), Smooth((284 - age) * 1024));
        // Age is counted from frame 10. Each fracture lifts the centre
        // by the same amount that it adds to the radius.
        int lift = age >= 252 ? 1413 : age >= 228 ? 1131 : age >= 170 ? 565 : 0;
        if (pose) lift = pose->radius - BALL_R;
        int inner = MulQ(9180 + lift, 9180 + lift) - MulQ(y + lift, y + lift) - MulQ(x, x);
        alpha = MulQ(alpha, 4096 - MulQ(cover, Unit(inner * 4)));
        alpha = MulQ(alpha, 2740);
    }
    p->scale = 112 + (9 - part) * 19;
    if (pose) p->scale += MulQ(energy, 150 + (pose->pulse >> 4) + (pose->impact >> 4) + (pose->heat >> 4));
    p->stretch = Stretch(MulQ(pose ? 1820 : 1560, ellipse[q].speed), p->scale);
    p->angle = ellipse[q].rotation;
    Project(p, x, y, s < 0 ? -1030 : 1060, 0);
    Intensity(p, alpha);
}

static void GuideParticle(MegaParticle *p, int kind, int i, const u8 *textures) {
    int age = p->age, a, t;
    if (kind < 6) {
        if (i < 12 && textures && textures[8] == 4) Plate(p, kind, i, age, textures);
    } else if (kind < 10) {
        Stroke(p, kind - 6, i, age);
    } else if (kind == 13) {
        SurfacePaint(p, i, age, textures);
    } else if (kind == 14) {
        GroundStroke(p, i, age, NULL);
    } else if (kind == 15) {
        if (i < 48) Stroke(p, 4, i, age);
    } else if (kind == 10) {
        // Retain the previous projection for restored version 5 effects.
        // Six travelling highlights share the shell. Shorten each chord
        // as it approaches the limb, without changing the shell itself.
        t = age * 113 + i * 1680 - 5040;
        if (t >= 5040) t -= 10080;
        a = 4096 - MulQ(t, t);
        p->scale = 1540 + MulQ(280, SinQ(age * 1410 + i * 19680));
        p->stretch = Stretch(MulQ(8840, limb[Unit(Magnitude(t)) >> 6]), p->scale);
        p->angle = 4381;
        Project(p, 0, MulQ(t, BALL_R), 1024, 4381);
        Intensity(p, MulQ(Unit(a * 3), MulQ(Unit(age * 293), Unit((82 - age) * 158))));
    } else if (kind == 11) {
        // Staggered streams of drifting sparks outside the casing.
        t = ((age * 55 + i * 1583) & 4095);
        a = i * 7460 + age * 355;
        Project(p, MulQ(9240 + 2 * t, CosQ(a)), 8390 - 5 * t, 2690, 0);
        p->scale = 256 + ((i * 113) & 255);
        Intensity(p, MulQ(SinQ(8 * t), MulQ(Unit((age - ((i & 3) ? 50 : 0)) * 149), Unit((138 - age) * 147))));
    } else if (kind == 12 && i < 30) {
        // Three brush tails turn at the foot of the shell.
        int part = i >= 20 ? i - 20 : i >= 10 ? i - 10 : i;
        int r = 5770 + MulQ(2880, Smooth(age * 51));
        a = age * 1408 - i * 2185;
        int q = ((u16)(a + 256)) >> 9;
        int w = MulQ(1660, ellipse[q].speed);
        p->scale = 245 + 44 * (9 - part);
        p->stretch = Stretch(w, p->scale);
        p->angle = ellipse[q].rotation;
        Project(p, MulQ(r, CosQ(a)), MulQ(MulQ(r, 570), SinQ(a)), 1920, 0);
        Intensity(p, MulQ(Unit(age * 92), Unit((316 - age) * 108)));
    }
}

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
                if (age >= 0) ShellPressure(&pose, age);
                for (MegaParticle *p = e->first; p; p = p->next) {
                    GroundStroke(p, i++, p->age, age < 0 ? NULL : &pose);
                }
            } else if (kind >= 16 && kind <= 25) {
                ShellPose pose;
                ShellPressure(&pose, e->first->age);
                for (MegaParticle *p = e->first; p; p = p->next) {
                    FractureLayer(p, kind, i++, textures, &pose);
                }
            } else {
                for (MegaParticle *p = e->first; p; p = p->next) {
                    GuideParticle(p, kind, i++, textures);
                }
            }
        }
    }
}
