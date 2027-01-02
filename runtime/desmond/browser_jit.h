// Included by NDSSystem.cpp, in the single-threaded browser build only.
// The desktop recompiler targets native instructions and stays disabled.
#include <emscripten.h>
#include "MMU_timing.h"
#ifdef ENABLE_ADVANCED_TIMING
#error Browser blocks require the fixed wait states in this port
#endif

static_assert(offsetof(armcpu_t, instruction) == 4 && offsetof(armcpu_t, instruct_adr) == 8 &&
              offsetof(armcpu_t, next_instruction) == 12 && offsetof(armcpu_t, R) == 16 &&
              offsetof(armcpu_t, CPSR) == 80, "ARM9 block ABI");
extern void browserPrefetch9();
extern s32 browserRunPolling9(u64 base, s32 deadline, s32 &arm9, u32 word, u32 value, const bool &reschedule);

namespace {
using BrowserBlock = u32 (*)(u32);
struct BrowserEntry {
    u32 key, opcode, hits;
    BrowserBlock run;
};
static_assert(sizeof(BrowserEntry) == 16, "BrowserEntry layout");

bool browserJitEnabled = false;
BrowserEntry cache9[65536];
BrowserEntry *pending9[24];
u32 pendingCount9 = 0;
u32 pendingFrames9 = 0;
struct BrowserCounts { u32 interpreted, arm, thumb, blocks, idle9, idle7, invalidated; };
BrowserCounts counts9 = {};
constexpr u32 hotThreshold = 2048;
constexpr int minSlice = 12;

EM_JS(int, compileBrowserBatch, (void *queue, int count, void *cpu, void *ram, void *itcm, void *dtcm, void *dtcmData, int slice), {
    return globalThis.POKEWEB_TEST_BATTLE?.jit?.compile(wasmMemory, __indirect_function_table, queue, count, cpu, ram, itcm, dtcm, dtcmData, slice) || 0;
});

void browserCompilePending() {
    if (!pendingCount9) return;
    if (pendingCount9 < 24 && ++pendingFrames9 < 4) return;
    pendingFrames9 = 0;
    browserJitEnabled = compileBrowserBatch(pending9, pendingCount9, &NDS_ARM9, MMU.MAIN_MEM,
                                           MMU.ARM9_ITCM, &MMU.DTCMRegion, MMU.ARM9_DTCM, minSlice);
    pendingCount9 = 0;
}

static bool canBatch(const armcpu_t &cpu) {
    return !cpu.debugStep && !cpu.stepOverBreak && !cpu.runToRet && !cpu.runToRetTmp;
}

// The Gen 5 waits load one RAM location, test it and branch back. Run
// the first iteration normally, including flags, timing and prefetch.
// Only a taken backedge has a fixed point. With no stores, device reads,
// other CPU or scheduled event in this slice, every repetition is identical.
template<int cpu>
static u32 pollRam(armcpu_t &state, u32 budget, u32 &skipped) {
    const u32 pc = state.instruct_adr;
    u32 cost = armcpu_exec<cpu>();
    cost += armcpu_exec<cpu>();
    cost += armcpu_exec<cpu>();
    if (state.instruct_adr != pc || budget < cost * 2) return cost;
    const u32 iterations = budget / cost;
    skipped += (iterations - 1) * 3;
    return iterations * cost;
}

static u32 tryPoll9(u32 pc, bool thumb, u32 budget) {
    // LDRH r2,[r1,#58] / TST r2,r0 / BNE. Check code including
    // the prefetched instruction. Never assume a particular ROM address.
    const u32 addr = NDS_ARM9.R[1] + 58;
    if (pc < 0x02000000 || pc > 0x023ffff4 || (addr & 0xff000001) != 0x02000000 ||
        !canBatch(NDS_ARM9) || NDS_ARM9.next_instruction != pc + (thumb ? 2 : 4)) return 0;
    if (thumb) {
        if (_MMU_read16<0,MMU_AT_CODE>(pc) != 0x8f4a ||
            _MMU_read16<0,MMU_AT_CODE>(pc+2) != 0x4202 ||
            _MMU_read16<0,MMU_AT_CODE>(pc+4) != 0xd1fc) return 0;
    } else {
        if (_MMU_read32<0,MMU_AT_CODE>(pc) != 0xe1d123ba ||
            _MMU_read32<0,MMU_AT_CODE>(pc+4) != 0xe1120000 ||
            _MMU_read32<0,MMU_AT_CODE>(pc+8) != 0x1afffffc) return 0;
    }
    counts9.interpreted += 3;
    return pollRam<0>(NDS_ARM9, budget, counts9.idle9);
}

// With WRAM owned by ARM7, ARM9 cannot rewrite this loop. Once both
// r0 and the flags match the nonzero RAM word, only the pipeline phase
// changes until a write, a mapping change or a scheduled event.
static bool browserPollPair(u64 base, s32 deadline, s32 &arm9, s32 &arm7, s32 irqWait) {
    auto &s = NDS_ARM7;
    const u32 op = s.instruction;
    if (op != 0xe59d0004 && op != 0xe3500000 && op != 0x1afffffc) return false;
    const u32 phase = op == 0xe59d0004 ? 0 : op == 0xe3500000 ? 1 : 2;
    const u32 pc = s.instruct_adr - 4 * phase, addr = s.R[13] + 4;
    if (deadline - arm7 < 18 || arm9 >= deadline || s.CPSR.bits.T ||
        s.freeze || NDS_ARM9.freeze || nds.freezeBus || MMU.WRAMCNT != 3 ||
        (pc & 3) || pc < 0x037f8000 || pc > 0x037ffff4 ||
        s.next_instruction != s.instruct_adr + 4 || s.R[15] != s.instruct_adr + 8 ||
        (addr & 0xff000003) != 0x02000000) return false;
    const u32 word = addr & _MMU_MAIN_MEM_MASK32;
    const u32 value = T1ReadLong_guaranteedAligned(MMU.MAIN_MEM, word);
    if (!value || s.R[0] != value ||
        (s.CPSR.val & 0xf0000000) != (0x20000000 | (value & 0x80000000)) ||
        _MMU_read32<1,MMU_AT_CODE>(pc) != 0xe59d0004 ||
        _MMU_read32<1,MMU_AT_CODE>(pc+4) != 0xe3500000 ||
        _MMU_read32<1,MMU_AT_CODE>(pc+8) != 0x1afffffc) return false;

    const s32 end = browserRunPolling9(base, deadline, arm9, word, value, sequencer.reschedule);
    // Retire exactly the instructions starting strictly before end. In the
    // fixed-timing build LDR, CMP, taken BNE cost 5, 1, 3 ARM7 cycles.
    // Keep the instruction prefetched under the old WRAM mapping.
    if (end > arm7) {
        constexpr u32 ticks[] = {0, 10, 12, 18};
        constexpr u32 code[] = {0xe59d0004, 0xe3500000, 0x1afffffc};
        const u32 span = end - arm7 + ticks[phase], rem = span % 18;
        const u32 retired = !rem ? 0 : rem <= 10 ? 1 : rem <= 12 ? 2 : 3;
        const u32 next = retired == 3 ? 0 : retired;
        arm7 = end + ticks[retired] - rem;
        counts9.idle7 += (span / 18) * 3 + retired - phase;
        s.instruct_adr = pc + next * 4;
        s.next_instruction = s.instruct_adr + 4;
        s.R[15] = s.instruct_adr + 8;
        s.instruction = code[next];
    }
    // A write at exactly the next ARM7 tick goes first. Preserve the
    // scheduler's tie even if it also requested a new hardware deadline.
    if (arm7 == end && end < deadline && (sequencer.reschedule || !execute)) {
        if (!nds.freezeBus && !(s.freeze & (CPU_FREEZE_WAIT_IRQ | CPU_FREEZE_OVERCLOCK_HACK)))
            arm7 += armcpu_exec<ARMCPU_ARM7>() << 1;
        else {
            const s32 before = arm7;
            arm7 = std::min(deadline, arm7 + irqWait);
            nds.idleCycles[1] += arm7 - before;
        }
    }
    return true;
}

FORCEINLINE u32 browserExec7(s32 budget) {
    // ARM7 uses two system ticks per cycle. This WRAM loop waits on a
    // word in main RAM: LDR r0,[sp,#4] / CMP r0,#0 / BNE.
    if (NDS_ARM7.instruction == 0xe59d0004 && budget >= 36 && !NDS_ARM7.CPSR.bits.T) {
        const u32 pc = NDS_ARM7.instruct_adr;
        if (pc >= 0x037f8000 && pc <= 0x0380fff4 && canBatch(NDS_ARM7) &&
            NDS_ARM7.next_instruction == pc+4 && ((NDS_ARM7.R[13]+4) & 0xff000003) == 0x02000000 &&
            _MMU_read32<1,MMU_AT_CODE>(pc) == 0xe59d0004 &&
            _MMU_read32<1,MMU_AT_CODE>(pc+4) == 0xe3500000 &&
            _MMU_read32<1,MMU_AT_CODE>(pc+8) == 0x1afffffc)
            return pollRam<1>(NDS_ARM7, budget / 2, counts9.idle7);
    }
    return armcpu_exec<ARMCPU_ARM7>();
}

FORCEINLINE u32 browserExec9(s32 budget) {
    const u32 pc = NDS_ARM9.instruct_adr;
    const u32 thumb = NDS_ARM9.CPSR.bits.T;
    // Short slices while ARM7 is active rarely amortize a Wasm table call.
    if (budget >= minSlice && pc < 0x02400000) {
        if (budget >= 14 && NDS_ARM9.instruction == (thumb ? 0x8f4au : 0xe1d123bau)) {
            const u32 cost = tryPoll9(pc, thumb, budget);
            if (cost) return cost;
        }
        const u32 key = pc | thumb;
        // Keep neighboring instructions in the same cache line.
        BrowserEntry &entry = cache9[((pc >> 1) ^ (pc >> 17)) & 0xffff];
        if (entry.key != key || entry.opcode != NDS_ARM9.instruction) {
            // Keep a compiled slot on hash collisions. A changed opcode
            // at the same address must train again.
            if (!entry.run || entry.key == key) entry = {key, NDS_ARM9.instruction, 1, nullptr};
        } else if (entry.run && _MMU_MAIN_MEM_MASK >= 0x3fffff &&
                   canBatch(NDS_ARM9) &&
                   NDS_ARM9.next_instruction == pc + (thumb ? 2 : 4)) {
            // Entry uses the prefetched opcode. Later fetches are guarded in
            // the block, including after writes to executable RAM.
            u32 result = entry.run(budget);
            if (result & 0x80000000u) {
                // A later instruction changed, possibly after a store
                // inside this block. Preserve the already retired prefix.
                entry.run = nullptr;
                entry.hits = hotThreshold;
                ++counts9.invalidated;
                result &= 0x7fffffff;
            }
            if (result) {
                (thumb ? counts9.thumb : counts9.arm) += result >> 16;
                ++counts9.blocks;
                browserPrefetch9();
                return result & 0xffff;
            }
        } else if (entry.hits < hotThreshold) {
            ++entry.hits;
        } else if (entry.hits == hotThreshold && pendingCount9 < 24) {
            entry.hits = ~0u;
            pending9[pendingCount9++] = &entry;
        }
    }
    ++counts9.interpreted;
    return armcpu_exec<ARMCPU_ARM9>();
}
}

extern "C" void setBrowserJit(int enabled) {
    browserJitEnabled = enabled != 0;
    counts9 = {};
}

// Diagnostic counters and register views for deterministic replay checks.
extern "C" void *browserJitStats(int id) {
    if (id == 1) return &NDS_ARM9;
    if (id == 2) return &NDS_ARM7;
    return &counts9;
}
