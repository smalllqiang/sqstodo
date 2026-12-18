import stringWidth from 'string-width';
import type { Todo, TodoFilter } from '../domain/todo.js';
import { matchesTagExpression, type TagExpression } from '../domain/tag-filter.js';

export const FILTER_LABELS: Record<TodoFilter, string> = {
  all: '全部',
  active: '待办',
  completed: '已完成',
};

export function filterTodos(
  todos: Todo[],
  filter: TodoFilter,
  tag: string | null = null,
  tagExpression: TagExpression | null = null,
): Todo[] {
  let filtered = todos;
  if (filter === 'active') {
    filtered = filtered.filter((todo) => !todo.completed);
  } else if (filter === 'completed') {
    filtered = filtered.filter((todo) => todo.completed);
  }
  if (tag !== null) {
    filtered = filtered.filter((todo) => todo.tags.includes(tag));
  }
  if (tagExpression !== null) {
    filtered = filtered.filter((todo) => matchesTagExpression(tagExpression, todo.tags));
  }
  return filtered;
}

export function collectTags(todos: Todo[]): string[] {
  const tags = new Set<string>();
  for (const todo of todos) {
    for (const tag of todo.tags) {
      tags.add(tag);
    }
  }
  return [...tags].sort((left, right) => left.localeCompare(right));
}

export function countTodos(todos: Todo[]): Record<TodoFilter, number> {
  let completed = 0;
  for (const todo of todos) {
    if (todo.completed) {
      completed++;
    }
  }
  return {
    all: todos.length,
    active: todos.length - completed,
    completed,
  };
}

export function truncateToWidth(text: string, maxWidth: number): string {
  if (maxWidth <= 0) {
    return '';
  }

  const singleLine = text.replace(/\s+/gu, ' ').trim();
  if (stringWidth(singleLine) <= maxWidth) {
    return singleLine;
  }

  const ellipsis = '…';
  const contentWidth = Math.max(0, maxWidth - stringWidth(ellipsis));
  let result = '';
  let usedWidth = 0;

  for (const character of singleLine) {
    const width = stringWidth(character);
    if (usedWidth + width > contentWidth) {
      break;
    }
    result += character;
    usedWidth += width;
  }

  return `${result.trimEnd()}${ellipsis}`;
}

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function displayTodoTime(value: string): string {
  return value.replace('T', ' ');
}

export function formatTodoSchedule(
  todo: Pick<Todo, 'startTime' | 'endTime' | 'repeatInterval'>,
): string {
  const parts: string[] = [];
  if (todo.startTime !== null) {
    parts.push(`开始 ${displayTodoTime(todo.startTime)}`);
  }
  if (todo.endTime !== null) {
    parts.push(`结束 ${displayTodoTime(todo.endTime)}`);
  }
  if (todo.repeatInterval !== null) {
    parts.push(`每 ${todo.repeatInterval} 天`);
  }
  return parts.length > 0 ? parts.join(' · ') : '（无）';
}
