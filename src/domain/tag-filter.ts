/**
 * Boolean tag filter expressions.
 *
 * The grammar mirrors SQL boolean expressions:
 *
 *   expression := or
 *   or         := and ( OR and )*
 *   and        := not ( AND not )*
 *   not        := NOT not | primary
 *   primary    := "(" expression ")" | tag
 *
 * Operators are case-insensitive and parentheses may be used freely. Every
 * other whitespace-separated token is a tag name, so `(1 AND 2) OR (NOT 3)`
 * filters todos that have tags "1" and "2", or that lack tag "3".
 */

export type TagExpression =
  | { kind: 'tag'; tag: string }
  | { kind: 'not'; operand: TagExpression }
  | { kind: 'and'; left: TagExpression; right: TagExpression }
  | { kind: 'or'; left: TagExpression; right: TagExpression };

export const MAX_TAG_FILTER_TOKENS = 512;
export const MAX_TAG_FILTER_DEPTH = 64;

export class TagFilterSyntaxError extends Error {
  constructor(message: string, readonly position: number, inputLength: number) {
    const characterPosition = Math.min(position, inputLength);
    super(`${message}（第 ${characterPosition + 1} 个字符）`);
    this.name = 'TagFilterSyntaxError';
  }
}

type Token =
  | { type: 'lparen' | 'rparen' | 'and' | 'or' | 'not'; position: number }
  | { type: 'tag'; tag: string; position: number }
  | { type: 'eof'; position: number };

const KEYWORDS: Record<string, 'and' | 'or' | 'not'> = {
  AND: 'and',
  OR: 'or',
  NOT: 'not',
};

function isWhitespace(character: string): boolean {
  return /\s/u.test(character);
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < input.length) {
    const character = input[index] ?? '';
    if (isWhitespace(character)) {
      index++;
      continue;
    }

    const position = index;
    if (character === '(') {
      tokens.push({ type: 'lparen', position });
      index++;
      continue;
    }
    if (character === ')') {
      tokens.push({ type: 'rparen', position });
      index++;
      continue;
    }

    const start = index;
    while (index < input.length) {
      const current = input[index] ?? '';
      if (isWhitespace(current) || current === '(' || current === ')') {
        break;
      }
      index++;
    }

    const text = input.slice(start, index);
    const keyword = KEYWORDS[text.toUpperCase()];
    if (keyword !== undefined) {
      tokens.push({ type: keyword, position });
    } else {
      tokens.push({ type: 'tag', tag: text, position });
    }

    if (tokens.length > MAX_TAG_FILTER_TOKENS) {
      throw new TagFilterSyntaxError(
        `表达式过长，最多支持 ${MAX_TAG_FILTER_TOKENS} 个词`,
        position,
        input.length,
      );
    }
  }

  tokens.push({ type: 'eof', position: input.length });
  return tokens;
}

function tokenAt(tokens: readonly Token[], index: number): Token {
  return tokens[index] ?? tokens[tokens.length - 1] ?? { type: 'eof', position: 0 };
}

function codePointPosition(input: string, offset: number): number {
  return Array.from(input.slice(0, offset)).length;
}

class Parser {
  private index = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly input: string,
  ) {}

  parse(): TagExpression {
    const first = this.peek();
    if (first.type === 'eof') {
      throw this.error('表达式不能为空', first.position);
    }

    const expression = this.parseOr(0);
    const trailing = this.peek();
    if (trailing.type !== 'eof') {
      const what = trailing.type === 'tag' ? `"${trailing.tag}"` : '该符号';
      throw this.error(`多余的 ${what}`, trailing.position);
    }
    return expression;
  }

  private parseOr(depth: number): TagExpression {
    let left = this.parseAnd(depth);
    while (this.peek().type === 'or') {
      this.advance();
      const right = this.parseAnd(depth);
      left = { kind: 'or', left, right };
    }
    return left;
  }

  private parseAnd(depth: number): TagExpression {
    let left = this.parseNot(depth);
    while (this.peek().type === 'and') {
      this.advance();
      const right = this.parseNot(depth);
      left = { kind: 'and', left, right };
    }
    return left;
  }

  private parseNot(depth: number): TagExpression {
    if (this.peek().type === 'not') {
      const token = this.advance();
      if (depth >= MAX_TAG_FILTER_DEPTH) {
        throw this.error(`表达式嵌套过深，最多支持 ${MAX_TAG_FILTER_DEPTH} 层`, token.position);
      }
      const operand = this.parseNot(depth + 1);
      return { kind: 'not', operand };
    }
    return this.parsePrimary(depth);
  }

  private parsePrimary(depth: number): TagExpression {
    const token = this.peek();

    if (token.type === 'tag') {
      this.advance();
      return { kind: 'tag', tag: token.tag };
    }

    if (token.type === 'lparen') {
      if (depth >= MAX_TAG_FILTER_DEPTH) {
        throw this.error(`表达式嵌套过深，最多支持 ${MAX_TAG_FILTER_DEPTH} 层`, token.position);
      }
      this.advance();
      const expression = this.parseOr(depth + 1);
      const closing = this.peek();
      if (closing.type !== 'rparen') {
        throw this.error('缺少右括号', closing.position);
      }
      this.advance();
      return expression;
    }

    if (token.type === 'rparen') {
      throw this.error('多余的右括号', token.position);
    }

    if (token.type === 'eof') {
      throw this.error('表达式不完整，缺少标签', token.position);
    }

    const keyword = token.type.toUpperCase();
    throw this.error(`${keyword} 缺少左侧的标签`, token.position);
  }

  private peek(): Token {
    return tokenAt(this.tokens, this.index);
  }

  private advance(): Token {
    const token = this.peek();
    this.index++;
    return token;
  }

  private error(message: string, offset: number): TagFilterSyntaxError {
    return new TagFilterSyntaxError(
      message,
      codePointPosition(this.input, offset),
      Array.from(this.input).length,
    );
  }
}

export function parseTagExpression(input: string): TagExpression {
  const tokens = tokenize(input);
  return new Parser(tokens, input).parse();
}

function matches(expression: TagExpression, tags: ReadonlySet<string>): boolean {
  switch (expression.kind) {
    case 'tag':
      return tags.has(expression.tag);
    case 'not':
      return !matches(expression.operand, tags);
    case 'and':
      return matches(expression.left, tags) && matches(expression.right, tags);
    case 'or':
      return matches(expression.left, tags) || matches(expression.right, tags);
  }
}

export function matchesTagExpression(
  expression: TagExpression,
  tags: readonly string[],
): boolean {
  return matches(expression, new Set(tags));
}
