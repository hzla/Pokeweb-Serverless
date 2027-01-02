# BW2 Script Editor

If you’ve written field scripts in Frost’s Editor or CTRMap PokeScript, start by opening the same script file in Pokeweb and decompiling it. The game still uses the same script entries, commands, flags, work slots, and text banks. Pokeweb gives those commands a Ruby-like source format with named operands where supported, structured control flow, and shortcuts for common command sequences. To move work between editors, use the compiled ROM. Each editor has its own source format.

## Open, edit, and apply

1. Open **Headers → Scripts** in a Black 2 or White 2 project with the Scripts archive and original ROM available.
2. Pick a script file by its ID or map assignment. In **Overworlds**, you can also use **Open** beside an NPC, sign, or trigger script ID to jump directly to its entry. Script file IDs and message IDs start at 0. Public script entries start at 1. A global script ID refers to a shared game routine.
3. Use **File → Decompile from ROM**. This replaces the current source draft with source reconstructed from the loaded ROM bytes. If the import is read-only, Pokeweb can show recovered code while preserving unsupported bytes. Leave **Command overlay** on **Auto** unless you know which dispatcher the file uses.
4. Edit the draft and select **Compile** to check it. Click a source error to jump to its line. **Compile & Apply** stages the compiled file in the project. Export the ROM to play the applied edit. Source drafts are saved in the browser as you type. Use **File → Download saved source** when available to keep a separate text copy.

An imported file can contain lower-level source such as `preserve_layout`, `label`, `jump`, `block`, or `data`. Keep these parts when making a targeted edit. They can hold shared code, branch targets, or data needed to reproduce the original file. The entry and movement controls handle structural edits. **Add entry** appends a slot, **Clear entry** keeps its ID and gives it a body that immediately halts, and **Remove entry** previews affected assignments before compacting later IDs. Pokeweb blocks renumbering when it cannot safely resolve a reference.

## Inspect an NPC

Click an NPC on the map preview or select one from the NPC list. The sidebar shows dialogue, recognized actions and other events using the local entry. The script editor jumps to the NPC’s local entry. For a global routine, use **Go to script** to open that file.

Editing a shared entry changes the interaction for all its callers. To change one NPC, start with **Make a private copy** in [Overworlds](Overworlds). The assignment shown above the draft takes effect with **Compile & Apply**.

## Read the source

When you decompile a matching US Black 2 or White 2 file, Pokeweb names local helpers, movements, work variables and flags. For example, in file 14 you can follow `call :check_monkey_guess` to the comparison between `correct_monkey` and `selected_monkey`. Double-click the helper name to jump to its definition. Double-click a movement name to see its steps.

Open **Definitions** to see the IDs behind names like `FLAG_MONKEY_SHOW_WON_TODAY` and `selected_brother`. The names describe the original game. Some describe the commands in a routine or the first steps in a movement list. Check the actual code before reusing a flag or changing an event in a hack. Pokeweb keeps the public entry numbers and restores your own saved source when it matches the ROM.

This example asks a question, checks the Bag, and gives a Potion if it fits. In an existing file, keep its entries and put the body in the entry assigned to your NPC.

```ruby
script :greeter, entry: 1 do
  lock
  player_choice = ask "Would you like a Potion?"
  if player_choice == ANSWER_YES
    has_space = item_check_space ITEM_POTION, 1
    if has_space
      give_item ITEM_POTION, 1
    else
      say "Your Bag is full."
    end
  end
  finish_interaction
end
```

| Feature | How to use it |
| --- | --- |
| Ruby-like blocks | Use `if`, `elsif`, `else`, and `end` for branches, `case` and `when` for choices, and `while` or `until` for loops. `next` skips to the next iteration, and `break` exits the loop. |
| Short statements | Start comments with `#`. Use postfix conditions such as `say 3 if has_space`. Calls can use optional parentheses, as in `say 3` or `say(3)`. Parentheses also help lay out long argument lists over multiple lines. |
| Positional and named arguments | Raw commands take positional arguments in the reference order. Macros accept positional or keyword forms, such as `give_item ITEM_POTION, 1` and `give_item item: ITEM_POTION, quantity: 1`. Some allow a positional argument followed by keywords, as in `say 2, actor: 3`. |
| Command results | A command with a documented result slot can often use assignment syntax. `has_space = item_check_space ITEM_POTION, 1` can introduce a new local. If `has_space` already exists, you can also pass it directly as the output operand in `item_check_space ITEM_POTION, 1, has_space`. Check the individual command for its inputs and result meanings. |
| Boolean checks | `if has_space` means `if has_space == 1`. Use an explicit comparison for values such as a count, a story stage, or a menu selection. `flag_set?(0x0123)` checks the game’s separate event-flag storage. |
| Symbols and named constants | `:greeter` names an entry and `:path` names a movement target. `ACTOR_PLAYER`, `DIR_DOWN`, `ANSWER_YES`, and `NO_HINT` are built in. Type `SPECIES_`, `ITEM_`, or `MOVE_` to autocomplete names from the loaded ROM, including custom content. Hover over a constant to see its ID. When multiple IDs normalize to the same name, the suggestions include an ID suffix such as `__624`. Explicit definitions take precedence. |
| Work variables | A lowercase name created by assignment or a command result is local to that routine. Pokeweb allocates an event scratch slot and manages it across local helpers and synchronous global calls. Hover over the name to see its slot. Use `work :stage, ID` to bind existing game storage when you need a value shared across events or saved by the game. Check that ID’s use in the ROM before reusing it. |
| Helpers | Define reusable code with `def reward(amount)` and call it with `reward(2)`. Parameters are 16-bit values. Helpers return control to the caller with `return` or at the end of the definition. Custom helpers cannot return values or call themselves recursively. |

Pokeweb compiles this Ruby-like syntax directly to BW2 field bytecode. It supports integer assignments and `+=` or `-=`. General Ruby expressions, interpolation, and libraries are outside the script language.

The applied source records the IDs of the ROM constants it used so it can still be compiled if the name bank changes. A custom name such as `SPECIES_SLITHER_WING` resolves to the ID stored in your ROM. Each command still has its own supported range. For example, the `poke_add` runtime accepts the original BW2 species range.

## Use macros or see the commands underneath

| Macro | What it does |
| --- | --- |
| `say 2` | Plays the interaction sound, turns the NPC toward the player, displays a line, waits, and closes the balloon. `say 2, actor: 3` displays the line for a specific overworld Object ID. Older source can still use `talk`. |
| `say_cry SPECIES_TEPIG, 2` | Plays the cry as the NPC speaks. Waits for the cry and your input before closing. |
| `say_and_close_all 2` | Uses the current speaker without turning them or playing a sound. Waits and closes all windows. |
| `say_and_close 2, actor: 3` | Waits and closes the specified NPC’s balloon. `say_no_wait 2, actor: 3` closes all windows without an extra input wait. |
| `show_info 2` | Plays the interaction sound and opens a style 2 info box. |
| `announce "The bridge is open."` | Displays and closes a system message without needing an NPC speaker. |
| `choice = ask 2` | Displays a question and closes the balloon after the Yes/No choice. Yes returns `0` and No returns `1`. |
| `choice = choose 2, [3, 4], 5` | Displays a question, option message IDs, and an optional visible Cancel label. Options return `1`, `2`, and so on. The visible Cancel row returns `64507`. Pressing B returns `CANCEL` (`65534`). |
| `read_sign 2, :road` | Logs the sign interaction and displays its message using `:info`, `:town`, `:post`, or `:road` styling. |
| `move_actor ACTOR_PLAYER, :path` | Runs a movement list and waits for it. To move several actors together, use an `apply_movement` for each, then one `wait_movement`. |
| `move_together 3, :react, ACTOR_PLAYER, :react` | Starts both movements, then waits once. |
| `pan_camera 9688, 0, 708608, 524288, 0, 720896, 30` | Detaches the camera and pans over 30 frames. Use `return_camera 60` to return over 60 frames and resume following the player. |
| `open_shop SHOP_BP_ITEMS, dialogue_mode: 1` | Opens the BP item counter in file 138, entry 6. The neighboring TM counter uses `SHOP_BP_TMS`. |
| `warp_to 128, 11, 9, facing: DIR_DOWN` | Fades out, moves the player to a destination zone and tile, then fades in. The positional coordinates are X and Z, with optional `height:` defaulting to 0. |
| `give_item ITEM_POTION, 1` | Calls the game's shared item-award script, which handles capacity and the award message. |
| `give_item_once ITEM_TM42, 1, flag: 343, before_msg: 2, after_msg: 3, repeat_msg: 3` | The Parasol Lady’s gift in BW2 file 942. Use a different unused saved flag for a new gift. Text IDs or quoted strings work for all three messages. Global script 2800 sets the flag even if the Bag is full. Use the space check above for a retry. |
| `finish_interaction` | Runs the completion check, unlocks actors, and halts the event. Use it in the entry after dialogue and movement cleanup. In a helper it halts the whole event. |
| `stop_companion_following 1, :none` | Releases the current companion and assigns its idle interaction script and movement behavior. |
| `delivery = poke_add species: SPECIES_TEPIG, level: 10, nature: :adamant` | Gives a Pokémon with optional nature, IVs, and moves, and tries the PC if the party is full. Returns `1` for party, `2` for PC, or `0` if delivery fails. Apply installs the runtime on supported US Black 2 or White 2 revision 0 ROMs. |

Open **Command Reference → Macros** for parameters, defaults, and compiled command sequences. Place the cursor on a standalone macro call and click **Expand macro** to edit the underlying commands. Put the cursor in an equivalent contiguous block and click **Collapse macro** to turn it back into a shortcut. Each conversion checks the compiled bytecode and is one undoable edit. Keep the explicit commands when you need behavior beyond the macro, such as three actors starting before a shared movement wait.

### Following a global call

Hover over `open_shop` or `rt_call_global` to see the ID and target. Click the command and select **Go to definition**, or double-click the command. **Find callers** lists direct calls in the applied ROM by file and byte offset. Select a result to open it. If a draft differs from the ROM, Pokeweb keeps the draft and skips the offset jump.

In file 138, `stack_push` saves the old contents of the shared slots. The two `work_set` commands load the shop and dialogue mode. `rt_call_global GLOBAL_OPEN_SHOP` calls global 10110 (hex `0x277e`). The two `stack_pop` commands restore the slots. A shop selector and an item ID can have the same number. Pokeweb uses the receiving routine to decide which name to show.

If a hack changes a shared script file, automatic import leaves those calls expanded. You can still follow the loaded ROM’s dispatch table. Check the target before using a retail macro in a custom event.

## Dialogue and menus

- `say 3` refers to message ID 3 in the map’s story bank. `say "Hello!"` lets Pokeweb resolve the ID when it compiles. `say "Hello!", actor: 3` selects an explicit speaker.
- Double-quoted strings also work in `ask`, `announce`, `read_sign`, the question and options for `choose`, and supported text operands such as the label and hint in `list_menu_add`. For example, `choice = choose "Where to?", ["Forest", "Beach"], "Cancel"`.
- Pokeweb reuses an exact matching text entry when it can. On apply, it appends new entries to the resolved bank. Compile previews this without writing the bank. If the script is shared by maps with different story banks, use an existing numeric message ID or an explicit bank in a command that supports it.
- Inside strings, use `\"` for a quote, `\n` for a line break, and `\\` for a literal backslash. Fresh decompiles can show resolved message IDs. Clicking a statically resolved message reference brings up its dialogue in the inspector, where you can edit it or open **Preview**. The **Texts** tab lists the connected messages. The text editor’s placeholder guide covers name buffers and other message controls.

## Navigate and test

- **Script** holds entries and helpers. **Definitions** holds bindings, constants, and most imported movement lists. The tabs compile together. Use **Jump to entry, helper or movement…** to navigate or double-click a movement label in an `apply_movement` call.
- Click a command or work name for context in the inspector. **Command Reference → Commands** is searchable by command name, text, or opcode, so you can find a familiar opcode even when Pokeweb spells the command differently. Descriptions and parameter meanings appear where documented.
- In the map preview, move the source cursor into an entry to find its assigned NPCs, signs, or triggers. Select the correct map when multiple zones share the file. The preview shows placement and statically known targets. Use an emulator to see movement, branching, and runtime actor changes.
- Open **Headers → Learn Scripting** to practice with an isolated copy of the current project. **Test in game** opens the lesson in a separate emulator tab. Return to the project script editor to apply edits you want to keep.
