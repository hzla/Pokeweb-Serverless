# Season settings

**Code Injection → Quality of Life → Season** supports US revision-0 Black,
White, Black 2, and White 2. Choose a cycle, apply it, and export the ROM.

- **Original cycle** restores the retail month-to-season rule.
- **Real-world seasons** uses the console or emulator date. Spring is
  March–May, summer June–August, autumn September–November, and winter
  December–February.
- **Locked** supplies the selected season every month.

Existing saves adopt the target season during a normal outdoor transition.
The patch changes the ARM9 season calculation in place and uses the existing
save format. Date-based events and daily weather tables still use the game
date. The setting is incompatible with the White 2 saved scene calendar and
Toggleable Seasons modules.

## White 2 saved scene calendar

`calendar.cpp` provides a checked US White 2 calendar override for persistent
seasonal scenes. Saved work `0x41AE` contains `0xA7C0 | season`; unmarked saves
use the original RTC policy. The native force-season flag remains clear to keep
Save available. The exporter installs the module only for persistent scenes.

Run `python3 runtime/field-season/build.py` with ARM GNU tools on PATH or
`ARM_TOOLCHAIN_BIN`, `RPM_TOOL_JAR` and a clean White 2 ROM. Outputs are
`FieldSeasonW2.dll` and its native-signature manifest under `src/assets/cutscenes/`.
Other games, modified calendar providers, conflicting saved-work use and general
seasonal event refresh are outside this adapter's contract.
