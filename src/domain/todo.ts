export const TODO_TITLE_MAX_LENGTH = 200;
export const TODO_DESCRIPTION_MAX_LENGTH = 2000;
export const TODO_TAG_MAX_LENGTH = 50;
export const TODO_MAX_TAGS = 20;
export const TODO_REPEAT_INTERVAL_MAX_DAYS = 36500;

/**
 * Tags maintained automatically by the system. They behave like normal tags
 * (stored in `Todo.tags`, usable in tag filters and tag statistics) but users
 * are not allowed to add or remove them manually.
 */
export const TODO_SYSTEM_TAGS = {
  completed: '完成的',
  incomplete: '未完成的',
  repeating: '循环的',
  expired: '过期的',
  notStarted: '未开始的',
} as const;

export type TodoSystemTag = (typeof TODO_SYSTEM_TAGS)[keyof typeof TODO_SYSTEM_TAGS];

export const TODO_RESERVED_TAGS: readonly TodoSystemTag[] = Object.values(TODO_SYSTEM_TAGS);
const RESERVED_TAG_SET = new Set<string>(TODO_RESERVED_TAGS);

export function isReservedTag(tag: string): boolean {
  return RESERVED_TAG_SET.has(tag);
}

export const TODO_FILTERS = ['all', 'active', 'completed'] as const;
export type TodoFilter = (typeof TODO_FILTERS)[number];

export interface Todo {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  startTime: string | null;
  endTime: string | null;
  repeatInterval: number | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateTodoInput {
  title: string;
  description: string;
  startTime?: string | null;
  endTime?: string | null;
  repeatInterval?: number | null;
  tags?: string[];
}

export interface UpdateTodoInput {
  title?: string;
  description?: string;
  completed?: boolean;
  startTime?: string | null;
  endTime?: string | null;
  repeatInterval?: number | null;
  tags?: string[];
}

export interface TodoTagCount {
  tag: string;
  count: number;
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

const SEPARATED_TODO_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(Z|[+-]\d{2}:?\d{2})?$/;
const COMPACT_TODO_TIME_PATTERN =
  /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Parse an optional UTC offset suffix. `undefined` means the input carried no
 * timezone; `null` means the suffix itself is invalid.
 */
function parseTimeZoneOffset(zone: string | undefined): number | null | undefined {
  if (zone === undefined) {
    return undefined;
  }
  if (zone === 'Z') {
    return 0;
  }
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  if (match === null) {
    return null;
  }
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  const total = hours * 60 + minutes;
  return match[1] === '-' ? -total : total;
}

function parseTodoTime(value: string): number | null {
  const trimmed = value.trim();
  const separated = SEPARATED_TODO_TIME_PATTERN.exec(trimmed);
  const compact =
    separated === null ? COMPACT_TODO_TIME_PATTERN.exec(trimmed) : null;
  const match = separated ?? compact;
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }

  const offset = parseTimeZoneOffset(match[6]);
  if (offset === null) {
    return null;
  }

  // Date.UTC maps years 0-99 to 1900-1999, so set the components explicitly
  // and verify that the calendar date did not roll over.
  const wallClock = new Date(0);
  wallClock.setUTCFullYear(year, month - 1, day);
  wallClock.setUTCHours(hour, minute, 0, 0);
  if (
    wallClock.getUTCFullYear() !== year ||
    wallClock.getUTCMonth() !== month - 1 ||
    wallClock.getUTCDate() !== day
  ) {
    return null;
  }

  let epochMs: number;
  if (offset !== undefined) {
    epochMs = wallClock.getTime() - offset * 60_000;
  } else {
    // Naive inputs are interpreted in the timezone of the process handling
    // them (the server for API requests, the user's machine for the TUI).
    const local = new Date(0);
    local.setFullYear(year, month - 1, day);
    local.setHours(hour, minute, 0, 0);
    epochMs = local.getTime();
  }
  return Number.isFinite(epochMs) ? epochMs : null;
}

function formatUtcTodoTime(epochMs: number): string | null {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const year = date.getUTCFullYear();
  if (year < 0 || year > 9999) {
    return null;
  }
  const pad = (part: number, length = 2): string => String(part).padStart(length, '0');
  return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())}Z`;
}

/**
 * Normalize a minute-precision date-time to the canonical stored form: UTC ISO
 * 8601 with a trailing `Z`, e.g. `2026-12-19T01:00Z`.
 *
 * Accepted inputs are `YYYY-MM-DD HH:mm`, `YYYY-MM-DDTHH:mm` and
 * `YYYYMMDDHHmm`, optionally followed by `Z` or a numeric UTC offset such as
 * `+08:00`. Inputs without a timezone are interpreted in the process local
 * timezone. Returns null when the input is invalid.
 */
export function normalizeTodoTime(value: string): string | null {
  const epochMs = parseTodoTime(value);
  return epochMs === null ? null : formatUtcTodoTime(epochMs);
}

/** Add whole calendar days to a todo date-time. */
export function addDaysToTodoTime(value: string, days: number): string {
  const epochMs = parseTodoTime(value);
  if (epochMs === null) {
    throw new RangeError('无效的时间格式');
  }
  const shifted = formatUtcTodoTime(epochMs + days * 86_400_000);
  if (shifted === null) {
    throw new RangeError('时间超出可表示范围');
  }
  return shifted;
}

/** Format a Date as a local minute-precision date-time for TUI display and input. */
export function formatLocalTodoTime(date: Date): string {
  const pad = (part: number, length = 2): string => String(part).padStart(length, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Compute the system tags of a todo for the given moment. Completion tags are
 * mutually exclusive; the other tags are added independently.
 */
export function deriveSystemTags(
  todo: Pick<Todo, 'completed' | 'startTime' | 'endTime' | 'repeatInterval'>,
  now: Date = new Date(),
): string[] {
  const tags: string[] = [
    todo.completed ? TODO_SYSTEM_TAGS.completed : TODO_SYSTEM_TAGS.incomplete,
  ];
  if (todo.repeatInterval !== null) {
    tags.push(TODO_SYSTEM_TAGS.repeating);
  }

  const nowMs = now.getTime();
  const startMs = todo.startTime === null ? null : parseTodoTime(todo.startTime);
  const endMs = todo.endTime === null ? null : parseTodoTime(todo.endTime);
  if (endMs !== null && endMs < nowMs) {
    tags.push(TODO_SYSTEM_TAGS.expired);
  }
  if (startMs !== null && startMs > nowMs) {
    tags.push(TODO_SYSTEM_TAGS.notStarted);
  }
  return tags;
}

/**
 * Combine the user-managed tags with the automatically derived system tags.
 * User tags keep their order; any reserved tag that somehow reached the
 * database is ignored because the system tags are authoritative.
 */
export function buildTodoTags(
  userTags: readonly string[],
  todo: Pick<Todo, 'completed' | 'startTime' | 'endTime' | 'repeatInterval'>,
  now: Date = new Date(),
): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const tag of userTags) {
    if (isReservedTag(tag) || seen.has(tag)) {
      continue;
    }
    seen.add(tag);
    tags.push(tag);
  }
  for (const tag of deriveSystemTags(todo, now)) {
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }
  return tags;
}

export function isValidRepeatInterval(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= TODO_REPEAT_INTERVAL_MAX_DAYS
  );
}

export function recurrenceInvariantError(
  startTime: string | null,
  endTime: string | null,
  repeatInterval: number | null,
): string | null {
  if (repeatInterval !== null && startTime === null && endTime === null) {
    return '没有开始时间或结束时间时不能设置循环间隔';
  }
  return null;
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

function validateTags(value: unknown, details: Record<string, string>): string[] | undefined {
  if (!Array.isArray(value)) {
    details.tags = 'tags 必须是字符串数组';
    return undefined;
  }

  const tags: string[] = [];
  const seen = new Set<string>();
  for (const rawTag of value) {
    if (typeof rawTag !== 'string') {
      details.tags = '标签必须是字符串';
      return undefined;
    }
    const tag = rawTag.trim();
    if (tag.length === 0) {
      details.tags = '标签不能为空';
      return undefined;
    }
    if (characterCount(tag) > TODO_TAG_MAX_LENGTH) {
      details.tags = `标签最多 ${TODO_TAG_MAX_LENGTH} 个字符`;
      return undefined;
    }
    if (isReservedTag(tag)) {
      details.tags = `标签「${tag}」是系统保留标签，不能由用户修改`;
      return undefined;
    }
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }

  if (tags.length > TODO_MAX_TAGS) {
    details.tags = `最多 ${TODO_MAX_TAGS} 个标签`;
    return undefined;
  }
  return tags;
}

function validateTodoTimeField(
  value: unknown,
  field: 'startTime' | 'endTime',
  label: string,
  details: Record<string, string>,
): string | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    details[field] = `${label}必须是字符串或 null`;
    return undefined;
  }
  const normalized = normalizeTodoTime(value);
  if (normalized === null) {
    details[field] = `${label}格式应为 YYYY-MM-DD HH:mm（可带时区，精确到分）`;
    return undefined;
  }
  return normalized;
}

function validateRepeatIntervalField(
  value: unknown,
  details: Record<string, string>,
): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (!isValidRepeatInterval(value)) {
    details.repeatInterval = `循环间隔必须是 1 到 ${TODO_REPEAT_INTERVAL_MAX_DAYS} 之间的整数（天）`;
    return undefined;
  }
  return value;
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
  rejectUnknownFields(
    payload,
    ['title', 'description', 'tags', 'startTime', 'endTime', 'repeatInterval'],
    details,
  );

  const title = validateTitle(payload.title, details);
  let description = '';
  if (Object.hasOwn(payload, 'description')) {
    const validated = validateDescription(payload.description, details);
    if (validated !== undefined) {
      description = validated;
    }
  }
  let tags: string[] = [];
  if (Object.hasOwn(payload, 'tags')) {
    const validated = validateTags(payload.tags, details);
    if (validated !== undefined) {
      tags = validated;
    }
  }
  const startTime = Object.hasOwn(payload, 'startTime')
    ? validateTodoTimeField(payload.startTime, 'startTime', '开始时间', details) ?? null
    : null;
  const endTime = Object.hasOwn(payload, 'endTime')
    ? validateTodoTimeField(payload.endTime, 'endTime', '结束时间', details) ?? null
    : null;
  const repeatInterval = Object.hasOwn(payload, 'repeatInterval')
    ? validateRepeatIntervalField(payload.repeatInterval, details) ?? null
    : null;

  const recurrenceError = recurrenceInvariantError(startTime, endTime, repeatInterval);
  if (recurrenceError !== null) {
    details.repeatInterval = recurrenceError;
  }

  if (Object.keys(details).length > 0 || title === undefined) {
    throw new ValidationError(details);
  }

  return { title, description, startTime, endTime, repeatInterval, tags };
}

export function validateUpdateInput(payload: unknown): UpdateTodoInput {
  if (!isRecord(payload)) {
    throw new ValidationError({ body: '请求体必须是 JSON 对象' });
  }

  const details = emptyDetails();
  rejectUnknownFields(
    payload,
    ['title', 'description', 'completed', 'tags', 'startTime', 'endTime', 'repeatInterval'],
    details,
  );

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

  if (Object.hasOwn(payload, 'tags')) {
    const tags = validateTags(payload.tags, details);
    if (tags !== undefined) {
      input.tags = tags;
    }
  }

  if (Object.hasOwn(payload, 'startTime')) {
    const startTime = validateTodoTimeField(payload.startTime, 'startTime', '开始时间', details);
    if (startTime !== undefined) {
      input.startTime = startTime;
    }
  }

  if (Object.hasOwn(payload, 'endTime')) {
    const endTime = validateTodoTimeField(payload.endTime, 'endTime', '结束时间', details);
    if (endTime !== undefined) {
      input.endTime = endTime;
    }
  }

  if (Object.hasOwn(payload, 'repeatInterval')) {
    const repeatInterval = validateRepeatIntervalField(payload.repeatInterval, details);
    if (repeatInterval !== undefined) {
      input.repeatInterval = repeatInterval;
    }
  }

  if (Object.keys(payload).length === 0) {
    details.body =
      '至少提供一个要修改的字段（title、description、completed、tags、startTime、endTime、repeatInterval）';
  }

  if (Object.keys(details).length > 0) {
    throw new ValidationError(details);
  }

  return input;
}

export function parseTodoTag(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const tag = value.trim();
  if (tag.length === 0) {
    throw new ValidationError({ tag: 'tag 不能为空' }, 'tag 不能为空');
  }
  if (characterCount(tag) > TODO_TAG_MAX_LENGTH) {
    const message = `tag 最多 ${TODO_TAG_MAX_LENGTH} 个字符`;
    throw new ValidationError({ tag: message }, message);
  }
  return tag;
}

/**
 * Split the comma-separated tag text used by the TUI and remove surrounding
 * whitespace, empty entries and duplicates while keeping the input order.
 */
export function splitTagText(text: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const rawTag of text.split(/[,，]/u)) {
    const tag = rawTag.trim();
    if (tag.length === 0 || seen.has(tag)) {
      continue;
    }
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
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
