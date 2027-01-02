import { Bw2ScriptCompileError, type Definition, type Expression, type Program, type SourcePosition, type Statement, type Value, type MovementStatement } from "./types";
import { bw2ResultCommand } from "./commands";
import { BW2_OVERLAY_LAYOUTS } from "./commandLayouts";
import { BW2_SCRIPT_MACROS, bw2ScriptMacroArgumentOrder, bw2ScriptMacroByName } from "./macros";

type Token = SourcePosition & { kind: "word" | "number" | "string" | "punctuation" | "newline" | "eof"; text: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let offset = 0, line = 1, column = 1;
  while (offset < source.length) {
    const position = { line, column };
    const character = source[offset];
    if (character === "#") {
      while (offset < source.length && source[offset] !== "\n") { offset++; column++; }
      continue;
    }
    if (character === "\n" || character === ";") {
      tokens.push({ ...position, kind: "newline", text: "\n" });
      offset++;
      if (character === "\n") { line++; column = 1; } else column++;
      continue;
    }
    if (/\s/.test(character)) { offset++; column++; continue; }
    const remaining = source.slice(offset);
    const quoted = /^"(?:[^"\\\r\n]|\\[^\r\n])*"/.exec(remaining)?.[0];
    if (quoted) {
      tokens.push({ ...position, kind: "string", text: quoted });
      offset += quoted.length;
      column += quoted.length;
      continue;
    }
    if (character === '"') throw new Bw2ScriptCompileError("Unterminated double-quoted text", position);
    const word = /^[A-Za-z_][A-Za-z_0-9]*(?:\?|!(?!=))?/.exec(remaining)?.[0];
    const number = /^(?:0[xX][0-9a-fA-F]+|[0-9]+)/.exec(remaining)?.[0];
    const punctuation = /^(?:==|!=|<=|>=|&&|\|\||\+=|-=|[\[\]():,=<>!+-])/.exec(remaining)?.[0];
    const text = word ?? number ?? punctuation;
    if (!text) {
      const message = character === '"' || character === "'"
        ? "Use double quotes for text literals"
        : `Unsupported character '${character}'`;
      throw new Bw2ScriptCompileError(message, position);
    }
    tokens.push({ ...position, kind: word ? "word" : number ? "number" : "punctuation", text });
    offset += text.length;
    column += text.length;
  }
  tokens.push({ kind: "eof", text: "", line, column });
  return tokens;
}

const PRECEDENCE: Readonly<Record<string, number>> = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, "<=": 4, ">": 4, ">=": 4 };
const TOP_LEVEL = new Set(["script", "def", "block", "movement", "data", "work", "entry", "preserve_layout", "overlay", "condition_encoding", "movement_alignment"]);
const RESERVED = new Set(["script", "def", "work", "if", "elsif", "else", "unless", "while", "until", "case", "when", "do", "end", "break", "next", "return", "true", "false", "call", "preserve_layout", "entry", "data", "block", "movement", "movement_alignment", "label", "jump", "overlay", "condition_encoding", "vm_compare", "stack_condition", "flag_set?"]);
RESERVED.add("talk");
for (const name of Object.keys(BW2_SCRIPT_MACROS)) RESERVED.add(name);

class Parser {
  private index = 0;
  private depth = 0;
  private bodies: { opener: Token; stops: string[] }[] = [];
  private missingEndHints = new Map<Token, Token>();
  constructor(private tokens: Token[]) {}
  private get token(): Token { return this.tokens[this.index]; }
  private take(): Token { return this.tokens[this.index++]; }
  private at(text: string): boolean { return this.token.text === text; }
  private accept(text: string): boolean { if (!this.at(text)) return false; this.take(); return true; }
  private expect(text: string): Token {
    if (!this.at(text)) this.fail(`Expected '${text}', found '${this.token.text || "end of file"}'`);
    return this.take();
  }
  private fail(message: string, position: SourcePosition = this.token): never { throw new Bw2ScriptCompileError(message, position); }
  private newlines(): void { while (this.token.kind === "newline") this.take(); }
  private lineEnd(): void {
    if (this.token.kind !== "newline" && this.token.kind !== "eof") this.fail("Expected a newline or ';'");
    this.newlines();
  }
  private name(allowMacro = false): string {
    if (this.token.kind !== "word" || (RESERVED.has(this.token.text) && !(allowMacro && bw2ScriptMacroByName(this.token.text)))) this.fail("Expected a non-keyword name");
    return this.take().text;
  }
  private nested<T>(parse: () => T): T {
    if (++this.depth > 128) this.fail("Syntax nesting exceeds 128 levels");
    try { return parse(); } finally { this.depth--; }
  }
  private number(): number {
    const sign = this.accept("-") ? -1 : this.accept("+") ? 1 : 1;
    if (this.token.kind !== "number") this.fail("Expected an integer literal");
    const token = this.take();
    const value = sign * Number(token.text);
    if (!Number.isSafeInteger(value)) this.fail("Integer is outside the safe numeric range", token);
    return value;
  }
  private value(): Value {
    const position = this.token;
    if (this.accept(":")) return { ...position, kind: "symbol", name: this.name(true) };
    if (this.token.kind === "number" || this.at("-") || this.at("+")) return { ...position, kind: "number", value: this.number() };
    if (this.token.kind === "word" && !RESERVED.has(this.token.text)) return { ...position, kind: "name", name: this.name() };
    this.fail("Expected an integer, constant, or bound work variable");
  }
  private argument(): Value {
    if (this.token.kind !== "string") return this.value();
    const literal = this.take();
    try {
      const text = (JSON.parse(literal.text) as string).replace(/[\n\r\f]/g, character => ({ "\n": "\\n", "\r": "\\r", "\f": "\\f" })[character]!);
      return { ...literal, kind: "text", text, sourceLength: literal.text.length };
    } catch { this.fail("Invalid escape in text literal", literal); }
  }
  private expression(minimum = 1): Expression {
    return this.nested(() => {
      const position = this.token;
      let left: Expression;
      if (this.accept("!")) left = { ...position, kind: "not", expression: this.expression(5) };
      else if (this.accept("(")) { this.newlines(); left = this.expression(); this.newlines(); this.expect(")"); }
      else if (this.at("true") || this.at("false")) left = { ...position, kind: "boolean", value: this.take().text === "true" };
      else if (this.at("vm_compare") || this.at("stack_condition")) {
        const encoding = this.take().text === "vm_compare" ? "compare" : "stack";
        this.expect("("); this.newlines(); const expression = this.expression(); this.newlines(); this.expect(")");
        left = { ...position, kind: "encoded", encoding, expression };
      } else if (this.accept("flag_set?")) {
        this.expect("("); const value = this.value(); this.expect(")");
        left = { ...position, kind: "flag", value };
      }
      else left = { ...position, kind: "value", value: this.value() };
      while ((PRECEDENCE[this.token.text] ?? 0) >= minimum) {
        const operator = this.take().text as Extract<Expression, { kind: "binary" }>["operator"];
        const right = this.expression(PRECEDENCE[operator] + 1);
        left = { ...position, kind: "binary", operator, left, right };
      }
      return left;
    });
  }
  private checkBlockBoundary(opener: Token): void {
    const next = this.token;
    if (next.kind !== "eof" && !TOP_LEVEL.has(next.text)) {
      if (!["else", "elsif", "when"].includes(next.text) || !this.bodies.some(body => body.stops.includes(next.text))) return;
    }
    const start = this.missingEndHints.get(opener) ?? opener;
    const name = this.tokens[this.index + (next.text === "def" ? 1 : 2)];
    const named = next.text === "def" || this.tokens[this.index + 1]?.text === ":";
    const boundary = next.kind === "eof" ? "the end of the file" : `'${named && name?.kind === "word" ? name.text : next.text}'`;
    this.fail(`Missing 'end' for '${start.text}' before ${boundary}`, start);
  }
  private closeBlock(opener: Token): number {
    const end = this.expect("end");
    // A parent’s 'end' can be consumed by an inner block. Use indentation
    // only to locate a missing 'end' if we later run out of closing tokens.
    const parent = this.bodies.at(-1)?.opener;
    if (parent && end.line > opener.line && end.column === parent.column && end.column < opener.column) {
      this.missingEndHints.set(parent, this.missingEndHints.get(opener) ?? opener);
    }
    this.missingEndHints.delete(opener);
    this.lineEnd();
    return end.line;
  }
  private body(opener: Token, stops = ["end"]): Statement[] {
    return this.nested(() => {
      const statements: Statement[] = [];
      this.bodies.push({ opener, stops });
      this.newlines();
      while (!stops.includes(this.token.text)) {
        this.checkBlockBoundary(opener);
        statements.push(this.statement());
      }
      this.bodies.pop();
      return statements;
    });
  }
  private arguments(allowText = false): Value[] {
    const values: Value[] = [];
    const parenthesized = this.accept("(");
    if (parenthesized) this.newlines();
    if (!(parenthesized ? this.at(")") : this.token.kind === "newline" || this.token.kind === "eof" || this.at("if") || this.at("unless"))) {
      do {
        if (parenthesized) this.newlines();
        values.push(allowText ? this.argument() : this.value());
        if (parenthesized) this.newlines();
      } while (this.accept(","));
    }
    if (parenthesized) this.expect(")");
    return values;
  }
  private menuOptionList(): Value[] {
    const options: Value[] = [];
    this.expect("[");
    this.newlines();
    while (!this.at("]")) {
      options.push(this.argument());
      this.newlines();
      if (!this.accept(",")) break;
      this.newlines();
    }
    this.expect("]");
    return options;
  }
  private macroArguments(name: string, position: SourcePosition): Pick<Extract<Statement, { kind: "macro" }>, "keywords" | "menuOptions"> {
    const macro = bw2ScriptMacroByName(name)!;
    const { parameters, menu } = macro;
    let menuOptions: Value[] | undefined;
    const values: Record<string, Value> = {};
    const parenthesized = this.accept("(");
    if (parenthesized) this.newlines();
    const keywordAtCursor = () => this.token.kind === "word" && this.tokens[this.index + 1]?.text === ":";
    let keywordStyle = keywordAtCursor();
    const order = bw2ScriptMacroArgumentOrder(macro);
    let index = 0;
    while (!(parenthesized ? this.at(")") : this.token.kind === "newline" || this.token.kind === "eof" || this.at("if") || this.at("unless"))) {
      const keyword = keywordAtCursor();
      if (keyword !== keywordStyle) {
        if (!keyword || !macro.allowTrailingKeywords) this.fail(`Use either positional or keyword arguments for '${name}'`);
        keywordStyle = true;
      }
      if (!keywordStyle) {
        const parameter = order[index++];
        if (parameter === undefined) this.fail(`Too many arguments for '${name}'`);
        if (menu && parameter === "options") menuOptions = this.menuOptionList();
        else values[parameter] = this.argument();
      } else {
        const key = this.take();
        const list = menu && key.text === "options";
        if (!list && !order.includes(key.text)) this.fail(`Unknown '${name}' keyword '${key.text}'`, key);
        if (Object.hasOwn(values, key.text) || (list && menuOptions)) this.fail(`Duplicate '${name}' keyword '${key.text}'`, key);
        this.expect(":");
        if (list) menuOptions = this.menuOptionList();
        else values[key.text] = this.argument();
      }
      if (parenthesized) this.newlines();
      if (!this.accept(",")) break;
      this.newlines();
    }
    if (parenthesized) this.expect(")");
    if (menu && !menuOptions?.length) this.fail(`'${name}' requires a nonempty options: list`, position);
    for (const parameter of parameters) if (!parameter.optional && !Object.hasOwn(values, parameter.name)) this.fail(`'${name}' requires '${parameter.name}:'`, position);
    return { keywords: values, menuOptions };
  }
  private statement(): Statement {
    const position = this.token;
    let statement: Statement;
    if (this.at("if") || this.at("unless")) {
      const inverted = this.take().text === "unless";
      const expression = this.expression();
      this.lineEnd();
      const branches = [{ condition: inverted ? { ...position, kind: "not" as const, expression } : expression, body: this.body(position, ["elsif", "else", "end"]) }];
      const branchLines = [position.line];
      while (this.at("elsif")) {
        branchLines.push(this.take().line);
        if (inverted) this.fail("Use 'else' with unless; elsif is only supported with if");
        const condition = this.expression();
        this.lineEnd();
        branches.push({ condition, body: this.body(position, ["elsif", "else", "end"]) });
      }
      let otherwise: Statement[] = [];
      if (this.at("else")) branchLines.push(this.token.line);
      const hasElse = this.accept("else");
      if (hasElse) { this.lineEnd(); otherwise = this.body(position); }
      const endLine = this.closeBlock(position);
      return { ...position, kind: "if", branches, otherwise, hasElse, branchLines, endLine };
    }
    if (this.at("while") || this.at("until")) {
      const inverted = this.take().text === "until";
      const expression = this.expression();
      this.accept("do"); this.lineEnd();
      const body = this.body(position);
      const endLine = this.closeBlock(position);
      return { ...position, kind: "loop", endLine, condition: inverted ? { ...position, kind: "not", expression } : expression, body };
    }
    if (this.accept("case")) {
      const subject = this.value();
      this.lineEnd();
      const cases: Extract<Statement, { kind: "case" }>["cases"] = [];
      const branchLines: number[] = [];
      while (this.at("when")) {
        branchLines.push(this.take().line);
        const values: Value[] = [];
        do { values.push(this.value()); } while (this.accept(","));
        this.lineEnd();
        cases.push({ values, body: this.body(position, ["when", "else", "end"]) });
      }
      if (!cases.length) this.fail("case requires at least one when branch", position);
      let otherwise: Statement[] = [];
      if (this.at("else")) { branchLines.push(this.take().line); this.lineEnd(); otherwise = this.body(position); }
      const endLine = this.closeBlock(position);
      return { ...position, kind: "case", subject, cases, otherwise, branchLines, endLine };
    }
    if (this.at("break") || this.at("next") || this.at("return")) {
      statement = { ...position, kind: this.take().text as "break" | "next" | "return" };
    } else if (this.at("label") || this.at("jump")) {
      const kind = this.take().text as "label" | "jump";
      this.expect(":");
      statement = { ...position, kind, target: this.name() };
    } else if (this.accept("call")) {
      const args = this.arguments();
      if (!args.length || args[0].kind !== "symbol") this.fail("Use call :helper_name, arguments", position);
      statement = { ...position, kind: "call", name: args[0].name, args: args.slice(1), helperOnly: true };
    } else if (bw2ScriptMacroByName(this.token.text)) {
      const name = this.take().text;
      if (bw2ScriptMacroByName(name)?.result) this.fail(`Assign the result of '${name}' to a work variable`, position);
      statement = { ...position, kind: "macro", name, ...this.macroArguments(name, position) };
    } else {
      const name = this.name();
      if (this.at("=") || this.at("+=") || this.at("-=")) {
        const operator = this.take().text as "=" | "+=" | "-=";
        if (operator === "=" && bw2ScriptMacroByName(this.token.text)?.result) {
          const command = this.take();
          statement = { ...position, kind: "macro", name: command.text, ...this.macroArguments(command.text, command), result: name };
        } else if (operator === "=" && bw2ResultCommand(this.token.text)) {
          const command = this.take().text;
          statement = { ...position, kind: "call", name: command, args: this.arguments(true), result: name };
        } else statement = { ...position, kind: "assign", name, operator, value: this.value() };
      } else statement = { ...position, kind: "call", name, args: this.arguments(true) };
    }
    if (this.at("if") || this.at("unless")) {
      const modifier = this.take();
      const expression = this.expression();
      const condition: Expression = modifier.text === "unless" ? { ...modifier, kind: "not", expression } : expression;
      statement = { ...position, kind: "if", branches: [{ condition, body: [statement] }], otherwise: [] };
    }
    const last = this.tokens[this.index - 1];
    statement.sourceEnd = { line: last.line, column: last.column + last.text.length };
    this.lineEnd();
    return statement;
  }
  parse(): Program {
    const bindings: Program["bindings"] = [];
    const definitions: Definition[] = [];
    const layout: NonNullable<Program["layout"]> = [];
    const aliases: NonNullable<Program["aliases"]> = [];
    let preserveLayout = false;
    let overlayId: number | undefined;
    let conditionEncoding: Program["conditionEncoding"];
    let movementAlignment: Program["movementAlignment"];
    this.newlines();
    while (this.token.kind !== "eof") {
      const position = this.token;
      if (this.accept("preserve_layout")) {
        if (preserveLayout || definitions.length || layout.length || aliases.length) this.fail("preserve_layout must appear once before all code", position);
        preserveLayout = true; this.lineEnd();
      } else if (this.accept("overlay")) {
        if (!preserveLayout || overlayId !== undefined || layout.length) this.fail("overlay requires preserve_layout and must appear once before code", position);
        overlayId = this.number();
        if (!Object.hasOwn(BW2_OVERLAY_LAYOUTS, overlayId)) this.fail("Unsupported BW2 command overlay", position);
        this.lineEnd();
      } else if (this.accept("condition_encoding")) {
        if (conditionEncoding || layout.length) this.fail("condition_encoding must appear once before code", position);
        this.expect(":"); const encoding = this.take();
        if (encoding.text !== "stack" && encoding.text !== "compare") this.fail("Expected :stack or :compare condition encoding", encoding);
        conditionEncoding = encoding.text; this.lineEnd();
      } else if (this.accept("movement_alignment")) {
        if (movementAlignment || layout.length) this.fail("movement_alignment must appear once before code", position);
        if (this.number() !== 2) this.fail("Movement alignment must be 2 bytes", position);
        movementAlignment = 2; this.lineEnd();
      } else if (this.accept("entry")) {
        const entry = this.number(); this.expect(","); this.expect(":");
        aliases.push({ ...position, entry, target: this.name() }); this.lineEnd();
      } else if (this.accept("data")) {
        this.expect(":"); const name = this.name(); this.expect(",");
        const bytes: number[] = [];
        do { bytes.push(this.number()); } while (this.accept(","));
        layout.push({ ...position, kind: "data", name, bytes }); this.lineEnd();
      } else if (this.accept("movement")) {
        this.expect(":"); const name = this.name();
        let before: string | undefined;
        if (this.accept(",")) { this.expect("before"); this.expect(":"); this.expect(":"); before = this.name(); }
        this.expect("do"); this.lineEnd();
        const body: MovementStatement[] = [];
        while (!this.at("end")) {
          this.checkBlockBoundary(position);
          const step = this.token;
          if (this.accept("label")) { this.expect(":"); body.push({ ...step, kind: "label", target: this.name() }); }
          else { const name = this.name(); body.push({ ...step, kind: "action", name, args: this.arguments() }); }
          this.lineEnd();
        }
        const endLine = this.closeBlock(position);
        layout.push({ ...position, kind: "movement", name, body, endLine, before });
      } else if (this.accept("block")) {
        this.expect(":"); const name = this.name(); this.expect("do"); this.lineEnd();
        const body = this.body(position); const endLine = this.closeBlock(position);
        const definition: Definition = { ...position, kind: "block", name, body, endLine };
        definitions.push(definition); layout.push(definition);
      } else if (this.accept("work")) {
        this.expect(":"); const name = this.name(); this.expect(",");
        bindings.push({ ...position, kind: "work", name, value: this.number() });
        this.lineEnd();
      } else if (this.at("script")) {
        this.take(); this.expect(":"); const name = this.name(); this.expect(","); this.expect("entry"); this.expect(":");
        const entry = this.number(); this.expect("do"); this.lineEnd();
        const body = this.body(position); const endLine = this.closeBlock(position);
        const definition: Definition = { ...position, kind: "script", name, entry, body, endLine };
        definitions.push(definition); layout.push(definition);
      } else if (this.accept("def")) {
        // Explicit call :name can still reach a helper whose name became a macro.
        const name = this.name(true);
        const parameters: NonNullable<Definition["parameters"]> = [];
        if (this.accept("(")) {
          this.newlines();
          while (!this.at(")")) {
            const parameter = this.token;
            parameters.push({ line: parameter.line, column: parameter.column, name: this.name() });
            this.newlines();
            if (!this.accept(",")) break;
            this.newlines();
          }
          this.expect(")");
        }
        this.lineEnd();
        const body = this.body(position); const endLine = this.closeBlock(position);
        const definition: Definition = { ...position, kind: "helper", name, body, endLine, ...(parameters.length ? { parameters } : {}) };
        definitions.push(definition); layout.push(definition);
      } else if (this.token.kind === "word" && /^[A-Z][A-Z_0-9]*$/.test(this.token.text)) {
        const name = this.take().text; this.expect("=");
        bindings.push({ ...position, kind: "constant", name, value: this.number() });
        this.lineEnd();
      } else this.fail("Expected work :name, ID, CONSTANT = integer, script :name, entry: N do, or def helper");
    }
    return { bindings, definitions, preserveLayout, overlayId, conditionEncoding, movementAlignment, aliases, layout };
  }
}

export function parseBw2Script(source: string): Program {
  if (source.length > 1_000_000) throw new Bw2ScriptCompileError("Source exceeds the one-million-character limit", { line: 1, column: 1 });
  return new Parser(tokenize(source)).parse();
}
