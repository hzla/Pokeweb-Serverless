// Each point emitter carries a behavior, an envelope and two control points.
// Its script chooses the anchor, emission order and destination. All coordinates
// are camera-relative, in 20.12 battle units. See particleLayers.ts for packing.
#define LAYER_TAG 0x4f600000u
enum Motion { DISC, RING, FLARE, FORMATION, LINKS, BEAM, GATHER, SPHERE, SURFACE,
              FOUNTAIN, RIPPLE, FLASH, CONTACT, TRAILS, SPARKS, ANCHOR };
static int guided(const Header *h) { return h && (h->tag & 0xfff00000u) == LAYER_TAG; }
#define PX 256
#define ONE 4096
// The ARM9 uses software division. Most samples are on the flat portions.
static int ramp(int x, int duration) {
    if (x <= 0) return 0;
    if (x >= duration) return ONE;
    return x * ONE / duration;
}
static int mix(int x, int y, int t) { return x + mul(y - x, t); }
static int smooth(int t) { return mul(mul(t,t), 12288 - 2*t); }
static int absolute(int x) { return x < 0 ? -x : x; }
static int window(int f, int start, int rise, int end, int fall) {
    return mul(ramp(f - start, rise), ramp(end - f, fall));
}
static Vec to_view(Vec a, const s32 *m) {
    Vec v = {mul(a.x,m[0])+mul(a.y,m[3])+mul(a.z,m[6]),
             mul(a.x,m[1])+mul(a.y,m[4])+mul(a.z,m[7]),
             mul(a.x,m[2])+mul(a.y,m[5])+mul(a.z,m[8])};
    return v;
}
static Vec between(Vec a, Vec b, int t) {
    Vec v = {mix(a.x,b.x,t),mix(a.y,b.y,t),mix(a.z,b.z,t)};
    return v;
}
typedef struct { Vec focus, goal, eye; int radius, axis, arc, step, targetStep; const Header *h; } Path;
typedef struct { Vec pos; int scale, stretch, rotation, alpha; } Pose;

static void sprite(Pose *p, Vec pos, int radius, int angle, int alpha) {
    p->pos = pos;
    p->scale = radius;
    p->stretch = ONE;
    p->rotation = angle;
    p->alpha = alpha;
}
static void segment(Pose *p, const Path *path, Vec a, Vec b, int width, int alpha) {
    if (alpha <= 0 || width <= 0) return;
    Vec mid = between(a,b,2048);
    int depth = -((path->eye.z + mid.z) >> 4);
    if (depth < 64) return;
    // Project the chord onto the billboard through its midpoint. This keeps
    // steeply receding sections joined without a screen-space beam overlay.
    int dz = (b.z - a.z) >> 4;
    int dx = b.x - a.x, dy = b.y - a.y;
    if (dz) {
        dx += (path->eye.x + mid.x) * dz / depth;
        dy += (path->eye.y + mid.y) * dz / depth;
    }
    int x = absolute(dx), y = absolute(dy);
    int major = x > y ? x : y, minor = x > y ? y : x;
    if (major < 64) return;
    int idx = minor * 128 / major;
    int angle = bearing[idx].angle;
    if (y > x) angle = 16384 - angle;
    if (dx < 0) angle = 32768 - angle;
    if (dy < 0) angle = -angle;
    int half = mul(major, bearing[idx].length) + width / 4;
    if (width * 7 <= half) width = half / 7 + 1;
    sprite(p,mid,width,angle,alpha);
    p->stretch = half * ONE / width;
}

// Shared attachment sites. Both the stationary brush and each moving
// segment ask for the same position, even during a camera pan.
static Vec site(const Path *s, int j) {
    const Header *h = s->h;
    int shape = (h->tag >> 5) & 3;
    int angle = s->axis + j * s->step;
    Vec v = s->focus;
    if (shape == 3) return v;
    if (shape && h->sites > 1) {
        int d = s->radius * (2*j - (h->sites-1)) / (h->sites-1);
        int a = s->axis - (shape == 1 ? 16384 : 0);
        v.x += mul(d,cosine(a));
        v.y += mul(d,sine(a));
    } else if (!shape) {
        v.x += mul(s->radius,cosine(angle));
        v.y += mul(s->radius,sine(angle));
        v.z += mul(6*PX,sine(angle*3));
    }
    return v;
}
static Vec contact(const Path *s, int j) {
    Vec v = s->goal;
    int angle = 16384 + j * s->targetStep;
    int r = (j%2 ? s->h->outer : s->h->inner) * PX;
    v.x += mul(r,cosine(angle));
    v.y += mul(r,sine(angle));
    return v;
}
static int jet_age(const Header *h, int f, int i) {
    return f - h->fire - (i & 1) * h->stagger;
}
typedef struct {
    Vec source, target;
    int angle, arc, age, head, tail;
} Jet;
static void begin_jet(Jet *jet, const Path *s, int j, int f) {
    jet->source = site(s,j);
    jet->target = contact(s,j);
    jet->angle = s->axis + j*s->step;
    jet->arc = s->arc;
    jet->age = jet_age(s->h,f,j);
    jet->head = ramp(jet->age,s->h->travel);
    jet->tail = ramp(f-s->h->stop,s->h->travel);
}
static Vec stream(const Jet *jet, int t) {
    Vec v = between(jet->source,jet->target,t);
    if (jet->arc) {
        int spread = mul(jet->arc,sine(t*8));
        v.x += mul(spread, cosine(jet->angle));
        v.y += mul(spread, sine(jet->angle));
    }
    return v;
}

// Reuse the charge filaments for short, fast streaks of aerated water.
// This keeps the beam axis steady even as its surface rushes forward.
static void spray_stroke(Pose *pose, const Path *path, const Jet *jet, int pressure, int index) {
    int age = jet->age;
    if (age <= 0) return;
    int phase = (age*574 + index*1679) & 4095;
    int end = phase < jet->head ? phase : jet->head;
    int start = phase - 620 - (index%3)*184;
    if (start < jet->tail) start = jet->tail;
    if (start >= end) return;
    Vec a = stream(jet,start), b = stream(jet,end);
    int angle = index*25033 + (age/7)*4271;
    int offset = mul((5 + index%6)*PX,pressure);
    int dx = mul(offset,cosine(angle)), dy = mul(offset,sine(angle));
    a.x += dx; a.y += dy;
    b.x += dx + dx/4; b.y += dy + dy/4;
    a.z += 4*PX; b.z += 4*PX;
    int intensity = mul(window(phase,0,700,4096,750),pressure);
    segment(pose,path,a,b,(2 + index%3)*PX,intensity);
}
static Vec foam(int j, int n, int phase, int r, int peel) {
    int a = phase + j * 4873;
    int h = (j * 8192 / n) - ONE;
    int horizontal = mul(r, ONE - (mul(h,h)*3 >> 2)) + mul(24*PX,peel);
    Vec v = {mul(horizontal,cosine(a)), mul(h,r)+mul(3*PX,sine(a*2))-mul(19*PX,peel),
             mul(horizontal,sine(a)) + 3*PX};
    return v;
}
static void animate(const Header *h, Particle *p, const s32 *m, Vec origin, Vec target, int count, int clockAge) {
    if (!p || !p->age || !p->life || !count) return;
    int f = clockAge - 1, layer = h->tag & 15;
    int start = h->begin, end = h->until, a = h->keyA, b = h->keyB;
    int rise = h->rise, fall = h->fade;
    int alpha = h->middle[9] & 31;
    if (!alpha || layer == ANCHOR || f <= start || f >= end || !h->sites ||
        !h->segments || !h->travel || !rise || !fall || count > COUNT) {
        for (; p; p = p->next) p->alphaAndId &= ~31;
        return;
    }
    // A second behavior can reuse the first one's particles at the cue.
    int screenDisc = layer == DISC && (h->order & 0x80);
    int second = (h->order >> 5) & 3;
    int trailDecay = layer == LINKS ? b : (layer == GATHER ? h->fire + 23 : a);
    if (f >= h->fire && second) layer = second == 1 ? TRAILS : SPARKS;
    int radius = h->start * PX;
    int spinEnd = h->fire - 10;
    int spin = f < spinEnd ? f : spinEnd + (f - spinEnd)/4;
    int axis = (h->widthEase<<8) + 16384;
    int phase = h->turns * (spin*16384/180);
    Vec delta = {target.x-origin.x,target.y-origin.y,target.z-origin.z};
    Vec goal = to_view(delta,m);
    Vec eye = {0,0,0};
    if (screenDisc || layer == LINKS || layer == BEAM || layer == TRAILS || layer == SURFACE) {
        eye = to_view(origin,m);
        eye.x += m[9]; eye.y += m[10]; eye.z += m[11];
    }
    Vec base = {0,0,0};
    Vec focus = between(base,goal,250);
    focus.y += 4*PX;
    focus.z += 23*PX;
    goal.z += 8*PX;
    int targetStep = 65536 / h->sites;
    int step = h->sweep ? h->sweep * 256 / (h->sites > 1 ? h->sites - 1 : 1) : targetStep;
    Path path = {focus,goal,eye,mul(radius,3482),axis,h->tilt*PX,step,targetStep,h};
    int peel = 0, globe = 0, pressure = 0, spinAngle = 0;
    Vec previous = base;
    Jet jet;
    if (layer == SURFACE || layer == SPHERE) {
        spinAngle = f * h->turns * 224;
        peel = smooth(ramp(f-b,60));
        globe = mul(radius,smooth(ramp(f-a,34))) + mul(2*PX,sine(f*1940));
        if (globe < 0) globe = 0;
        if (layer == SURFACE) previous = foam(0,count,spinAngle,globe,peel);
    }
    if (layer == BEAM) pressure = ONE - mul(2800,smooth(ramp(f-a,b)));
    if (layer == TRAILS) {
        pressure = ONE - mul(2460,ramp(f-trailDecay,second ? 28 : b));
        if (!second) pressure = mul(pressure,window(f,start,rise,end,fall));
    }
    // Stable polygon IDs even when an earlier layer retires before this one.
    int polygon = 6 + (f * ((h->tag>>14)&63) + ((h->tag>>8)&63)) % 49;
    int envelope = window(f,start,rise,end,fall);
    for (int j=0; p && j<count; p=p->next,++j) {
        Pose pose = {0};
        int seed = j*27133;
        Vec v = focus;
        switch (layer) {
        case DISC: {
            // Limit the overlap of translucent discs over the adjacent battlers.
            int core = screenDisc ? a*3/8 : a*7/12;
            v.z -= (j+1)*26*PX;
            sprite(&pose,v,(j ? core : a)*PX + mul(b*PX,sine(f*625)),
                   phase/(j?1:2) + j*20800,envelope);
            if (screenDisc) {
                // The tilted battle floor cuts through a large billboard at
                // battler depth. Move along the eye ray and scale by the same
                // fraction so the projected centre and radius do not drift.
                Vec camera = {-eye.x, -eye.y, -eye.z};
                pose.pos = between(camera, v, 3*ONE/8);
                pose.scale = (pose.scale*3) >> 3;
            }
            break;
        }
        case RING: {
            int growth = smooth(ramp(f-a,64)), blast = smooth(ramp(f-b,21));
            v.z -= 10*PX;
            sprite(&pose,v,mul(radius+16*PX,growth)+mul(58*PX,blast),
                   phase + j*22000,envelope);
            break;
        }
        case FLARE: {
            int ignition = window(f,a,16,a+79,56);
            int flash = window(f,b,14,end-1,10);
            int glow = (j?6:10)*PX + mul(32*PX,ignition) + mul(127*PX,flash);
            v.z += 4*PX;
            sprite(&pose,v,glow,phase+j*14000,envelope);
            break;
        }
        case FORMATION: {
            int fire = window(f,a,14,b+12,26);
            int r = (11+(j%3))*PX + mul(2*PX,sine(seed+f*1530));
            r = mul(r,smooth(ramp(f-start-3-j*4,47)));
            r = mul(r + mul(4*PX,fire), ONE-smooth(ramp(f-b-j,19)));
            sprite(&pose,site(&path,j),r,seed-2*phase,window(f,start+j*4,rise,end-8+j,fall));
            break;
        }
        case TRAILS: {
            if (!(j%5)) begin_jet(&jet,&path,(j/5)%h->sites,f);
            spray_stroke(&pose,&path,&jet,pressure,j);
            break;
        }
        case LINKS: {
            // The outer filaments are drawn inwards by the charging orbs.
            if (j >= h->sites*3) {
                int slot = (j-h->sites*3)/2;
                Vec end = site(&path,slot);
                int a = path.axis + slot*step + mul(3700,sine(seed+f*530));
                int streak = (f*2+slot*9)%38;
                int r = (51+(j%2)*25-streak)*PX;
                Vec b = end;
                end.x += mul(r,cosine(a)); end.y += mul(r,sine(a));
                b.x += mul(r-26*PX,cosine(a)); b.y += mul(r-26*PX,sine(a));
                segment(&pose,&path,end,b,2*PX,mul(window(f,start,rise,h->fire-4,fall),window(streak,0,7,38,14)));
                break;
            }
            int k=j%3;
            Vec end = site(&path,j/3);
            Vec a = between(focus,end,k*1365), b = between(focus,end,(k+1)*1365);
            int step = (f/3)*23471;
            if (k) a.y += mul(3*PX,sine(seed+step));
            if (k<2) b.y += mul(3*PX,sine(seed+27133+step));
            segment(&pose,&path,a,b,2*PX+mul(PX,sine(step+seed)),window(f,h->keyA,18,h->fire-2,fall));
            break;
        }
        case BEAM: {
            int index = j / h->segments, k = j % h->segments;
            if (!k) {
                begin_jet(&jet,&path,index,f);
                previous = stream(&jet,jet.tail);
            }
            if (jet.head <= jet.tail) break;
            int age = jet.age;
            Vec end = stream(&jet,mix(jet.tail,jet.head,((k+1)*ONE) / h->segments));
            // Broad initial pressure front, then a fast travelling swell.
            // Size adjusts width only, so reducing it never opens cracks.
            int surge = ONE - ramp(age-h->travel,12);
            int swell = mul(2*PX,cosine(age*7600-k*9600-index*2500));
            int w = mul((12+k/2)*PX + mul(4*PX,surge) + swell,pressure);
            w = (w*h->end)>>6;
            int strength = window(age,0,rise,h->stop+h->travel-h->fire,fall);
            segment(&pose,&path,previous,end,w,strength);
            previous = end;
            break;
        }
        case SPARKS: {
            begin_jet(&jet,&path,j%h->sites,f);
            int age = jet.age;
            if (age<=0 || f>=h->stop+h->travel) break;
            if (j<h->sites && age<=h->travel) {
                // Pointed flashes at the advancing lip of the stream.
                v = stream(&jet,jet.head);
                v.z += 5*PX;
                sprite(&pose,v,15*PX,seed+age*3700,window(age,0,2,h->travel+1,2));
                break;
            }
            int t = (age*403 + seed) & 4095;
            if (t > jet.head || t < jet.tail) break;
            v = stream(&jet,t);
            int angle = seed + ((age*403+seed)>>12)*18761;
            int r = (10+j%5)*PX + mul((second ? 12 : b)*PX,t);
            v.x += mul(r,cosine(angle)); v.y += mul(r,sine(angle));
            v.z += 8*PX;
            int life = second ? window(age,0,3,52,14) : window(age,0,rise,a,fall);
            sprite(&pose,v,(3+j%4)*PX,angle,mul(window(t,0,650,4096,1350),life));
            break;
        }
        case GATHER: {
            int age = (f+j*13)%(a ? a : 1);
            int angle = seed - age*627;
            int dist = (h->keyB-age)*PX;
            v.x += mul(dist,cosine(angle)); v.y += mul(dist,sine(angle));
            v.z += 12*PX;
            sprite(&pose,v,(3+j%5)*PX,age*180, mul(window(age,0,rise,a-1,fall),window(f,start,23,h->fire,11)));
            break;
        }
        case SPHERE:
            v = base;
            v.z = 5*PX;
            sprite(&pose,v,globe + mul(12*PX,peel),-phase,envelope);
            break;
        case SURFACE: {
            Vec b=foam(j+1,count,spinAngle,globe,peel);
            int w = mul((8+(j%3))*PX,ONE-peel)+PX;
            segment(&pose,&path,previous,b,w,window(f,start,rise,end-j%11,fall));
            previous = b;
            break;
        }
        case FOUNTAIN: {
            int hit=f-h->keyA, period=b ? b : 1;
            int clock = hit+j*19;
            int age = clock%period;
            if (age < 0) age += period;
            int a = seed + ((clock-age)/period+4)*19421;
            int r = (age+11)*PX;
            v.x = mul(r,cosine(a)); v.z = mul(r,sine(a))+14*PX;
            v.y = (age*(period-age)*13) - 16*PX + mul(13*PX,cosine(seed));
            sprite(&pose,v,(3+j%6)*PX,a+age*1280,mul(window(age,0,4,period,12),envelope));
            break;
        }
        case RIPPLE: {
            int hit=f-h->keyA, period=b ? b : 1;
            int t = (hit+j*19)%period;
            if (t < 0) t += period;
            v.x = mul((22+j%3*12)*PX,cosine(seed));
            v.y = -35*PX;
            v.z = mul(36*PX,sine(seed)) + 10*PX;
            sprite(&pose,v, (4+t/2)*PX,0,mul(window(t,0,8,period,26),envelope));
            pose.scale /= 4;
            pose.stretch = 4*ONE;
            break;
        }
        case CONTACT: {
            int elapsed = jet_age(h,f,j)-h->travel;
            if (elapsed<0 || elapsed>=end-start-2) break;
            int age = elapsed % ((a ? a : 1)+j);
            int charge = smooth(ramp(age,b));
            v = contact(&path,j);
            v.y += mul(6*PX,charge);
            v.z += 4*PX;
            int r = (5+j%4)*PX + mul(10*PX,charge);
            int fade = mul(window(age,-1,rise,a+j,8),window(elapsed,-1,rise,end-start-2,fall));
            sprite(&pose,v,r,seed+age*1229,fade);
            break;
        }
        case FLASH: {
            int peak = window(f,b,22,end,19);
            int splash = window(f,a,8,a+48,34);
            int impact = window(f,start,rise,start+16,fall);
            v = base;
            v.y -= mul(24*PX,splash);
            v.z = 36*PX;
            sprite(&pose,v,20*PX+mul(45*PX,peak)+mul(11*PX,splash)+mul(28*PX,impact),
                   phase+j*8192,unit(peak+impact+(splash>>1)));
            break;
        }
        }
        int size = layer == BEAM ? 64 : h->end;
        int visible = pose.scale>0 ? (alpha * unit(pose.alpha) + 2048) >> 12 : 0;
        p->alphaAndId = (p->alphaAndId & (31 << 5)) | (polygon << 10) | visible;
        if (++polygon == 55) polygon = 6;
        if (!visible) continue;
        p->angle = pose.rotation;
        p->scale = (pose.scale*size)>>6;
        p->stretch = pose.stretch;
        p->position.x = mul(m[0],pose.pos.x)+mul(m[1],pose.pos.y)+mul(m[2],pose.pos.z);
        p->position.y = mul(m[3],pose.pos.x)+mul(m[4],pose.pos.y)+mul(m[5],pose.pos.z);
        p->position.z = mul(m[6],pose.pos.x)+mul(m[7],pose.pos.y)+mul(m[8],pose.pos.z);
    }
}
