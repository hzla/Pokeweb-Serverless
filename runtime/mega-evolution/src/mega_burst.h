// Time since rupture in SPL ticks. Each stroke follows the tangent of the
// tilted orbit. Its ends narrow independently as it peels off the shell.
static void Peel(MegaParticle *p, int i, int age) {
    static const struct { short start, speed, lift, drift, tilt, width; } sweep[] = {
        {  9200,  1360, -3640, -310, 3510, 3020 },
        { -3600,  1450,  2470,  191, 2620, 3080 },
        {-27000, -1180, -8200, -227, 5670, 1610 },
        { 23000, -1670,  4270,  308,  880, 1170 }
    };
    int j = i >= 33 ? 3 : i >= 22 ? 2 : i >= 11;
    int k = i - 11 * j;
    if (k >= 11) return;
    const typeof(*sweep) *b = &sweep[j];
    int a = b->start + age * b->speed - (b->speed > 0 ? 3010 : -3010) * k;
    int tilt = b->tilt + age * (j & 1 ? -48 : 73);
    int r = 8650 + age * (j == 1 ? 388 : 546);
    int s = SinQ(a), c = CosQ(a);
    int lift = b->lift + age * b->drift;
    int q = ((u16)(a + 256)) >> 9;
    int taper = Unit(1100 + (10 - k) * 452);
    if (k == 0) taper = 2180;
    int weight = 3160 + MulQ(843, SinQ(12240 * i - age * 910));
    int fade = Unit((34 - age - j * 2) * 288);
    p->scale = 238 + MulQ(b->width, MulQ(weight, MulQ(taper, 1380 + MulQ(2716, fade))));
    int length = MulQ(MulQ(r, 993), ellipse[q].speed);
    p->stretch = Stretch((length + 645) >> 1, p->scale);
    p->angle = tilt + ellipse[q].rotation;
    Project(p, MulQ(r, c), lift + (MulQ(r, s) >> 2), MulQ(2860, s), tilt);
    Intensity(p, MulQ(fade, s < 0 ? 2720 : 3970));
}

// Burst outwards fast, then drift up. Do not move spent particles back
// across the centre of the silhouette. Each group has a separate release.
static void Confetti(MegaParticle *p, int i, int age, int chip) {
    int start = chip ? (i & 3) : i < 33 ? 6 + (i & 7) : i < 58 ? 12 + (i & 15) : 38 + (i & 31);
    int f = age - start;
    int life = (chip ? 43 : 55) + ((i * 39) & 31);
    if (f < 0 || f >= life) { Intensity(p, 0); return; }
    int a = i * 25033 + (chip ? 1510 : 0);
    int speed = (chip ? 280 : 96) + ((i * 1293) & 511);
    int coast = f < 22 ? f : 22;
    int r = chip ? 7230 + ((i * 7997) & 2047) : 1760 + ((i * 3487) & 8191);
    r += speed * coast + (f - coast) * (speed >> 2);
    int x = MulQ(r, CosQ(a)) + MulQ(825, SinQ(a + 892 * f));
    int y = MulQ(r, SinQ(a)) - 1030 + (chip ? f * (5 * f - 154) : -62 * f);
    int shine = 2900 + MulQ(1196, CosQ(i * 3230 + f * 2250));
    if (chip) {
        p->angle = a + f * (i & 1 ? 1570 : -960);
        p->scale = 564 + ((i * 443) & 1023);
        p->stretch = 460 + Magnitude(SinQ(1950 * f + a));
    } else {
        p->angle = a + 453 * f;
        p->scale = 250 + MulQ(447 + ((i * 365) & 1023), shine);
        p->stretch = 4096;
    }
    Project(p, x, y, i & 1 ? 2500 : -1340, 0);
    int fade = MulQ(Unit((f + 1) * (chip ? 2060 : 705)), Unit((life - f) * 178));
    Intensity(p, MulQ(fade, chip ? 4096 : 2000 + (shine >> 1)));
}

// A pair of tapered tails climb from the platform to the crest. Delay the
// trailing points in both height and radius so the curves unwind in depth.
static void Ascent(MegaParticle *p, int i, int age, int head) {
    int other = head ? i : i >= 21;
    int k = head ? 0 : i - (other ? 21 : 0);
    int f = age - (other ? 47 : 36) - k;
    if ((u32)f >= 57 || other > 1 || k >= 21) { Intensity(p, 0); return; }
    const typeof(trails[0][0]) *point = &trails[other][f];
    int taper = MulQ((21 - k) * (other ? 28 : 43), Unit((57 - f) * 348));
    p->scale = 124 + taper + (k < 3 ? (3 - k) * 99 : 0);
    p->stretch = Stretch(point->halfWidth >> 1, p->scale);
    p->angle = point->angle;
    Project(p, point->x, point->y, point->z, 0);
    int fade = MulQ(Unit((57 - f) * 342), Unit((f + 1) * 578));
    if (head) {
        p->angle = age * (other ? 753 : -587);
        p->scale = 3010 + MulQ(800, SinQ(age * 2200));
        p->stretch = 4096;
    }
    Intensity(p, MulQ(fade, point->z < 0 ? 1680 : 4096));
}

static void BurstLayer(MegaParticle *p, int kind, int i, int age) {
    // SPL cycles through polygon IDs 6..54 independently per manager.
    // A translucent flash sharing an ID with the halo leaves a square hole.
    // Keep the three large overlays separate from the smaller marks.
    int id = kind == 33 ? 6 : kind == 27 ? 7 : kind == 31 ? 8 :
             kind == 34 ? 49 + (i & 1) : kind == 30 ? 9 + (i & 7) : kind == 29 ? 17 + (i & 15) : 33 + (i & 15);
    p->alphaAndId = (p->alphaAndId & 1023) | (id << 10);
    if (kind == 33) {
        // Hot pink-white for the rupture, then a much softer wash that
        // clears with the battler palette. Age starts one tick before pop.
        int light = age <= 6 ? 4096 : age <= 15 ? 4096 - 337 * (age - 6) : (33 - age) * 59;
        Intensity(p, light);
        return;
    }
    p->stretch = 4096;
    switch (kind) {
    case 27:
        p->scale = 12600 + age * 452;
        p->angle = 0;
        Project(p, 0, -1460, -3200, 0);
        Intensity(p, Smooth((22 - age) * 244));
        break;
    case 28: Peel(p, i, age); break;
    case 29: Confetti(p, i, age, FALSE); break;
    case 30: Confetti(p, i, age, TRUE); break;
    case 31:
        p->scale = 18700 + MulQ(5450, Unit(age * 160)) + MulQ(890, SinQ(age * 1830));
        Project(p, 0, 280, -3880, 0);
        Intensity(p, MulQ(3800 + (SinQ(age * 1830) >> 3), Smooth((90 - age) * 61)));
        break;
    case 32: case 34: Ascent(p, i, age, kind == 34); break;
    }
}
