/**
 * Pure, safe recursive-descent mathematical AST parser & evaluator.
 * ZERO eval, ZERO new Function — safe for LLM-authored Ability formulas.
 */

export type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '-' | '+'; operand: AstNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: AstNode; right: AstNode }
  | { kind: 'call'; name: AllowedFn; args: AstNode[] };

export type AllowedFn = 'min' | 'max' | 'clamp' | 'abs' | 'sqrt';

const ALLOWED_FUNCTIONS = new Map<string, { name: AllowedFn; minArgs: number; maxArgs: number }>([
  ['min', { name: 'min', minArgs: 2, maxArgs: 4 }],
  ['max', { name: 'max', minArgs: 2, maxArgs: 4 }],
  ['clamp', { name: 'clamp', minArgs: 3, maxArgs: 3 }],
  ['abs', { name: 'abs', minArgs: 1, maxArgs: 1 }],
  ['sqrt', { name: 'sqrt', minArgs: 1, maxArgs: 1 }],
]);

const FORBIDDEN_IDENTIFIERS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  'eval',
  'function',
  'window',
  'globalThis',
  'document',
  'process',
  'fetch',
]);

const MAX_EXPR_LENGTH = 240;
const MAX_AST_DEPTH = 24;
const OUTPUT_MIN = -10000;
const OUTPUT_MAX = 10000;

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }
  | { type: 'eof' };

function clampOutput(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(OUTPUT_MIN, Math.min(OUTPUT_MAX, n));
}

function tokenize(source: string): Token[] {
  if (source.length > MAX_EXPR_LENGTH) {
    throw new Error(`Expression exceeds max length of ${MAX_EXPR_LENGTH}`);
  }
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < source.length && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      let numStr = '';
      let dots = 0;
      while (i < source.length && ((source[i] >= '0' && source[i] <= '9') || source[i] === '.')) {
        if (source[i] === '.') {
          dots++;
          if (dots > 1) throw new Error('Invalid numeric literal');
        }
        numStr += source[i++];
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) throw new Error(`Invalid number: ${numStr}`);
      tokens.push({ type: 'number', value });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let ident = '';
      while (
        i < source.length &&
        ((source[i] >= 'a' && source[i] <= 'z') ||
          (source[i] >= 'A' && source[i] <= 'Z') ||
          (source[i] >= '0' && source[i] <= '9') ||
          source[i] === '_')
      ) {
        ident += source[i++];
      }
      if (FORBIDDEN_IDENTIFIERS.has(ident)) {
        throw new Error(`Forbidden identifier: ${ident}`);
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    throw new Error(`Unexpected token '${ch}' at index ${i}`);
  }

  tokens.push({ type: 'eof' });
  return tokens;
}

class Parser {
  private pos = 0;
  private depth = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    return this.tokens[this.pos++];
  }

  private enter(): void {
    this.depth++;
    if (this.depth > MAX_AST_DEPTH) {
      throw new Error('Expression nesting depth exceeded');
    }
  }

  private exit(): void {
    this.depth--;
  }

  parse(): AstNode {
    const node = this.parseAdditive();
    if (this.peek().type !== 'eof') {
      throw new Error('Unexpected trailing tokens in expression');
    }
    return node;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'op') {
      const tok = this.peek() as { type: 'op'; value: '+' | '-' | '*' | '/' };
      if (tok.value !== '+' && tok.value !== '-') break;
      this.consume();
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op: tok.value, left, right };
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary();
    while (this.peek().type === 'op') {
      const tok = this.peek() as { type: 'op'; value: '+' | '-' | '*' | '/' };
      if (tok.value !== '*' && tok.value !== '/') break;
      this.consume();
      const right = this.parseUnary();
      left = { kind: 'binary', op: tok.value, left, right };
    }
    return left;
  }

  private parseUnary(): AstNode {
    const tok = this.peek();
    if (tok.type === 'op' && (tok.value === '-' || tok.value === '+')) {
      this.consume();
      this.enter();
      const operand = this.parseUnary();
      this.exit();
      return { kind: 'unary', op: tok.value, operand };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const tok = this.peek();
    if (tok.type === 'number') {
      this.consume();
      return { kind: 'number', value: tok.value };
    }
    if (tok.type === 'lparen') {
      this.consume();
      this.enter();
      const inner = this.parseAdditive();
      this.exit();
      if (this.peek().type !== 'rparen') {
        throw new Error('Missing closing parenthesis');
      }
      this.consume();
      return inner;
    }
    if (tok.type === 'ident') {
      this.consume();
      if (this.peek().type === 'lparen') {
        const fnSpec = ALLOWED_FUNCTIONS.get(tok.value);
        if (!fnSpec) {
          throw new Error(`Function '${tok.value}' is not allowed`);
        }
        this.consume(); // '('
        this.enter();
        const args: AstNode[] = [];
        if (this.peek().type !== 'rparen') {
          args.push(this.parseAdditive());
          while (this.peek().type === 'comma') {
            this.consume();
            args.push(this.parseAdditive());
          }
        }
        this.exit();
        if (this.peek().type !== 'rparen') {
          throw new Error(`Missing closing parenthesis in call to '${tok.value}'`);
        }
        this.consume();
        if (args.length < fnSpec.minArgs || args.length > fnSpec.maxArgs) {
          throw new Error(`Function '${tok.value}' expects ${fnSpec.minArgs}..${fnSpec.maxArgs} args, got ${args.length}`);
        }
        return { kind: 'call', name: fnSpec.name, args };
      }
      return { kind: 'var', name: tok.value };
    }
    throw new Error('Expected expression operand');
  }
}

export function parseExpressionAst(expression: string): AstNode {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('Empty expression');
  }
  const tokens = tokenize(trimmed);
  return new Parser(tokens).parse();
}

export function validateExpression(expression: string): { ok: boolean; error?: string } {
  try {
    parseExpressionAst(expression);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid expression' };
  }
}

export function evaluateAst(node: AstNode, variables: Readonly<Record<string, number>>): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'var': {
      if (!Object.prototype.hasOwnProperty.call(variables, node.name)) {
        return 0;
      }
      const val = variables[node.name];
      return Number.isFinite(val) ? val : 0;
    }
    case 'unary': {
      const v = evaluateAst(node.operand, variables);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evaluateAst(node.left, variables);
      const r = evaluateAst(node.right, variables);
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return Math.abs(r) < 1e-9 ? 0 : l / r;
      }
      return 0;
    }
    case 'call': {
      const vals = node.args.map((arg) => evaluateAst(arg, variables));
      switch (node.name) {
        case 'min':
          return Math.min(...vals);
        case 'max':
          return Math.max(...vals);
        case 'clamp':
          return Math.max(vals[1], Math.min(vals[2], vals[0]));
        case 'abs':
          return Math.abs(vals[0]);
        case 'sqrt':
          return vals[0] <= 0 ? 0 : Math.sqrt(vals[0]);
      }
    }
  }
}

/**
 * Safely evaluates a mathematical formula string against a variable map.
 * Rejects code injection attempts and always clamps output to [-10000, 10000].
 */
export function evaluateExpression(
  expression: string,
  variables: Readonly<Record<string, number>> = {},
  fallback = 0,
): number {
  try {
    const ast = parseExpressionAst(expression);
    return clampOutput(evaluateAst(ast, variables));
  } catch {
    return clampOutput(fallback);
  }
}
