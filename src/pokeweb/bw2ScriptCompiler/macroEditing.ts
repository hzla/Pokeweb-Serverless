import { bw2CommandByName, bw2CommandByOpcode, bw2ResultCommand } from "./commands";
import { compileBw2Script } from "./compiler";
import { globalName } from "./globalScripts";
import { BW2_SCRIPT_MACROS, macroGlobalId, bw2ScriptMacroByName, bw2ScriptMacroSequence } from "./macros";
import { parseBw2Script } from "./parser";
import { BW2_SCRIPT_CONSTANTS } from "./scriptConstants";
import type { Program, Statement, Value } from "./types";

export type Bw2MacroEdit = { kind: "expand" | "collapse"; name: string; firstLine: number; lastLine: number; replacement: string };

const menuAddOpcode = 0xaf;
const menuShowOpcode = 0xb0;
const noHint = 0xffff;
const cancelRow = 0xfbfb;
const forms = Object.entries(BW2_SCRIPT_MACROS).flatMap(([name, macro]) =>
  [macro.sequence, ...(macro.alternate ? [macro.alternate.sequence] : [])].map(sequence => ({ name, macro, sequence })));
const sourceTokens = /"(?:[^"\\\r\n]|\\[^\r\n])*"|#[^\r\n]*/g;

export function bw2ScriptMacroEditFinder(source: string, romConstants?: ReadonlyMap<string, number>, verifiedGlobals?: ReadonlySet<number>): (line: number) => Bw2MacroEdit | undefined {
  const edits = new Map<number, Bw2MacroEdit>();
  let program: Program;
  try { program = parseBw2Script(source); }
  catch { return () => undefined; }
  const lines = source.split(/\r?\n/);
  const definitions = new Set(program.definitions.map(definition => definition.name));
  const bindings = new Map(program.bindings.map(binding => [binding.name, binding]));
  const literal = (value: Value) => {
    if (value.kind === "number") return value.value;
    if (value.kind !== "name") return;
    const binding = bindings.get(value.name);
    return binding ? (binding.kind === "constant" ? binding.value : undefined) : BW2_SCRIPT_CONSTANTS.get(value.name) ?? romConstants?.get(value.name);
  };
  const spell = (value: Value): string => {
    if (value.kind === "number") {
      const spelling = /^[+-]?(?:0[xX][\da-fA-F]+|\d+)/.exec(lines[value.line - 1].slice(value.column - 1))?.[0];
      return spelling ?? String(value.value);
    }
    if (value.kind === "text") return lines[value.line - 1].slice(value.column - 1, value.column - 1 + value.sourceLength);
    return value.kind === "symbol" ? `:${value.name}` : value.name;
  };

  function offer(kind: Bw2MacroEdit["kind"], name: string, statements: readonly Statement[], commands: string[]): boolean {
    const first = statements[0], last = statements.at(-1)!;
    let nextLine = first.line;
    const indent = lines[first.line - 1].slice(0, first.column - 1);
    for (const statement of statements) {
      const end = statement.sourceEnd;
      if (!end || statement.line !== nextLine || lines[statement.line - 1].slice(0, statement.column - 1) !== indent || !/^[ \t]*$/.test(indent)) return false;
      const tail = lines[end.line - 1].slice(end.column - 1);
      if (!(statement === last ? /^\s*(?:#.*)?$/ : /^\s*$/).test(tail)) return false;
      const contents = lines.slice(statement.line - 1, end.line);
      contents[contents.length - 1] = contents.at(-1)!.slice(0, end.column - 1);
      if ([...contents.join("\n").matchAll(sourceTokens)].some(match => match[0].startsWith("#"))) return false;
      nextLine = end.line + 1;
    }
    const end = last.sourceEnd!;
    const tail = lines[end.line - 1].slice(end.column - 1);
    const edit = { kind, name, firstLine: first.line, lastLine: end.line, replacement: commands.map(command => indent + command).join("\n") + tail };
    for (let line = first.line; line <= end.line; line++) edits.set(line, edit);
    return true;
  }

  function commandName(opcode: number, result = false): string | undefined {
    const name = bw2CommandByOpcode(opcode)?.name;
    const numeric = `cmd_${opcode.toString(16).padStart(4, "0")}`;
    for (const candidate of [name, numeric]) {
      if (candidate && !bw2ScriptMacroByName(candidate) && (result || !definitions.has(candidate)) &&
          bw2CommandByName(candidate, program!.preserveLayout, program!.overlayId)?.opcode === opcode) return candidate;
    }
  }

  function expand(statement: Extract<Statement, { kind: "macro" }>) {
    // Raw work_set only accepts IDs. Wait until the project has resolved inline dialogue.
    if (statement.name === "give_item_once" && Object.values(statement.keywords).some(value => value.kind === "text")) return;
    const macro = bw2ScriptMacroByName(statement.name)!;
    const values = new Map<string, string>();
    for (const parameter of macro.parameters) {
      const value = statement.keywords[parameter.name];
      if (value?.kind === "symbol" && !parameter.movementTarget) {
        const id = parameter.aliases?.[value.name];
        if (id === undefined) return;
        values.set(parameter.name, String(id));
      } else if (value) values.set(parameter.name, spell(value));
      else if (parameter.defaultValue !== undefined) values.set(parameter.name, String(parameter.defaultValue));
    }
    const commands: string[] = [];
    for (const template of bw2ScriptMacroSequence(macro, statement.keywords)) {
      if (macro.menu && template.opcode === menuShowOpcode) {
        const name = commandName(menuAddOpcode);
        if (!name) return;
        statement.menuOptions?.forEach((option, index) => commands.push(`${name} ${spell(option)}, ${noHint}, ${index + 1}`));
        if (values.has("cancel")) commands.push(`${name} ${values.get("cancel")}, ${noHint}, ${cancelRow}`);
      }
      const assigns = macro.result !== undefined && template.args.includes(macro.result);
      const name = commandName(template.opcode, assigns);
      if (!name) return;
      const args = template.args.filter(arg => !assigns || arg !== macro.result).map(arg => {
        if (typeof arg !== "number") return values.get(arg);
        if (arg >= 0x8000 && arg <= 0x8009) {
          const work = program.bindings.find(binding => binding.kind === "work" && binding.value === arg);
          return work?.name ?? "0x" + arg.toString(16);
        }
        const alias = template.opcode === 0x1c && (!verifiedGlobals || verifiedGlobals.has(arg)) ? globalName(arg) : undefined;
        return alias && !bindings.has(alias) ? alias : String(arg);
      });
      if (args.includes(undefined) || (assigns && bw2ResultCommand(name)?.resultIndex !== template.args.indexOf(macro.result!))) return;
      commands.push((assigns ? `${statement.result} = ` : "") + name + (args.length ? ` ${args.join(", ")}` : ""));
    }
    offer("expand", statement.name, [statement], commands);
  }

  function raw(statement?: Statement): { opcode: number; args: Value[] } | undefined {
    if (statement?.kind === "assign" && statement.operator === "=" && literal(statement.value) !== undefined) {
      const work = bindings.get(statement.name);
      if (work?.kind === "work") return { opcode: 0x28, args: [{ kind: "number", value: work.value, line: statement.line, column: statement.column }, statement.value] };
    }
    if (statement?.kind !== "call" || statement.helperOnly || (statement.result === undefined && definitions.has(statement.name))) return;
    const command = bw2CommandByName(statement.name, program!.preserveLayout, program!.overlayId);
    if (!command || command.dispatchId !== undefined) return;
    const args = [...statement.args];
    if (statement.result !== undefined) {
      const result = bw2ResultCommand(statement.name);
      if (!result) return;
      args.splice(result.resultIndex, 0, { kind: "name", name: statement.result, line: statement.line, column: statement.column });
    }
    return { opcode: command.opcode, args };
  }

  function collapse(body: readonly Statement[], start: number): number {
    const opcode = raw(body[start])?.opcode;
    for (const { name, macro, sequence } of forms) {
      if (sequence[0].opcode !== opcode || (opcode === 0x64 && raw(body[start - 1])?.opcode === opcode)) continue;
      const global = macroGlobalId(macro);
      if (verifiedGlobals && global !== undefined && !verifiedGlobals.has(global)) continue;
      const values = new Map<string, Value>();
      const options: Value[] = [];
      let end = start;
      const matches = sequence.every(template => {
        if (macro.menu && template.opcode === menuShowOpcode) {
          for (let row = raw(body[end]); row?.opcode === menuAddOpcode; row = raw(body[++end])) {
            const [message, hint, result] = row.args;
            if (row.args.length !== 3 || literal(hint) !== noHint || values.has("cancel")) return false;
            const id = literal(result);
            if (id === cancelRow) values.set("cancel", message);
            else if (id === options.length + 1) options.push(message);
            else return false;
          }
          if (!options.length) return false;
        }
        const command = raw(body[end++]);
        return command?.opcode === template.opcode && command.args.length === template.args.length && template.args.every((operand, i) => {
          const arg = command.args[i];
          if (typeof operand === "number") {
            const work = arg.kind === "name" ? bindings.get(arg.name) : undefined;
            return (literal(arg) ?? (work?.kind === "work" ? work.value : undefined)) === operand;
          }
          if ((arg.kind === "symbol") !== !!macro.parameters.find(parameter => parameter.name === operand)?.movementTarget) return false;
          const existing = values.get(operand);
          values.set(operand, arg);
          return !existing || spell(existing) === spell(arg);
        });
      });
      if (!matches) continue;
      const result = macro.result && values.get(macro.result);
      const resultName = result && (result.kind === "name" && literal(result) === undefined ? result.name :
        program!.bindings.find(binding => binding.kind === "work" && binding.value === literal(result))?.name);
      if (macro.result && !resultName) continue;
      const args = macro.parameters.flatMap(parameter => {
        const value = values.get(parameter.name);
        if (!value) return [];
        const id = literal(value);
        if (parameter.optional && id !== undefined && id === parameter.defaultValue) return [];
        const alias = Object.entries(parameter.aliases ?? {}).find(([, code]) => id === code)?.[0];
        return [`${parameter.name}: ${alias ? `:${alias}` : spell(value)}`];
      });
      if (macro.menu) args.splice(1, 0, `options: [${options.map(spell).join(", ")}]`);
      const command = (resultName ? `${resultName} = ` : "") + name + (args.length ? ` ${args.join(", ")}` : "");
      if (offer("collapse", name, body.slice(start, end), [command])) return end;
    }
    return start + 1;
  }

  function visit(body: readonly Statement[]) {
    for (let index = 0; index < body.length;) {
      const statement = body[index];
      if (statement.kind === "call" || statement.kind === "assign") { index = collapse(body, index); continue; }
      if (statement.kind === "macro") expand(statement);
      if (statement.kind === "if" || statement.kind === "case") {
        const branches = statement.kind === "if" ? statement.branches : statement.cases;
        branches.forEach(branch => visit(branch.body));
        visit(statement.otherwise);
      } else if (statement.kind === "loop") visit(statement.body);
      index++;
    }
  }
  program.definitions.forEach(definition => visit(definition.body));
  return line => edits.get(line);
}

export function verifyBw2ScriptMacroEdit(before: string, after: string, romConstants?: ReadonlyMap<string, number>): boolean {
  // The project resolves inline text from its story banks. Use identical
  // placeholders on both sides to compare the script without changing a bank.
  const texts = new Map<string, number>();
  const lowerText = (source: string) => source.replace(sourceTokens, token => {
    if (token.startsWith("#")) return token;
    if (!texts.has(token)) texts.set(token, texts.size + 0x2000);
    return String(texts.get(token));
  });
  try {
    const original = compileBw2Script(lowerText(before), romConstants).bytes;
    const converted = compileBw2Script(lowerText(after), romConstants).bytes;
    return original.length === converted.length && original.every((byte, index) => byte === converted[index]);
  } catch {
    return false;
  }
}
