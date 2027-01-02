// Included from armcpu.cpp in the single-threaded browser build. Only pure
// register operations and ordinary RAM accesses can run with a local PC.
// Decode live opcodes, including after writes to executable RAM. Only
// register-only sequences can reuse a checked instruction within a slice.
// Overlays, DMA and state restores need no cache invalidation.
namespace {
static FORCEINLINE bool browserMainRam(u32 addr) {
    return (addr >> 24) == 2;
}

// Two Gen 5 Thumb bit scans end with CMP r3,#32 / BLT. On the taken
// backedge, batch only complete, register-only iterations over clear bits.
// Leave both the first set bit and the final (not taken) iteration to the
// interpreter. Check every executed halfword, including the refetched CMP,
// rather than assuming addresses or retaining code across overlays.
static u32 browserScanZeros(u32 head, u32 cmp, u32 budget) {
    auto &s = NDS_ARM9;
    if (s.R[3] >= 31 || budget < 11) return 0;
    const auto code = [](u32 p) {
        return T1ReadWord_guaranteedAligned(MMU.MAIN_MEM, p & _MMU_MAIN_MEM_MASK16);
    };
    if (code(cmp) != 0x2b20) return 0;
    const bool advance = cmp - head == 66;
    if (advance) {
        // MOV r2,r0 / TST r2,r1 / BEQ / ADD r3,1 / LSR r0,1 / ADD r4,4
        if (s.R[1] != 1 || code(head) != 0x1c02 || code(head+2) != 0x420a ||
            code(head+4) != 0xd01a || code(cmp-6) != 0x1c5b ||
            code(cmp-4) != 0x0840 || code(cmp-2) != 0x1d24) return 0;
    } else {
        // MOV r4,1 / TST r4,r6 / BEQ / ADD r3,1 / LSR r6,1
        if (cmp - head != 74 || code(head) != 0x2401 || code(head+2) != 0x4234 ||
            code(head+4) != 0xd01f || code(cmp-4) != 0x1c5b || code(cmp-2) != 0x0876) return 0;
    }
    // Both taken branches cost three cycles, other instructions cost one.
    const u32 cycles = advance ? 12 : 11;
    u32 &mask = s.R[advance ? 0 : 6];
    const u32 zeros = __builtin_ctz(mask | 0x80000000u);
    const u32 n = std::min(zeros, std::min(31 - s.R[3], budget / cycles));
    if (!n) return 0;
    if (advance) {
        s.R[2] = mask >> (n - 1);
        s.R[4] += 4 * n;
    } else {
        s.R[4] = 1;
    }
    mask >>= n;
    s.R[3] += n;
    OP_CMP_IMM8<0>(0x2b20); // The last compare defines all four flags.
    return n * cycles;
}

// While ARM7 polls, a possibly aliasing RAM access takes the single-step
// path so a write is visible at its exact tick, including mirrored RAM.
// The default sentinel is outside the physical RAM mask.
static FORCEINLINE u32 browserThumbRun(u32 budget, u32 watched = ~0u) {
    auto &state = NDS_ARM9;
    u32 pc = state.instruct_adr;
    if ((pc & 1) || state.next_instruction != pc + 2 ||
        state.R[15] != pc + 4 || state.instruction > 0xffff) return 0;

    // Use the prefetched first instruction even if its memory has changed.
    u32 op = state.instruction;
    u32 elapsed = 0;
    // Leave a margin for both fall-through and the full signed range of a
    // conditional branch. An out-of-bank fetch can touch a timed device.
    while (pc - 0x02000200u < 0x00fffc00u) {
        const ThumbDecode d = thumbDecode[op >> 6];
        const u32 rd = op & 7, rn = (op >> 3) & 7;
        u32 next = pc + 2;
        u32 cost = 1;
        switch (d.kind) {
        case ThumbKind::LSL_0: OP_LSL_0<0>(op); break;
        case ThumbKind::LSL: OP_LSL<0>(op); break;
        case ThumbKind::LSR: OP_LSR<0>(op); break;
        case ThumbKind::ASR: OP_ASR<0>(op); break;
        case ThumbKind::ADD_REG: OP_ADD_REG<0>(op); break;
        case ThumbKind::ADD_IMM3: OP_ADD_IMM3<0>(op); break;
        case ThumbKind::ADD_IMM8: OP_ADD_IMM8<0>(op); break;
        case ThumbKind::SUB_REG: OP_SUB_REG<0>(op); break;
        case ThumbKind::SUB_IMM3: OP_SUB_IMM3<0>(op); break;
        case ThumbKind::SUB_IMM8: OP_SUB_IMM8<0>(op); break;
        case ThumbKind::AND: OP_AND<0>(op); break;
        case ThumbKind::ORR: OP_ORR<0>(op); break;
        case ThumbKind::EOR: OP_EOR<0>(op); break;
        case ThumbKind::BIC: OP_BIC<0>(op); break;
        case ThumbKind::NEG: OP_NEG<0>(op); break;
        case ThumbKind::MVN: OP_MVN<0>(op); break;
        case ThumbKind::MUL_REG: cost = OP_MUL_REG<0>(op); break;
        case ThumbKind::ADD_2SP: OP_ADD_2SP<0>(op); break;
        case ThumbKind::ADJUST_P_SP: OP_ADJUST_P_SP<0>(op); break;
        case ThumbKind::ADJUST_M_SP: OP_ADJUST_M_SP<0>(op); break;
        case ThumbKind::ADD_2PC:
            state.R[(op >> 8) & 7] = ((pc + 4) & ~3u) + ((op & 255) << 2);
            break;
        case ThumbKind::MOV_IMM8:
            state.R[d.arg] = op & 255;
            state.CPSR.bits.N = 0;
            state.CPSR.bits.Z = (op & 255) == 0;
            break;
        case ThumbKind::CMP_IMM8:
        case ThumbKind::CMP:
        case ThumbKind::TST: {
            if (d.kind == ThumbKind::CMP_IMM8) OP_CMP_IMM8<0>(op);
            else if (d.kind == ThumbKind::CMP) OP_CMP<0>(op);
            else OP_TST<0>(op);
            // Fuse compare/test + branch only when the second instruction
            // would start before the next CPU or hardware event.
            if (elapsed + 1 >= budget) break;
            const u32 branch = T1ReadWord_guaranteedAligned(MMU.MAIN_MEM, next & _MMU_MAIN_MEM_MASK16);
            const ThumbDecode b = thumbDecode[branch >> 6];
            if (b.kind == ThumbKind::B_COND) {
                const bool taken = TEST_COND(b.arg, 0, state.CPSR);
                next = taken ? pc + 6 + 2 * s8(branch) : pc + 4;
                cost = taken ? 4 : 2;
                if (op == 0x2b20 && taken && (branch == 0xdbd8 || branch == 0xdbdc) &&
                    budget - elapsed >= 15)
                    cost += browserScanZeros(next, pc, budget - elapsed - cost);
            }
            break;
        }
        case ThumbKind::B_COND:
            if (TEST_COND(d.arg, 0, state.CPSR)) {
                next = pc + 4 + 2 * s8(op);
                cost = 3;
            }
            break;
        case ThumbKind::B_UNCOND:
            // Preserve the port's debugger-message marker check.
            if (_MMU_read16<0,MMU_AT_DEBUG>(pc - 2) == 0x46e4) goto slow;
            next = pc + 4 + 2 * ((op & 1023) - (op & 1024));
            if (!browserMainRam(next)) goto slow;
            break;
        case ThumbKind::BL_10: {
            const u32 high = (op & 2047) << 12;
            state.R[14] = pc + 4 + ((high ^ 0x400000u) - 0x400000u);
            if (elapsed + 1 >= budget) break;
            const u32 low = T1ReadWord_guaranteedAligned(MMU.MAIN_MEM, next & _MMU_MAIN_MEM_MASK16);
            const u32 target = state.R[14] + ((low & 2047) << 1);
            if ((low >> 11) == 31 && browserMainRam(target)) {
                next = target;
                state.R[14] = (pc + 4) | 1;
                cost = 5;
            }
            break;
        }
        case ThumbKind::BL_11:
            next = (state.R[14] + ((op & 2047) << 1)) & ~1u;
            if (!browserMainRam(next)) goto slow;
            state.R[14] = (pc + 2) | 1;
            cost = 4;
            break;
        case ThumbKind::BX_THUMB: {
            const u32 rm = (op >> 3) & 15;
            if (rm == 15 || !(state.R[rm] & 1)) goto slow;
            next = state.R[rm] & ~1u;
            if (!browserMainRam(next)) goto slow;
            cost = 3;
            break;
        }
        case ThumbKind::PUSH:
        case ThumbKind::POP:
        case ThumbKind::PUSH_LR:
        case ThumbKind::POP_PC: {
            // The entire stack transfer must be in ordinary RAM before
            // writing any register or byte. Each RAM word costs four cycles.
            const bool extra = op & 256;
            const u32 bytes = 4 * (extra + __builtin_popcount(op & 255));
            u32 sp = state.R[13];
            if (!bytes) goto slow;
            if (d.kind == ThumbKind::PUSH_LR || d.kind == ThumbKind::PUSH) {
                if (!browserMainRam(sp - bytes) || !browserMainRam(sp - 4)) goto slow;
                // While ARM7 polls, only bail out for a possible alias.
                // Compare aligned physical words modulo the RAM size so
                // this also covers unaligned SP and a wrap into a mirror.
                const u32 first = (sp - bytes) & _MMU_MAIN_MEM_MASK32;
                if (watched != ~0u && ((watched - first) & _MMU_MAIN_MEM_MASK32) < bytes) goto slow;
                if (extra) _MMU_write32<0>(sp -= 4, state.R[14]);
                for (u32 mask = op & 255; mask;) {
                    const u32 reg = 31 - __builtin_clz(mask);
                    _MMU_write32<0>(sp -= 4, state.R[reg]);
                    mask ^= 1u << reg;
                }
                cost = bytes;
            } else {
                if (!browserMainRam(sp) || !browserMainRam(sp + bytes - 4)) goto slow;
                // Read the return address first to reject device fetches
                // before changing registers. All stack reads here are RAM.
                const u32 target = extra ? _MMU_read32<0>(sp + bytes - 4) : next;
                if (extra && !browserMainRam(target)) goto slow;
                for (u32 mask = op & 255; mask; mask &= mask - 1) {
                    state.R[__builtin_ctz(mask)] = _MMU_read32<0>(sp);
                    sp += 4;
                }
                if (extra) sp += 4;
                next = target & ~1u;
                cost = extra ? std::max(5u, bytes) : bytes;
                if (extra && !(target & 1)) {
                    state.R[13] = sp;
                    state.CPSR.bits.T = 0;
                    state.next_instruction = next;
                    armcpu_prefetch<0>();
                    return elapsed + cost;
                }
            }
            state.R[13] = sp;
            break;
        }
        case ThumbKind::LDR_PCREL:
        case ThumbKind::LDR_SPREL:
        case ThumbKind::STR_SPREL: {
            const u32 base = d.kind == ThumbKind::LDR_PCREL ? (pc + 4) & ~3u : state.R[13];
            const u32 addr = base + ((op & 255) << 2);
            if (!browserMainRam(addr) || (addr & _MMU_MAIN_MEM_MASK32) == watched) goto slow;
            if (d.kind == ThumbKind::STR_SPREL) _MMU_write32<0>(addr, state.R[d.arg]);
            else state.R[d.arg] = _MMU_read32<0>(addr);
            cost = 4;
            break;
        }
        case ThumbKind::LDRB_IMM_OFF:
        case ThumbKind::STRB_IMM_OFF: {
            const u32 addr = state.R[rn] + d.arg;
            if (!browserMainRam(addr) || (addr & _MMU_MAIN_MEM_MASK32) == watched) goto slow;
            cost = d.kind == ThumbKind::LDRB_IMM_OFF ? OP_LDRB_IMM_OFF<0>(op) : OP_STRB_IMM_OFF<0>(op);
            break;
        }
        case ThumbKind::LDR_REG_OFF:
        case ThumbKind::STR_REG_OFF:
        case ThumbKind::LDRH_REG_OFF:
        case ThumbKind::STRH_REG_OFF: {
            const u32 addr = state.R[rn] + state.R[(op >> 6) & 7];
            if (!browserMainRam(addr) || (addr & _MMU_MAIN_MEM_MASK32) == watched) goto slow;
            if (d.kind == ThumbKind::LDR_REG_OFF) cost = OP_LDR_REG_OFF<0>(op);
            else if (d.kind == ThumbKind::STR_REG_OFF) cost = OP_STR_REG_OFF<0>(op);
            else if (d.kind == ThumbKind::LDRH_REG_OFF) cost = OP_LDRH_REG_OFF<0>(op);
            else cost = OP_STRH_REG_OFF<0>(op);
            break;
        }
        case ThumbKind::LDR_IMM_OFF:
        case ThumbKind::STR_IMM_OFF:
        case ThumbKind::STRH_IMM_OFF:
        case ThumbKind::LDRH_IMM_OFF: {
            const u32 addr = state.R[rn] + d.arg;
            if (!browserMainRam(addr) || (addr & _MMU_MAIN_MEM_MASK32) == watched) goto slow;
            // Keep DTCM priority and the port's fixed wait states. The
            // original Thumb word load times the rotation, not the address.
            if (d.kind == ThumbKind::LDR_IMM_OFF) {
                if (addr & 3) goto slow;
                state.R[rd] = _MMU_read32<0>(addr);
                cost = 3;
            } else if (d.kind == ThumbKind::STR_IMM_OFF) {
                _MMU_write32<0>(addr, state.R[rd]);
                cost = 4;
            } else if (d.kind == ThumbKind::STRH_IMM_OFF) {
                _MMU_write16<0>(addr, u16(state.R[rd]));
                cost = 2;
            } else {
                state.R[rd] = _MMU_read16<0>(addr);
                cost = 3;
            }
            break;
        }
        default: goto slow;
        }
        elapsed += cost;
        pc = next;
        op = T1ReadWord_guaranteedAligned(MMU.MAIN_MEM, pc & _MMU_MAIN_MEM_MASK16);
        if (elapsed >= budget) break;
    }
slow:
    state.instruct_adr = pc;
    state.next_instruction = pc + 2;
    state.R[15] = pc + 4;
    state.instruction = op;
    return elapsed;
}
}

// The scheduler supplies the earlier of the next ARM7 turn and hardware
// event. Publish the exact cycle before any fallback that can touch a device.
u32 browserInterpreter9(u32 budget, const bool &reschedule) {
    const u64 start = nds_timer;
    u32 elapsed = 0;
    do {
        if (NDS_ARM9.CPSR.bits.T) {
            elapsed += browserThumbRun(budget - elapsed);
            if (elapsed >= budget) break;
        }
        nds_timer = start + elapsed;
        elapsed += armcpu_exec<0>();
        if (reschedule || nds.freezeBus || (NDS_ARM9.freeze & CPU_FREEZE_WAIT_IRQ) || !execute) break;
    } while (elapsed < budget);
    return elapsed;
}

// Run ARM9 while ARM7 repeatedly reads a fixed value. The Thumb fast path
// excludes writes to the polled word. Check after every other instruction,
// including device accesses. On a change return the *start* of that ARM9
// instruction, leaving a simultaneous ARM7 load to the scheduler.
s32 browserRunPolling9(u64 base, s32 deadline, s32 &arm9, u32 word, u32 value, const bool &reschedule) {
    while (arm9 < deadline) {
        if (NDS_ARM9.CPSR.bits.T) {
            arm9 += browserThumbRun(deadline - arm9, word);
            if (arm9 >= deadline) break;
        }
        const s32 tick = arm9;
        nds_timer = base + tick;
        arm9 += armcpu_exec<0>();
        if (reschedule || nds.freezeBus || NDS_ARM9.freeze || NDS_ARM7.freeze || !execute ||
            MMU.WRAMCNT != 3 || T1ReadLong_guaranteedAligned(MMU.MAIN_MEM, word) != value)
            return tick;
    }
    return deadline;
}
