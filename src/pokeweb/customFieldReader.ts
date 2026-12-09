import machineCode from "../assets/data/fieldRecipeReader.json";
import { readU32, writeU32 } from "../nds/binary";
import type { RpmModule } from "./rpm";
export function isCustomField(id: number) {
    return Number.isInteger(id) && id >= 16 && id < 80;
}
/** Route only recipe predicates through the custom-field-aware reader. Its
 * native fallback and event-list lookup use the ROM's resolved services. */
export function linkCustomFieldReader(rpm: RpmModule, pointer: number, seek: number) {
    const reader = Uint8Array.from(machineCode);
    const original = readU32(rpm.code, pointer);
    if (!original || !seek)
        throw Error("Missing field condition reader.");
    for (let i = 0; i + 4 <= reader.length; i += 4) {
        const literal = readU32(reader, i);
        if (literal === 0x11335577)
            writeU32(reader, i, original);
        if (literal === 0x22446689)
            writeU32(reader, i, seek | 1);
    }
    const at = (rpm.code.length + 3) & ~3;
    const bytes = new Uint8Array(at + reader.length);
    bytes.set(rpm.code);
    bytes.set(reader, at);
    for (const symbol of rpm.symbols)
        if (!(symbol.attributes & 4) && symbol.address >= at)
            symbol.address += reader.length;
    rpm.code = bytes;
    const index = rpm.symbols.push({ name: null, address: at, size: reader.length, type: "FUNCTION_THM", attributes: 0 }) - 1;
    rpm.relocations.push({ target: { module: "base", address: pointer, type: "OFFSET" }, sourceSymbolIndex: index });
}
