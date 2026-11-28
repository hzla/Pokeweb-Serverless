#ifndef W2_PAGED_BOXES_H
#define W2_PAGED_BOXES_H

#include <stdint.h>

enum {
    W2_BOX_COUNT = 24,
    W2_BOX_SLOTS = 30,
    W2_BOX_RECORD_SIZE = 136,
    W2_BOX_TOTAL_SLOTS = W2_BOX_COUNT * W2_BOX_SLOTS,
    W2_BOX_PAGE_SIZE = W2_BOX_SLOTS * W2_BOX_RECORD_SIZE,
    W2_BOX_SLOT_MAP_SIZE = W2_BOX_TOTAL_SLOTS / 8,
    W2_BOX_PENDING_LIMIT = 96,
    W2_BOX_RAM_BUDGET = 24 * 1024,
};

typedef enum {
    W2_BOX_OK,
    W2_BOX_SAVE_REQUIRED,
    W2_BOX_INVALID,
    W2_BOX_IO_ERROR,
    W2_BOX_BUSY,
    W2_BOX_FULL,
} W2BoxResult;

// Return nonzero only after the requested flash transfer completes.
typedef int (*W2BoxRead)(void *context, uint32_t offset, void *data, uint32_t size);
typedef int (*W2BoxWrite)(void *context, uint32_t offset, const void *data, uint32_t size);

typedef struct {
    W2BoxRead read;
    W2BoxWrite write;
    void *context;
} W2BoxIo;

typedef struct {
    W2BoxIo io;
    uint32_t saved_boxes;
    uint32_t backup_boxes;
    uint32_t staged_boxes;
    uint16_t slots[W2_BOX_TOTAL_SLOTS];
    uint8_t pending_used[W2_BOX_PENDING_LIMIT];
    uint8_t pending[W2_BOX_PENDING_LIMIT][W2_BOX_RECORD_SIZE];
    uint8_t empty[W2_BOX_RECORD_SIZE];
    _Alignas(4) uint8_t source_page[W2_BOX_PAGE_SIZE];
    _Alignas(4) uint8_t write_page[W2_BOX_PAGE_SIZE + 4];
    uint8_t cached_box;
    uint8_t target_bank;
} W2PagedBoxes;

// The native save loader supplies the validated source of each box and its
// occupancy bits. With no committed save, pass zero for both box masks.
W2BoxResult w2_boxes_open(W2PagedBoxes *boxes, const W2BoxIo *io, uint32_t saved_boxes,
                         uint32_t backup_boxes, const uint8_t *occupied, const uint8_t *empty);
W2BoxResult w2_boxes_read(W2PagedBoxes *boxes, unsigned slot, uint8_t *record);
int w2_boxes_occupied(const W2PagedBoxes *boxes, unsigned slot);
W2BoxResult w2_boxes_swap(W2PagedBoxes *boxes, unsigned first, unsigned second);
W2BoxResult w2_boxes_clear(W2PagedBoxes *boxes, unsigned slot);
// Reserve pending records before changing party state or acknowledging a catch.
// SAVE_REQUIRED leaves all previous edits intact.
unsigned w2_boxes_pending_free(const W2PagedBoxes *boxes);
W2BoxResult w2_boxes_put(W2PagedBoxes *boxes, unsigned slot, const uint8_t *record);
// Preserve White 2's current-box-first search and eight-box unlock steps.
// The caller applies the updated unlock count and acknowledges the deposit
// only on success.
W2BoxResult w2_boxes_deposit(W2PagedBoxes *boxes, unsigned current_box, unsigned *unlocked_boxes,
                            const uint8_t *record, unsigned *destination);

// Start only at a native save. The caller owns choosing and invalidating the
// destination footer while retaining a complete committed generation.
W2BoxResult w2_boxes_begin_save(W2PagedBoxes *boxes, unsigned target_bank);
W2BoxResult w2_boxes_write_block(W2PagedBoxes *boxes, unsigned box, uint16_t count, uint16_t *crc);
// Call only after the native save has committed the destination CRC table and
// footer. Cancelling keeps the RAM edits and the original reference bank.
W2BoxResult w2_boxes_end_save(W2PagedBoxes *boxes, int committed);

#endif
