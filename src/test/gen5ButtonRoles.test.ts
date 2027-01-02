import { afterEach, describe, expect, it, vi } from "vitest";
import { attachGen5ButtonRoles } from "../ui/gen5ButtonRoles";

afterEach(() => vi.unstubAllGlobals());

function rolesFor(label: string): string[] {
  const roles = new Set<string>();
  const button = {
    textContent: label,
    dataset: {},
    classList: { toggle: (name: string, on: boolean) => { if (on) roles.add(name); else roles.delete(name); } },
  };
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
  vi.stubGlobal("MutationObserver", class { observe() {} });
  attachGen5ButtonRoles({ querySelectorAll: () => [button] } as unknown as HTMLElement);
  return [...roles];
}

describe("button colours by label", () => {
  it.each([
    ["\n  Add entry\n", ["-g5-add", "-g5-add-mark"]],
    ["+ Orbit", ["-g5-add"]],
    ["+", []],
    ["Update", ["-g5-update"]],
    ["Update All", ["-g5-update"]],
    ["\n  Update Mega Animation\n", ["-g5-update"]],
    ["Updates Available", []],
    ["Updating…", []],
    ["Reinstall PMC", []],
    ["Install PMC", []],
    ["Uninstall", ["-g5-remove"]],
    ["Remove", ["-g5-remove"]],
  ])("%j", (label, roles) => expect(rolesFor(label)).toEqual(roles));
});
