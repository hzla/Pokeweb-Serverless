.syntax unified
.cpu arm946e-s
.thumb
.text

#ifdef BLACK2
#define CALLBACK_HOOK FULL_COPY_12_0x0216c0e4
#define PERMISSION_HOOK FULL_COPY_12_0x0216b4d8
#else
#define CALLBACK_HOOK FULL_COPY_12_0x0216c124
#define PERMISSION_HOOK FULL_COPY_12_0x0216b518
#endif

.balign 4
.global CALLBACK_HOOK
.type CALLBACK_HOOK, %object
CALLBACK_HOOK:
    .word ScriptPokeAdd
.size CALLBACK_HOOK, 4

.balign 4
.global PERMISSION_HOOK
.type PERMISSION_HOOK, %object
PERMISSION_HOOK:
    .byte 1, 1, 1, 7
.size PERMISSION_HOOK, 4
