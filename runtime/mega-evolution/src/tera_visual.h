#include "tera_facets.h"
#include "tera_button.h"

static void TeraButton(volatile u16 *tiles, volatile u16 *palette) {
    for (int i = 0; i < 1920; i++) tiles[i] = TeraTiles[i];
    for (int i = 0; i < 16; i++) palette[i] = TeraPalette[i];
}
