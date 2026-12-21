# Custom Pokémon gifts

In the BW2 script editor, assign the result of `poke_add` to a work variable.

```ruby
delivery = poke_add species: SPECIES_TEPIG, level: 10, nature: :adamant, attack_iv: 31, move_1: MOVE_FLAME_CHARGE
```

Use the project's species and move constants or numeric IDs. Nature accepts names
such as `:adamant` and IDs 0–24. The six IV fields are `hp_iv`, `attack_iv`,
`defense_iv`, `speed_iv`, `sp_attack_iv`, and `sp_defense_iv`, each 0–31.
Use `move_1` through `move_4` to replace specific slots. Use 0 to clear a move slot.
Omitted fields keep the normal generated nature, IVs, and moves.

The result is 1 for party delivery, 2 for PC delivery, or 0 on failure. Record
one-time gifts only on 1 or 2. When the party is full, the native PC insertion
routine stores the same customized Pokémon. The command supports standard-form
hatched Pokémon with retail species and move IDs on US revision-0 Black 2 and
White 2. The editor installs the PMC module when applying the first script
that uses the command. Academy lesson 103 installs it in the practice copy.

Build the bundled DLLs with ARM GNU tools, Java, and RPMTool on the classpath.

```sh
python3 runtime/poke-add/build.py --rpm-tool /path/to/RPMTool.jar
```

Run the emulator check with a supported ROM and either `fresh` or `full`.

```sh
node_modules/.bin/vite-node runtime/poke-add/verify.ts /path/to/game.nds full
```
