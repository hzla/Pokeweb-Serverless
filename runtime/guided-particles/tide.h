// A formation is a group of independent native SPL emitters. All coordinates
// below are in camera space relative to the emitter, in 20.12 battle units.
#define TIDE_V1 0x4f475100u
enum Layer { BASIN, GATE, SEED, ORBS, VEINS, JETS, GLEAM,
             DOME, SURF, SPRAY, RIPPLES, COLLAPSE, CONTACT, LAYER_COUNT };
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
typedef struct { Vec focus, goal, eye; int radius, axis, arc; } Path;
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

// A charging orb is a fixed emitter site. Only its texture and its size
// animate. The first jet segment always begins at the same point.
static Vec nozzle(const Path *s, int j) {
    int angle = s->axis + j * 9362;
    Vec v = s->focus;
    v.x += mul(s->radius,cosine(angle));
    v.y += mul(s->radius,sine(angle));
    v.z += mul(6*PX,sine(angle*3));
    return v;
}
// The small bursts on the defender use their own translucent, broken
// brush. They appear only where a stream has reached its endpoint.
static Vec contact(Vec goal, int j) {
    int a = 16384 + j * 9362;
    int ring = (j%2 ? 19 : 13) * PX;
    goal.x += mul(ring,cosine(a));
    goal.y += mul(ring,sine(a));
    return goal;
}
// A beam travels one full path in six display ticks. Both the leading
// edge and the first splash use this same clock, including the small stagger.
enum { FIRE = 178, TRANSIT = 6, SHUT_OFF = 225 };
static int jet_age(int frame, int index) { return frame - FIRE - (index & 1); }
// Reuse the endpoints for all six segments or five spray strokes of a jet.
// This cache lives on the stack for one layer draw, never across camera changes.
typedef struct {
    Vec source, target;
    int angle, arc, age, head, tail;
} Jet;
static void begin_jet(Jet *jet, const Path *s, int j, int f) {
    jet->source = nozzle(s,j);
    jet->target = contact(s->goal,j);
    jet->angle = s->axis + j*9362;
    jet->arc = s->arc;
    jet->age = jet_age(f,j);
    jet->head = ramp(jet->age,TRANSIT);
    jet->tail = ramp(f-SHUT_OFF,TRANSIT);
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
static Vec foam(int j, int n, int f, int r, int peel) {
    int a = f * 1120 + j * 4873;
    int h = (j * 8192 / n) - ONE;
    int horizontal = mul(r, ONE - (mul(h,h)*3 >> 2)) + mul(24*PX,peel);
    Vec v = {mul(horizontal,cosine(a)), mul(h,r)+mul(3*PX,sine(a*2))-mul(19*PX,peel),
             mul(horizontal,sine(a)) + 3*PX};
    return v;
}
static void tide(const Header *h, Particle *p, const s32 *m, Vec origin, Vec target, int count, int clockAge) {
    if (!p || !p->age || !p->life || !count) return;
    int f = clockAge-1, layer = h->tag - TIDE_V1;
    // Inclusive start, exclusive end in dome ticks. Keep this guard for
    // existing full-length banks and for the clock itself, which stays live
    // while transparent. Clear opacity even when seeking backwards in Wasm.
    static const short active[LAYER_COUNT][2] = {
        {1,181}, {16,179}, {9,179}, {43,270}, {35,231}, {179,231}, {14,231},
        {253,323}, {258,358}, {185,345}, {185,364}, {184,302}, {184,269}
    };
    int alpha = h->middle[9] & 31;
    if (!alpha || f < active[layer][0] || f >= active[layer][1]) {
        for (; p; p = p->next) p->alphaAndId &= ~31;
        return;
    }
    if (count > COUNT) count = COUNT;
    int radius = h->start * PX;
    int spin = f<168 ? f : 168+(f-168)/4;
    int axis = (h->widthEase<<8) + 16384;
    int phase = (layer <= ORBS || layer == DOME || layer == COLLAPSE) ? h->turns * (spin*16384/180) : 0;
    Vec delta = {target.x-origin.x,target.y-origin.y,target.z-origin.z};
    Vec goal = to_view(delta,m);
    Vec eye = {0,0,0};
    if (layer == VEINS || layer == JETS || layer == SURF) {
        eye = to_view(origin,m);
        eye.x += m[9]; eye.y += m[10]; eye.z += m[11];
    }
    Vec base = {0,0,0};
    Vec focus = between(base,goal,250);
    focus.y += 4*PX;
    focus.z += 23*PX;
    goal.z += 8*PX;
    Path path = {focus,goal,eye,mul(radius,3482),axis,h->tilt*PX};
    int hit = f-213;
    int peel = 0, globe = 0, pressure = 0;
    Vec previous = base;
    Jet jet;
    if (layer == SURF || layer == DOME) {
        peel = smooth(ramp(hit-85,60));
        globe = mul(radius,smooth(ramp(hit-39,34))) + mul(2*PX,sine(f*1940));
        if (globe < 0) globe = 0;
        if (layer == SURF) previous = foam(0,count,f,globe,peel);
    }
    if (layer == JETS) pressure = ONE - mul(2800,smooth(ramp(f-201,28)));
    if (layer == VEINS && f >= FIRE) pressure = ONE - mul(2460,ramp(f-201,28));
    // SPL cycles translucent polygon IDs from 6 to 54. Two overlapping
    // fragments with the same ID blend only once. Preserve the original
    // 183-particle order even when a preceding batch has no live nodes.
    // Offsets are the cumulative counts in reverse Emit order, modulo 49.
    static const u8 offset[LAYER_COUNT] = {8,10,5,6,20,12,7,0,13,0,1,27,29};
    int polygon = 6 + (f * 183 + offset[layer]) % 49;
    for (int j=0; p && j<count; p=p->next,++j) {
        Pose pose = {0};
        int seed = j*27133;
        Vec v = focus;
        switch (layer) {
        case BASIN:
            v.z -= (j+1)*26*PX;
            sprite(&pose,v,(j? 98:168)*PX + mul(11*PX,sine(f*625)),
                   phase/(j?1:2) + j*20800,window(f,0,24,FIRE+3,15));
            break;
        case GATE: {
            int growth = smooth(ramp(f-18,64)), blast = smooth(ramp(f-162,21));
            v.z -= 10*PX;
            sprite(&pose,v,mul(radius+16*PX,growth)+mul(58*PX,blast),
                   phase + j*22000,window(f,15,18,FIRE+1,11));
            break;
        }
        case SEED: {
            int ignition = window(f,12,16,91,56);
            int flash = window(f,153,14,FIRE,10);
            int glow = (j?6:10)*PX + mul(32*PX,ignition) + mul(127*PX,flash);
            v.z += 4*PX;
            sprite(&pose,v,glow,phase+j*14000,window(f,8,18,FIRE+1,10));
            break;
        }
        case ORBS: {
            int fire = window(f,160,14,216,26);
            int r = (11+(j%3))*PX + mul(2*PX,sine(seed+f*1530));
            r = mul(r,smooth(ramp(f-42-j*4,47)));
            r = mul(r + mul(4*PX,fire), ONE-smooth(ramp(f-204-j,19)));
            sprite(&pose,nozzle(&path,j),r,seed-2*phase,window(f,39+j*4,20,222+j,13));
            break;
        }
        case VEINS: {
            if (f >= FIRE) {
                if (!(j%5)) begin_jet(&jet,&path,j/5,f);
                spray_stroke(&pose,&path,&jet,pressure,j);
                break;
            }
            // The outer filaments are drawn inwards by the charging orbs.
            if (j >= 21) {
                int slot = (j-21)/2;
                Vec end = nozzle(&path,slot);
                int a = path.axis + slot*9362 + mul(3700,sine(seed+f*530));
                int streak = (f*2+slot*9)%38;
                int r = (51+(j%2)*25-streak)*PX;
                Vec b = end;
                end.x += mul(r,cosine(a)); end.y += mul(r,sine(a));
                b.x += mul(r-26*PX,cosine(a)); b.y += mul(r-26*PX,sine(a));
                segment(&pose,&path,end,b,2*PX,mul(window(f,34,23,174,10),window(streak,0,7,38,14)));
                break;
            }
            int k=j%3;
            Vec end = nozzle(&path,j/3);
            Vec a = between(focus,end,k*1365), b = between(focus,end,(k+1)*1365);
            int step = (f/3)*23471;
            if (k) a.y += mul(3*PX,sine(seed+step));
            if (k<2) b.y += mul(3*PX,sine(seed+27133+step));
            segment(&pose,&path,a,b,2*PX+mul(PX,sine(step+seed)),window(f,43,18,176,10));
            break;
        }
        case JETS: {
            static const short cuts[7] = {0,682,1365,2048,2730,3413,4096};
            int index = j/6, k = j%6;
            if (!k) {
                begin_jet(&jet,&path,index,f);
                previous = stream(&jet,jet.tail);
            }
            if (jet.head <= jet.tail) break;
            int age = jet.age;
            Vec end = stream(&jet,mix(jet.tail,jet.head,cuts[k+1]));
            // Broad initial pressure front, then a fast travelling swell.
            // Size adjusts width only, so reducing it never opens cracks.
            int surge = ONE - ramp(age-TRANSIT,12);
            int swell = mul(2*PX,cosine(age*7600-k*9600-index*2500));
            int w = mul((12+k/2)*PX + mul(4*PX,surge) + swell,pressure);
            w = (w*h->end)>>6;
            int strength = window(age,0,2,SHUT_OFF+TRANSIT-FIRE,9);
            segment(&pose,&path,previous,end,w,strength);
            previous = end;
            break;
        }
        case GLEAM: {
            // The sparkles around the gate become droplets shed by the jets.
            if (f >= FIRE) {
                begin_jet(&jet,&path,j%7,f);
                int age = jet.age;
                if (age<=0 || f>=SHUT_OFF+TRANSIT) break;
                if (j<7 && age<=TRANSIT) {
                    // Pointed flashes at the advancing lip of the stream.
                    v = stream(&jet,jet.head);
                    v.z += 5*PX;
                    sprite(&pose,v,15*PX,seed+age*3700,window(age,0,2,TRANSIT+1,2));
                    break;
                }
                int t = (age*403 + seed) & 4095;
                if (t > jet.head || t < jet.tail) break;
                v = stream(&jet,t);
                int angle = seed + ((age*403+seed)>>12)*18761;
                int r = (10+j%5)*PX + mul(12*PX,t);
                v.x += mul(r,cosine(angle)); v.y += mul(r,sine(angle));
                v.z += 8*PX;
                sprite(&pose,v,(3+j%4)*PX,angle,mul(window(t,0,650,4096,1350),window(age,0,3,52,14)));
                break;
            }
            int age = (f+j*13)%49;
            int angle = seed - age*627;
            int dist = (61-age)*PX;
            v.x += mul(dist,cosine(angle)); v.y += mul(dist,sine(angle));
            v.z += 12*PX;
            sprite(&pose,v,(3+j%5)*PX,age*180, mul(window(age,0,11,48,15),window(f,13,23,FIRE,11)));
            break;
        }
        case DOME:
            v = base;
            v.z = 5*PX;
            sprite(&pose,v,globe + mul(12*PX,peel),-phase,window(hit,39,22,110,25));
            break;
        case SURF: {
            Vec b=foam(j+1,count,f,globe,peel);
            int w = mul((8+(j%3))*PX,ONE-peel)+PX;
            segment(&pose,&path,previous,b,w,window(hit,44,23,145-j%11,32));
            previous = b;
            break;
        }
        case SPRAY: {
            int age = (hit+168+j*19)%42;
            int a = seed + ((hit+168+j*19)/42)*19421;
            int r = (age+11)*PX;
            v.x = mul(r,cosine(a)); v.z = mul(r,sine(a))+14*PX;
            v.y = (age*(42-age)*13) - 16*PX + mul(13*PX,cosine(seed));
            sprite(&pose,v,(3+j%6)*PX,a+age*1280,mul(window(age,0,4,42,12),window(f,FIRE+TRANSIT,11,345,36)));
            break;
        }
        case RIPPLES: {
            int t = (hit+240+j*19)%60;
            v.x = mul((22+j%3*12)*PX,cosine(seed));
            v.y = -35*PX;
            v.z = mul(36*PX,sine(seed)) + 10*PX;
            sprite(&pose,v, (4+t/2)*PX,0,mul(window(t,0,8,60,26),window(f,FIRE+TRANSIT,22,364,35)));
            pose.scale /= 4;
            pose.stretch = 4*ONE;
            break;
        }
        case CONTACT: {
            int elapsed = jet_age(f,j)-TRANSIT;
            if (elapsed<0 || elapsed>=84) break;
            int age = elapsed % (22+j);
            int charge = smooth(ramp(age,14));
            v = contact(goal,j);
            v.y += mul(6*PX,charge);
            v.z += 4*PX;
            int r = (5+j%4)*PX + mul(10*PX,charge);
            int fade = mul(window(age,-1,4,22+j,8),window(elapsed,-1,4,84,20));
            sprite(&pose,v,r,seed+age*1229,fade);
            break;
        }
        case COLLAPSE: {
            int peak = window(hit,45,22,89,19);
            int splash = window(hit,-12,8,36,34);
            int impact = window(f,FIRE+TRANSIT-1,3,FIRE+TRANSIT+15,12);
            v = base;
            v.y -= mul(24*PX,splash);
            v.z = 36*PX;
            sprite(&pose,v,20*PX+mul(45*PX,peak)+mul(11*PX,splash)+mul(28*PX,impact),
                   phase+j*8192,unit(peak+impact+(splash>>1)));
            break;
        }
        }
        int size = layer == JETS ? 64 : h->end;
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
