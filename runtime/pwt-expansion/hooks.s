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
