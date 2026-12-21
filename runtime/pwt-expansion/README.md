# World Tournament trainers

In Trainers → World Tournament → All trainers, choose New trainer or open a trainer and choose Duplicate trainer. New entries start unassigned. Duplicates copy teams and their sets independently. Set the battle class, overworld model, rank and teams before assigning tournaments. The editor supports up to 255 total entries. The original victory tracking is unchanged.

US Black 2 and White 2 revision 0 support two independent options under Code Injection → Minor Features/Add-ons.

- Expanded PWT Champions Roster draws seven distinct trainers from the assigned pool. Without it the first seven rows participate. The bracket still has eight seats including the player. Champions and regional Leaders assignments are mutually exclusive.
- PWT Trainer Dialogue gives IDs 78–254 eight lines each in message bank 407, starting at entry 1008. Install before duplicating to copy dialogue. Otherwise these trainers use trainer 0’s lines. Trainers 53 and 54 share their original lines. Edit titles and lines under Title and dialogue.

The editor checks rank quotas and team availability on export. World Leaders, regional Leaders, Rental Master and Mix Master select rank 3. Type Expert takes all rank 2 and 3 trainers for the chosen type, including any-type entries, then fills remaining seats with rank 1.

To regenerate the embedded hooks after editing hooks.s, run `python3 runtime/pwt-expansion/build.py` with GNU Arm binutils on PATH.
