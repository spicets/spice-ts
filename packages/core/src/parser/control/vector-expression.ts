import {
  complexVector, isComplex, isTrue, realVector, scalar, type ControlVector,
} from './vector.js';

/**
 * ngspice control-language vector expressions: the right-hand side of `let`,
 * `if`/`while`/`dowhile` conditions and `define` bodies.
 *
 * This is the front-end vector algebra of ngspice (`frontend/parse.c`), not the
 * numparam `{...}` evaluator used for `.param` cards: operands are whole real or
 * complex vectors, `(a, b)` builds a complex number, `v[i]` / `v[lo, hi]` index,
 * `v(node)` and `i(source)` name analysis vectors, and comparisons yield 0/1
 * vectors. Binary operators extend the shorter operand with its last element.
 */

/** Raised for an expression feature spice-ts does not evaluate (named in the message). */
export class UnsupportedExpressionFeature extends Error {
  constructor(public readonly feature: string, message: string) {
    super(message);
    this.name = 'UnsupportedExpressionFeature';
  }
}

/** Raised for an invalid expression or a failed evaluation. */
export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

export type ExpressionNode =
  | { kind: 'number'; value: number }
  | { kind: 'name'; name: string }
  | { kind: 'probe'; fn: 'v' | 'i'; plot?: string; args: string[] }
  | { kind: 'call'; name: string; args: ExpressionNode[] }
  | { kind: 'unary'; op: '-' | '+' | 'not'; arg: ExpressionNode }
  | { kind: 'binary'; op: BinaryOperator; left: ExpressionNode; right: ExpressionNode }
  | { kind: 'ternary'; condition: ExpressionNode; whenTrue: ExpressionNode; whenFalse: ExpressionNode }
  | { kind: 'index'; target: ExpressionNode; index: ExpressionNode }
  | { kind: 'comma'; left: ExpressionNode; right: ExpressionNode };

type BinaryOperator =
  | '+' | '-' | '*' | '/' | '%' | '^'
  | 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'and' | 'or';

/** Evaluation context supplied by the interpreter. */
export interface ExpressionEnvironment {
  /** Resolve a vector by name (`out`, `vin#branch`, `dc1.time`, `@r1[resistance]`, `pi`). */
  lookup(name: string): ControlVector;
  /** A `define`d function, if one exists with this name and arity. */
  userFunction(name: string, arity: number): { params: string[]; body: ExpressionNode } | undefined;
  /** `set units=degrees` makes `ph()` return degrees. */
  degrees(): boolean;
  /** Current plot scale, including `setscale` on constructed vectors. */
  scale?(): ControlVector | undefined;
  /** FFT functions also publish a named scale vector in the current plot. */
  spectralTransform?(name: 'fft' | 'ifft', arg: ControlVector): ControlVector;
  /** mtimeavgwindow, or ten times the circuit's transient output timestep. */
  movingAverageWindow?(): number;
  /** Shared per-deck RNG, also used by numparam and reseeded by setseed. */
  random?(gaussian: boolean, complex: boolean): number;
}

type Token =
  | { type: 'number'; value: number }
  | { type: 'name'; value: string }
  | { type: 'string'; value: string }
  | { type: 'probe'; fn: 'v' | 'i'; plot?: string; raw: string }
  | { type: 'op'; value: string };

const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?([A-Za-z]*)/;
const NAME = /^[A-Za-z_@#][A-Za-z0-9_#.:@$]*/;
const WORD_OPERATORS: Record<string, string> = {
  eq: 'eq', ne: 'ne', gt: 'gt', lt: 'lt', ge: 'ge', le: 'le', and: 'and', or: 'or', not: 'not',
};
const SYMBOL_OPERATORS: [string, string][] = [
  ['>=', 'ge'], ['<=', 'le'], ['<>', 'ne'], ['><', 'ne'], ['!=', 'ne'], ['==', 'eq'],
  ['=', 'eq'], ['>', 'gt'], ['<', 'lt'], ['&', 'and'], ['|', 'or'], ['~', 'not'],
  ['+', '+'], ['-', '-'], ['*', '*'], ['/', '/'], ['%', '%'], ['^', '^'],
  ['(', '('], [')', ')'], ['[', '['], [']', ']'], [',', ','], ['?', '?'], [':', ':'],
];

/** SPICE scale suffixes accepted on control-language numbers (`1k`, `42mA`, `10Meg`). */
export function scaleSuffix(suffix: string): number {
  const lower = suffix.toLowerCase();
  if (lower.startsWith('meg')) return 1e6;
  if (lower.startsWith('mil')) return 25.4e-6;
  switch (lower[0]) {
    case undefined: return 1;
    case 't': return 1e12;
    case 'g': return 1e9;
    case 'k': return 1e3;
    case 'm': return 1e-3;
    case 'u': return 1e-6;
    case 'n': return 1e-9;
    case 'p': return 1e-12;
    case 'f': return 1e-15;
    case 'a': return 1e-18;
    default: return 1;
  }
}

/** Parse a control-language number (`1k`, `-2.5e-3`, `42mA`), or undefined. */
export function parseControlNumber(text: string): number | undefined {
  const trimmed = text.trim();
  const sign = trimmed.startsWith('-') ? -1 : 1;
  const body = trimmed.replace(/^[+-]/, '');
  const match = NUMBER.exec(body);
  if (!match || match[0].length !== body.length) return undefined;
  const mantissa = Number(body.slice(0, body.length - match[1].length));
  return sign * mantissa * scaleSuffix(match[1]);
}

function tokenize(text: string, starts?: number[]): Token[] {
  const tokens: Token[] = [];
  let rest = text;
  while (rest.length > 0) {
    const whitespace = /^\s+/.exec(rest);
    if (whitespace) {
      rest = rest.slice(whitespace[0].length);
      continue;
    }
    starts?.push(text.length - rest.length);
    if (rest[0] === '"' || rest[0] === "'") {
      const end = rest.indexOf(rest[0], 1);
      if (end < 0) throw new ExpressionError(`unterminated string in '${text}'`);
      tokens.push({ type: 'string', value: rest.slice(1, end) });
      rest = rest.slice(end + 1);
      continue;
    }
    const number = NUMBER.exec(rest);
    if (number) {
      const mantissa = Number(number[0].slice(0, number[0].length - number[1].length));
      tokens.push({ type: 'number', value: mantissa * scaleSuffix(number[1]) });
      rest = rest.slice(number[0].length);
      continue;
    }
    const name = NAME.exec(rest);
    if (name) {
      let value = name[0];
      rest = rest.slice(value.length);
      // Device-parameter brackets belong to the name, including plot.@device.
      // A subsequent bracket remains an ordinary vector index.
      if ((value.startsWith('@') || value.includes('.@')) && rest.startsWith('[')) {
        const close = rest.indexOf(']');
        if (close < 0) throw new ExpressionError(`unterminated '[' in '${text}'`);
        value += rest.slice(0, close + 1);
        rest = rest.slice(close + 1);
      }
      const lower = value.toLowerCase();
      if (WORD_OPERATORS[lower] && !value.includes('.')) {
        tokens.push({ type: 'op', value: WORD_OPERATORS[lower] });
        continue;
      }
      const dot = lower.lastIndexOf('.');
      const fn = lower.slice(dot + 1);
      // ngspice root vectors are named pole(1), zero(1), etc.; not function calls.
      const root = (fn === 'pole' || fn === 'zero') ? /^\s*\(\s*(\d+)\s*\)/.exec(rest) : null;
      if (root) {
        tokens.push({ type: 'name', value: `${lower}(${root[1]})` });
        rest = rest.slice(root[0].length);
        continue;
      }
      if ((fn === 'v' || fn === 'i') && /^\s*\(/.test(rest)) {
        const open = rest.indexOf('(');
        const close = rest.indexOf(')', open);
        if (close < 0) throw new ExpressionError(`unterminated '(' in '${text}'`);
        tokens.push({
          type: 'probe',
          fn,
          ...(dot >= 0 ? { plot: lower.slice(0, dot) } : {}),
          raw: rest.slice(open + 1, close),
        });
        rest = rest.slice(close + 1);
        continue;
      }
      tokens.push({ type: 'name', value });
      continue;
    }
    const symbol = SYMBOL_OPERATORS.find(([operator]) => rest.startsWith(operator));
    if (!symbol) throw new ExpressionError(`unexpected character '${rest[0]}' in '${text}'`);
    tokens.push({ type: 'op', value: symbol[1] });
    rest = rest.slice(symbol[0].length);
  }
  return tokens;
}

const INFIX_POWER: Record<string, number> = {
  '?': 2, or: 3, and: 4,
  eq: 5, ne: 5, gt: 5, lt: 5, ge: 5, le: 5,
  ',': 7, '+': 8, '-': 8, '*': 9, '/': 9, '%': 9, '^': 11, '[': 12,
};
const PREFIX_POWER = 10;
// ngspice parse-bison.y: comparisons < NOT < comma < arithmetic.
const NOT_POWER = 6;

/** Parse a control-language vector expression into a syntax tree. */
export function parseVectorExpression(text: string): ExpressionNode {
  return parseExpressions(text, false)[0].tree;
}

/** Split a command's expression list at grammar boundaries, not whitespace. */
export function splitVectorExpressions(text: string): string[] {
  return parseExpressions(text, true).map(operand => operand.text);
}

function parseExpressions(text: string, multiple: boolean): { text: string; tree: ExpressionNode }[] {
  const starts: number[] = [];
  const tokens = tokenize(text, starts);
  if (tokens.length === 0) throw new ExpressionError('missing expression');
  let position = 0;

  const peek = (): Token | undefined => tokens[position];
  const isOp = (token: Token | undefined, value: string): boolean =>
    token?.type === 'op' && token.value === value;
  const expect = (value: string): void => {
    if (!isOp(peek(), value)) throw new ExpressionError(`expected '${value}' in '${text}'`);
    position++;
  };

  function prefix(): ExpressionNode {
    const token = tokens[position++];
    if (!token) throw new ExpressionError(`unexpected end of expression '${text}'`);
    switch (token.type) {
      case 'number': return { kind: 'number', value: token.value };
      case 'string': return { kind: 'name', name: token.value };
      case 'probe': return {
        kind: 'probe', fn: token.fn, ...(token.plot ? { plot: token.plot } : {}),
        args: token.raw.split(',').map(arg => arg.trim()).filter(Boolean),
      };
      case 'name': {
        if (isOp(peek(), '(')) {
          position++;
          const args: ExpressionNode[] = [];
          if (!isOp(peek(), ')')) {
            args.push(expression(0));
          }
          expect(')');
          return { kind: 'call', name: token.value.toLowerCase(), args };
        }
        return { kind: 'name', name: token.value };
      }
      case 'op':
        if (token.value === '(') {
          const inner = expression(0);
          expect(')');
          return inner;
        }
        if (token.value === '-' || token.value === '+' || token.value === 'not') {
          return { kind: 'unary', op: token.value, arg: expression(token.value === 'not' ? NOT_POWER : PREFIX_POWER) };
        }
        throw new ExpressionError(`unexpected '${token.value}' in '${text}'`);
    }
  }

  function expression(rightPower: number): ExpressionNode {
    let left = prefix();
    for (;;) {
      const token = peek();
      if (token?.type !== 'op') {
        if (token === undefined || multiple) return left;
        throw new ExpressionError(`unexpected operand in '${text}'`);
      }
      const power = INFIX_POWER[token.value];
      if (power === undefined || power <= rightPower) return left;
      position++;
      switch (token.value) {
        case '[': {
          const index = expression(0);
          expect(']');
          left = { kind: 'index', target: left, index };
          break;
        }
        case '?': {
          const whenTrue = expression(INFIX_POWER['?']);
          expect(':');
          const whenFalse = expression(INFIX_POWER['?'] - 1);
          left = { kind: 'ternary', condition: left, whenTrue, whenFalse };
          break;
        }
        case ',':
          left = { kind: 'comma', left, right: expression(power) };
          break;
        case '^':
          left = { kind: 'binary', op: '^', left, right: expression(power - 1) };
          break;
        default:
          left = { kind: 'binary', op: token.value as BinaryOperator, left, right: expression(power) };
      }
    }
  }

  const operands: { text: string; tree: ExpressionNode }[] = [];
  do {
    const start = starts[position];
    const tree = expression(0);
    operands.push({ text: text.slice(start, starts[position] ?? text.length).trim(), tree });
    if (!multiple && position !== tokens.length) throw new ExpressionError(`unexpected trailing input in '${text}'`);
  } while (position < tokens.length);
  return operands;
}

// ---------------------------------------------------------------------------
// Evaluation

interface Complex { re: number; im: number }

/** Evaluate a parsed expression to a vector. */
export function evaluateVectorExpression(node: ExpressionNode, env: ExpressionEnvironment): ControlVector {
  switch (node.kind) {
    case 'number': return scalar(node.value);
    case 'name': return env.lookup(node.name);
    case 'probe': return evaluateProbe(node, env);
    case 'call': return evaluateCall(node, env);
    case 'unary': {
      const arg = evaluateVectorExpression(node.arg, env);
      if (node.op === '+') return arg;
      if (node.op === '-') return mapComplex(arg, value => ({ re: -value.re, im: -value.im }));
      return realVector('result', Array.from(arg.re, (value, index) =>
        value === 0 && (!arg.im || arg.im[index] === 0) ? 1 : 0));
    }
    case 'binary':
      return binary(node.op, evaluateVectorExpression(node.left, env), evaluateVectorExpression(node.right, env));
    case 'ternary':
      return isTrue(evaluateVectorExpression(node.condition, env))
        ? evaluateVectorExpression(node.whenTrue, env)
        : evaluateVectorExpression(node.whenFalse, env);
    case 'comma': {
      const re = evaluateVectorExpression(node.left, env);
      const im = evaluateVectorExpression(node.right, env);
      return combine(re, im, (a, b) => ({ re: a.re - b.im, im: a.im + b.re }), true);
    }
    case 'index': return evaluateIndex(evaluateVectorExpression(node.target, env), evaluateVectorExpression(node.index, env));
  }
}

function evaluateProbe(node: Extract<ExpressionNode, { kind: 'probe' }>, env: ExpressionEnvironment): ControlVector {
  const prefix = node.plot ? `${node.plot}.` : '';
  if (node.args.length === 0 || node.args.length > 2) {
    throw new ExpressionError(`${node.fn}() takes one or two arguments`);
  }
  if (node.fn === 'i') {
    if (node.args.length !== 1) throw new ExpressionError('i() takes one branch name');
    return env.lookup(`${prefix}${node.args[0]}#branch`);
  }
  const positive = env.lookup(`${prefix}${node.args[0]}`);
  if (node.args.length === 1) return positive;
  return binary('-', positive, env.lookup(`${prefix}${node.args[1]}`));
}

function evaluateIndex(target: ControlVector, index: ControlVector): ControlVector {
  const length = target.dims?.[0] ?? target.re.length;
  const stride = target.re.length / length;
  const at = (raw: number): number => {
    const position = Math.trunc(raw);
    if (!Number.isFinite(raw) || position < 0 || position >= length) {
      throw new ExpressionError(`index ${raw} out of range for vector '${target.name}' of length ${length}`);
    }
    return position;
  };
  const low = at(index.re[0]);
  const high = index.im ? at(index.im[0]) : low;
  const picks: number[] = [];
  for (let position = low; low <= high ? position <= high : position >= high; position += low <= high ? 1 : -1) {
    for (let offset = 0; offset < stride; offset++) picks.push(position * stride + offset);
  }
  const re = picks.map(position => target.re[position]);
  const result = target.im
    ? complexVector(target.name, re, picks.map(position => target.im![position]))
    : realVector(target.name, re);
  if (target.dims && target.dims.length > 1) {
    result.dims = index.im ? [Math.abs(high - low) + 1, ...target.dims.slice(1)] : target.dims.slice(1);
  }
  return result;
}

function element(vector: ControlVector, index: number): Complex {
  const position = Math.min(index, vector.re.length - 1);
  return { re: vector.re[position], im: vector.im ? vector.im[position] : 0 };
}

function combine(
  left: ControlVector,
  right: ControlVector,
  operation: (a: Complex, b: Complex) => Complex,
  forceComplex = false,
): ControlVector {
  if (left.re.length === 0 || right.re.length === 0) throw new ExpressionError('operand has zero length');
  const length = Math.max(left.re.length, right.re.length);
  const re = new Float64Array(length);
  const im = new Float64Array(length);
  let complex = forceComplex || isComplex(left) || isComplex(right);
  for (let index = 0; index < length; index++) {
    const value = operation(element(left, index), element(right, index));
    re[index] = value.re;
    im[index] = value.im;
    if (value.im !== 0) complex = true;
  }
  const scale = left.scale ?? right.scale;
  const result = complex ? complexVector('result', re, im, scale) : realVector('result', re, scale);
  const shape = left.re.length >= right.re.length ? left.dims : right.dims;
  if (shape) result.dims = [...shape];
  return result;
}

function compare(left: ControlVector, right: ControlVector, test: (a: Complex, b: Complex) => boolean): ControlVector {
  const result = combine(left, right, (a, b) => ({ re: test(a, b) ? 1 : 0, im: 0 }));
  return realVector('result', result.re, result.scale);
}

function binary(op: BinaryOperator, left: ControlVector, right: ControlVector): ControlVector {
  switch (op) {
    case '+': return combine(left, right, (a, b) => ({ re: a.re + b.re, im: a.im + b.im }));
    case '-': return combine(left, right, (a, b) => ({ re: a.re - b.re, im: a.im - b.im }));
    case '*': return combine(left, right, (a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re }));
    case '/': return combine(left, right, (a, b) => {
      if (b.re === 0 && b.im === 0) throw new ExpressionError('divide by zero');
      return divide(a, b);
    });
    case '%': return combine(left, right, (a, b) => {
      if (a.im !== 0 || b.im !== 0) throw new ExpressionError("operator '%' needs real operands");
      const divisor = Math.floor(Math.abs(b.re));
      if (divisor === 0) throw new ExpressionError('argument out of range for mod');
      return { re: Math.floor(Math.abs(a.re)) % divisor, im: 0 };
    });
    case '^': return combine(left, right, power);
    case 'eq': return compare(left, right, (a, b) => a.re === b.re && a.im === b.im);
    case 'ne': return compare(left, right, (a, b) => a.re !== b.re || a.im !== b.im);
    case 'gt': return compare(left, right, (a, b) => a.re > b.re);
    case 'lt': return compare(left, right, (a, b) => a.re < b.re);
    case 'ge': return compare(left, right, (a, b) => a.re >= b.re);
    case 'le': return compare(left, right, (a, b) => a.re <= b.re);
    case 'and': return compare(left, right, (a, b) => (a.re !== 0 || a.im !== 0) && (b.re !== 0 || b.im !== 0));
    case 'or': return compare(left, right, (a, b) => a.re !== 0 || a.im !== 0 || b.re !== 0 || b.im !== 0);
  }
}

function power(base: Complex, exponent: Complex): Complex {
  if (base.im === 0 && exponent.im === 0) {
    const value = base.re ** exponent.re;
    if (!Number.isNaN(value)) return { re: value, im: 0 };
  }
  if (base.re === 0 && base.im === 0) return { re: 0, im: 0 };
  return complexExp(multiply(exponent, complexLog(base)));
}

function multiply(a: Complex, b: Complex): Complex {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

function divide(a: Complex, b: Complex): Complex {
  const denominator = b.re * b.re + b.im * b.im;
  const maximum = Math.max(Math.abs(a.re), Math.abs(a.im), Math.abs(b.re), Math.abs(b.im));
  const minimum = Math.min(...[a.re, a.im, b.re, b.im].filter(value => value !== 0).map(Math.abs));
  if (!Number.isFinite(maximum) || maximum <= 1e140 && minimum >= 1e-140 || b.re === 0 && b.im === 0) {
    return { re: (a.re * b.re + a.im * b.im) / denominator, im: (a.im * b.re - a.re * b.im) / denominator };
  }

  // Keep the exponent of each product separately so a small component is not
  // lost when the other component is hundreds of orders of magnitude larger.
  const product = (x: number, y: number): [number, number] => {
    if (x === 0 || y === 0) return [x * y, -4096];
    const ex = Math.max(-1022, Math.min(1023, Math.floor(Math.log2(Math.abs(x)))));
    const ey = Math.max(-1022, Math.min(1023, Math.floor(Math.log2(Math.abs(y)))));
    return [(x / 2 ** ex) * (y / 2 ** ey), ex + ey];
  };
  const sum = (x: [number, number], y: [number, number]): [number, number] => {
    const exponent = Math.max(x[1], y[1]);
    return [x[0] * 2 ** (x[1] - exponent) + y[0] * 2 ** (y[1] - exponent), exponent];
  };
  const [den, de] = sum(product(b.re, b.re), product(b.im, b.im));
  const component = (x: [number, number], y: [number, number]): number => {
    const [num, ne] = sum(x, y);
    const exponent = ne - de;
    const value = num / den;
    if (value === 0) return value;
    if (exponent > 1023) return value * 2 ** 1023 * 2 ** (exponent - 1023);
    if (exponent < -1022) return value * 2 ** (exponent + 1022) * 2 ** -1022;
    return value * 2 ** exponent;
  };
  return {
    re: component(product(a.re, b.re), product(a.im, b.im)),
    im: component(product(a.im, b.re), product(-a.re, b.im)),
  };
}

function logarithmicMagnitude(value: Complex, real: (value: number) => number): number {
  const magnitude = Math.hypot(value.re, value.im);
  const max = Math.max(Math.abs(value.re), Math.abs(value.im));
  const min = Math.min(Math.abs(value.re), Math.abs(value.im));
  if (Number.isFinite(max) && min > 0 && (magnitude === Infinity || magnitude < 2 ** -1022)) {
    return real(max) + real(Math.hypot(1, min / max));
  }
  return real(magnitude);
}

function complexLog(value: Complex): Complex {
  return { re: logarithmicMagnitude(value, Math.log), im: Math.atan2(value.im, value.re) };
}

function complexExp(value: Complex): Complex {
  const magnitude = Math.exp(value.re);
  return { re: magnitude * Math.cos(value.im), im: magnitude * Math.sin(value.im) };
}

function complexSqrt(value: Complex): Complex {
  if (Number.isFinite(value.re) && Number.isFinite(value.im)) {
    const scale = Math.max(Math.abs(value.re), Math.abs(value.im));
    if (scale === 0) return { re: 0, im: 0 };
    const dominant = Math.sqrt(scale) * Math.sqrt(
      (Math.hypot(value.re / scale, value.im / scale) + Math.abs(value.re) / scale) / 2,
    );
    if (value.re >= 0) return { re: dominant, im: value.im === 0 ? 0 : value.im / dominant / 2 };
    return { re: Math.abs(value.im) / dominant / 2, im: Math.sign(value.im || 1) * dominant };
  }
  const magnitude = Math.hypot(value.re, value.im);
  const re = Math.sqrt((magnitude + value.re) / 2);
  const im = Math.sign(value.im || 1) * Math.sqrt((magnitude - value.re) / 2);
  return { re, im: value.im === 0 && value.re >= 0 ? 0 : im };
}

const I: Complex = { re: 0, im: 1 };
const ONE: Complex = { re: 1, im: 0 };
const add = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
const subtract = (a: Complex, b: Complex): Complex => ({ re: a.re - b.re, im: a.im - b.im });

const COMPLEX_FUNCTIONS: Record<string, (value: Complex) => Complex> = {
  exp: complexExp,
  sqrt: complexSqrt,
  sin: value => ({ re: Math.sin(value.re) * Math.cosh(value.im), im: Math.cos(value.re) * Math.sinh(value.im) }),
  cos: value => ({ re: Math.cos(value.re) * Math.cosh(value.im), im: -Math.sin(value.re) * Math.sinh(value.im) }),
  tan: value => {
    // Scale by exp(-2|im|) away from poles to avoid overflowing cosh/sinh.
    if (Number.isFinite(value.re) && Number.isFinite(value.im) && Math.abs(value.im) >= 20) {
      const e = Math.exp(-2 * Math.abs(value.im));
      const sin = Math.sin(value.re), cos = Math.cos(value.re);
      const denominator = 1 + 2 * e * (cos * cos - sin * sin) + e * e;
      return { re: 4 * e * sin * cos / denominator, im: Math.sign(value.im) * (1 - e * e) / denominator };
    }
    return divide(COMPLEX_FUNCTIONS.sin(value), COMPLEX_FUNCTIONS.cos(value));
  },
  sinh: value => ({ re: Math.sinh(value.re) * Math.cos(value.im), im: Math.cosh(value.re) * Math.sin(value.im) }),
  cosh: value => ({ re: Math.cosh(value.re) * Math.cos(value.im), im: Math.sinh(value.re) * Math.sin(value.im) }),
  tanh: value => {
    if (Number.isFinite(value.re) && Number.isFinite(value.im) && Math.abs(value.re) >= 20) {
      const e = Math.exp(-2 * Math.abs(value.re));
      const sin = Math.sin(value.im), cos = Math.cos(value.im);
      const denominator = 1 + 2 * e * (cos * cos - sin * sin) + e * e;
      return { re: Math.sign(value.re) * (1 - e * e) / denominator, im: 4 * e * sin * cos / denominator };
    }
    return divide(COMPLEX_FUNCTIONS.sinh(value), COMPLEX_FUNCTIONS.cosh(value));
  },
  // atan(z) = i/2 * ln((i + z) / (i - z))
  atan: value => multiply({ re: 0, im: 0.5 }, complexLog(divide(add(I, value), subtract(I, value)))),
  // asin(z) = -i ln(iz + sqrt(1 - z^2)), acos(z) = pi/2 - asin(z)
  asin: value => multiply({ re: 0, im: -1 }, complexLog(add(multiply(I, value), complexSqrt(subtract(ONE, multiply(value, value)))))),
  acos: value => subtract({ re: Math.PI / 2, im: 0 }, COMPLEX_FUNCTIONS.asin(value)),
  // asinh(z) = ln(z + sqrt(z^2 + 1)), acosh(z) = ln(z + sqrt(z + 1) sqrt(z - 1)), atanh(z) = ln((1 + z)/(1 - z)) / 2
  asinh: value => complexLog(add(value, complexSqrt(add(multiply(value, value), ONE)))),
  acosh: value => complexLog(add(value, multiply(complexSqrt(add(value, ONE)), complexSqrt(subtract(value, ONE))))),
  atanh: value => multiply({ re: 0.5, im: 0 }, complexLog(divide(add(ONE, value), subtract(ONE, value)))),
};

const REAL_FUNCTIONS: Record<string, (value: number) => number> = {
  exp: Math.exp, sqrt: Math.sqrt,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  atan: Math.atan, asin: Math.asin, acos: Math.acos, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
};

/**
 * ngspice-47 cx_log / cx_log10 (src/maths/cmaths/cmath1.c). A negative real
 * argument is an error named after the C function ("log" for ln too); a zero
 * real value or complex magnitude returns -log(HUGE), HUGE being FLT_MAX on the
 * reference build (ln(0) prints -88.7228, log10(0) -38.5318). The complex
 * branch takes atan2(im, re) as the imaginary part for log10 as well.
 */
const FLT_MAX = 3.4028234663852886e38;
interface Logarithm { readonly errorName: string; readonly real: (value: number) => number }
const LOGARITHMS: Record<string, Logarithm> = {
  ln: { errorName: 'log', real: Math.log },
  log: { errorName: 'log', real: Math.log },
  log10: { errorName: 'log10', real: Math.log10 },
};

function evaluateLogarithm(arg: ControlVector, { errorName, real }: Logarithm): ControlVector {
  const clamped = (value: number): number => (value === 0 ? -real(FLT_MAX) : real(value));
  if (!isComplex(arg)) {
    return mapReal(arg, value => {
      if (!(value >= 0)) throw new ExpressionError(`argument out of range for ${errorName}`);
      return clamped(value);
    });
  }
  return mapComplex(arg, value => {
    const magnitude = Math.hypot(value.re, value.im);
    if (magnitude === 0) return { re: clamped(0), im: 0 };
    return { re: logarithmicMagnitude(value, real), im: Math.atan2(value.im, value.re) };
  });
}

/** Functions of ngspice's front end that spice-ts deliberately does not evaluate. */
const UNSUPPORTED_FUNCTIONS = new Set([
  'interpolate', 'sum',
  'rnd',
]);

/** ngspice-47 cmath1.c:93-136. The unit conversions depend on cx_degrees,
 * including unwrap's unusual first sample (left in radians in degree mode).
 */
function continuousPhase(arg: ControlVector, unwrap: boolean, degrees: boolean): ControlVector {
  const result = new Float64Array(arg.re.length);
  if (unwrap === isComplex(arg) || result.length === 0) return realVector('result', result, arg.scale);
  const factor = degrees ? 180 / Math.PI : 1;
  let last = unwrap ? arg.re[0] / factor : Math.atan2(arg.im![0], arg.re[0]);
  result[0] = unwrap ? last : last * factor;
  for (let i = 1; i < result.length; i++) {
    const phase = unwrap ? arg.re[i] / factor : Math.atan2(arg.im![i], arg.re[i]);
    last = phase - 2 * Math.PI * Math.floor((phase - last) / (2 * Math.PI) + 0.5);
    result[i] = last * factor;
  }
  return realVector('result', result, arg.scale);
}

/** ngspice-47 cmath2.c:323-362,465-516: cumulative average, but a scalar
 * sample standard deviation (squared complex distance from the complex mean).
 */
function vectorStatistic(name: 'avg' | 'stddev', arg: ControlVector): ControlVector {
  const length = arg.re.length;
  if (name === 'stddev' && length === 0) throw new ExpressionError('stddev() needs at least one element');
  const re = new Float64Array(length);
  const im = arg.im ? new Float64Array(length) : undefined;
  let sumRe = 0;
  let sumIm = 0;
  for (let i = 0; i < length; i++) {
    sumRe += arg.re[i];
    re[i] = sumRe / (i + 1);
    if (im) {
      sumIm += arg.im![i];
      im[i] = sumIm / (i + 1);
    }
  }
  if (name === 'avg') return im ? complexVector('result', re, im, arg.scale) : realVector('result', re, arg.scale);
  let scale = 0;
  for (let i = 0; i < length; i++) {
    scale = Math.max(scale, Math.abs(arg.re[i] - re[length - 1]),
      arg.im ? Math.abs(arg.im[i] - im![length - 1]) : 0);
  }
  if (!Number.isFinite(scale)) return scalar(scale);
  if (scale === 0) return scalar(Math.sqrt(0 / (length - 1)));
  let variance = 0;
  for (let i = 0; i < length; i++) {
    const a = (arg.re[i] - re[length - 1]) / scale;
    const b = arg.im ? (arg.im[i] - im![length - 1]) / scale : 0;
    variance += a * a + b * b;
  }
  return scalar(scale * Math.sqrt(variance / (length - 1)));
}

function mapComplex(vector: ControlVector, operation: (value: Complex) => Complex): ControlVector {
  return combine(vector, vector, value => operation(value));
}

/**
 * ngspice-47 src/maths/cmaths/cmath4.c:246-433,439-489:
 * https://github.com/imr/ngspice/blob/ngspice-47/src/maths/cmaths/cmath4.c
 * integ uses cumulative trapezoids; deriv defaults to quadratic fits through
 * three consecutive samples, using the first/last fit at the endpoints.
 */
function calculus(name: string, arg: ControlVector, scale: ControlVector | undefined): ControlVector {
  const length = arg.re.length;
  if (!scale || scale.re.length !== length || length === 0) {
    throw new ExpressionError(`${name}() needs a matching non-empty plot scale`);
  }
  if (isComplex(arg)) {
    // ngspice rejects complex integ; its complex deriv implementation reads
    // beyond the input buffer. Do not silently substitute real-part calculus.
    throw new UnsupportedExpressionFeature(name, `${name}() is not supported for complex data`);
  }
  const result = new Float64Array(length);
  if (name === 'integ') {
    for (let i = 1; i < length; i++) {
      const sum = arg.re[i] + arg.re[i - 1];
      const width = scale.re[i] - scale.re[i - 1];
      const product = sum * width;
      const area = Number.isFinite(product) ? product / 2
        : Number.isFinite(sum) ? (sum / 2) * width
          : (arg.re[i] / 2 + arg.re[i - 1] / 2) * width;
      result[i] = result[i - 1] + area;
    }
  } else {
    // ngspice leaves the zero-initialized output untouched below degree+1
    // samples. Local divided differences avoid a global Vandermonde system.
    for (let i = 0; i < length && length >= 3; i++) {
      const start = Math.max(0, Math.min(i - 1, length - 3));
      const [x0, x1, x2] = scale.re.subarray(start, start + 3);
      if (x0 === x1 || x1 === x2 || x0 === x2) {
        throw new ExpressionError('deriv() needs distinct scale coordinates in each quadratic window');
      }
      const slope = (arg.re[start + 1] - arg.re[start]) / (x1 - x0);
      const nextSlope = (arg.re[start + 2] - arg.re[start + 1]) / (x2 - x1);
      const curvature = (nextSlope - slope) / (x2 - x0);
      result[i] = slope + curvature * ((scale.re[i] - x0) + (scale.re[i] - x1));
    }
  }
  return realVector('result', result, scale);
}

/** ngspice-47 cmath4.c cx_mtimeavg: preserve its rectangle/border arithmetic,
 * not a conventional trapezoidal moving mean (even at the endpoints).
 */
function movingTimeAverage(arg: ControlVector, scale: ControlVector | undefined, window: number): ControlVector {
  const length = arg.re.length;
  if (!scale || scale.name !== 'time' || isComplex(scale) || scale.re.length !== length || length === 0) {
    throw new ExpressionError('mtimeavg() needs a matching real time scale');
  }
  if (isComplex(arg)) throw new ExpressionError('mtimeavg() needs a real valued vector');
  if (!Number.isFinite(window) || window <= 0) throw new ExpressionError('mtimeavgwindow must be positive and finite');
  const result = new Float64Array(length);
  const time = scale.re;
  const last = length - 1;
  const half = window / 2;
  for (let i = 0; i < length; i++) {
    const begin = time[i] - half;
    const end = time[i] + half;
    let lower = time[last];
    let upper = time[0];
    let left = i;
    let right = i;
    while (left > 0 && lower > begin) lower = time[left--];
    while (right < last && upper < end) upper = time[right++];
    let integral = 0;
    for (let k = left; k < right; k++) integral += arg.re[k] * (time[k + 1] - time[k]);
    if (left > 0) integral -= (time[left] - begin) * arg.re[left];
    if (right < last) integral += (time[right] - end) * arg.re[right];
    const duration = left === 0 ? time[i] + half : right === last ? time[last] - time[i] + half : window;
    result[i] = integral / duration;
  }
  return realVector('result', result, scale);
}

function realElementwise(vector: ControlVector, values: ArrayLike<number>, keepScale = true): ControlVector {
  const result = realVector('result', values, keepScale ? vector.scale : undefined);
  if (vector.dims) result.dims = [...vector.dims];
  return result;
}

function mapReal(vector: ControlVector, operation: (value: number) => number, keepScale = true): ControlVector {
  return realElementwise(vector, Array.from(vector.re, operation), keepScale);
}

function magnitudes(vector: ControlVector): Float64Array {
  return Float64Array.from(vector.re, (value, index) => Math.hypot(value, vector.im ? vector.im[index] : 0));
}

function count(vector: ControlVector, name: string): number {
  const value = vector.re[0];
  if (!Number.isFinite(value) || value < 0) throw new ExpressionError(`${name}() needs a non-negative length`);
  return Math.trunc(value);
}

/** Round half to even, like C `nearbyint` in the default rounding mode (ngspice `nint`). */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction > 0.5) return floor + 1;
  if (fraction < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/*
 * Index partitioning follows the Bentley-McIlroy sort used by macOS ngspice-47.
 * Adapted from https://github.com/apple-oss-distributions/Libc/blob/main/stdlib/FreeBSD/qsort.c
 * Copyright (c) 1992, 1993
 * The Regents of the University of California.  All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the University nor the names of its contributors
 *    may be used to endorse or promote products derived from this software
 *    without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE REGENTS AND CONTRIBUTORS ``AS IS'' AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED.  IN NO EVENT SHALL THE REGENTS OR CONTRIBUTORS BE LIABLE
 * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
 * OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
 * HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
 * LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
 * OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
 * SUCH DAMAGE.
 */
function sortOrder(arg: ControlVector): ControlVector {
  if (isComplex(arg)) throw new UnsupportedExpressionFeature('sortorder', 'sortorder() is not supported for complex data');
  if (!arg.re.every(Number.isFinite)) throw new ExpressionError('sortorder() needs finite values');
  const indices = Array.from(arg.re, (_, index) => index);
  const compare = (a: number, b: number): number => arg.re[a] < arg.re[b] ? -1 : arg.re[a] > arg.re[b] ? 1 : 0;
  const swap = (a: number, b: number): void => { [indices[a], indices[b]] = [indices[b], indices[a]]; };
  const median = (a: number, b: number, c: number): number => compare(indices[a], indices[b]) < 0
    ? (compare(indices[b], indices[c]) < 0 ? b : compare(indices[a], indices[c]) < 0 ? c : a)
    : (compare(indices[b], indices[c]) > 0 ? b : compare(indices[a], indices[c]) < 0 ? a : c);
  const insertion = (start: number, n: number, limit: number): boolean => {
    let swaps = 0;
    for (let i = start + 1; i < start + n; i++) {
      for (let j = i; j > start && compare(indices[j - 1], indices[j]) > 0; j--) {
        swap(j, j - 1);
        if (limit && ++swaps > limit) return false;
      }
    }
    return true;
  };
  const sort = (start: number, n: number, depth: number): void => {
    if (n < 2) return;
    if (depth <= 0) {
      // Match the native qsort's heapsort fallback, including equal-key order.
      const at = (i: number): number => start + i - 1;
      for (let root = Math.floor(n / 2); root >= 1; root--) {
        let parent = root;
        while (parent * 2 <= n) {
          let child = parent * 2;
          if (child < n && compare(indices[at(child)], indices[at(child + 1)]) < 0) child++;
          if (compare(indices[at(child)], indices[at(parent)]) <= 0) break;
          swap(at(parent), at(child));
          parent = child;
        }
      }
      for (let size = n; size > 1;) {
        const displaced = indices[at(size)];
        indices[at(size)] = indices[start];
        size--;
        let parent = 1;
        while (parent * 2 <= size) {
          let child = parent * 2;
          if (child < size && compare(indices[at(child)], indices[at(child + 1)]) < 0) child++;
          indices[at(parent)] = indices[at(child)];
          parent = child;
        }
        while (parent > 1 && compare(displaced, indices[at(Math.floor(parent / 2))]) >= 0) {
          indices[at(parent)] = indices[at(Math.floor(parent / 2))];
          parent = Math.floor(parent / 2);
        }
        indices[at(parent)] = displaced;
      }
      return;
    }
    if (n <= 7) { insertion(start, n, 0); return; }
    let left = start;
    let middle = start + Math.floor(n / 2);
    let right = start + n - 1;
    if (n > 40) {
      const step = Math.floor(n / 8);
      left = median(left, left + step, left + 2 * step);
      middle = median(middle - step, middle, middle + step);
      right = median(right - 2 * step, right - step, right);
    }
    swap(start, median(left, middle, right));
    let a = start + 1, b = a, c = start + n - 1, d = c;
    let moved = false;
    while (true) {
      while (b <= c && compare(indices[b], indices[start]) <= 0) {
        if (compare(indices[b], indices[start]) === 0) { swap(a++, b); moved = true; }
        b++;
      }
      while (b <= c && compare(indices[c], indices[start]) >= 0) {
        if (compare(indices[c], indices[start]) === 0) { swap(c, d--); moved = true; }
        c--;
      }
      if (b > c) break;
      swap(b++, c--);
      moved = true;
    }
    const l = Math.min(a - start, b - a);
    const r = Math.min(d - c, start + n - d - 1);
    for (let i = 0; i < l; i++) swap(start + i, b - l + i);
    for (let i = 0; i < r; i++) swap(b + i, start + n - r + i);
    if (!moved && insertion(start, n, 1 + Math.floor(n / 4))) return;
    sort(start, b - a, depth - 1);
    sort(start + n - (d - c), d - c, depth - 1);
  };
  sort(0, indices.length, 2 * Math.floor(Math.log2(indices.length || 1)));
  const result = realVector('result', indices, arg.scale);
  if (arg.dims) result.dims = [...arg.dims];
  return result;
}

function evaluateCall(node: Extract<ExpressionNode, { kind: 'call' }>, env: ExpressionEnvironment): ControlVector {
  // Built-ins consume the comma as complex construction; user-defined
  // functions use its leaves as their argument list, like ngspice's front end.
  const argumentsOf = (arg: ExpressionNode): ExpressionNode[] => arg.kind === 'comma'
    ? [...argumentsOf(arg.left), ...argumentsOf(arg.right)] : [arg];
  const userArgs = node.args.flatMap(argumentsOf);
  const user = env.userFunction(node.name, userArgs.length);
  if (user) {
    const bound = new Map(user.params.map((param, index) =>
      [param.toLowerCase(), evaluateVectorExpression(userArgs[index], env)]));
    return evaluateVectorExpression(user.body, {
      ...env,
      lookup: name => bound.get(name.toLowerCase()) ?? env.lookup(name),
    });
  }
  if (UNSUPPORTED_FUNCTIONS.has(node.name)) {
    throw new UnsupportedExpressionFeature(node.name, `vector function '${node.name}()' is not evaluated by spice-ts`);
  }
  if (node.args.length !== 1) {
    throw new ExpressionError(`unknown function '${node.name}' with ${node.args.length} arguments`);
  }
  const arg = evaluateVectorExpression(node.args[0], env);
  if (node.name === 'sortorder') return sortOrder(arg);
  if (node.name === 'exponential') {
    if (isComplex(arg)) throw new UnsupportedExpressionFeature('exponential', 'exponential() is not supported for complex data');
    if (!env.random) throw new ExpressionError('exponential() needs a random context');
    // ngspice-47 cmath2.c cx_exponential and randnumb.c exprand (BSD-3-Clause):
    // one CombLCGTaus draw per element, including zero means, then -log(U)*mean.
    // The existing random context returns drand() = 2*U-1.
    const result = mapReal(arg, value => -Math.log((env.random!(false, false) + 1) / 2) * value);
    if (arg.dims) result.dims = [...arg.dims];
    return result;
  }
  if (node.name === 'poisson') {
    if (isComplex(arg)) throw new UnsupportedExpressionFeature('poisson', 'poisson() is not supported for complex data');
    if (!env.random) throw new ExpressionError('poisson() needs a random context');
    const random = env.random;
    // ngspice-47 randnumb.c uses inverse CDF with a hard 1000-step ceiling.
    return mapReal(arg, lambda => {
      const uniform = (random(false, false) + 1) / 2;
      let probability = Math.exp(-lambda);
      let cumulative = probability;
      if (cumulative >= uniform) return 0;
      for (let k = 1; k < 1000; k++) {
        probability *= lambda / k;
        cumulative += probability;
        if (cumulative >= uniform) return k;
      }
      return 1000;
    });
  }
  if (node.name === 'sunif' || node.name === 'sgauss') {
    if (!env.random) throw new ExpressionError(`${node.name}() needs a random context`);
    const re = new Float64Array(arg.re.length);
    const im = arg.im ? new Float64Array(arg.re.length) : undefined;
    for (let i = 0; i < re.length; i++) {
      re[i] = env.random(node.name === 'sgauss', im !== undefined);
      if (im) im[i] = env.random(node.name === 'sgauss', true);
    }
    return im ? complexVector('result', re, im, arg.scale) : realVector('result', re, arg.scale);
  }
  if (node.name === 'm3avg') {
    // ngspice-47 cmath2.c cx_m3avg (BSD-3-Clause): weighted interior, unchanged endpoints.
    // Its complex first imaginary component is zero except for length one,
    // where the final endpoint assignment overwrites it.
    // https://github.com/ngspice/ngspice/blob/ngspice-47/src/maths/cmaths/cmath2.c#L370-L418
    const length = arg.re.length;
    if (!length) throw new ExpressionError('m3avg() needs at least one element');
    const smooth = (input: Float64Array): Float64Array => {
      const output = Float64Array.from(input);
      for (let i = 1; i < length - 1; i++) output[i] = (input[i - 1] + input[i + 1]) / 4 + input[i] / 2;
      return output;
    };
    const re = smooth(arg.re);
    const im = arg.im && smooth(arg.im);
    if (im && length > 1) im[0] = 0;
    const result = im ? complexVector('result', re, im, arg.scale) : realVector('result', re, arg.scale);
    if (arg.dims) result.dims = [...arg.dims];
    return result;
  }
  if (node.name === 'avg' || node.name === 'stddev') return vectorStatistic(node.name, arg);
  if (node.name === 'cph' || node.name === 'cphase' || node.name === 'unwrap') {
    return continuousPhase(arg, node.name === 'unwrap', env.degrees());
  }
  if (node.name === 'group_delay') {
    // ngspice-47 cmath4.c:489-564 uses the current plot's frequency scale,
    // the same quadratic derivative as deriv(), and either angle unit mode.
    const scale = env.scale?.() ?? arg.scale;
    if (!scale || scale.name !== 'frequency') throw new ExpressionError('group_delay() needs a frequency scale');
    if (!isComplex(arg)) throw new ExpressionError('group_delay() needs complex data');
    const phase = continuousPhase(arg, false, env.degrees());
    const derivative = calculus('deriv', phase, scale);
    return mapReal(derivative, value => -value / (env.degrees() ? 360 : 2 * Math.PI));
  }
  if (node.name === 'fft' || node.name === 'ifft') {
    if (!env.spectralTransform) throw new ExpressionError(`${node.name}() needs a plot context`);
    return env.spectralTransform(node.name, arg);
  }
  if (node.name === 'mtimeavg') {
    return movingTimeAverage(arg, env.scale?.() ?? arg.scale, env.movingAverageWindow?.() ?? 1e-6);
  }
  if (node.name === 'integ' || node.name === 'deriv') {
    return calculus(node.name, arg, env.scale?.() ?? arg.scale);
  }
  const logarithm = LOGARITHMS[node.name];
  if (logarithm) return evaluateLogarithm(arg, logarithm);
  const complexFunction = COMPLEX_FUNCTIONS[node.name];
  if (complexFunction) {
    const real = REAL_FUNCTIONS[node.name];
    if (!isComplex(arg) && Array.from(arg.re).every(value => !Number.isNaN(real(value)))) {
      return mapReal(arg, real);
    }
    return mapComplex(arg, complexFunction);
  }
  switch (node.name) {
    case 'mag':
    case 'abs':
    case 'magnitude':
      return realElementwise(arg, magnitudes(arg));
    case 'ph':
    case 'phase': {
      const factor = env.degrees() ? 180 / Math.PI : 1;
      return realElementwise(arg, Array.from(arg.re, (value, index) =>
        Math.atan2(arg.im ? arg.im[index] : 0, value) * factor));
    }
    case 'db':
      // ngspice-47 cx_db: rcheck(x > 0) on the real value or the magnitude.
      return realElementwise(arg, Array.from(isComplex(arg) ? magnitudes(arg) : arg.re, value => {
        if (!(value > 0)) throw new ExpressionError('argument out of range for db');
        return 20 * Math.log10(value);
      }));
    case 'real':
    case 're':
      return realElementwise(arg, arg.re);
    case 'imag':
    case 'im':
      return realElementwise(arg, arg.im ?? new Float64Array(arg.re.length));
    case 'conj':
      return mapComplex(arg, value => ({ re: value.re, im: -value.im }));
    case 'j':
      return combine(arg, arg, value => multiply(I, value), true);
    case 'length':
      return scalar(arg.re.length);
    case 'pos':
      return realElementwise(arg, Array.from(arg.re, value => value > 0 ? 1 : 0));
    case 'vecd': {
      // ngspice-47 cmath2.c cx_d: endpoints use adjacent differences,
      // interior points use the difference between their two neighbours.
      // The reference reads out of bounds for singletons, so reject them.
      const length = arg.re.length;
      if (length < 2) throw new ExpressionError('vecd() needs at least two elements');
      const difference = (values: Float64Array): Float64Array =>
        Float64Array.from(values, (_, i) => values[Math.min(i + 1, length - 1)] - values[Math.max(i - 1, 0)]);
      const re = difference(arg.re);
      const im = arg.im && difference(arg.im);
      const result = im ? complexVector('result', re, im, arg.scale) : realVector('result', re, arg.scale);
      if (arg.dims) result.dims = [...arg.dims];
      return result;
    }
    case 'cvector': {
      // ngspice-47 cx_cvector uses the magnitude of the first element.
      const value = Math.hypot(arg.re[0], arg.im?.[0] ?? 0);
      if (!Number.isFinite(value) || value >= 2147483648) throw new ExpressionError('cvector() needs a finite length');
      const length = Math.max(1, Math.trunc(value));
      const result = complexVector('result', Float64Array.from({ length }, (_, i) => i), new Float64Array(length));
      if (arg.dims && arg.dims.reduce((product, dim) => product * dim, 1) === length) result.dims = [...arg.dims];
      return result;
    }
    case 'vector':
      return realVector('result', Array.from({ length: count(arg, 'vector') }, (_, index) => index));
    case 'unitvec':
      return realVector('result', new Array<number>(count(arg, 'unitvec')).fill(1));
    case 'mean': {
      const length = arg.re.length;
      const mean = (values: Float64Array): number => {
        const sum = values.reduce((total, value) => total + value, 0);
        if (Number.isFinite(sum) || !values.every(Number.isFinite)) return sum / length;
        // Accumulate exactly in units of the smallest subnormal so cancellation
        // cannot erase a residual, even when the ordinary sum overflows.
        const bits = new DataView(new ArrayBuffer(8));
        let total = 0n;
        for (const value of values) {
          bits.setFloat64(0, value);
          const word = bits.getBigUint64(0);
          const exponent = Number((word >> 52n) & 0x7ffn);
          const fraction = word & 0xfffffffffffffn;
          const magnitude = exponent === 0 ? fraction : (fraction | (1n << 52n)) << BigInt(exponent - 1);
          total += word >> 63n ? -magnitude : magnitude;
        }
        if (total === 0n) return 0;
        const negative = total < 0n;
        const magnitude = negative ? -total : total;
        const count = BigInt(length);
        const integerMean = magnitude / count;
        const shift = Math.max(0, integerMean.toString(2).length - 53);
        const divisor = count << BigInt(shift);
        let rounded = magnitude / divisor;
        const remainder = magnitude % divisor;
        if (remainder * 2n > divisor || (remainder * 2n === divisor && rounded % 2n !== 0n)) rounded++;
        const result = Number(rounded) * 2 ** (shift - 1074);
        return negative ? -result : result;
      };
      const re = mean(arg.re);
      if (!arg.im) return scalar(re);
      return complexVector('result', [re], [mean(arg.im)]);
    }
    case 'maximum':
    case 'minimum': {
      if (arg.re.length === 0) throw new ExpressionError(`${node.name}() needs at least one element`);
      // ngspice-47 cmath2.c cx_max/cx_min reduce complex components
      // independently, unlike vecmax/vecmin which reduce magnitudes.
      const reduce = (values: Float64Array): number => {
        let result = values[0];
        for (let i = 1; i < values.length; i++) {
          if (node.name === 'maximum' ? values[i] > result : values[i] < result) result = values[i];
        }
        return result;
      };
      return arg.im ? complexVector('result', [reduce(arg.re)], [reduce(arg.im)]) : scalar(reduce(arg.re));
    }
    case 'vecmax':
    case 'vecmin': {
      const values = arg.im ? magnitudes(arg) : arg.re;
      if (values.length === 0) throw new ExpressionError(`${node.name}() of an empty vector`);
      return scalar(node.name === 'vecmax'
        ? values.reduce((result, value) => Math.max(result, value), -Infinity)
        : values.reduce((result, value) => Math.min(result, value), Infinity));
    }
    case 'norm': {
      const largest = magnitudes(arg).reduce((result, value) => Math.max(result, value), -Infinity);
      if (largest === 0) throw new ExpressionError('norm() of a zero vector');
      // Preserve the existing empty and nonfinite behavior of complex division.
      if (!Number.isFinite(largest) || arg.re.length === 0) return binary('/', arg, scalar(largest));
      return combine(arg, scalar(largest), a => ({ re: a.re / largest, im: a.im / largest }));
    }
    case 'floor': return mapComplex(arg, value => ({ re: Math.floor(value.re), im: Math.floor(value.im) }));
    case 'ceil': return mapComplex(arg, value => ({ re: Math.ceil(value.re), im: Math.ceil(value.im) }));
    case 'nint': return mapComplex(arg, value => ({ re: roundHalfEven(value.re), im: roundHalfEven(value.im) }));
    default:
      throw new UnsupportedExpressionFeature(node.name, `vector function '${node.name}()' is not evaluated by spice-ts`);
  }
}
