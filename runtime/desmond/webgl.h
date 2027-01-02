// Adapter for the single-threaded browser build. Clipping, vertex lighting,
// culling and decoding VRAM textures stay in DeSmuME. A frame submitted at
// VBlank must be resolved before the first display/capture line that uses it.
#include <emscripten.h>
#include <vector>

namespace {
struct GLVertex {
    float x, y, z, w, u, v, r, g, b;
    u32 material;
};
struct GLBatch {
    u32 pixels, width, height, texture, attr, count;
};
static_assert(sizeof(GLBatch) == 24 && sizeof(GLVertex) == 40, "WebGL buffer layout");

EM_JS(int, webglEnabled, (), {
    return globalThis.POKEWEB_TEST_BATTLE?.webgl?.enabled ? 1 : 0;
});
EM_JS(void, webglInvalidate, (const void *pixels), {
    globalThis.POKEWEB_TEST_BATTLE?.webgl?.invalidate(pixels);
});
EM_JS(int, webglSubmit, (int width, int height, u32 clear, u32 depth, int flags, int alpha,
                         const void *vertices, int bytes, const void *batches, int count, const void *edges, int clearId,
                         const u8 *fogTable, u32 fogColor), {
    return globalThis.POKEWEB_TEST_BATTLE.webgl.submit(HEAPU8, width, height, clear, depth,
        flags, alpha, vertices, bytes, batches, count, edges, clearId, fogTable, fogColor);
});
EM_JS(int, webglRead, (void *dest, int bytes), {
    return globalThis.POKEWEB_TEST_BATTLE?.webgl?.finish(HEAPU8, dest, bytes) || 0;
});

bool webglPending = false;
bool submitScene(SoftRasterizerRenderer &renderer, FragmentColor clear, const FragmentAttributes &background,
                 const FragmentColor *edges, const u8 *fogTable) {
    if (!webglEnabled()) return false;
    static std::vector<GLVertex> vertices;
    static std::vector<GLBatch> batches;
    vertices.clear();
    batches.clear();
    // A zero count prepares an additional texture for the same draw.
    // The last binding carries the vertex count for the whole group.
    // Preserve DS order, including the two passes of mixed-alpha batches.
    constexpr size_t slots = 8;
    size_t first = 0;
    bool grouping = false;
    for (size_t i = 0; i < renderer.GetClippedPolyCount(); ++i) {
        if (!renderer.isPolyVisible[i]) continue;
        const CPoly &cp = renderer.GetClippedPolyByIndex(i);
        const POLY &poly = *cp.poly;
        if (poly.attribute.Mode >= 2 || poly.attribute.DepthEqualTest_Enable || poly.isWireframe()) return false;
        if (cp.type < 3) continue;
        auto *tex = static_cast<SoftRasterizerTexture *>(renderer.GetTextureByPolygonRenderIndex(i));
        const bool sampled = tex->IsSamplingEnabled();
        const u32 pixels = sampled ? reinterpret_cast<uintptr_t>(tex->GetRenderData()) : 0;
        if (sampled) {
            tex->ResetCacheAge();
            tex->IncreaseCacheUsageCount(1);
        }
        const u32 attr = poly.attribute.value;
        const u32 param = poly.texParam.value;
        const u32 format = (param >> 26) & 7;
        const bool mixed = sampled && (format == 1 || format == 6) && !(attr & 16);
        const bool opaque = ((attr >> 16) & 31) == 31 && !mixed;
        size_t index = batches.size();
        if (grouping && opaque) {
            for (size_t j = first; j < batches.size(); ++j) {
                if (batches[j].pixels != pixels) continue;
                // A texture object can only have one wrap mode per draw.
                if (((batches[j].texture ^ param) & 0xf0000) == 0) index = j;
                else grouping = false;
                break;
            }
        } else if (!opaque && !grouping && !batches.empty() &&
                   batches.back().pixels == pixels && batches.back().attr == attr &&
                   batches.back().texture == param) {
            index = first;
        }
        if (index == batches.size()) {
            u32 count = 0;
            if (!opaque || !grouping || index - first == slots) {
                first = index;
            } else {
                count = batches.back().count;
                batches.back().count = 0;
            }
            batches.push_back({pixels, (u32)tex->GetRenderWidth(), (u32)tex->GetRenderHeight(),
                               param, attr, count});
        }
        grouping = opaque;
        // Keep fog enable (bit 15) per polygon even across batched opaque draws.
        const u32 material = (attr & 0x3f1f8030u) | (sampled ? u32(index - first) : 8u);
        auto pack = [material](const VERT &v) {
            // Restore attributes before hardware perspective interpolation.
            return GLVertex{v.x,v.y,v.z,v.w,v.u*v.w,v.v*v.w,v.rf*v.w,v.gf*v.w,v.bf*v.w,material};
        };
        const GLVertex origin = pack(cp.clipVerts[0]);
        GLVertex previous = pack(cp.clipVerts[1]);
        for (int j = 2; j < cp.type; ++j) {
            vertices.push_back(origin);
            vertices.push_back(previous);
            previous = pack(cp.clipVerts[j]);
            vertices.push_back(previous);
        }
        batches.back().count += (cp.type - 2) * 3;
    }
    const auto &state = *renderer.currentRenderState;
    const int flags = !!state.wbuffer | (!!state.enableAlphaBlending << 1) |
                      (!!background.isFogged << 2) | (!!state.enableFogAlphaOnly << 3);
    const u32 fogColor = fogTable ? COLOR555TO6665(state.fogColor & 0x7fff, (state.fogColor >> 16) & 31) : 0;
    return webglSubmit(renderer.GetFramebufferWidth(), renderer.GetFramebufferHeight(), clear.color, background.depth,
                       flags, state.enableAlphaTest ? state.alphaTestRef : 0, vertices.data(),
                       vertices.size()*sizeof(GLVertex), batches.data(), batches.size(), edges,
                       background.opaquePolyID, fogTable, fogColor);
}
}
