// Included once from GPU.cpp. The browser composites Gen 5 BG0 against
// native DS layers while the 3D framebuffer stays in the WebGL device.
#include <emscripten.h>
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif
extern bool browserTexture;
extern void browserRead3D();
bool browserVideo = false;
bool browserPresented = false;

namespace {
bool presentFrame = false;
u32 composition[192][256];
u32 overlays[4][192][256];
u32 *activeRow = nullptr;
unsigned overlayCount = 0;
bool hasBG0 = false;

// Sprite position and size come entirely from OAM. Cache the ordered
// candidate list, never the pixels or palette. Comparing the full table
// catches DMA and mid-frame changes, including after a state restore.
struct BrowserSpriteRows {
    OAMAttributes oam[128];
    u8 ids[192][128];
    u8 count[192];
    bool valid;

    bool matches(const OAMAttributes *source) const {
#ifdef __wasm_simd128__
        static_assert(sizeof(oam) == 1024, "OAM layout");
        const u8 *a = reinterpret_cast<const u8 *>(oam);
        const u8 *b = reinterpret_cast<const u8 *>(source);
        for (size_t i = 0; i < sizeof(oam); i += 64) {
            v128_t changed = wasm_i32x4_splat(0);
            for (size_t j = i; j < i + 64; j += 16)
                changed = wasm_v128_or(changed, wasm_v128_xor(wasm_v128_load(a + j), wasm_v128_load(b + j)));
            if (wasm_v128_any_true(changed)) return false;
        }
        return true;
#else
        return memcmp(source, oam, sizeof(oam)) == 0;
#endif
    }

    const u8 *lookup(const OAMAttributes *source, const SpriteSize (&sizes)[4][4],
                     unsigned line, size_t &length) {
        if (line >= 192) return nullptr;
        if (!valid || !matches(source)) {
            // If a game rewrites OAM during display, use the original
            // scanline loop until the next frame instead of rebuilding it.
            if (valid && line != 0) return nullptr;
            memcpy(oam, source, sizeof(oam));
            memset(count, 0, sizeof(count));
            for (unsigned id = 0; id < 128; ++id) {
                const auto &obj = oam[id];
                if (!obj.RotScale && obj.Disable) continue;
                const unsigned height = sizes[obj.Size][obj.Shape].height
                    << (obj.RotScale && obj.DoubleSize ? 1 : 0);
                for (unsigned offset = 0; offset < height; ++offset) {
                    const unsigned y = (obj.Y + offset) & 255;
                    if (y < 192) ids[y][count[y]++] = id;
                }
            }
            valid = true;
        }
        length = count[line];
        return ids[line];
    }
};
BrowserSpriteRows spriteRows[2] = {};

EM_JS(int, browserCanCompose, (), {
    return globalThis.POKEWEB_TEST_BATTLE?.webgl?.canCompose ? 1 : 0;
});
EM_JS(int, browserPresent, (int width, int main, void *upper, int upperWidth, void *lower,
                            int lowerWidth, void *mask, void *layers, int count), {
    return globalThis.POKEWEB_TEST_BATTLE.webgl.present(HEAPU8, width, main, upper, upperWidth,
                                                       lower, lowerWidth, mask, layers, count);
});

// The CPU builds the ordinary 2D pixel as if BG0 were transparent. For
// non-transparent fragments save its input color and the DS effect instead.
// Bits 0..14 color, 15..17 operation, 18..22 EVY, 23..25 overlay count,
// 26..31 final master brightness. See desmondWebGL.ts for the inverse.
void browserLayer(const GPUEngineCompositorInfo &line, const u8 *window, const u8 *effects) {
    if (!presentFrame) return;
    hasBG0 = true;
    activeRow = composition[line.line.indexNative];
    const auto &s = line.renderState;
    const auto *color = static_cast<const u16 *>(line.target.lineColorHeadNative);
    unsigned intensity = std::min<unsigned>(16, s.masterBrightnessIntensity);
    unsigned master = !intensity ? 0 : s.masterBrightnessMode == GPUMasterBrightMode_Up ? intensity :
                      s.masterBrightnessMode == GPUMasterBrightMode_Down ? 16 + intensity : 0;
    unsigned effect = 1;
    if (s.blendEVY && s.srcEffectEnable[GPULayerID_BG0]) {
        if (s.colorEffect == ColorEffect_IncreaseBrightness) effect = 3;
        if (s.colorEffect == ColorEffect_DecreaseBrightness) effect = 4;
    }
    for (unsigned x = 0; x < 256; ++x) {
        const unsigned op = s.dstBlendEnable[line.target.lineLayerIDHeadNative[x]] ? 2 :
                            (effects && !effects[x]) ? 1 : effect;
        activeRow[x] = (window && !window[x]) ? 0 : (color[x] & 32767u) | (op << 15) |
                       (u32(s.blendEVY) << 18) | (master << 26);
    }
}

// Because there are three other BGs and one winning sprite per pixel,
// four blend operations suffice even for overlapping translucent layers.
void browserOverlay(const GPUEngineCompositorInfo &line, u16 color, bool effects,
                    bool sprite, u8 alpha, u8 mode) {
    const unsigned x = line.target.xNative;
    u32 &mask = activeRow[x];
    if (!mask) return;
    const auto &s = line.renderState;
    const unsigned count = (mask >> 23) & 7;
    const bool forced = sprite && (mode == OBJMode_Transparent || mode == OBJMode_Bitmap);
    const bool blend = forced || (effects && s.srcEffectEnable[s.selectedLayerID] &&
                                  s.colorEffect == ColorEffect_Blend);
    const auto prev = *line.target.lineLayerID;
    const bool cpuBlend = blend && s.dstBlendEnable[prev];
    const bool glBlend = count ? cpuBlend : blend && s.dstBlendEnable[GPULayerID_BG0];
    if (!glBlend && !cpuBlend) {
        mask = 0; // An opaque 2D pixel hides all lower layers.
        return;
    }
    unsigned a = s.blendEVA, b = s.blendEVB;
    if (!glBlend) {
        // The 2D destination was a blend target, but BG0 isn't.
        a = 16;
        b = 0;
        if (effects && s.srcEffectEnable[s.selectedLayerID]) {
            if (s.colorEffect == ColorEffect_IncreaseBrightness) color = s.brightnessUpTable555[color & 32767];
            if (s.colorEffect == ColorEffect_DecreaseBrightness) color = s.brightnessDownTable555[color & 32767];
        }
    } else if (forced && alpha != 255) {
        a = alpha;
        b = 16 - alpha;
    }
    if (count >= 4) return;
    overlays[count][line.line.indexNative][x] = (color & 32767u) | (a << 16) | (b << 21);
    mask += 1u << 23;
    overlayCount = std::max(overlayCount, count + 1);
}

void browserDisplay(const NDSDisplayInfo &info) {
    if (!browserVideo || !presentFrame) return;
    const int main = GPU->GetEngineMain()->GetTargetDisplayByID();
    browserPresented = browserPresent(info.customWidth, main, info.renderedBuffer[0], info.renderedWidth[0],
        info.renderedBuffer[1], info.renderedWidth[1], (hasBG0 && info.isDisplayEnabled[main]) ? composition : nullptr,
        overlays, overlayCount);
}
}

void browserStartFrame(bool present) {
    browserVideo = browserCanCompose();
    presentFrame = present;
    browserPresented = hasBG0 = false;
    overlayCount = 0;
    if (browserVideo && present) memset(composition, 0, sizeof(composition));
    if (!browserVideo && browserTexture) browserRead3D();
    GPU->SetWillAutoResolveToCustomBuffer(!browserVideo);
}
