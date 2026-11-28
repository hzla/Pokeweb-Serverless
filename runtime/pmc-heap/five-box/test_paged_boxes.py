"""Execute the ARM9 box prototype against an isolated White 2 save copy."""

import argparse
from binascii import crc_hqx
from pathlib import Path
import shutil
from struct import pack, pack_into, unpack_from
import subprocess
from tempfile import TemporaryDirectory

from ndspy.codeCompression import decompress
from unicorn import Uc, UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_ARM
from unicorn.arm_const import (
    UC_ARM_REG_CPSR, UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1,
    UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_SP,
)


BANK = 0x26000
CRC_TABLE = 0x25F00
FOOTER = 0x25F94
BOX_COUNT = 24
SLOTS = 30
RECORD = 136
BOX_DATA = SLOTS * RECORD
ALL_BOXES = (1 << BOX_COUNT) - 1
RETAIL_MAGIC = 0x31053527
PWI2_MAGIC = 0x32495750
RAM_BUDGET = 24 * 1024
OK, SAVE_REQUIRED, INVALID, IO_ERROR, BUSY, FULL = range(6)

CODE = 0x02280000
STATE = 0x02290000
SCRATCH = 0x022A0000
SAVE_STATE = 0x022B0000
SAVE_BUFFER = 0x022B1000
CARD_STATE = 0x022E0000
READ_CALLBACK = 0x022F0000
WRITE_CALLBACK = READ_CALLBACK + 4
RETURN = WRITE_CALLBACK + 4
STACK = 0x023FF800
REGISTERS = (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)


def box_offset(bank, box):
    return bank * BANK + 0x400 + box * 0x1000


def box_payloads(image, bank):
    start = bank * BANK
    generation, size, magic, _, checksum = unpack_from("<IIIHH", image, start + FOOTER)
    assert size == 0x25FA4 and magic in (RETAIL_MAGIC, PWI2_MAGIC)
    assert crc_hqx(image[start + CRC_TABLE:start + FOOTER], 0xFFFF) == checksum
    payloads = []
    for box in range(BOX_COUNT):
        offset = box_offset(bank, box)
        payload = bytes(image[offset:offset + BOX_DATA])
        recorded, = unpack_from("<H", image, offset + BOX_DATA + 2)
        expected, = unpack_from("<H", image, start + CRC_TABLE + 2 * (box + 1))
        assert crc_hqx(payload, 0xFFFF) == recorded == expected
        payloads.append(payload)
    return generation, payloads


def build_arm(directory):
    source = Path(__file__).with_name("paged_boxes.c")
    elf = directory / "paged.elf"
    binary = directory / "paged.bin"
    subprocess.run([
        "arm-none-eabi-gcc", "-std=c11", "-march=armv5te", "-marm", "-Os",
        "-Wall", "-Wextra", "-Werror", "-ffreestanding", "-fno-builtin",
        "-fno-unwind-tables", "-fno-asynchronous-unwind-tables", "-nostdlib",
        f"-Wl,-Ttext={CODE:#x},-e,w2_boxes_open", str(source), "-lgcc", "-o", str(elf),
    ], check=True)
    subprocess.run(["arm-none-eabi-objcopy", "-O", "binary", str(elf), str(binary)], check=True)
    symbols = {}
    for line in subprocess.check_output(["arm-none-eabi-nm", str(elf)], text=True).splitlines():
        address, _, name = line.split()
        if name.startswith("w2_boxes_"):
            symbols[name] = int(address, 16)
    return binary.read_bytes(), symbols


class ArmTest:
    def __init__(self, rom, image, binary, symbols):
        self.image = image
        self.symbols = symbols
        self.reads = 0
        self.writes = 0
        self.fail_reads = False
        self.fail_writes = False
        self.cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        self.cpu.mem_map(0x02000000, 0x400000)
        with rom.open("rb") as stream:
            header = stream.read(0x40)
            assert header[0x0C:0x10] == b"IRDO" and header[0x1E] == 0
            offset, _, address, size = unpack_from("<4I", header, 0x20)
            stream.seek(offset)
            arm9 = decompress(stream.read(size))
        assert address + len(arm9) <= CODE
        self.cpu.mem_write(address, arm9)
        card_pointer, = unpack_from("<I", arm9, 0x0203B0D8 - address)
        self.cpu.mem_write(card_pointer, pack("<I", CARD_STATE))
        self.cpu.mem_write(CODE, binary)
        self.cpu.mem_write(READ_CALLBACK, pack("<2I", 0xE12FFF1E, 0xE12FFF1E))
        self.cpu.mem_write(STATE, b"\x5a" * (RAM_BUDGET + 16))
        self.cpu.hook_add(UC_HOOK_CODE, self.on_transfer, begin=READ_CALLBACK, end=WRITE_CALLBACK)
        self.call(0x02077905, CARD_STATE + 4, 0x1021)

    def on_transfer(self, cpu, address, _size, _data):
        context, offset, memory, length = (cpu.reg_read(reg) for reg in REGISTERS)
        assert context == 0
        assert 0 <= offset <= len(self.image) - length
        if address == READ_CALLBACK:
            self.reads += 1
            if not self.fail_reads:
                cpu.mem_write(memory, bytes(self.image[offset:offset + length]))
            result = not self.fail_reads
        else:
            self.writes += 1
            written = length // 2 if self.fail_writes else length
            self.image[offset:offset + written] = cpu.mem_read(memory, written)
            result = not self.fail_writes
        cpu.reg_write(UC_ARM_REG_R0, result)

    def call(self, address, *args):
        self.cpu.reg_write(UC_ARM_REG_CPSR, 0x1F)
        self.cpu.reg_write(UC_ARM_REG_SP, STACK)
        self.cpu.reg_write(UC_ARM_REG_LR, RETURN)
        for reg, value in zip(REGISTERS, list(args) + [0] * 4):
            self.cpu.reg_write(reg, value)
        if len(args) > 4:
            self.cpu.mem_write(STACK, pack(f"<{len(args) - 4}I", *args[4:]))
        self.cpu.emu_start(address, RETURN, count=500_000)
        assert self.cpu.reg_read(UC_ARM_REG_PC) == RETURN
        return self.cpu.reg_read(UC_ARM_REG_R0)

    def box(self, name, *args):
        return self.call(self.symbols[f"w2_boxes_{name}"], STATE, *args)

    def empty_record(self):
        self.call(0x0201C459, SCRATCH)
        assert not self.call(0x0201CDB5, SCRATCH, 0xA9, 0)
        return bytes(self.cpu.mem_read(SCRATCH, RECORD))

    def occupied(self, record):
        self.cpu.mem_write(SCRATCH, record)
        return bool(self.call(0x0201CDB5, SCRATCH, 0xA9, 0))

    def open(self, mask, backup, present, empty):
        self.cpu.mem_write(SCRATCH, pack("<3I", READ_CALLBACK, WRITE_CALLBACK, 0))
        self.cpu.mem_write(SCRATCH + 16, bytes(present))
        self.cpu.mem_write(SCRATCH + 128, empty)
        return self.box("open", SCRATCH, mask, backup, SCRATCH + 16, SCRATCH + 128)

    def record(self, slot):
        assert self.box("read", slot, SCRATCH) == OK
        return bytes(self.cpu.mem_read(SCRATCH, RECORD))

    def put(self, slot, record):
        self.cpu.mem_write(SCRATCH, record)
        return self.box("put", slot, SCRATCH)

    def deposit(self, current, unlocked, record):
        self.cpu.mem_write(SCRATCH, record)
        self.cpu.mem_write(SCRATCH + 256, pack("<2I", unlocked, 0xFFFFFFFF))
        result = self.box("deposit", current, SCRATCH + 256, SCRATCH, SCRATCH + 260)
        return result, *unpack_from("<2I", self.cpu.mem_read(SCRATCH + 256, 8))

    def native_footer_check(self, bank, magic):
        start = bank * BANK
        self.cpu.mem_write(SAVE_BUFFER, bytes(self.image[start:start + BANK]))
        self.cpu.mem_write(SAVE_STATE + 0xC, pack("<I", magic))
        self.cpu.mem_write(SAVE_STATE + 0x30, pack("<I", 0x25FA4))
        self.cpu.mem_write(SAVE_STATE + 0x140, pack("<I", FOOTER - CRC_TABLE))
        return self.call(0x0203B111, SAVE_STATE, SAVE_BUFFER)


def exercise(arm):
    image = arm.image
    pristine = bytes(image)
    assert len(pristine) == 0x80000
    candidates = []
    for bank in range(2):
        try:
            generation, payloads = box_payloads(image, bank)
            candidates.append((generation, bank, payloads))
        except AssertionError:
            continue
    assert candidates, "A bank with a complete set of valid box blocks is required"
    _, source, payloads = max(candidates, key=lambda candidate: candidate[0])
    target = source ^ 1
    src_start, dst_start = source * BANK, target * BANK
    magic, = unpack_from("<I", image, src_start + FOOTER + 8)
    assert arm.native_footer_check(source, magic) == OK
    original = [page[i:i + RECORD] for page in payloads for i in range(0, BOX_DATA, RECORD)]
    expected = original.copy()
    flags = [arm.occupied(record) for record in original]
    present = bytearray(len(flags) // 8)
    for slot, flag in enumerate(flags):
        present[slot // 8] |= flag << (slot % 8)
    valid_record = next(record for record, flag in zip(original, flags) if flag)
    empty = arm.empty_record()
    assert arm.open(ALL_BOXES, ALL_BOXES if source else 0, present, empty) == OK
    assert arm.box("begin_save", source) == INVALID
    arm.fail_reads = True
    assert arm.box("read", 0, SCRATCH) == IO_ERROR
    arm.fail_reads = False
    assert arm.record(0) == original[0]
    assert arm.record(719) == original[719]

    for box in range(1, BOX_COUNT):
        dest = box * SLOTS + box
        assert arm.box("swap", 0, dest) == OK
        expected[0], expected[dest] = expected[dest], expected[0]
    assert arm.box("pending_free") == 96
    for slot in range(0, len(expected), 7):
        assert arm.record(slot) == expected[slot]

    assert arm.box("clear", 701) == OK
    expected[701] = empty
    assert not arm.box("occupied", 701)
    for slot in range(96):
        assert arm.put(slot, valid_record) == OK
        expected[slot] = valid_record
    assert arm.box("pending_free") == 0
    assert arm.put(700, valid_record) == SAVE_REQUIRED
    assert arm.record(700) == expected[700]
    assert arm.deposit(23, 24, valid_record) == (SAVE_REQUIRED, 24, 0xFFFFFFFF)
    assert arm.box("swap", 20, 700) == OK
    expected[20], expected[700] = expected[700], expected[20]
    assert arm.put(700, valid_record) == OK
    assert arm.box("pending_free") == 0
    assert arm.box("occupied", 700)
    assert arm.writes == 0 and image == pristine

    # Simulate the non-box part of a normal save while retaining the source
    # bank. The ARM prototype supplies the native box payloads and CRCs.
    generation, = unpack_from("<I", image, src_start + FOOTER)
    image[dst_start:dst_start + BANK] = image[src_start:src_start + BANK]
    pack_into("<I", image, dst_start + FOOTER + 8, 0)
    assert arm.native_footer_check(target, magic) != OK
    assert arm.box("begin_save", target) == OK
    assert arm.box("end_save", 1) == INVALID
    assert arm.put(719, valid_record) == BUSY
    arm.fail_writes = True
    assert arm.box("write_block", 7, generation + 1, SCRATCH) == IO_ERROR
    assert arm.box("end_save", 0) == OK
    arm.fail_writes = False
    assert arm.record(700) == expected[700]
    assert arm.box("pending_free") == 0
    assert image[src_start:src_start + BANK] == pristine[src_start:src_start + BANK]
    assert arm.native_footer_check(source, magic) == OK
    assert arm.native_footer_check(target, magic) != OK

    assert arm.box("begin_save", target) == OK
    for box in range(BOX_COUNT):
        assert arm.box("write_block", box, (generation + 1) & 0xFFFF, SCRATCH) == OK
        crc, = unpack_from("<H", arm.cpu.mem_read(SCRATCH, 2))
        pack_into("<H", image, dst_start + CRC_TABLE + 2 * (box + 1), crc)
    table = image[dst_start + CRC_TABLE:dst_start + FOOTER]
    pack_into("<IIIHH", image, dst_start + FOOTER, (generation + 1) & 0xFFFFFFFF,
              0x25FA4, magic, 0, crc_hqx(table, 0xFFFF))
    assert arm.native_footer_check(target, magic) == OK
    assert arm.box("end_save", 1) == OK
    assert arm.box("pending_free") == 96
    assert arm.box("begin_save", target) == INVALID
    assert image[src_start:src_start + BANK] == pristine[src_start:src_start + BANK]
    assert image[2 * BANK:] == pristine[2 * BANK:]
    _, encoded = box_payloads(image, target)
    assert b"".join(encoded) == b"".join(expected)

    for slot, record in enumerate(expected):
        assert arm.record(slot) == record
    assert arm.put(719, valid_record) == OK
    assert arm.open(ALL_BOXES, 1, present, empty) == OK
    assert arm.box("begin_save", 0) == INVALID
    assert arm.box("begin_save", 1) == INVALID
    assert arm.open(0, 0, present, empty) == OK
    assert arm.record(719) == empty and not arm.box("occupied", 719)
    assert arm.deposit(7, 8, valid_record) == (OK, 8, 7 * SLOTS)
    assert arm.record(7 * SLOTS) == valid_record
    assert arm.box("begin_save", 0) == OK
    assert arm.box("end_save", 0) == OK
    # Use synthetic occupancy masks to reach unlock and capacity boundaries.
    first_eight_full = b"\xff" * (8 * SLOTS // 8) + b"\x00" * (16 * SLOTS // 8)
    assert arm.open(ALL_BOXES, 0, first_eight_full, empty) == OK
    assert arm.deposit(7, 8, valid_record) == (OK, 16, 8 * SLOTS)
    assert arm.open(ALL_BOXES, 0, b"\xff" * (BOX_COUNT * SLOTS // 8), empty) == OK
    assert arm.deposit(23, 24, valid_record) == (FULL, 24, 0xFFFFFFFF)
    assert arm.cpu.mem_read(STATE + RAM_BUDGET, 16) == b"\x5a" * 16
    print("ARM9 prototype passed: 24 boxes, pending pool exhaustion and retry, native box checksums, save rebasing")
    return target


def reopen_in_retail(rom, library, copy, payloads):
    from melonds import MelonDS

    rom_alias = copy.with_suffix(".nds")
    rom_alias.symlink_to(rom.resolve())
    emulator = MelonDS(library)
    try:
        emulator.open(rom_alias)
        emulator.run_frames(650)
        read = emulator.memory.read_long
        control = read(0x02140FA0)
        assert 0x02000000 <= control < 0x023E0000
        save = read(control + 16)
        assert emulator.memory.read_byte(save + 28) == 1
        save_data = read(save + 52)
        for box, expected in enumerate(payloads):
            address = save_data + box_offset(0, box)
            actual = b"".join(read(address + i).to_bytes(4, "little") for i in range(0, BOX_DATA, 4))
            assert actual == expected, f"Stock White 2 loaded different data for box {box + 1}"
    finally:
        emulator.destroy()
    print("Stock White 2 reopened the staged save and read all 24 box payloads byte-for-byte")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("rom", type=Path)
    parser.add_argument("save", type=Path)
    parser.add_argument("--melonds", type=Path, help="Reopen the output with the original ROM and a headless library")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="w2-paged-boxes-") as directory:
        directory = Path(directory)
        copy = directory / "test.sav"
        shutil.copyfile(args.save, copy)
        image = bytearray(copy.read_bytes())
        before = bytes(image)
        binary, symbols = build_arm(directory)
        target = exercise(ArmTest(args.rom, image, binary, symbols))
        copy.write_bytes(image)
        if args.melonds:
            _, expected = box_payloads(image, target)
            assert unpack_from("<I", image, target * BANK + FOOTER + 8)[0] == RETAIL_MAGIC
            reopen_in_retail(args.rom, args.melonds, copy, expected)
        assert args.save.read_bytes() == before


if __name__ == "__main__":
    main()
