# Field conditions

Open **Moves → Field conditions** with Move Data and Message Text loaded. The editor supports US revision-0 Black, White, Black 2 and White 2 with recognized battle code. Applying a change installs the required PMC loader and one shared field DLL. Export the ROM to use the rules in battle or reopen them in Pokeweb.

Choose a native condition to add effects to its usual behavior. For example, select Gravity, add **Move-type damage multiplier**, choose Rock and enter 1.4. For Rain to boost all attacks made by Electric-type Pokémon, select Rain, add **Attacker-type damage multiplier**, choose Electric and enter 1.5. The end-of-turn damage and healing effects target active Pokémon matching the chosen type. A divisor of 16 means one sixteenth of maximum HP, rounded down with a minimum of 1 HP.

**Move type never misses** skips the accuracy roll for moves of the selected battle type. Protection, type immunity and semi-invulnerable targets keep their usual checks.

**Stat boost by Pokémon type** applies a 1–700% bonus to Attack, Defense, Special Attack, Special Defense or Speed while the field is active. Either of the Pokémon’s current types can qualify. A Pokémon receives each matching rule once. For a physical counterpart to sand’s native Rock-type Special Defense bonus, choose **Sandstorm → Stat boost by Pokémon type → Rock → Defense → 50**. New rules multiply with native bonuses, so adding 50% Special Defense to Rock under Sandstorm would give approximately 2.25× Special Defense. Stat stages and party data stay unchanged.

**New condition** creates a named battle-wide field. Choose a duration from 1 to 63 turns, or 0 for the rest of the battle. Save the field, then choose **Set a field condition** in the move effect editor or **Set a field condition on entry** in the ability effect editor. A damaging move sets it on hit, a status move during its status effect, and an ability on entry or ability gain. Recipe and per-effect conditions apply. Both editors can also test whether the field is active. A new custom field replaces the previous custom field. Reapplying the active field leaves its timer alone. Native weather and rooms continue to operate alongside it.

In Black 2 and White 2 with the current Trainer Field Conditions runtime, select **Field conditions → Whole field → Custom field** in a trainer's settings to start a saved field before entry abilities.

Choose a move under **Activation animation** to play its ROM animation at the setter's position when the field starts. **None** skips the extra animation. A setter move with the same ID plays its ordinary animation once. Start and end messages are optional. Expand **In-game preview** beneath either message to see its draft in the ROM’s font and check line lengths.

One ROM can define up to 64 custom fields and 256 field effect cards. Legacy field definitions can contain up to 256 direct setter assignments. Applying a new setter primitive to the same source replaces its legacy assignment. Ability recipes, move recipes and trainer settings that reference a field must be cleared before deleting it. Saving with all field definitions and native edits removed uninstalls the field DLL.

The runtime uses battle-local state and reads native field flags or the effective weather supplied by the damage and end-of-turn calculations. Weather-dependent accuracy and stat bonuses request effective weather at most once per matching calculation, including suppression. Run `python3 runtime/field-recipes/build.py` to regenerate the bundled runtime with the ARM GNU toolchain and RPMTool. Set `ARM_TOOLCHAIN_BIN` and `RPM_TOOL_JAR` to override their locations.

To rebuild the recipe interpreters that can start custom fields, run `python3 runtime/ability-effects/build.py --custom-field-setters` and `python3 runtime/move-effects/build.py --base --side-conditions --custom-field-setters`. Repeat the move build with `--history`, `--persistent`, and `--modern-knock` in place of `--base`.
