# Auto HM Field Usage

Install from **Code Injection → Quality of Life** on US revision-0 Black, White,
Black 2 or White 2. Overworld HM checks use the first compatible non-Egg party
member when the corresponding HM is in the Bag. Compatibility comes from the
loaded ROM's Pokémon data. The Pokémon's moveset stays intact.

Interact with field obstacles as usual. To use Fly or another available HM
from the Party screen, select a compatible Pokémon and open **Field HMs**.
The submenu lists the selected Pokémon's available HMs and uses that Pokémon.
The game still applies its normal location and progression rules. The patch
can be updated or removed after exporting and reopening the ROM.

Auto HM Field Usage can coexist with Menu Evolution and Learnset Viewer.
When the main party menu is full, one extra command moves into **Field HMs**
and keeps its original action.

Run `python3 runtime/auto-hm-field-usage/build.py` to rebuild the four bundles
with ARM GCC and RPMTool. Set `ARM_TOOLCHAIN_BIN` to the toolchain's bin folder
and `RPM_TOOL_JAR` to the converter's JAR if needed. Run
`python3 runtime/auto-hm-field-usage/verify.py` with Unicorn
installed to check the packaged hooks.
