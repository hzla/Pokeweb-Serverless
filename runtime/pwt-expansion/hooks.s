.syntax unified
.cpu arm946e-s
.thumb
.section .champions,"ax"
@ r0 = match, r1 = bracket. Reservoir of seven unique trainer IDs.
push {r4-r7,lr}
ldr r2,[r0,#4]
ldr r3,[r0,#8]
eors r2,r3
ldr r0,[r0]
ldrh r4,[r0,#10]
ldr r5,[r0,#12]
movs r6,#0
movs r7,#0
movs r0,#255
lsls r0,#8
strh r0,[r1]
loop:
cmp r6,r4
bhs done
ldrb r0,[r5,#6]
cmp r0,#1
bne next
adds r7,#1
subs r0,r7,#1
cmp r7,#7
bls store
ldr r3,=1664525
muls r2,r3
ldr r3,=1013904223
adds r2,r3
lsrs r0,r2,#8
muls r0,r7
lsrs r0,#24
cmp r0,#7
bhs next
store:
adds r0,#1
lsls r0,#1
strh r6,[r1,r0]
next:
adds r6,#1
adds r5,#16
b loop
done:
@ Underfilled pools are rejected on export. Initialize any remaining slots.
cmp r7,#7
bhs finish
adds r7,#1
lsls r0,r7,#1
movs r3,#0
strh r3,[r1,r0]
b done
finish:
pop {r4-r7,pc}
.ltorg

.section .dialogue,"ax"
@ After GetTrainerId. Keep stock lookups through 77. For higher IDs,
@ use row zero, version zero (base 0) and bias the fifth argument.
cmp r4,#78
blo original
subs r4,#78
lsls r4,#3
ldr r0,=1008
adds r4,r0
ldr r0,[sp,#24]
adds r0,r4
str r0,[sp,#24]
movs r4,#0
movs r5,#0
original:
bx lr
.ltorg

@ All built-in pick calls except Download take (match, result).
@ The eight-byte rows are indexed by cup, or 16 + type for Type Expert.
@ A zero first byte delegates Champions / Type Expert to the original picker.
.section .matchmaking,"ax"
push {r3-r7,lr}
adds r4,r0,#0
adds r5,r1,#0
ldr r2,[r4]
ldr r3,[r2,#4]
@ The stock dispatcher routes unknown cup IDs to the Driftveil picker.
cmp r3,#15
bls valid_cup
movs r3,#0
valid_cup:
cmp r3,#2
bne lookup
ldrb r3,[r2,#8]
adds r3,#16
cmp r3,#32
bhi original_type
lookup:
adr r6,rows
lsls r3,#3
adds r6,r3
ldrb r0,[r6]
cmp r0,#0
bne fixed
cmp r3,#8
bne original_type
ldr r3,champion_fn
b invoke
original_type:
ldr r3,type_fn
b invoke
fixed:
movs r7,#7
pick:
ldrb r2,[r6,r7]
cmp r2,#0
beq skip
adds r0,r4,#0
adds r1,r7,#0
ldr r3,rank_fn
blx r3
skip:
subs r7,#1
bne pick
ldr r3,result_fn
invoke:
adds r0,r4,#0
adds r1,r5,#0
blx r3
pop {r3-r7,pc}
.balign 4
@ White 2 Thumb pointers, shifted for Black 2 by the DLL builder.
champion_fn: .word 0x021ef11d
type_fn: .word 0x021ef285
rank_fn: .word 0x021eee49
result_fn: .word 0x021eed61
rows:
