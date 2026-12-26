# Wild Hidden Abilities

Open **Pokémon → Personal → Wild abilities** and select **Enable wild hidden abilities** once per ROM. Set **Hidden ability chance** to a whole percentage for each Pokémon or form. `0%` uses the regular ability roll, and `100%` always uses Ability 3 when it is set. Export the ROM and cold boot to play with the changes.

Supports US revision-0 Black, White, Black 2, and White 2 with the compatible native wild Pokémon constructor. The rate applies to each Pokémon created by that constructor, including both opponents in double encounters. Encounters that explicitly force a hidden ability still do so. Roamers, scripted static battles, and gifts use separate constructors. ROMs with a replacement wild constructor, including Cascade White variants that use one, require their own runtime support.

The PMC module wraps the stats recalculation call in overlay 21 for BW and overlay 36 for BW2. It uses the same form-resolved personal record as the constructor. The percentage is stored in personal byte `0x3B` (BW) or `0x3F` (BW2) and starts at zero. Installation checks the relevant native code and rejects conflicting hooks or records that already use that byte.

Rebuild `runtimes.json` with `python3 runtime/wild-hidden-abilities/build.py` using `ndspy` and `arm-none-eabi-gcc`. Set `WILD_ABILITY_ROM_DIR` to the directory containing `cleanblack.nds`, `cleanwhite.nds`, `cleanblack2.nds`, and `cleanwhite2.nds` if they are stored outside the parent workspace.

Run `python3 runtime/wild-hidden-abilities/verify_runtime.py` with Unicorn installed to check the generated Thumb hooks.
