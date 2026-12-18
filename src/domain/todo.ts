export const TODO_TITLE_MAX_LENGTH = 200;
export const TODO_DESCRIPTION_MAX_LENGTH = 2000;

export const TODO_FILTERS = ['all', 'active', 'completed'] as const;
export type TodoFilter = (typeof TODO_FILTERS)[number];

export interface Todo {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTodoInput {
  title: string;
  description: string;
}

export interface UpdateTodoInput {
  title?: string;
  description?: string;
  completed?: boolean;
}

export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';
  readonly details: Record<string, string>;

  constructor(details: Record<string, string>, message = '请求参数不合法') {
    super(message);
    this.name = 'ValidationError';
    this.details = details;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function characterCount(value: string): number {
  return Array.from(value).length;
}

function validateTitle(value: unknown, details: Record<string, string>): string | undefined {
  if (typeof value !== 'string') {
    details.title = value === undefined ? '缺少标题' : '标题必须是字符串';
    return undefined;
  }

  const title = value.trim();
  if (title.length === 0) {
    details.title = '标题不能为空';
    return undefined;
  }
  if (characterCount(title) > TODO_TITLE_MAX_LENGTH) {
    details.title = `标题最多 ${TODO_TITLE_MAX_LENGTH} 个字符`;
    return undefined;
  }
  return title;
}

function validateDescription(value: unknown, details: Record<string, string>): string | undefined {
  if (typeof value !== 'string') {
    details.description = '描述必须是字符串';
    return undefined;
  }

  const description = value.trim();
  if (characterCount(description) > TODO_DESCRIPTION_MAX_LENGTH) {
    details.description = `描述最多 ${TODO_DESCRIPTION_MAX_LENGTH} 个字符`;
    return undefined;
  }
  return description;
}

function rejectUnknownFields(
  payload: Record<string, unknown>,
  allowedFields: readonly string[],
  details: Record<string, string>,
): void {
  for (const field of Object.keys(payload)) {
    if (!allowedFields.includes(field)) {
      details[field] = '不支持的字段';
    }
  }
}

function emptyDetails(): Record<string, string> {
  // A null prototype keeps client-controlled field names such as "__proto__"
  // from touching Object.prototype during error bookkeeping.
  return Object.create(null) as Record<string, string>;
}

export function validateCreateInput(payload: unknown): CreateTodoInput {
  if (!isRecord(payload)) {
    throw new ValidationError({ body: '请求体必须是 JSON 对象' });
  }

  const details = emptyDetails();
  rejectUnknownFields(payload, ['title', 'description'], details);

  const title = validateTitle(payload.title, details);
  let description = '';
  if (Object.hasOwn(payload, 'description')) {
    const validated = validateDescription(payload.description, details);
    if (validated !== undefined) {
      description = validated;
    }
  }

  if (Object.keys(details).length > 0 || title === undefined) {
    throw new ValidationError(details);
  }

  return { title, description };
}

export function validateUpdateInput(payload: unknown): UpdateTodoInput {
  if (!isRecord(payload)) {
    throw new ValidationError({ body: '请求体必须是 JSON 对象' });
  }

  const details = emptyDetails();
  rejectUnknownFields(payload, ['title', 'description', 'completed'], details);

  const input: UpdateTodoInput = {};

  if (Object.hasOwn(payload, 'title')) {
    const title = validateTitle(payload.title, details);
    if (title !== undefined) {
      input.title = title;
    }
  }

  if (Object.hasOwn(payload, 'description')) {
    const description = validateDescription(payload.description, details);
    if (description !== undefined) {
      input.description = description;
    }
  }

  if (Object.hasOwn(payload, 'completed')) {
    if (typeof payload.completed !== 'boolean') {
      details.completed = 'completed 必须是布尔值';
    } else {
      input.completed = payload.completed;
    }
  }

  if (Object.keys(payload).length === 0) {
    details.body = '至少提供一个要修改的字段（title、description、completed）';
  }

  if (Object.keys(details).length > 0) {
    throw new ValidationError(details);
  }

  return input;
}

export function isTodoFilter(value: string): value is TodoFilter {
  return (TODO_FILTERS as readonly string[]).includes(value);
}

export function parseTodoFilter(value: string | null | undefined): TodoFilter {
  if (value === null || value === undefined || value === '') {
    return 'all';
  }
  if (!isTodoFilter(value)) {
    throw new ValidationError(
      { status: 'status 只能是 all、active 或 completed' },
      'status 只能是 all、active 或 completed',
    );
  }
  return value;
}

export function formatValidationMessage(error: ValidationError): string {
  const messages = Object.values(error.details);
  return messages.length > 0 ? `请求参数不合法：${messages.join('；')}` : error.message;
}
