# Regional Pokédex completion

The Pokédex editor writes regional numbers to personal member 668 (BW) or 709 (BW2), or to the relocated member recorded by Pokeweb’s Species Expansion. Search member 4 determines regional traversal. The editor preserves Victini at #000 and writes contiguous numbers from #001.

For membership edits, Pokeweb installs a PMC module that derives the seen and caught totals and completion targets from the edited roster. The native regional exclusions still apply. It uses the existing Pokédex save data and is compatible with Pokeweb’s BW2 Species Expansion. Roster changes are supported on verified US revision 0 ROM layouts.

Build with `python3 runtime/pokedex/build.py`. This uses the toolchain, PMC linker, and retail symbol inputs described in [item expansion](../item-expansion/README.md). It reads clean BW1 and BW2 ROMs for the hook entry guards and writes the four regional Dex modules and their guard manifest to `src/assets/codeinjection/`.
