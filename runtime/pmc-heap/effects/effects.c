// PMC owns linking and lifetime. Only the backing storage of the three
// effect images changes, including the temporary images in the boot scan.
#include <stdint.h>

typedef uint32_t u32;
typedef struct { void *archive; u32 index; } FileID;
typedef struct { FileID id; void *raw, *image; } Slot;
static Slot slots[3];
static int initialized;
static const char *const paths[] = {
    "rom:/patches/AbilityEffects.dll", "rom:/patches/ItemEffects.dll", "rom:/patches/MoveEffects.dll"
};

// Addresses supplied for the verified US game at installation.
typedef struct {
    int (*resolve)(FileID *, const char *);
    void *(*allocate)(u32, u32);
    void (*release)(void *);
    void *(*reallocStatic)(void *, u32);
} Services;
extern const Services services;
typedef void *(*Allocate)(void *, u32);
typedef void *(*Resize)(void *, void *, u32);
typedef void (*Release)(void *, void *);

// ReadModule has the original FSFileID at sp. Its header buffer at sp+8
// has already replaced the other copy with the first 24 bytes of the DLL.
__attribute__((naked)) void readImage(void) {
    __asm__("mov r2, sp\n b allocateImage");
}

void *allocateImage(u32 size, Allocate **heap, const FileID *file) {
    if (!initialized) {
        for (unsigned i = 0; i < 3; ++i)
            services.resolve(&slots[i].id, paths[i]);
        initialized = 1;
    }
    for (unsigned i = 0; i < 3; ++i) {
        Slot *s = &slots[i];
        if (!s->id.archive || s->id.archive != file->archive || s->id.index != file->index || s->image) continue;
        // HEAPID_USER | HEAPID_TAIL_BIT. Use the fallible core pair so
        // unavailable storage can take the original allocator path.
        if (size && size <= 0x400000) {
            void *raw = services.allocate(0x8001, size + 7);
            if (raw) {
                u32 image = ((u32)raw + 7) & ~7u;
                // Direct Thumb calls must remain in range, including on DSi.
                if (image >= 0x02000000 && image <= 0x02400000 - size) {
                    s->raw = raw;
                    s->image = (void *)image;
                    return s->image;
                }
                services.release(raw);
            }
        }
        break;
    }
    return (*heap)[2](heap, size);
}

// LoadModule normally reads a PMC allocator pointer from image[-4].
// ReadModule has already reserved the full expanded size.
void *prepareImage(void *image, u32 size) {
    for (unsigned i = 0; i < 3; ++i)
        if (image && slots[i].image == image) return image;
    return services.reallocStatic(image, size);
}

// FixModule shrinks after internal relocation. Keep the original backing
// allocation and address stable. PMC still adjusts its logical image size.
void *fixImage(Resize **heap, void *image, u32 size) {
    for (unsigned i = 0; i < 3; ++i)
        if (image && slots[i].image == image) return image;
    return (*heap)[3](heap, image, size);
}

static int releaseOwned(void *image) {
    for (unsigned i = 0; i < 3; ++i) {
        Slot *s = &slots[i];
        if (image && s->image == image) {
            void *raw = s->raw;
            s->image = s->raw = 0;
            services.release(raw);
            return 1;
        }
    }
    return 0;
}

// Failed module verification releases through the allocator directly.
void rejectImage(Release **heap, void *image) {
    if (!releaseOwned(image)) (*heap)[4](heap, image);
}

// Runs after UnloadModule has unlinked imports and notified listeners.
void freeImage(Release **manager, void *image) {
    if (!releaseOwned(image)) (*manager)[3](manager, image);
}
