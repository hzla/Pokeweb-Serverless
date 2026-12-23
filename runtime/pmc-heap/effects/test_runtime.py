"""Exercise the shipped Thumb code with mocked GFL, NitroFS and PMC calls."""
import json
from pathlib import Path
import struct

from unicorn import Uc, UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_THUMB
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_LR, UC_ARM_REG_SP, UC_ARM_REG_PC

layout = json.loads((Path(__file__).resolve().parents[3] / 'src/assets/data/pmcEffectsHeap.json').read_text())
vm = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
vm.mem_map(0x02000000, 0x400000)
base, heap, manager, stack, stop = 0x02200000, 0x02300000, 0x02300100, 0x02380000, 0x02390000
vm.mem_write(base, bytes.fromhex(layout['code']))


def put(at, *values):
    vm.mem_write(at, struct.pack('<' + 'I' * len(values), *values))


for rel in layout['relocations']:
    put(base + rel, base + int.from_bytes(vm.mem_read(base + rel, 4), 'little'))

services = ['resolve', 'allocate', 'release', 'static', 'pmc', 'resize', 'reject', 'free']
stubs = {name: 0x02010000 + 4*i for i, name in enumerate(services)}
for address in stubs.values():
    vm.mem_write(address, b'\x70\x47')  # bx lr
put(base + layout['services'], *(stubs[k]+1 for k in services[:4]))
put(heap, heap + 4, 0, 0, *(stubs[k]+1 for k in services[4:7]))
put(manager, manager + 4, 0, 0, 0, stubs['free']+1)
paths = [f'rom:/patches/{name}Effects.dll'.encode() for name in ('Ability', 'Item', 'Move')]
allocations, released, calls = [], [], []
registers = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2]


def service(cpu, address, size, context):
    action = services[(address-0x02010000)//4]
    calls.append(action)
    a, b, c = (cpu.reg_read(reg) for reg in registers)
    if action == 'resolve':
        path = bytes(cpu.mem_read(b, 40)).split(b'\0')[0]
        put(a, 100, paths.index(path) + 710)
        cpu.reg_write(UC_ARM_REG_R0, 1)
    elif action == 'allocate':
        assert (a, b) == (0x8001, 4103)
        cpu.reg_write(UC_ARM_REG_R0, allocations.pop(0))
    elif action == 'release':
        released.append(a)
    elif action == 'pmc':
        assert (a, b) == (heap, 4096)
        cpu.reg_write(UC_ARM_REG_R0, heap + 4096)
    elif action == 'resize':
        assert (a, b, c) == (heap, heap + 4096, 3072)
        cpu.reg_write(UC_ARM_REG_R0, b)


vm.hook_add(UC_HOOK_CODE, service, begin=min(stubs.values()), end=max(stubs.values()))


def call(name, *args):
    vm.reg_write(UC_ARM_REG_SP, stack)
    vm.reg_write(UC_ARM_REG_LR, stop + 1)
    for reg, value in zip(registers, args):
        vm.reg_write(reg, value)
    vm.emu_start((base + layout[name]) | 1, stop, count=1000)
    assert vm.reg_read(UC_ARM_REG_PC) == stop and vm.reg_read(UC_ARM_REG_SP) == stack
    return vm.reg_read(UC_ARM_REG_R0)


for cycle in range(3):
    raw = [0x02280004 + i * 8192 for i in range(3)]
    allocations.extend(raw)
    for index, address in enumerate(raw):
        put(stack, 100, 710 + index)
        image = call('readImage', 4096, heap)
        assert image == address + 4
        assert call('prepareImage', image, 4096) == image
        assert call('fixImage', heap, image, 3072) == image
    for index in [2, 0, 1]:
        call('rejectImage' if cycle == 0 else 'freeImage', heap if cycle == 0 else manager, raw[index] + 4)
        assert released[-1] == raw[index]
assert len(released) == 9 and calls.count('resolve') == 3
assert set(calls) == {'resolve', 'allocate', 'release'}

# Foreign archives, other files, allocation failure and out-of-range RAM.
allocations.extend([0, 0x02810000])
for archive, file in [(101, 710), (100, 713), (100, 711), (100, 712)]:
    put(stack, archive, file)
    image = call('readImage', 4096, heap)
    assert image == heap + 4096
    assert call('prepareImage', image, 4096) == image
    assert call('fixImage', heap, image, 3072) == image
    call('freeImage', manager, image)
    assert calls[-4:] == ['pmc', 'static', 'resize', 'free']
assert not allocations and released[-1] == 0x02810000
call('rejectImage', heap, heap + 4096)
assert calls[-1] == 'reject'
print('Effect heap allocation, relocation, release, reuse and fallback passed.')
