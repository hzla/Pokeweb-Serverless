import { compileBw2Script, type CompiledBw2Script } from "./bw2ScriptCompiler";
import { parseBw2Script } from "./bw2ScriptCompiler/parser";
import type { Statement } from "./bw2ScriptCompiler/types";
import { bw2RoutineFingerprints } from "./bw2ScriptSummaryFingerprint";
import { equalBytes } from "../nds/binary";

const UNMATCHED = "# Unmatched comments — review before moving";
type Comment = { text: string; inline: boolean; target?: number };

// Find comments outside string literals, even in older sources which the
// current compiler can no longer parse. Bind a whole-line note forward.
function comments(lines: string[]): Comment[] {
  const result: Comment[] = [];
  let target: number | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const match = /^(?:(?:"(?:\\.|[^"\\])*")|[^"#])*(#.*)$/.exec(line);
    if (!match) {
      if (line.trim()) target = i + 1;
      continue;
    }
    const text = match[1];
    const inline = line.slice(0, line.length - text.length).trim().length > 0;
    if (inline) target = i + 1;
    if (text !== UNMATCHED) result.push({ text, inline, target });
  }
  return result.reverse();
}

type Anchor = { line: number; scope: string; key: number };
type Intern = (key: string) => number;

// Compare compiled commands, not the spelling of a macro, identifier, or
// hex literal. Include the entire expansion of e.g. "say" on its source line.
function anchors(source: string, compiled: CompiledBw2Script, intern: Intern): Anchor[] {
  const ast = parseBw2Script(source);
  const codes = new Map<number, string[]>();
  for (const { opcode, dispatchId, operands, line } of compiled.instructions) {
    // Jump displacements change with insertions. Branch scopes below encode
    // which side of a condition a statement belongs to.
    const args = opcode === 0x1f || opcode === 0x1e ? operands.slice(0, -1) : operands;
    const list = codes.get(line) ?? [];
    list.push([dispatchId, opcode, ...args].join(","));
    codes.set(line, list);
  }
  const list: Anchor[] = [];
  const add = (line: number, scope: string, code: string) => {
    list.push({ line, scope, key: intern(scope + ":" + code) });
  };
  function visit(body: Statement[], scope: string) {
    for (const statement of body) {
      if (statement.kind === "label") continue;
      const code = codes.get(statement.line)?.join("/");
      if (!code) continue;
      add(statement.line, scope, code);
      const branch = (i: number) => String(intern("branch:" + scope + ":" + code + ":" + i));
      if (statement.kind === "if") {
        statement.branches.forEach((b, i) => visit(b.body, branch(i)));
        visit(statement.otherwise, branch(-1));
      } else if (statement.kind === "loop") visit(statement.body, branch(0));
      else if (statement.kind === "case") {
        statement.cases.forEach((b, i) => visit(b.body, branch(i)));
        visit(statement.otherwise, branch(-1));
      }
    }
  }
  const blocks = new Map([...(compiled.codeBlocks ?? []), ...(compiled.movementBlocks ?? [])].map((b) => [b.name, b]));
  let fingerprints: ReadonlyMap<number, string> | undefined;
  for (const def of ast.layout ?? ast.definitions) {
    if (def.kind === "data") continue;
    const block = blocks.get(def.name);
    if (!block) continue;
    let scope: string;
    if (def.kind === "script") scope = "entry:" + def.entry;
    else {
      // Private routines have no stable name in bytecode. Only follow them
      // when their code and referenced routines still agree.
      fingerprints ??= bw2RoutineFingerprints(compiled);
      const fingerprint = fingerprints.get(block.offset);
      if (!fingerprint) continue;
      scope = def.kind + ":" + fingerprint;
    }
    add(def.line, scope, "start");
    if (def.kind === "movement") {
      def.body.forEach((s, i) => {
        if (s.kind === "action") add(s.line, scope, "step:" + i);
      });
    } else visit(def.body, scope);
    if (def.endLine) add(def.endLine, scope, "end");
  }
  return list;
}

// Match in both directions. Repeated lines need the same immediate context
// on both sides. Never guess based on proximity or an old byte offset alone.
function matches(before: Anchor[], after: Anchor[]): Map<number, number> {
  function index(items: Anchor[]) {
    const unique = new Map<string, number>();
    const keys = items.map((a, i) => {
      const neighbor = (n: number) => (items[n]?.scope === a.scope ? items[n].key : "-");
      const keys = [String(a.key), [neighbor(i - 1), a.key, neighbor(i + 1)].join("/")];
      for (const key of keys) unique.set(key, unique.has(key) ? 0 : a.line);
      return keys;
    });
    return { unique, keys };
  }
  const old = index(before),
    current = index(after);
  const result = new Map<number, number>();
  before.forEach((a, i) => {
    for (const key of old.keys[i]) {
      const to = current.unique.get(key);
      if (to && old.unique.get(key) === a.line) {
        result.set(a.line, to);
        break;
      }
    }
  });
  return result;
}

export function recoverScriptComments(saved: string, previous: CompiledBw2Script | undefined, decoded: string, bytes: Uint8Array) {
  const lines = decoded.split("\n");
  const notes = comments(saved.split("\n"));
  const current = compileBw2Script(decoded);
  let mapping = new Map<number, number>();
  if (notes.length && previous && previous.overlayId === current.overlayId) {
    const names = new Map<string, number>();
    const intern = (s: string) => {
      if (!names.has(s)) names.set(s, names.size + 1);
      return names.get(s)!;
    };
    mapping = matches(anchors(saved, previous, intern), anchors(decoded, current, intern));
  }
  const pending: string[] = [];
  const above = new Map<number, string[]>();
  const existing = new Map<string, number>();
  for (const note of comments(lines)) existing.set(note.text, (existing.get(note.text) ?? 0) + 1);
  let recovered = 0;
  for (const note of notes) {
    // Avoid copying automatically generated summaries and work descriptions twice.
    const count = existing.get(note.text) ?? 0;
    if (count) {
      existing.set(note.text, count - 1);
      continue;
    }
    const line = note.target && mapping.get(note.target);
    if (!line) {
      pending.push(note.text);
      continue;
    }
    if (note.inline) lines[line - 1] += " " + note.text;
    else {
      const indent = lines[line - 1].match(/^\s*/)?.[0] ?? "";
      const group = above.get(line) ?? [];
      group.push(indent + note.text);
      above.set(line, group);
    }
    recovered++;
  }
  const output = lines.flatMap((line, i) => [...(above.get(i + 1) ?? []), line]);
  if (pending.length) output.push("", UNMATCHED, ...pending, "");
  const source = output.join("\n");
  if (source.length > 1_000_000 || !equalBytes(compileBw2Script(source).bytes, bytes))
    throw new Error("Recovered source failed verification.");
  return { source, recovered, unmatched: pending.length };
}
