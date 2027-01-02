// Shared ARM9 / WebAssembly material for 4bpp MCSS character sheets.
#include "tera_faces.h"

static const u16 TeraColor[18] = {
    0x62b4,0x197c,0x7eef,0x69ba,0x267c,0x22d7,0x1ee9,0x614e,0x7b37,
    0x155f,0x7e46,0x2369,0x17bf,0x521f,0x7f88,0x72c4,0x40ca,0x731f
};

// A signature in the transparent entry of the battle-local palette detects
// native sprite reloads even when the heap reuses the exact same addresses.
#define TERA_PALETTE_TAG 0xf47a
static void TeraRamp(u16 *colors, u8 type, int sweep) {
    u32 hue = TeraColor[type];
    colors[0] = TERA_PALETTE_TAG;
    colors[1] = 0x1062;
    for (int i = 2; i <= 15; i++) {
        u32 out = 0;
        int d = i - sweep;
        if (d < 0) d = -d;
        for (int k = 0; k <= 10; k += 5) {
            u32 tint = (hue >> k) & 31;
            u32 v = i < 8 ? (tint * i + 4) >> 3 : tint + ((31 - tint) * (i - 8) + 3) / 7;
            if (d < 3) v += ((31 - v) * (3 - d)) >> 2;
            out |= v << k;
        }
        colors[i] = out;
    }
}

static void TeraCutFaces(u8 *texels, u32 size, u32 stride, const u16 *colors, u32 pid) {
    static const int shade[6] = {-3, -1, 0, 2, 4, 9};
    u8 ink[6][16];
    for (int i = 0; i < 16; i++) {
        u32 c = colors[i];
        int light = ((c & 31) * 3 + ((c >> 5) & 31) * 5 + ((c >> 10) & 31) * 2) / 10;
        for (int s = 0; s < 6; s++) {
            int v = 2 + (light * 13 + 15) / 31 + shade[s];
            if (v < 2) v = 2;
            if (v > 15) v = 15;
            // Retain transparent pixels, outline ink, eyes and specular whites.
            ink[s][i] = !i ? 0 : light <= 3 ? 1 : light >= 30 ? 15 : v;
        }
    }
    // Work in texture space so each facet follows its animated body part.
    // Rows repeat after 64 texels. The personality only offsets the mesh.
    u32 y = pid >> 8;
    for (u32 row = 0; row < size; row += stride, y++) {
        const u8 *faces = TeraFaces[y & 63];
        for (u32 x = 0; x < stride; x++) {
            u8 pair = texels[row + x];
            if (!pair) continue;
            u8 face = faces[(x + pid) & 31];
            texels[row + x] = ink[face & 15][pair & 15] | (ink[face >> 4][pair >> 4] << 4);
        }
    }
}

