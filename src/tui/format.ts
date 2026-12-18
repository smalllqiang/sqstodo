import stringWidth from 'string-width';
import type { Todo, TodoFilter } from '../domain/todo.js';

export const FILTER_LABELS: Record<TodoFilter, string> = {
  all: '全部',
  active: '待办',
  completed: '已完成',
};

export function filterTodos(todos: Todo[], filter: TodoFilter): Todo[] {
  if (filter === 'active') {
    return todos.filter((todo) => !todo.completed);
  }
  if (filter === 'completed') {
    return todos.filter((todo) => todo.completed);
  }
  return todos;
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
