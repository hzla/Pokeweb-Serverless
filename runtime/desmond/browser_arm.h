// Included from armcpu.cpp after the normal ARM condition check. Keep
// frequent, fixed-cost operations in the caller on both cores. The caller
// still performs the normal prefetch and accounts for each instruction.
template<int PROCNUM>
static FORCEINLINE u32 browserDispatchArm(u32 op) {
    auto &s = ARMPROC;
    const u32 rd = REG_POS(op, 12), rn = REG_POS(op, 16), rm = REG_POS(op, 0);
    const ArmKind kind = armFastDecode[INSTRUCTION_INDEX(op)];
    switch (kind) {
    case ArmKind::TST_IMM_VAL: {
        const u32 shift = (op >> 7) & 30;
        const u32 mask = __builtin_rotateright32(op & 255, shift);
        const u32 result = s.R[rn] & mask;
        if (shift) s.CPSR.bits.C = mask >> 31;
        s.CPSR.bits.N = result >> 31;
        s.CPSR.bits.Z = result == 0;
        return 1;
    }
    case ArmKind::LDR_P_IMM_OFF:
    case ArmKind::STR_P_IMM_OFF: {
        const u32 addr = s.R[rn] + (op & 4095);
        // Leave unaligned rotations, PC loads, WRAM banking and devices
        // to the full handlers. The MMU still checks for DTCM over RAM.
        if ((addr & 0xff000003) != 0x02000000 || rd == 15) break;
        if (kind == ArmKind::LDR_P_IMM_OFF) {
            s.R[rd] = _MMU_read32<PROCNUM>(addr);
            return MMU_aluMemAccessCycles<PROCNUM,32,MMU_AD_READ>(3, addr);
        }
        _MMU_write32<PROCNUM>(addr, s.R[rd]);
        return MMU_aluMemAccessCycles<PROCNUM,32,MMU_AD_WRITE>(2, addr);
    }
    case ArmKind::LDRH_P_IMM_OFF:
    case ArmKind::STRH_P_IMM_OFF: {
        const u32 addr = s.R[rn] + (((op >> 4) & 240) | (op & 15));
        if (rd == 15) break;
        if (kind == ArmKind::LDRH_P_IMM_OFF) {
            s.R[rd] = _MMU_read16<PROCNUM>(addr & ~1u);
            return MMU_aluMemAccessCycles<PROCNUM,16,MMU_AD_READ>(3, addr);
        }
        _MMU_write16<PROCNUM>(addr & ~1u, u16(s.R[rd]));
        return MMU_aluMemAccessCycles<PROCNUM,16,MMU_AD_WRITE>(2, addr);
    }
    case ArmKind::LDMIA_W:
    case ArmKind::STMIA_W: {
        // Gen 5 copies words with LDMIA r0!,{r2} / STMIA r1!,{r2}.
        // A single-register list needs just one transfer and writeback.
        const u32 mask = op & 65535;
        if (!mask || (mask & (mask - 1)) || (mask & (0x8000u | (1u << rn))) || rn == 15) break;
        const u32 addr = s.R[rn], reg = __builtin_ctz(mask);
        if ((addr & 0xff000003) != 0x02000000) break;
        if (kind == ArmKind::LDMIA_W) {
            s.R[reg] = _MMU_read32<PROCNUM>(addr);
            s.R[rn] = addr + 4;
            return MMU_aluMemAccessCycles<PROCNUM,32,MMU_AD_READ>(2, addr);
        }
        _MMU_write32<PROCNUM>(addr, s.R[reg]);
        s.R[rn] = addr + 4;
        return MMU_aluMemAccessCycles<PROCNUM,32,MMU_AD_WRITE>(1, addr);
    }
    case ArmKind::CMP_IMM_VAL:
    case ArmKind::CMP_LSL_IMM: {
        const u32 a = s.R[rn];
        const u32 b = kind == ArmKind::CMP_IMM_VAL
            ? __builtin_rotateright32(op & 255, (op >> 7) & 30)
            : s.R[rm] << ((op >> 7) & 31);
        const u32 diff = a - b;
        // Replace NZCV together. Subtraction carries when there is no
        // borrow and overflows when only the subtrahend matches the sign
        // of the result.
        const u32 overflow = (a ^ b) & (a ^ diff) & 0x80000000u;
        s.CPSR.val = (s.CPSR.val & 0x0fffffffu) | (diff & 0x80000000u) |
            (u32(!diff) << 30) | (u32(a >= b) << 29) | (overflow >> 3);
        return 1;
    }
    case ArmKind::B:
    case ArmKind::BL: {
        if (CONDITION(op) == 15) break; // BLX changes instruction set.
        if (kind == ArmKind::B) {
            // OP_B probes the previous word for a No$GBA debug message.
            // Only probe ordinary RAM here, and leave markers to OP_B.
            const u32 addr = s.instruct_adr - 4;
            u32 previous;
            if (PROCNUM == ARMCPU_ARM7 && (addr >> 23) == 7)
                previous = T1ReadLong_guaranteedAligned(MMU.ARM7_ERAM, addr & 0xfffc);
            else if (PROCNUM == ARMCPU_ARM7 && (addr >> 23) == 6 && MMU.WRAMCNT == 3)
                previous = T1ReadLong_guaranteedAligned(MMU.SWIRAM, addr & 0x7ffc);
            else if ((addr >> 24) == 2)
                previous = _MMU_read32<PROCNUM, MMU_AT_DEBUG>(addr);
            else break;
            if (previous == 0xe1a0c00c) break;
        } else {
            if (s.runToRet) break;
            s.R[14] = s.next_instruction;
        }
        const u32 offset = (op & 0x7fffffu) - (op & 0x800000u);
        s.R[15] = (s.R[15] + (offset << 2)) & ~3u;
        s.next_instruction = s.R[15];
        return 3;
    }
    case ArmKind::BX: {
        const u32 dest = s.R[rm];
        s.CPSR.bits.T = dest & 1;
        s.R[15] = dest & ((dest & 1) ? ~1u : ~3u);
        s.next_instruction = s.R[15];
        return 3;
    }
    case ArmKind::MOV_LSL_IMM:
    case ArmKind::ADD_LSL_IMM:
        if (rd == 15) break;
        s.R[rd] = (kind == ArmKind::ADD_LSL_IMM ? s.R[rn] : 0) + (s.R[rm] << ((op >> 7) & 31));
        return 1;
    case ArmKind::MOV_IMM_VAL:
    case ArmKind::ADD_IMM_VAL:
    case ArmKind::SUB_IMM_VAL:
    case ArmKind::AND_IMM_VAL: {
        if (rd == 15) break;
        const u32 value = __builtin_rotateright32(op & 255, (op >> 7) & 30);
        if (kind == ArmKind::MOV_IMM_VAL) s.R[rd] = value;
        else if (kind == ArmKind::ADD_IMM_VAL) s.R[rd] = s.R[rn] + value;
        else if (kind == ArmKind::SUB_IMM_VAL) s.R[rd] = s.R[rn] - value;
        else s.R[rd] = s.R[rn] & value;
        return 1;
    }
    default: break;
    }
    return PROCNUM == ARMCPU_ARM9 ? browserArm9(op) : browserArm7(op);
}
