"""Exercise the Thumb completion/menu routines with disposable Pokédex data in Unicorn."""
import json
import struct

from elftools.elf.elffile import ELFFile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC

from build import HERE, REPO, ITEMS_DIR, GAMES, items, bw1

MAP, ORDER, SAVE, RESULT, STACK, RETURN = (0x02390000 + index * 0x1000 for index in range(6))
REGS = (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)


class NativeDex:
    def __init__(self, game, cfg):
        self.game = game
        self.bw1 = game in ("B", "W")
        if self.bw1:
            source = bw1.Inputs(game)
            self.binaries = source.binaries
            self.address = lambda segment, name: source.symbols.get(name)[1]
        else:
            symbols = items.Symbols(cfg[game]["pokebw2"])
            self.binaries = bw1.bw1.RomBinaries(REPO.parent / f"clean{GAMES[game]}.nds")
            self.address = lambda segment, name: symbols.get(segment, name)[0] | 1
        self.cpu = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
        self.cpu.mem_map(0x02000000, 0x400000)
        self.cpu.mem_write(self.binaries.arm9_base, self.binaries.arm9)
        self.callbacks = {}
        self.cpu.hook_add(UC_HOOK_CODE, self.on_code)
        self.regional = [494, 25, 1, 649]
        self.configure_resources([*self.regional, *(i for i in range(1, 650) if i not in self.regional)])

    def configure_resources(self, order):
        self.order = order
        numbers = [999] * (max(order) + 1)
        for number, species in enumerate(self.regional):
            numbers[species] = number
        self.cpu.mem_write(MAP, struct.pack(f"<{len(numbers)}H", *numbers))
        self.cpu.mem_write(ORDER, struct.pack(f"<{len(order)}H", *order))

    def on_code(self, cpu, address, _size, _data):
        callback = self.callbacks.get(address)
        if callback:
            args = [cpu.reg_read(register) for register in REGS]
            result = callback(*args)
            if result is not None:
                cpu.reg_write(UC_ARM_REG_R0, result)
                cpu.reg_write(UC_ARM_REG_PC, cpu.reg_read(UC_ARM_REG_LR))

    def stub(self, name, fn):
        self.callbacks[self.address("ARM9", name) & ~1] = fn

    def set32(self, address, value):
        self.cpu.mem_write(address, struct.pack("<I", value))

    def u32(self, address):
        return struct.unpack("<I", self.cpu.mem_read(address, 4))[0]

    def call(self, target, *args):
        self.cpu.reg_write(UC_ARM_REG_SP, STACK)
        self.cpu.reg_write(UC_ARM_REG_LR, RETURN | 1)
        for register, value in zip(REGS, args):
            self.cpu.reg_write(register, value)
        self.cpu.emu_start(target | 1, RETURN, count=100_000)
        assert self.cpu.reg_read(UC_ARM_REG_PC) == RETURN
        return self.cpu.reg_read(UC_ARM_REG_R0)

    def archive_read(self, _arc, member, compressed, _heap):
        assert compressed == 0 and member in (3, 4)
        length = len(self.order) * 2
        self.set32(self.u32(self.cpu.reg_read(UC_ARM_REG_SP)), length)
        if member == 3:
            national = sorted(self.order)
            self.cpu.mem_write(ORDER + 0x800, struct.pack(f"<{len(national)}H", *national))
            return ORDER + 0x800
        return ORDER

    def map_read(self, _heap, count, _r2, _r3):
        if count:
            self.cpu.mem_write(count, struct.pack("<H", len(self.regional)))
        return MAP

    def set_save(self, seen=(), caught=()):
        data = bytearray(0x4dc)
        struct.pack_into("<I", data, 0, 0xbeefcafe)
        for ids, offset in [(seen, 0x5c), (caught, 8)]:
            for species in ids:
                index = species - 1
                data[offset + index // 8] |= 1 << (index % 8)
        self.cpu.mem_write(SAVE, bytes(data))

    def link(self, original, base):
        output = HERE / "build" / self.game / f"verify-{original.name}"
        items.run(items.tool("arm-none-eabi-ld"), f"-Ttext={base:#x}", "-e", str(base), "-o", output, original)
        with output.open("rb") as stream:
            elf = ELFFile(stream)
            for section in elf.iter_sections():
                if section["sh_flags"] & 2 and section.data_size:
                    self.cpu.mem_write(section["sh_addr"], section.data())
            return {symbol.name: symbol["st_value"] for symbol in elf.get_section_by_name(".symtab").iter_symbols()}

    def verify(self, guards):
        if self.bw1:
            load_map, load_arc, free, allocate = "POKE_PERSONAL_LoadFormTable", "ARC_UTIL_LoadMemberWithSize", "GFL_HEAP_Free", "GFL_HEAP_Alloc"
            segment = "212"
            list_fn = self.address(segment, "ZUKAN_SEARCH_ENGINE_LoadSpeciesIds")
            search_fn = self.address(segment, "ZUKAN_SEARCH_ENGINE_LoadFormIds")
            first_fn = self.address(segment, "ZUKAN_IsNationalMode")
        else:
            load_map, load_arc, free, allocate = "PML_PersonalLoadRegionalDexTable", "GFL_ArcSysReadHeapNewLZGetLen", "GFL_HeapFree", "GFL_HeapAllocate"
            segment = "302"
            list_fn = self.address(segment, "ZukanSearchEngine_LoadList")
            search_fn = self.address(segment, "ZukanSearchEngine_LoadOrder")
            first_fn = self.address(segment, "ZukanCommon_IsFirstShown")
        self.stub(load_map, self.map_read)
        self.stub(load_arc, self.archive_read)
        self.stub("ARC_UTIL_LoadHandleMemberWithSize" if self.bw1 else "GFL_ArcToolReadHeapNewLZGetLen", self.archive_read)
        self.stub(free, lambda *_: 0)
        self.stub(allocate, lambda *_: RESULT)

        base, data = self.binaries.overlays[int(segment)]
        self.cpu.mem_write(base, data)
        self.set_save()
        assert self.call(first_fn, SAVE) == 0
        self.set_save(seen=[494])
        assert self.call(first_fn, SAVE) == 1

        pointer = STACK + 0x200
        for mode, expected in [(1, self.regional), (0, list(range(1, 650)))]:
            assert self.call(list_fn, mode, 0x6b, pointer) == len(expected)
            assert list(struct.unpack(f"<{len(expected)}H", self.cpu.mem_read(self.u32(pointer), len(expected) * 2))) == expected
        self.set32(STACK, pointer)
        assert self.call(search_fn, 0, 1, 0, 0x6b if not self.bw1 else pointer) == 649
        assert self.u32(pointer) == ORDER

        module = HERE / "build" / self.game / f"PokewebRegionalDex{self.game}.elf"
        entries = self.link(module, 0x02380000)
        seen, caught, seen_eligible, caught_eligible, seen_complete, caught_complete = [
            entries[f"THUMB_BRANCH_ARM9_{address:#010x}"] for address, _guard in guards
        ]
        self.set_save(seen=[25], caught=[25])
        assert self.call(seen_complete, SAVE, 0x6b) == self.call(caught_complete, SAVE, 0x6b) == 0
        self.set_save(seen=[25, 1, 494], caught=[25])
        assert self.call(seen, SAVE, 0x6b) == 3
        assert self.call(caught, SAVE, 0x6b) == 1
        assert self.call(seen_eligible, SAVE, 0x6b) == 2
        assert self.call(caught_eligible, SAVE, 0x6b) == 1
        assert self.call(seen_complete, SAVE, 0x6b) == 1
        assert self.call(caught_complete, SAVE, 0x6b) == 0
        self.set_save(seen=[25, 1, 494], caught=[25, 1])
        assert self.call(caught_complete, SAVE, 0x6b) == 1

        if not self.bw1:
            own = REPO / "runtime/species-expansion/build" / self.game / "dexSearch" / f"SpeciesExpansionDexSearch{self.game}.elf"
            hooks = self.link(own, 0x02382000)
            expanded_list = hooks[f"THUMB_BRANCH_302_{list_fn & ~1:#010x}"]
            expanded_search = hooks[f"THUMB_BRANCH_SAFESTACK_302_{search_fn & ~1:#010x}"]
            self.regional = [494, 687, 25, 1, 649]
            self.configure_resources([*self.regional, *(id for id in self.order if id not in self.regional)])
            assert self.call(expanded_list, 1, 0x6b, pointer) == 5
            assert self.cpu.mem_read(self.u32(pointer), 10) == struct.pack("<5H", *self.regional)
            assert self.call(expanded_list, 0, 0x6b, pointer) == 650
            assert self.cpu.mem_read(self.u32(pointer) + 1296, 4) == struct.pack("<2H", 649, 687)
            self.set32(STACK, pointer)
            assert self.call(expanded_search, 0, 1, 0, 0x6b) == 650
            assert self.u32(pointer) == ORDER
            self.set32(STACK, pointer)
            assert self.call(expanded_search, 0, 0, 0, 0x6b) == 650
            assert self.u32(pointer) == ORDER + 0x800

            # The expansion supplies its own registration lookup for the added ID.
            # Retail IDs continue through the real game's save lookup.
            self.stub("PokeDex_IsSeen", lambda _dex, species, *_: 1 if species == 687 else None)
            self.stub("PokeDex_IsCaught", lambda _dex, species, *_: 0 if species == 687 else None)
            assert self.call(seen_complete, SAVE, 0x6b) == 1
            assert self.call(caught_complete, SAVE, 0x6b) == 0
            self.stub("PokeDex_IsCaught", lambda _dex, species, *_: 1 if species == 687 else None)
            assert self.call(caught_complete, SAVE, 0x6b) == 1
        print(f"{self.game}: regional traversal, number search, Victini visibility, National order, and completion passed")


def main():
    cfg = json.loads((ITEMS_DIR / "games.json").read_text())["games"]
    manifest = json.loads((REPO / "src/assets/codeinjection/regionalDexManifest.json").read_text())
    for game in GAMES:
        NativeDex(game, cfg).verify(manifest[game]["guards"])


if __name__ == "__main__":
    main()
