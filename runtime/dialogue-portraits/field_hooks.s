.syntax unified
.cpu arm946e-s
.thumb
.text
.balign 4
.global FULL_COPY_12_0x0216c138
.type FULL_COPY_12_0x0216c138, %object
FULL_COPY_12_0x0216c138:
    .word SetDialoguePortrait
.size FULL_COPY_12_0x0216c138, 4

.global FULL_COPY_12_0x0216b520
.type FULL_COPY_12_0x0216b520, %object
FULL_COPY_12_0x0216b520:
    .byte 1, 7, 7, 0
.size FULL_COPY_12_0x0216b520, 4

.global FULL_COPY_12_0x0216b670
.type FULL_COPY_12_0x0216b670, %object
FULL_COPY_12_0x0216b670:
    .word PortraitCloseActorMessage
    .word PortraitCloseAllMessages
.size FULL_COPY_12_0x0216b670, 8

.balign 4
.global THUMB_BRANCH_LINK_36_0x021a834a
.type THUMB_BRANCH_LINK_36_0x021a834a, %function
.thumb_func
THUMB_BRANCH_LINK_36_0x021a834a:
    adds r2, r5, #0
    ldr r3, 1f
    bx r3
    .balign 4
1:  .word PortraitOpenYesNo
.size THUMB_BRANCH_LINK_36_0x021a834a, .-THUMB_BRANCH_LINK_36_0x021a834a
