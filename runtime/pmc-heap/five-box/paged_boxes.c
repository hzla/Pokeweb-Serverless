#include "paged_boxes.h"

enum {
    SAVE_BANK_SIZE = 0x26000,
    FIRST_BOX_OFFSET = 0x400,
    BOX_STRIDE = 0x1000,
    BOX_UNLOCK_STEP = 8,
    ALL_BOXES = (1u << W2_BOX_COUNT) - 1,
    NO_BOX = 0xff,
    NO_BANK = 0xff,
    PENDING_FIRST = W2_BOX_TOTAL_SLOTS,
    OCCUPIED = 0x8000,
    REFERENCE_MASK = OCCUPIED - 1,
    EMPTY = REFERENCE_MASK,
};

_Static_assert(sizeof(W2PagedBoxes) <= W2_BOX_RAM_BUDGET, "box state exceeds Five-Box RAM budget");
_Static_assert(W2_BOX_PAGE_SIZE + 4 <= BOX_STRIDE, "box record and footer do not fit");
_Static_assert(W2_BOX_COUNT * BOX_STRIDE - W2_BOX_RAM_BUDGET == 0x12000,
               "box budget must leave 72 KiB for PMC");

static void copy_record(uint8_t *out, const uint8_t *in)
{
    for (unsigned i = 0; i < W2_BOX_RECORD_SIZE; i++) {
        out[i] = in[i];
    }
}

static uint32_t flash_offset(unsigned bank, unsigned box)
{
    return bank * SAVE_BANK_SIZE + FIRST_BOX_OFFSET + box * BOX_STRIDE;
}

static W2BoxResult mutation_status(const W2PagedBoxes *boxes, unsigned slot)
{
    if (slot >= W2_BOX_TOTAL_SLOTS) return W2_BOX_INVALID;
    if (boxes->target_bank != NO_BANK) return W2_BOX_BUSY;
    return W2_BOX_OK;
}

static unsigned pending_index(uint16_t slot)
{
    return (slot & REFERENCE_MASK) - PENDING_FIRST;
}

static W2BoxResult load_source(W2PagedBoxes *boxes, unsigned box)
{
    if (boxes->cached_box == box) return W2_BOX_OK;
    boxes->cached_box = NO_BOX;
    unsigned bank = (boxes->backup_boxes >> box) & 1u;
    if (!boxes->io.read(boxes->io.context, flash_offset(bank, box),
                        boxes->source_page, W2_BOX_PAGE_SIZE)) return W2_BOX_IO_ERROR;
    boxes->cached_box = box;
    return W2_BOX_OK;
}

static const uint8_t *local_record(const W2PagedBoxes *boxes, unsigned ref)
{
    if (ref == EMPTY) return boxes->empty;
    return boxes->pending[ref - PENDING_FIRST];
}

W2BoxResult w2_boxes_open(W2PagedBoxes *boxes, const W2BoxIo *io, uint32_t saved_boxes,
                         uint32_t backup_boxes, const uint8_t *occupied, const uint8_t *empty)
{
    if ((saved_boxes & ~ALL_BOXES) || (backup_boxes & ~saved_boxes) ||
        !io || !io->read || !io->write || !empty || (saved_boxes && !occupied)) return W2_BOX_INVALID;

    boxes->io = *io;
    boxes->saved_boxes = saved_boxes;
    boxes->backup_boxes = backup_boxes;
    boxes->staged_boxes = 0;
    boxes->cached_box = NO_BOX;
    boxes->target_bank = NO_BANK;
    copy_record(boxes->empty, empty);
    for (unsigned i = 0; i < W2_BOX_PENDING_LIMIT; i++) {
        boxes->pending_used[i] = 0;
    }
    for (unsigned i = 0; i < W2_BOX_TOTAL_SLOTS; i++) {
        if (saved_boxes & (1u << (i / W2_BOX_SLOTS))) {
            unsigned present = (occupied[i / 8] >> (i % 8)) & 1u;
            boxes->slots[i] = (uint16_t)(i | present * OCCUPIED);
        } else {
            boxes->slots[i] = EMPTY;
        }
    }
    return W2_BOX_OK;
}

W2BoxResult w2_boxes_read(W2PagedBoxes *boxes, unsigned slot, uint8_t *record)
{
    if (slot >= W2_BOX_TOTAL_SLOTS || !record) return W2_BOX_INVALID;
    unsigned ref = boxes->slots[slot] & REFERENCE_MASK;
    if (ref >= PENDING_FIRST) {
        copy_record(record, local_record(boxes, ref));
        return W2_BOX_OK;
    }
    W2BoxResult result = load_source(boxes, ref / W2_BOX_SLOTS);
    if (result != W2_BOX_OK) return result;
    copy_record(record, boxes->source_page + (ref % W2_BOX_SLOTS) * W2_BOX_RECORD_SIZE);
    return W2_BOX_OK;
}

int w2_boxes_occupied(const W2PagedBoxes *boxes, unsigned slot)
{
    return slot < W2_BOX_TOTAL_SLOTS && (boxes->slots[slot] & OCCUPIED) != 0;
}

W2BoxResult w2_boxes_swap(W2PagedBoxes *boxes, unsigned first, unsigned second)
{
    W2BoxResult result = mutation_status(boxes, first);
    if (result != W2_BOX_OK) return result;
    if (second >= W2_BOX_TOTAL_SLOTS) return W2_BOX_INVALID;
    uint16_t a = boxes->slots[first];
    boxes->slots[first] = boxes->slots[second];
    boxes->slots[second] = a;
    return W2_BOX_OK;
}

W2BoxResult w2_boxes_clear(W2PagedBoxes *boxes, unsigned slot)
{
    W2BoxResult result = mutation_status(boxes, slot);
    if (result != W2_BOX_OK) return result;
    unsigned index = pending_index(boxes->slots[slot]);
    if (index < W2_BOX_PENDING_LIMIT) boxes->pending_used[index] = 0;
    boxes->slots[slot] = EMPTY;
    return W2_BOX_OK;
}

unsigned w2_boxes_pending_free(const W2PagedBoxes *boxes)
{
    unsigned available = 0;
    for (unsigned i = 0; i < W2_BOX_PENDING_LIMIT; i++) {
        available += !boxes->pending_used[i];
    }
    return available;
}

W2BoxResult w2_boxes_put(W2PagedBoxes *boxes, unsigned slot, const uint8_t *record)
{
    W2BoxResult result = mutation_status(boxes, slot);
    if (result != W2_BOX_OK) return result;
    if (!record) return W2_BOX_INVALID;

    unsigned index = pending_index(boxes->slots[slot]);
    if (index >= W2_BOX_PENDING_LIMIT) {
        for (index = 0; index < W2_BOX_PENDING_LIMIT; index++) {
            if (!boxes->pending_used[index]) break;
        }
        if (index == W2_BOX_PENDING_LIMIT) return W2_BOX_SAVE_REQUIRED;
    }
    copy_record(boxes->pending[index], record);
    boxes->pending_used[index] = 1;
    boxes->slots[slot] = (uint16_t)(OCCUPIED | (PENDING_FIRST + index));
    return W2_BOX_OK;
}

W2BoxResult w2_boxes_deposit(W2PagedBoxes *boxes, unsigned current_box, unsigned *unlocked_boxes,
                            const uint8_t *record, unsigned *destination)
{
    if (!record || !destination || !unlocked_boxes) return W2_BOX_INVALID;
    unsigned unlocked = *unlocked_boxes;
    if (unlocked > W2_BOX_COUNT || unlocked % BOX_UNLOCK_STEP || current_box >= unlocked) {
        return W2_BOX_INVALID;
    }
    if (boxes->target_bank != NO_BANK) return W2_BOX_BUSY;

    unsigned first = current_box * W2_BOX_SLOTS;
    unsigned end = unlocked * W2_BOX_SLOTS;
    for (unsigned slot = first, checked = 0; checked < end; checked++) {
        if (!w2_boxes_occupied(boxes, slot)) {
            W2BoxResult result = w2_boxes_put(boxes, slot, record);
            if (result == W2_BOX_OK) *destination = slot;
            return result;
        }
        if (++slot == end) slot = 0;
    }
    if (unlocked == W2_BOX_COUNT) return W2_BOX_FULL;

    unsigned new_end = end + BOX_UNLOCK_STEP * W2_BOX_SLOTS;
    for (unsigned slot = end; slot < new_end; slot++) {
        if (!w2_boxes_occupied(boxes, slot)) {
            W2BoxResult result = w2_boxes_put(boxes, slot, record);
            if (result == W2_BOX_OK) {
                *unlocked_boxes = unlocked + BOX_UNLOCK_STEP;
                *destination = slot;
            }
            return result;
        }
    }
    return W2_BOX_FULL;
}

W2BoxResult w2_boxes_begin_save(W2PagedBoxes *boxes, unsigned target_bank)
{
    if (target_bank > 1) return W2_BOX_INVALID;
    if (boxes->target_bank != NO_BANK) return W2_BOX_BUSY;
    uint32_t target_sources = target_bank == 1 ? boxes->backup_boxes
                                               : boxes->saved_boxes & ~boxes->backup_boxes;
    if (target_sources) return W2_BOX_INVALID;
    boxes->target_bank = (uint8_t)target_bank;
    boxes->staged_boxes = 0;
    return W2_BOX_OK;
}

static W2BoxResult materialize_page(W2PagedBoxes *boxes, unsigned box)
{
    const uint16_t *slots = boxes->slots + box * W2_BOX_SLOTS;
    uint32_t sources = 0;
    for (unsigned i = 0; i < W2_BOX_SLOTS; i++) {
        unsigned ref = slots[i] & REFERENCE_MASK;
        if (ref < PENDING_FIRST) {
            sources |= 1u << (ref / W2_BOX_SLOTS);
        } else {
            copy_record(boxes->write_page + i * W2_BOX_RECORD_SIZE, local_record(boxes, ref));
        }
    }
    // A box can contain records from many saved boxes after unsaved moves.
    // Read each required source page once, then copy the matching records.
    for (unsigned source = 0; sources && source < W2_BOX_COUNT; source++) {
        uint32_t bit = 1u << source;
        if (!(sources & bit)) continue;
        W2BoxResult result = load_source(boxes, source);
        if (result != W2_BOX_OK) return result;
        for (unsigned i = 0; i < W2_BOX_SLOTS; i++) {
            unsigned ref = slots[i] & REFERENCE_MASK;
            if (ref / W2_BOX_SLOTS == source) {
                copy_record(boxes->write_page + i * W2_BOX_RECORD_SIZE,
                            boxes->source_page + (ref % W2_BOX_SLOTS) * W2_BOX_RECORD_SIZE);
            }
        }
        sources &= ~bit;
    }
    return W2_BOX_OK;
}

static uint16_t box_crc(const uint8_t *page)
{
    uint16_t crc = 0xffff;
    for (unsigned i = 0; i < W2_BOX_PAGE_SIZE; i++) {
        crc ^= (uint16_t)page[i] << 8;
        for (unsigned bit = 0; bit < 8; bit++) {
            unsigned carry = crc & 0x8000;
            crc = (uint16_t)(crc << 1);
            if (carry) crc ^= 0x1021;
        }
    }
    return crc;
}

W2BoxResult w2_boxes_write_block(W2PagedBoxes *boxes, unsigned box, uint16_t count, uint16_t *crc)
{
    if (boxes->target_bank == NO_BANK || box >= W2_BOX_COUNT || !crc) return W2_BOX_INVALID;
    W2BoxResult result = materialize_page(boxes, box);
    if (result != W2_BOX_OK) return result;

    uint16_t value = box_crc(boxes->write_page);
    uint8_t *footer = boxes->write_page + W2_BOX_PAGE_SIZE;
    footer[0] = (uint8_t)count;
    footer[1] = (uint8_t)(count >> 8);
    footer[2] = (uint8_t)value;
    footer[3] = (uint8_t)(value >> 8);
    if (!boxes->io.write(boxes->io.context, flash_offset(boxes->target_bank, box),
                         boxes->write_page, sizeof(boxes->write_page))) return W2_BOX_IO_ERROR;
    boxes->staged_boxes |= 1u << box;
    *crc = value;
    return W2_BOX_OK;
}

W2BoxResult w2_boxes_end_save(W2PagedBoxes *boxes, int committed)
{
    if (boxes->target_bank == NO_BANK) return W2_BOX_INVALID;
    if (committed) {
        if (boxes->staged_boxes != ALL_BOXES) return W2_BOX_INVALID;
        boxes->saved_boxes = ALL_BOXES;
        boxes->backup_boxes = boxes->target_bank ? ALL_BOXES : 0;
        boxes->cached_box = NO_BOX;
        for (unsigned i = 0; i < W2_BOX_TOTAL_SLOTS; i++) {
            boxes->slots[i] = (uint16_t)((boxes->slots[i] & OCCUPIED) | i);
        }
        for (unsigned i = 0; i < W2_BOX_PENDING_LIMIT; i++) {
            boxes->pending_used[i] = 0;
        }
    }
    boxes->target_bank = NO_BANK;
    boxes->staged_boxes = 0;
    return W2_BOX_OK;
}
