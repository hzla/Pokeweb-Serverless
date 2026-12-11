import { readU16, readU32 } from "../nds/binary";
import type { BattleRuntimeSignature } from "./battleRuntimeBindings";

const ABILITY_COUNT_OFFSET = 90;
const ABILITY_ROW_SIZE = 8;

type TableReference = { offset: number; column: number };

export function abilityRegistryDispatcherSignature(signature: BattleRuntimeSignature): BattleRuntimeSignature {
    const at = ABILITY_COUNT_OFFSET * 2;
    const maskCount = (mask: string) => mask.slice(0, at) + "00" + mask.slice(at + 2);
    return { ...signature, mask: maskCount(signature.mask), variants: signature.variants?.map(variant => ({ ...variant, mask: maskCount(variant.mask) })) };
}

/** Use the dispatcher's actual table and retain only unambiguous ability IDs. */
export function readNativeAbilityRegistry(overlay: Uint8Array, base: number, dispatcher: Uint8Array, refs: readonly TableReference[]): Map<number, number> {
    const compare = readU16(dispatcher, ABILITY_COUNT_OFFSET);
    const count = compare & 0xff;
    const [first, second] = refs.map(ref => readU32(dispatcher, ref.offset) - ref.column);
    const offset = first - base;
    if ((compare & 0xff00) !== 0x2a00 || !count || first === undefined || first !== second ||
        first % 4 || offset < 0 || offset + count * ABILITY_ROW_SIZE > overlay.length) {
        throw new Error("Unrecognized native ability assignment table.");
    }

    const factories = new Map<number, number>();
    const duplicates = new Set<number>();
    for (let row = 0; row < count; row++) {
        const at = offset + row * ABILITY_ROW_SIZE;
        const id = readU32(overlay, at);
        if (id === 0 || id > 255 || duplicates.has(id)) continue;
        if (factories.has(id)) {
            factories.delete(id);
            duplicates.add(id);
        } else {
            factories.set(id, readU32(overlay, at + 4));
        }
    }
    return factories;
}
