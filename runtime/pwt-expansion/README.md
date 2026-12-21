# World Tournament trainers

In Trainers → World Tournament → All trainers, choose New trainer or open a trainer and choose Duplicate trainer. New entries from All trainers start unassigned. Choose New trainer inside a tournament to preselect it. In Type Expert, select the type first. Duplicates copy teams and their sets independently. Set the battle class, overworld model, rank and teams before assigning tournaments. The editor supports up to 255 total entries. The original victory tracking is unchanged.

US Black 2 and White 2 revision 0 support the following options under Code Injection → PWT Enhancements.

- Expanded PWT Champions Roster draws seven distinct trainers from the assigned pool. Without it the first seven rows participate. The bracket still has eight seats including the player. Champions and regional Leaders assignments are mutually exclusive.
- Custom PWT Matchmaking adds Rank quotas to each built-in tournament, separately for each Type Expert type. Choose seven entrants with at least three above rank 1. The game draws from assigned trainers of each rank and keeps its usual bracket placement. For example, set repeatable Driftveil to 3, 1, 2, 1 for ranks 1–4 and zero for higher ranks to draw one rank 4 finalist. Custom Champions quotas draw from the full pool. Restore default resumes the original or expanded Champions draw. Download tournaments are unchanged.
- PWT Trainer Dialogue gives IDs 78–254 eight lines each in message bank 407, starting at entry 1008. Install before duplicating to copy dialogue. Otherwise these trainers use trainer 0’s lines. Trainers 53 and 54 share their original lines. Edit titles and lines under Title and dialogue.

By default, repeatable Driftveil draws two rank 3 opponents, one rank 2 opponent and four rank 1 background entrants.
The first visit instead draws one each of ranks 3, 4 and 5 plus four rank 1 entrants. Use the rank buttons
to correct skipped assignments. Rank is shared across cups. Duplicate a trainer for an independent rank.
If the Regular team is too short, copy a complete team from another pool or edit the sets directly.

The editor checks rank quotas and team availability on export. By default, World Leaders, regional Leaders, Rental Master and Mix Master select rank 3. Type Expert takes all rank 2 and 3 trainers for the chosen type, including any-type entries, then fills remaining seats with rank 1.

To regenerate the embedded hooks after editing hooks.s, run `python3 runtime/pwt-expansion/build.py` with GNU Arm binutils on PATH.
