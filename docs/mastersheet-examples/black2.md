# Pokémon Black 2

An example mastersheet for an unmodified Pokémon Black 2 ROM.
Area order, story events, gifts and trades follow [Bulbapedia's Black 2 and White 2 walkthrough](https://bulbapedia.bulbagarden.net/wiki/Walkthrough:Pok%C3%A9mon_Black_2_and_White_2), used under [CC BY-NC-SA 2.5](https://creativecommons.org/licenses/by-nc-sa/2.5/). Trainer teams, wild Pokémon and items on the ground are read from the ROM.
Teams are Normal Mode. Each split's level cap is the highest level in its last required battle.
Hugh's team depends on your starter, so each of his battles lists all three teams.

# Cheren (Level Cap 13)

## Aspertia City
!zones 427
- Your mother gives you the Running Shoes.
- Hugh's sister gives you the Town Map and one more to pass on to Hugh.
- At the lookout, Bianca lets you choose your first Pokémon and gives you a Pokédex.
- Hugh challenges you at the lookout.
!gifts Starter Pokémon
desc: Choose one at the lookout.
Snivy
Tepig
Oshawott
end
!items Items
tm grass, TM53 Energy Ball
Town Map, Town Map — from Hugh's sister
Poké Ball, Poké Ball — ×10 from Bianca
Potion, Potion — from the gate attendant on the way to Route 19
end
!enc 3
### Rival Hugh
!trm 161 If you chose Snivy
!trm 162 If you chose Tepig
!trm 163 If you chose Oshawott

## Route 19
!zones 437
- Bianca shows you how to catch Pokémon.
- Alder offers to help you train, then leads you to Floccesy Town.
!items Items
Water Stone
Nest Ball
Potion
end
!enc 128

## Floccesy Town
!zones 439
- Alder hears Hugh went to Route 20.
!items Items
X Speed
end

## Route 20
!zones 446
!skip tr 763
- Hiker Jerome blocks the east stairway, so cross the bridge and head north.
!items Items
Parlyz Heal
Poké Ball
Antidote
Dire Hit
Rare Candy
Max Revive
Great Ball
Sticky Barb
Pecha Berry, Pecha Berry — from Cheren on your way back from Aspertia
end
!enc 129
!tr 164
!tr 165
!tr 392
!tr 173
!tr 174
!tr 175
!tr 176
!tr 206
### Stronger trainers (come back later)
!tr 386
!tr 387
!tr 388
!tr 389

## Floccesy Ranch
!zones 444, 445
- Give Hugh his Town Map.
- The ranch owner's Herdier is missing: find it in the woods to the north, cornered by a Team Plasma Grunt.
!items Items
Poké Ball
X Attack
Potion
Potion, Potion — from the ranch owner's wife
Parlyz Heal, Parlyz Heal — from Hugh
tm normal, TM21 Frustration — dropped by the fleeing Team Plasma Grunt
end
!enc 44
!enc 45
### Rival Hugh
!trm 166 If you chose Snivy
!trm 167 If you chose Tepig
!trm 168 If you chose Oshawott
### Trainers
!tr 180
!tr 181
!tr 182

## Alder's House
!zones 440
!skip tr 582
- Alder asks you to battle his two students; their Pokémon depend on your starter.
- Mr. Medal gives you the Medal Box outside.
!items Items
Medal Box, Medal Box — from Mr. Medal
end
### Alder's students (one pair, by your starter)
!trm 169
!trm 170
!trm 747
!trm 748
!trm 749
!trm 750

## Trainers' School
- The back door leads to the Aspertia Gym.
!items Items
X Defend, X Defend — from a boy in the school
end

## Aspertia Gym
!zones 489
!skip tr 764
- Clyde gives you Fresh Water at the door, as he does at every Gym.
- Cheren uses Normal types; his Pokémon know Work Up.
- Win the Basic Badge. Bianca then gives you the C-Gear.
!items Items
Fresh Water, Fresh Water — from Clyde
tm normal, TM83 Work Up — from Cheren
tm normal, TM27 Return — from Bianca
end
### Gym Trainers
!tr 171
!tr 172
### Gym Leader
!trm 156

# Roxie (Level Cap 18)

## Virbank City
!zones 448, 449
- Roxie argues with her father, who leaves to become an actor.
- After the Gym, Team Plasma appears at the southeast pier; Roxie and Hugh fight the other Grunts.
- Roxie gives you HM01 Cut. Board the ship to Castelia City with Hugh.
!items Items
Rare Candy
Poké Toy
tm normal, HM01 Cut — from Roxie after the pier battle
end
!enc 4
### Team Plasma at the pier (after the Gym)
!trm 690

## Virbank Complex
!zones 456, 457
- A man near the tree asks you to battle his three Workers.
- The Roughneck to the east swaps his Great Ball for your Poké Ball once a day.
!items Items
Silk Scarf
X Accuracy
Super Potion
tm dark, TM46 Thief
tm fighting, TM94 Rock Smash — after beating the three Workers
Ether, Ether — from the Scientist in the southern clearing
end
!enc 46
!enc 47
### Workers
!tr 203
!tr 204
!tr 205
### Trainers
!tr 738
!tr 745
!tr 746

## Virbank Gym
!zones 502
!skip tr 765
- Beat Nicky and Billy Jo to stop the music and reach Roxie.
- Win the Toxic Badge.
!items Items
tm poison, TM09 Venoshock — from Roxie
end
### Gym Trainers
!trm 178
!trm 179
### Gym Leader
!trm 157

## Pokéstar Studios
- A scout gives you a tour after the Gym.
- Act in a movie with Brycen.

## Route 20 (Team Plasma)
- A Team Plasma Grunt in a clearing south of the stairway says Team Plasma is leaving by ship. Head back to Virbank.
!trm 763

# Burgh (Level Cap 24)

## Castelia City
!zones 38, 59, 501
!skip tr 754, tr 755, tr 756
- Hugh registers you on his Xtransceiver.
- Burgh is away: Iris sends you into the sewers after Team Plasma.
- After the Gym, Colress asks for a research battle on Route 4.
!items Items
Heart Scale
Charcoal
BlackGlasses
Repel
Bicycle, Bicycle — from the Harlequin on Oceanfront Road
Rare Candy, Rare Candy — from the same Harlequin after finding the other three
Quick Claw, Quick Claw — from a woman in the Bridge Gate
Destiny Knot, Destiny Knot — from a girl on Unity Pier
tm psychic, TM44 Rest — 11th floor, building on the left of Castelia Street
tm normal, TM70 Flash — from the man looking for his sunglasses on Narrow Street
Moomoo Milk, Moomoo Milk — from the manager of Café Sonata
Amulet Coin, Amulet Coin — old man, left building, street to Route 4
tm normal, TM45 Attract — girl on 47F, south building, street to Route 4
Eviolite, Eviolite — Scientist, north building 1F, after seeing 40 Pokémon
end

## Battle Company
!zones 45, 46
- The Ace Trainer's gift depends on your starter: Miracle Seed, Charcoal or Mystic Water.
!items Items
Guard Spec.
Ether
Exp. Share, Exp. Share — from the Janitor near the entrance
Quick Ball, Quick Ball — ×2 from the Clerk near the elevator
Timer Ball, Timer Ball — ×5 from the Clerk in the middle of the room
Scope Lens, Scope Lens — from the Scientist
end
!tr 501
!tr 502
!tr 691
!tr 692
!tr 503

## GAME FREAK
!zones 48
!skip tr 140, tr 591
- Morimoto and Nishino battle you once a day.
!items Items
Revive
end
!tr 592
!tr 357

## Royal Unova
!zones 52
!skip tr 16, tr 19, tr 31, tr 32, tr 33, tr 34, tr 35, tr 36, tr 37, tr 141
- Board in the evening for ₽1,000. The trainers on board and the prize change by day.
!tr 622
!tr 623
!tr 624
!tr 625
!tr 626
!tr 627
!tr 628
!tr 629
!tr 630
!tr 631

## Castelia Sewers
!zones 495, 496, 497, 498, 499
!skip tr 462, tr 588, tr 589, tr 590, enc 38, enc 39, enc 40, enc 41
- Team up with Hugh: wild Pokémon come in pairs and your team is healed after each battle.
- Fight two Team Plasma Grunts in a Double Battle with Hugh. Hugh gives you HM04 Strength.
- The Empty Lot can only be reached through the sewers.
!items Items
Leftovers
TwistedSpoon
Rare Bone
X Special
X Sp. Def
Pearl
Heart Scale
Black Sludge
tm dark, TM41 Torment
tm normal, HM04 Strength — from Hugh
end
!enc 37
### Team Plasma (Double Battle with Hugh)
!trm 342
!trm 356
### Trainers
!tr 461
!tr 463
!tr 464
!tr 465
!tr 466
!tr 679

## Empty Lot
!zones 500
!items Items
Miracle Seed
end
!enc 1

## Castelia Gym
!zones 29, 488
!skip tr 766
- Win the Insect Badge.
!items Items
tm bug, TM76 Struggle Bug — from Burgh
end
### Gym Trainers
!tr 734
!tr 735
!tr 736
!tr 737
### Gym Leader
!trm 154

# Elesa (Level Cap 30)

## Route 4
!zones 326, 521, 528
- Colress waits here for his research battle.
!items Items
Stardust
tm ground, TM28 Dig
Grip Claw
Mystic Water
Wide Lens
BrightPowder
end
!enc 104
### Colress
!trm 358
### Trainers
!tr 210
!tr 211
!tr 212
!tr 214
!tr 215
!tr 216
!tr 217
!tr 218
!tr 220
!tr 284
!tr 296

## Desert Resort
!zones 157, 158
!items Items
Red Shard
Blue Shard
Yellow Shard
Max Ether
Green Shard
Stardust
Heart Scale
Nugget
end
!enc 10
!enc 11
!tr 662
!tr 663
!tr 664
!tr 665
!tr 666
!tr 667
!tr 668
!tr 669
!tr 670

## Relic Castle
!zones 160, 161, 175, 176, 178, 180, 181, 182
!skip enc 13, enc 15, enc 16, enc 17, enc 19
- A Volcarona waits in the north room of the lowest floor.
!items Items
tm rock, TM39 Rock Tomb
Ultra Ball
Sun Stone, Sun Stone — hidden in the center room of the lowest floor
end
!enc 12
!enc 14
!enc 18
!tr 511
!tr 510
!tr 512

## Nimbasa City
!zones 62, 64, 585
!skip tr 360, tr 361, tr 362, tr 363, tr 364, tr 365
- Team up against the Subway Bosses with your partner, Rosa or Nate.
- Fight Team Plasma with Hugh outside the Big Stadium.
- Return the Lost Xtransceiver south of the Amusement Park entrance.
!items Items
Parlyz Heal
Vs. Recorder, Vs. Recorder — from your partner after the Subway Bosses
tm normal, TM49 Echoed Voice — from a girl near the PC in the Musical Theater
Prop Case, Prop Case — from the Musical Theater owner
end
### Subway Bosses (Multi Battle)
!trm 732
!trm 733
### Team Plasma (with Hugh)
!trm 359
!trm 751
### Trainers
!tr 10
!tr 47
!tr 136
!tr 138
!tr 803
!tr 804
!tr 805
!tr 806
!tr 148
!tr 621

## Route 16
!zones 383
!items Items
tm dark, TM66 Payback
Heal Ball
Fresh Water, Fresh Water — from a Roughneck at the Bridge Gate
end
!enc 125
!tr 257
!tr 258
!tr 259
!tr 260
!tr 261
!tr 262

## Lostlorn Forest
!zones 385
!skip tr 142
!items Items
Ultra Ball
Rare Candy
Net Ball
Pecha Berry, Pecha Berry — from Serenity after you beat her
Cheri Berry, Cheri Berry — from Forrest after you beat him
tm dark, TM95 Snarl — from the Backpacker in the northwest
end
!enc 126
!tr 299
!tr 297
!tr 298

## Nimbasa Gym
!zones 63
!skip tr 767
- Win the Bolt Badge.
!items Items
tm electric, TM72 Volt Switch — from Elesa
end
### Gym Trainers
!tr 207
!tr 208
!tr 209
### Gym Leader
!trm 153

# Clay (Level Cap 33)

## Route 5
!zones 329
!skip tr 340, tr 709, tr 710, tr 711
- Bianca gives you HM02 Fly as you leave Nimbasa, then shows you a Hidden Grotto.
- Motorcyclist Charles challenges you to a Rotation Battle.
!items Items
Super Repel
Hyper Potion
tm flying, HM02 Fly — from Bianca
end
!enc 106
!tr 252
!tr 253
!tr 254
!tr 255
!tr 256
!tr 293
!tr 339

## Driftveil Drawbridge
!zones 253
- Bird Pokémon drop Feathers on the bridge.
!enc 96

## Driftveil City
!zones 96, 104, 105
!skip tr 366, tr 367, tr 696, tr 697, tr 698
- Rood, a former Team Plasma member, battles you on the hill near the Gym and asks you to look after Zorua.
!gifts Gift Pokémon
Zorua, from Rood
end
!items Items
Calcium
tm dark, TM63 Embargo
Shell Bell, Shell Bell — Grand Hotel 1F, after seeing 70 Pokémon
Haban Berry, Haban Berry — from the Axew, Grand Hotel 19F
Everstone, Everstone — Waiter, Luxury Suites 23F
Big Root, Big Root — Veteran, Continental Hotel 25F
Air Balloon, Air Balloon — Gentleman, Chateau Hotel 25F
end
### Rood
!trm 346

## Driftveil Gym
!zones 97
!skip tr 768
- Win the Quake Badge. Clay invites you to the Pokémon World Tournament.
!items Items
tm ground, TM78 Bulldoze — from Clay
end
### Gym Trainers
!tr 319
!tr 320
!tr 321
!tr 322
!tr 323
!tr 324
!tr 325
### Gym Leader
!trm 158

# Skyla (Level Cap 39)

## Pokémon World Tournament
!zones 191
- Register with Cheren and win the Driftveil Tournament: Hugh, Cheren and Colress in a row, with no items.
!notif Driftveil Tournament, Tournament teams are not trainer data, so they are not listed here., #427b9c
!items Items
PP Up
end

## Plasma Frigate
!zones 552
!skip tr 368, tr 369, tr 370, tr 371, tr 500, tr 813
- Board Team Plasma's ship at the pier with Hugh and Cheren.
- Zinzolin appears; the Shadow Triad send you off the ship.
!items Items
Revive
tm normal, TM67 Retaliate
end
### Team Plasma
!trm 372
!trm 373
!trm 374
!trm 375
!trm 376
!trm 377

## Relic Passage
!zones 503, 504, 505
!items Items
Hard Stone
Max Repel
Escape Rope
Rocky Helmet
Rare Candy
Ultra Ball
Big Pearl
Protein
end
!enc 81
!enc 82
!enc 83
!tr 563
!tr 567
!tr 568
!tr 562
!tr 564
!tr 566
!tr 561
!tr 565
!tr 569
!tr 570

## Route 6
!zones 331
- Cheren gives you HM03 Surf.
- At the Season Research Lab, a scientist asks you to raise a Deerling with Serene Grace.
!gifts Gift Pokémon
Deerling, Serene Grace, Season Research Lab
end
!items Items
Moon Stone
Elixir
Ultra Ball
tm dark, TM56 Fling
Heart Scale
PP Up
tm water, HM03 Surf — from Cheren
end
!enc 107
!tr 263
!tr 264
!tr 265
!tr 266
!tr 267
!tr 268
!tr 292
!tr 752

## Mistralton Cave
!zones 333, 334, 335
!skip enc 109, enc 110
!items Items
Yellow Shard
Dusk Ball
Hyper Potion
Blue Shard
tm rock, TM80 Rock Slide
Escape Rope
end
!enc 108
!tr 680
!tr 681
!tr 682
!tr 683

## Chargestone Cave
!zones 195, 196, 197
!skip enc 21, enc 22
- Ace Trainer Corky's battle is a Triple Battle, and Ace Trainer Vicki's a Rotation Battle.
- Doctor Kit heals your team after you beat him.
!items Items
Hyper Potion
Max Repel
Full Heal
Carbos
Magnet
Revive
Iron
Thunderstone
Escape Rope
Metal Coat
Nugget, Nugget — from the Nugget Man
Big Nugget, Big Nugget — from the Nugget Boy
end
!enc 20
!tr 537
!tr 539
!tr 541
!tr 544
!tr 546
!tr 548
!tr 542
!tr 543
!tr 671
!tr 538
!tr 540
!tr 545
!tr 547

## Mistralton City
!zones 107
- Professor Juniper gives you a Master Ball.
- The TM collector east of the Pokémon Center gives an HP Up at 10, 20, 35, 50, 70 and 95 TMs.
!items Items
tm flying, TM58 Sky Drop
Max Repel
Master Ball, Master Ball — from Professor Juniper
tm flying, TM40 Aerial Ace — hidden at the south end of the runway
end

## Route 7
!zones 337
- Trade: Emolga for the Hiker's Gigalith (holding a Leppa Berry).
!items Items
Zinc
tm bug, TM81 X-scissor
Leaf Stone
Elixir
end
!enc 111
!tr 269
!tr 270
!tr 271
!tr 272
!tr 273
!tr 274
!tr 275
!tr 276
!tr 302

## Celestial Tower
!zones 338, 339, 340, 341, 342
!skip tr 457, tr 458, tr 459, tr 460, enc 114, enc 115
- Ring the bell on the roof.
- Nurse Dixie on 3F heals your team after you beat her.
!items Items
Hyper Potion
tm fire, TM61 Will-o-wisp
Revive
PP Up
tm ghost, TM65 Shadow Claw
Lucky Egg, Lucky Egg — from Professor Juniper on 1F
Ghost Gem, Ghost Gem — hidden on the roof
end
!enc 112
!enc 113
!tr 455
!tr 549
!tr 554
!tr 550
!tr 553
!tr 555
!tr 673
!tr 551
!tr 552
!tr 556

## Mistralton Gym
!zones 108
!skip tr 769
- Move while the wind is still. Win the Jet Badge.
- Skyla then flies you to Lentimas Town.
!items Items
tm flying, TM62 Acrobatics — from Skyla
end
### Gym Trainers
!tr 149
!tr 150
!tr 151
!tr 152
!tr 332
### Gym Leader
!trm 155

# Drayden (Level Cap 48)

## Lentimas Town
!zones 458
- Professor Juniper asks you to see Drayden in Opelucid City. Bianca goes into Reversal Mountain.
!items Items
Fire Stone
end

## Strange House
!zones 462, 510, 511, 512, 513, 514, 569, 570, 571, 572
!skip enc 62, enc 63, enc 64, enc 65, enc 66, enc 67, enc 68, enc 69, enc 70
!items Items
Spell Tag
Dusk Stone, Dusk Stone — ×2
Full Heal
Rare Candy
Lunar Wing, Lunar Wing — center staircase room, upper level
end
!enc 61
!tr 390
!tr 391

## Reversal Mountain
!zones 461, 531, 532, 533, 534, 535, 536, 537
!skip tr 4, enc 49, enc 50, enc 52, enc 53, enc 54, enc 55
- Bianca travels with you.
- Black Belt Corey's battle is a Rotation Battle, and Battle Girl Chan's a Triple Battle.
!items Items
Full Heal
tm ghost, TM30 Shadow Ball
Smoke Ball
Fire Stone
Escape Rope
Max Repel, Max Repel — ×2
Toxic Orb
Revive
PP Up
tm rock, TM69 Rock Polish
Nugget
Hyper Potion
tm normal, TM54 False Swipe — from a Scientist for completing the Habitat List here
end
!enc 48
!enc 51
!tr 467
!tr 468
!tr 523
!tr 517
!tr 789
!tr 521
!tr 786
!tr 520
!tr 515
!tr 513
!tr 522
!tr 524
!tr 672

## Undella Town
!zones 412, 416
!skip tr 456, tr 693, tr 694, tr 695
- Hugh challenges you at the gate.
!items Items
Berry Juice
end
!enc 132
### Rival Hugh
!trm 378 If you chose Snivy
!trm 379 If you chose Tepig
!trm 380 If you chose Oshawott

## Undella Bay
!zones 240
!items Items
Splash Plate
Draco Plate
end
!enc 43
!tr 313
!tr 314
!tr 315
!tr 316
!tr 317
!tr 318

## Route 13
!zones 370
!items Items
Max Repel
Red Shard
Star Piece
Max Ether
Hyper Potion
tm psychic, TM29 Psychic
Ultra Ball
Luxury Ball
Blue Shard
end
!enc 121
!tr 133
!tr 134
!tr 286
!tr 287
!tr 288
!tr 289
!tr 290
!tr 294
!tr 295
!tr 730
!tr 731

## Lacunosa Town
!zones 406, 411
!skip tr 701, tr 702, tr 703
- Team up with Hugh against Zinzolin and a Grunt.
!items Items
Full Heal
Timer Ball
Metronome
end
### Team Plasma (Multi Battle with Hugh)
!trm 704
!trm 705

## Route 12
!zones 368
!items Items
Timer Ball
PP Up
Max Potion
Green Shard
Yellow Shard
end
!enc 120
!tr 291
!tr 300
!tr 301

## Village Bridge
!zones 255, 257
!items Items
Ultra Ball
Heart Scale
Big Pearl
Carbos
Rare Candy
Blue Shard
end
!enc 97
!tr 177
!tr 336
!tr 338
!tr 349
!tr 726
!tr 727
!tr 728
!tr 729
!tr 335

## Route 11
!zones 365
!skip tr 304
!items Items
Razor Fang
Zinc
Full Heal
end
!enc 119
!tr 303
!tr 305

## Opelucid City
!skip tr 381, tr 382, tr 383, tr 384, tr 385, tr 159, tr 770, tr 583, tr 584, tr 585, tr 586, tr 587
- Iris suggests training on Route 9 before you challenge Drayden.
!items Items
Float Stone, Float Stone — from the Linebacker, Drayden's house 2F
Ring Target, Ring Target — from the girl, Drayden's house 2F
Smoke Ball, Smoke Ball — from the Lady east of the Gym
end

## Route 9
!zones 348
!items Items
Iron
HP Up
Quick Ball
Nugget
Elixir
end
!enc 118
!tr 219
!tr 328
!tr 329
!tr 330
!tr 331

## Shopping Mall Nine
!zones 350, 351
!items Items
Poké Doll
end
!tr 11
!tr 12

## Opelucid Gym
!zones 121
!skip tr 770
- Win the Legend Badge. Drayden tells you about Kyurem and the DNA Splicers.
!items Items
tm dragon, TM82 Dragon Tail — from Drayden
end
### Gym Trainers
!tr 381 First gate
!tr 383 Left
!tr 382 Right
!tr 385 Left, Rotation Battle
!tr 384 Right, Triple Battle
### Gym Leader
!trm 159

# Marlon (Level Cap 51)

## Opelucid City (Team Plasma)
!zones 120
- Team Plasma's ship freezes the city and Zinzolin demands the DNA Splicers.
- Beat the Grunts, then Zinzolin. The Shadow Triad steal the DNA Splicers.
### Team Plasma
!trm 585
!trm 586
!trm 587
!trm 584
!trm 583

## Humilau City
!zones 465
- Find Marlon on the pier.
- Trade: Mantine for the Roughneck's Tangrowth, in the house north of the Gym.
!items Items
Shell Bell
Protein
Heart Scale
Pearl, Pearl — from the Socialite after walking her Mienfoo
Heart Scale, Heart Scale — ×5 from the Nurse if you have a Luvdisc
end
!enc 5

## Humilau Gym
!zones 473
!skip tr 771
- Cross the lily pads from dock to dock. Win the Wave Badge.
!items Items
tm water, TM55 Scald — from Marlon
end
### Gym Trainers
!tr 350
!tr 351
!tr 352
!tr 353
!tr 354
!tr 355
### Gym Leader
!trm 160

# Team Plasma (Level Cap 52)

## Route 22
!zones 474
- Colress gives you the Colress MCHN.
!items Items
Max Potion
Calcium
Rare Candy
Poison Barb
PP Up
Red Shard
Colress MCHN, Colress MCHN — from Colress
end
!enc 130
!tr 43
!tr 44
!tr 306
!tr 307
!tr 333
!tr 334

## Route 21
!zones 463
!items Items
Big Pearl
PP Up
end
!enc 134
!tr 308
!tr 309
!tr 310
!tr 311
!tr 312
!tr 326
!tr 327

## Seaside Cave
!zones 515, 516
!items Items
Dive Ball
Full Restore
Heart Scale
tm poison, TM06 Toxic
Max Repel
Rare Candy
end
!enc 93
!enc 94
!tr 580
!tr 469
!tr 470
!tr 473
!tr 474
!tr 471
!tr 472

## Plasma Frigate (Route 21)
!zones 553, 556, 558, 559, 575, 576, 577, 578, 579, 580, 582, 583
!skip tr 430, tr 432, tr 434, tr 435, tr 438, tr 439, tr 794, tr 795, tr 796
- Team up with Hugh on 1F; Zinzolin and a Grunt battle you together.
- Below deck, the Grunts in the rooms are optional.
!items Items
Magmarizer
Electirizer
end
### 1F (Multi Battles with Hugh)
!trm 500
!trm 798
!trm 799
!trm 347
!trm 797
### B1F, bow entrance
!tr 800
!tr 801
!tr 427
!tr 426
!tr 436
!tr 343
!tr 428
!tr 429
!tr 437
### B1F, stern entrance
!tr 812
!tr 802
!tr 443
!tr 451
!tr 442
!tr 450
!tr 441
!tr 444

## Plasma Frigate (Giant Chasm)
!zones 554, 555, 557, 561
!skip tr 441, tr 442, tr 443, tr 444, tr 450, tr 451, tr 497, tr 813
- The ship lands in the Giant Chasm's crater forest. Beat Colress aboard, then the Shadow Triad.
- Doctor Julius heals your team after you beat him.
!items Items
Zinc
Max Elixir
Max Revive
Power Band
end
### 1F (Multi Battles)
!trm 807
!trm 809
### B2F
!tr 430
!tr 431
!tr 811
!tr 432
!tr 438
!tr 439
!tr 434
!tr 810
!tr 808
!tr 435
### Colress
!trm 344
### Shadow Triad
!trm 348
!trm 498
!trm 499

## Giant Chasm
!zones 230, 231, 232, 233, 234, 604
!skip enc 35, enc 36
- Rood gives you three Max Revives after you beat the Grunt in the crater forest.
- Ghetsis fuses Kyurem with N's dragon. Beat the fused Kyurem (it can't be caught), then Ghetsis.
!items Items
Yellow Shard
Max Repel
tm ice, TM13 Ice Beam
Star Piece, Star Piece — ×3
Carbos
Sun Stone
PP Up
tm psychic, TM03 Psyshock
Moon Stone, Moon Stone — ×2
Razor Claw, Razor Claw — ×2
Max Revive, Max Revive — ×3 from Rood
end
!enc 32
!enc 33
!enc 34
### Team Plasma
!trm 724
### Ghetsis
!trm 345

# Pokémon League (Level Cap 59)

## Route 23
!zones 475
!items Items
Repeat Ball
Calcium
Full Heal
HP Up
Max Potion
tm dark, TM12 Taunt
Iron
tm normal, TM05 Roar
Star Piece
Heart Scale
Green Shard
tm fire, TM35 Flamethrower — from the old man in the second house
end
!enc 131
!tr 475
!tr 476
!tr 477
!tr 478
!tr 479
!tr 480
!tr 481
!tr 482
!tr 483
!tr 484
!tr 485
!tr 486

## Victory Road
!zones 228, 573, 587, 588, 589, 590, 591, 592, 593
- N gives you HM05 Waterfall at the entrance.
- Hugh challenges you on the northern path.
!items Items
tm dark, TM01 Hone Claws
Star Piece
PP Up
tm electric, TM93 Wild Charge
Full Restore, Full Restore — ×2
Ultra Ball, Ultra Ball — ×2
Max Repel, Max Repel — ×2
Escape Rope
Rare Candy
PP Max
Dragon Fang
Max Elixir
Max Revive
Dragon Scale
tm water, HM05 Waterfall — from N
tm electric, TM24 Thunderbolt — from Hugh after your battle
end
!enc 31
!enc 71
!enc 72
!enc 73
!enc 74
!enc 75
!enc 76
!enc 77
### Trainers
!tr 594
!tr 595
!tr 596
!tr 597
!tr 614
!tr 615
!tr 598
!tr 599
!tr 611
!tr 600
!tr 601
!tr 610
!tr 613
!tr 602
!tr 603
!tr 657
!tr 658
!tr 659
!tr 604
!tr 605
!tr 606
!tr 607
!tr 608
!tr 609
!tr 612
### Rival Hugh
!trm 684 If you chose Snivy
!trm 685 If you chose Tepig
!trm 686 If you chose Oshawott

## Pokémon League
!zones 140, 141, 142, 143, 144
!skip tr 143, tr 144, tr 145, tr 146, tr 536, tr 772, tr 773, tr 774, tr 775, tr 776, tr 777, tr 778, tr 779, tr 780, tr 781
- Battle the Elite Four in any order, then Champion Iris.
### Elite Four
!trm 38 Shauntal
!trm 40 Grimsley
!trm 41 Caitlin
!trm 39 Marshal
### Champion
!trm 341
