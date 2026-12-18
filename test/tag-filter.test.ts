import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TagFilterSyntaxError,
  matchesTagExpression,
  parseTagExpression,
} from '../src/domain/tag-filter.js';

function matches(expression: string, tags: string[]): boolean {
  return matchesTagExpression(parseTagExpression(expression), tags);
}

test('tag filter expressions support AND, OR, NOT and parentheses', () => {
  const expression = parseTagExpression('(1 AND 2) OR (NOT 3)');

  assert.deepEqual(matchesTagExpression(expression, ['1', '2']), true);
  assert.deepEqual(matchesTagExpression(expression, ['1', '2', '3']), true);
  assert.deepEqual(matchesTagExpression(expression, ['1']), true);
  assert.deepEqual(matchesTagExpression(expression, []), true);
  assert.deepEqual(matchesTagExpression(expression, ['3']), false);
  assert.deepEqual(matchesTagExpression(expression, ['1', '3']), false);
});

test('tag filter expressions follow SQL precedence', () => {
  // AND binds tighter than OR: 1 OR (2 AND 3).
  assert.equal(matches('1 OR 2 AND 3', ['1']), true);
  assert.equal(matches('1 OR 2 AND 3', ['2']), false);
  assert.equal(matches('1 OR 2 AND 3', ['2', '3']), true);

  // NOT binds tighter than AND: (NOT 1) AND 2.
  assert.equal(matches('NOT 1 AND 2', ['2']), true);
  assert.equal(matches('NOT 1 AND 2', ['1', '2']), false);
  assert.equal(matches('NOT 1 AND 2', ['1']), false);

  // Parentheses override precedence.
  assert.equal(matches('NOT (1 AND 2)', ['1']), true);
  assert.equal(matches('NOT (1 AND 2)', ['1', '2']), false);
  assert.equal(matches('(1 OR 2) AND 3', ['1']), false);
  assert.equal(matches('(1 OR 2) AND 3', ['2', '3']), true);
});

test('tag filter keywords are case-insensitive and tags are exact', () => {
  assert.equal(matches('not 工作 and 紧急', ['紧急']), true);
  assert.equal(matches('not 工作 and 紧急', ['工作', '紧急']), false);
  assert.equal(matches('工作 or 生活', ['工作']), true);
  assert.equal(matches('工作', ['工作']), true);
  assert.equal(matches('工作', ['工作 ', '生活']), false);
});

test('tag filter expressions reject malformed input with useful messages', () => {
  assert.throws(
    () => parseTagExpression(''),
    (error: unknown) =>
      error instanceof TagFilterSyntaxError && /表达式不能为空/.test(error.message),
  );
  assert.throws(
    () => parseTagExpression('1 AND'),
    (error: unknown) =>
      error instanceof TagFilterSyntaxError && /缺少标签/.test(error.message),
  );
  assert.throws(
    () => parseTagExpression('(1 AND 2'),
    (error: unknown) =>
      error instanceof TagFilterSyntaxError && /缺少右括号/.test(error.message),
  );
  assert.throws(
    () => parseTagExpression('1)'),
    (error: unknown) =>
      error instanceof TagFilterSyntaxError && /多余的/.test(error.message),
  );
  assert.throws(
    () => parseTagExpression('AND 1'),
    (error: unknown) =>
      error instanceof TagFilterSyntaxError && /缺少左侧/.test(error.message),
  );
});
