// All fracture emitters start together. Keep the beat running across the
// three discontinuous changes in radius. Coordinates are in the same camera
// plane as the opening paint, with positive y down.
typedef struct {
    int hits[4], burst;
    int steps[4], period, amplitude, kick;
} Pressure;
#ifndef GUIDED_SHELL
static const Pressure defaultPressure = {
    {CRACK_BEGIN, CRACK_FIRST, CRACK_SECOND, CRACK_PUSH}, CRACK_BURST,
    {0,894,1650,2100}, 20, 64, 64
};
#endif
typedef struct {
    const Pressure *timing;
    int tick, phase, elapsed, pulse, heat, impact;
    int radius, x, y;
} ShellPose;

static void ShellPressure(ShellPose *pose, int age, const Pressure *timing) {
    pose->timing = timing;
    const int *hits = timing->hits;
    static const short kick[] = { 605, 605, 345, -168, -168, 125, 125, 40 };
    static const short shake[] = { -246, -246, 228, 228, -105, -105, 58, 0 };
    // One continuous beat. A quick rise, a lopsided second accent and a
    // short trough give the quiet interval motion of its own.
    static const short beat[] = { 0, 730, 2330, 3630, 4096, 3660, 2430, 1510, 890, 630,
                                   990, 1510, 1310, 990, 600, 350, 190, 85, 38, 0 };
    int t = CRACK_BEGIN + age;
    int phase = (t >= hits[1]) + (t >= hits[2]) + (t >= hits[3]);
    int f = t - hits[phase];
    int pulseIndex = t - 160;
    pulseIndex = (pulseIndex % timing->period) * 20 / timing->period;
    int beatQ = (beat[pulseIndex] * timing->amplitude) >> 6;
    int hit = phase && f < 8;
    int lift = timing->steps[phase] + MulQ(331, beatQ) + (hit ? (kick[f] * timing->kick) >> 6 : 0);
    if (t == hits[1] - 1 || t == hits[2] - 1) lift -= (172 * timing->kick) >> 6;
    pose->tick = t;
    pose->phase = phase;
    pose->elapsed = f;
    pose->pulse = beatQ;
    pose->heat = Smooth((t - hits[3]) * (4096 / (timing->burst - hits[3])));
    pose->impact = phase ? Unit(4096 - 370 * f) : 0;
    pose->radius = BALL_R + lift;
    pose->x = hit ? ((phase == 2 ? -shake[f] : shake[f]) * timing->kick) >> 6 : 0;
    pose->y = -lift + (hit ? (shake[f] * timing->kick) >> 7 : 0);
}

static inline void SkinPoint(MegaParticle *p, const ShellPose *b, int x, int y, int z) {
    Project(p, b->x + MulQ(b->radius, x), b->y + MulQ(b->radius, y), z, 0);
}

// The lines and the colour spill baked into the shell share the same
// joints. The white centres flicker and spread as the shell gives way.
static void Fissure(MegaParticle *p, int i, const ShellPose *b) {
    if ((u32)i >= sizeof(fissures) / sizeof(fissures[0])) return;
    const typeof(*fissures) *f = &fissures[i];
    if (b->phase < f->stage) { Intensity(p, 0); return; }
    int thickness = 181 + 117 * (b->phase - f->stage) + MulQ(116, b->pulse) +
                    MulQ(178, b->impact) + MulQ(402, b->heat);
    p->scale = thickness;
    p->stretch = Stretch((MulQ(b->radius, f->halfLength) + (thickness >> 1)) >> 2, thickness);
    p->angle = f->angle;
    SkinPoint(p, b, f->x, f->y, 135);
    Intensity(p, 4096);
}

// A small fan of pink light leaks from the joints, then widens just before
// rupture. The near end of each textured wedge stays fixed at its joint.
static void Leak(MegaParticle *p, int i, const ShellPose *b) {
    static const struct { short x, y, angle, width, phase, delay; } rays[] = {
        {-328,-410, 28840, 1960, 1, 1}, {-328,-410, 10040, 1550, 1, 5},
        {-328,-410, 20260, 2390, 1, 9}, {-328,-410, 27780, 3150, 1, 12},
        {-740,2110,-24600, 1060, 2, 0}, {385,2088,-15040, 1410, 2, 6},
        { 620, 521,  1170, 1800, 3, 0}, {-328,-410, 13840, 2210, 3, 2}
    };
    if (i >= 8) return;
    const typeof(*rays) *ray = &rays[i];
    int age = b->tick - b->timing->hits[ray->phase] - ray->delay;
    if (age < 0) { Intensity(p, 0); return; }
    int grow = Unit(470 * age);
    int wobble = SinQ(age * 550 + i * 9500);
    int a = ray->angle + MulQ(1060, wobble);
    int length = MulQ(13900 + MulQ(1640, wobble), grow);
    int power = 2470 + (b->pulse >> 2) + (b->impact >> 2) + (b->heat >> 1);
    if (i == 1 || i == 2) power = MulQ(power, Unit((b->timing->hits[2] + 10 - b->tick) * 220));
    p->scale = 360 + MulQ(ray->width, power);
    p->stretch = Stretch(MulQ(683, length), p->scale);
    p->angle = a;
    int x = MulQ(b->radius, ray->x) + MulQ(length, CosQ(a));
    int y = MulQ(b->radius, ray->y) - MulQ(length, SinQ(a));
    Project(p, b->x + x, b->y + y, 230, 0);
    Intensity(p, MulQ(grow, power - (i == 3 ? 880 : 0)));
}

static void Fragments(MegaParticle *p, int i, const ShellPose *b, int chip) {
    static const short bearings[] = { 28610, 11550, -15130, -24020, 2500, 17960, 31120 };
    int group = i >= 14 ? 2 : i >= 7 ? 1 : 0;
    int k = i - group * 7;
    if (k >= 7) return;
    int start = b->timing->hits[group+1];
    int age = chip ? b->tick - start - (k & 3) : b->elapsed - (i & 3);
    int life = chip ? 26 + 3 * (k & 3) : 16;
    if (!b->phase || age < 0 || age >= life) { Intensity(p, 0); return; }
    int a = bearings[k] + (i > 6 ? 1350 : 0) + (k & 1 ? 45 : -42) * age;
    int distance = b->radius - 450 + age * (chip ? 134 + ((93 * i) & 255) : 96);
    int fall = chip ? age * (9 * age - 179) : 0;
    p->scale = chip ? 312 + ((i * 131) & 460) : 760 - age * 30;
    p->angle = a + (chip ? age * 2241 : age * 592);
    p->stretch = 4096;
    Project(p, b->x + MulQ(distance, CosQ(a)), b->y - MulQ(distance, SinQ(a)) + fall, 440, 0);
    Intensity(p, Unit((life - age) * (chip ? 387 : 510)));
}

static void FractureLayer(MegaParticle *p, int kind, int i, const u8 *textures, const ShellPose *b) {
    int flash = b->impact, heat = b->heat, pulse = b->pulse;
    p->stretch = 4096;
    switch (kind) {
    case 16: {
        if (!textures || textures[8] != 4) return;
        p->tex = textures[b->phase];
        p->scale = b->radius;
        int light = 26 + ((pulse * 4 + flash * 4 + heat * 5) >> 12);
        if (light > 31) light = 31;
        p->rgb = (31 << 10) | (light << 5) | light;
        Project(p, b->x, b->y, 0, 0);
        Intensity(p, 4096);
        break;
    }
    case 17:
        p->scale = MulQ(b->radius, 5420);
        Project(p, b->x, b->y, -470, 0);
        Intensity(p, 800 + (pulse >> 1) + (flash >> 1) + heat);
        break;
    case 18:
        p->scale = b->radius;
        Project(p, b->x, b->y, 68, 0);
        int charged = b->phase == 2 ? 425 : b->phase == 3 ? 790 : 0;
        Intensity(p, (pulse >> 4) + (flash >> 2) + charged + MulQ(3380, heat));
        break;
    case 19: Fissure(p, i, b); break;
    case 20: Leak(p, i, b); break;
    case 21: Fragments(p, i, b, FALSE); break;
    case 22: Fragments(p, i, b, TRUE); break;
    case 24: {
        int f = b->tick - b->timing->hits[2] - (i ? 8 : 3);
        if (f < 0 || f >= 9) { Intensity(p, 0); return; }
        p->scale = i ? 3100 : 4980;
        p->stretch = 1960;
        p->angle = i ? 12760 : 1410;
        SkinPoint(p, b, i ? 470 : -2150, i ? 2270 : 1010, 510);
        Intensity(p, Unit((9 - f) * 680));
        break;
    }
    case 25: {
        static const short glints[][3] = {
            {-2740, 440, 4370}, {2490,-2360,-6430}, {3060,1200,5260}, {-1410,-3130,-2610}
        };
        if (i > 3 || b->phase >= 2) { Intensity(p, 0); return; }
        int motion = (b->tick - CRACK_BEGIN) * 29;
        int a = glints[i][2];
        p->angle = a;
        p->scale = 840;
        p->stretch = 11240;
        SkinPoint(p, b, glints[i][0] + MulQ(motion - 650, CosQ(a)),
                  glints[i][1] - MulQ(motion - 650, SinQ(a)), 180);
        Intensity(p, MulQ(Unit(1580 + SinQ(980 * b->tick + i * 19970)), Unit((b->timing->hits[2] - b->tick) * 131)));
        break;
    }
    case 23: {
        static const short joints[][2] = {{-328,-410}, {385,2088}, {-1640,1475}, {1550,410}};
        if (i > 3 || i >= b->phase + (b->phase == 3)) { Intensity(p, 0); return; }
        p->scale = 2700 + (pulse >> 2) + (flash >> 1) + heat + (b->phase >= 2 ? 1420 : 0);
        SkinPoint(p, b, joints[i][0], joints[i][1], 100);
        Intensity(p, 1730 + (pulse >> 1) + flash + heat);
        break;
    }
    }
}
