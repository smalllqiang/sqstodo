import { useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import {
  TODO_DESCRIPTION_MAX_LENGTH,
  TODO_MAX_TAGS,
  TODO_REPEAT_INTERVAL_MAX_DAYS,
  TODO_TAG_MAX_LENGTH,
  TODO_TITLE_MAX_LENGTH,
  isReservedTag,
  normalizeTodoTime,
  splitTagText,
  type CreateTodoInput,
} from '../domain/todo.js';
import { displayTodoTime, getErrorMessage } from './format.js';
import { LineInput } from './LineInput.js';

interface TodoFormProps {
  mode: 'create' | 'edit';
  initial?: {
    title: string;
    description: string;
    tags: string[];
    startTime: string | null;
    endTime: string | null;
    repeatInterval: number | null;
  };
  width: number;
  onSubmit(input: CreateTodoInput): Promise<void>;
  onCancel(): void;
}

type Field =
  | 'title'
  | 'description'
  | 'tags'
  | 'startTime'
  | 'endTime'
  | 'repeatInterval';

const NEXT_FIELD: Record<Field, Field> = {
  title: 'description',
  description: 'tags',
  tags: 'startTime',
  startTime: 'endTime',
  endTime: 'repeatInterval',
  repeatInterval: 'title',
};

function characterCount(value: string): number {
  return Array.from(value).length;
}

export function TodoForm({ mode, initial, width, onSubmit, onCancel }: TodoFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [tagsText, setTagsText] = useState(initial?.tags.join(', ') ?? '');
  const [startTimeText, setStartTimeText] = useState(
    initial?.startTime == null ? '' : displayTodoTime(initial.startTime),
  );
  const [endTimeText, setEndTimeText] = useState(
    initial?.endTime == null ? '' : displayTodoTime(initial.endTime),
  );
  const [repeatIntervalText, setRepeatIntervalText] = useState(
    initial?.repeatInterval === null || initial?.repeatInterval === undefined
      ? ''
      : String(initial.repeatInterval),
  );
  const [field, setField] = useState<Field>('title');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  useInput((_input, key) => {
    if (savingRef.current) {
      return;
    }
    if (key.ctrl || key.meta) {
      return;
    }
    if (key.escape) {
      onCancel();
      return;
    }
    if (key.tab || key.upArrow || key.downArrow) {
      setField((current) => NEXT_FIELD[current]);
      setError(null);
    }
  });

  const validateTitle = (value: string): string | null => {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return '标题不能为空';
    }
    if (characterCount(trimmed) > TODO_TITLE_MAX_LENGTH) {
      return `标题最多 ${TODO_TITLE_MAX_LENGTH} 个字符`;
    }
    return null;
  };

  const handleTitleSubmit = (value: string): void => {
    if (savingRef.current) {
      return;
    }
    const titleError = validateTitle(value);
    if (titleError !== null) {
      setError(titleError);
      return;
    }
    setError(null);
    setField('description');
  };

  const validateTags = (value: string): string | null => {
    const tags = splitTagText(value);
    for (const tag of tags) {
      if (isReservedTag(tag)) {
        return `标签「${tag}」是系统保留标签，不能手动设置`;
      }
      if (characterCount(tag) > TODO_TAG_MAX_LENGTH) {
        return `标签最多 ${TODO_TAG_MAX_LENGTH} 个字符`;
      }
    }
    if (tags.length > TODO_MAX_TAGS) {
      return `最多 ${TODO_MAX_TAGS} 个标签`;
    }
    return null;
  };

  const parseOptionalTime = (
    value: string,
    label: string,
  ): { value: string | null; error: string | null } => {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return { value: null, error: null };
    }
    const normalized = normalizeTodoTime(trimmed);
    if (normalized === null) {
      return {
        value: null,
        error: `${label}格式应为 YYYY-MM-DD HH:mm（按本机时区，精确到分）`,
      };
    }
    return { value: normalized, error: null };
  };

  const parseOptionalRepeatInterval = (
    value: string,
  ): { value: number | null; error: string | null } => {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return { value: null, error: null };
    }
    if (!/^\d+$/.test(trimmed)) {
      return {
        value: null,
        error: `循环间隔必须是 1 到 ${TODO_REPEAT_INTERVAL_MAX_DAYS} 之间的整数（天）`,
      };
    }
    const days = Number(trimmed);
    if (
      !Number.isSafeInteger(days) ||
      days < 1 ||
      days > TODO_REPEAT_INTERVAL_MAX_DAYS
    ) {
      return {
        value: null,
        error: `循环间隔必须是 1 到 ${TODO_REPEAT_INTERVAL_MAX_DAYS} 之间的整数（天）`,
      };
    }
    return { value: days, error: null };
  };

  const submit = async (): Promise<void> => {
    if (savingRef.current) {
      return;
    }

    const titleError = validateTitle(title);
    if (titleError !== null) {
      setField('title');
      setError(titleError);
      return;
    }
    if (characterCount(description.trim()) > TODO_DESCRIPTION_MAX_LENGTH) {
      setField('description');
      setError(`描述最多 ${TODO_DESCRIPTION_MAX_LENGTH} 个字符`);
      return;
    }
    const tagsError = validateTags(tagsText);
    if (tagsError !== null) {
      setField('tags');
      setError(tagsError);
      return;
    }
    const startTime = parseOptionalTime(startTimeText, '开始时间');
    if (startTime.error !== null) {
      setField('startTime');
      setError(startTime.error);
      return;
    }
    const endTime = parseOptionalTime(endTimeText, '结束时间');
    if (endTime.error !== null) {
      setField('endTime');
      setError(endTime.error);
      return;
    }
    const repeatInterval = parseOptionalRepeatInterval(repeatIntervalText);
    if (repeatInterval.error !== null) {
      setField('repeatInterval');
      setError(repeatInterval.error);
      return;
    }
    if (
      repeatInterval.value !== null &&
      startTime.value === null &&
      endTime.value === null
    ) {
      setField('repeatInterval');
      setError('设置循环间隔前请填写开始时间或结束时间');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);

    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim(),
        tags: splitTagText(tagsText),
        startTime: startTime.value,
        endTime: endTime.value,
        repeatInterval: repeatInterval.value,
      });
    } catch (submitError) {
      savingRef.current = false;
      setSaving(false);
      setError(getErrorMessage(submitError));
    }
  };

  const handleChange = (setter: (value: string) => void, value: string): void => {
    setter(value);
    if (error !== null) {
      setError(null);
    }
  };

  const labelColor = (current: Field): string | undefined =>
    field === current ? 'cyan' : undefined;

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="cyan"
      paddingX={1}
      width={width}
    >
      <Text bold color="cyan">
        {mode === 'create' ? '新建 Todo' : '编辑 Todo'}
      </Text>

      <Box marginTop={1}>
        <Text color={labelColor('title')}>{field === 'title' ? '❯' : ' '}</Text>
        <Box width={7}>
          <Text color={labelColor('title')}>标题</Text>
        </Box>
        <LineInput
          value={title}
          onChange={(value) => handleChange(setTitle, value)}
          onSubmit={handleTitleSubmit}
          focus={!saving && field === 'title'}
          placeholder="要做什么？"
        />
      </Box>

      <Box>
        <Text color={labelColor('description')}>{field === 'description' ? '❯' : ' '}</Text>
        <Box width={7}>
          <Text color={labelColor('description')}>描述</Text>
        </Box>
        <LineInput
          value={description}
          onChange={(value) => handleChange(setDescription, value)}
          onSubmit={() => {
            void submit();
          }}
          focus={!saving && field === 'description'}
          placeholder="可选"
        />
      </Box>

      <Box>
        <Text color={labelColor('tags')}>{field === 'tags' ? '❯' : ' '}</Text>
        <Box width={7}>
          <Text color={labelColor('tags')}>标签</Text>
        </Box>
        <LineInput
          value={tagsText}
          onChange={(value) => handleChange(setTagsText, value)}
          onSubmit={() => {
            void submit();
          }}
          focus={!saving && field === 'tags'}
          placeholder="逗号分隔，可选"
        />
      </Box>

      <Box>
        <Text color={labelColor('startTime')}>{field === 'startTime' ? '❯' : ' '}</Text>
        <Box width={9}>
          <Text color={labelColor('startTime')}>开始时间</Text>
        </Box>
        <LineInput
          value={startTimeText}
          onChange={(value) => handleChange(setStartTimeText, value)}
          onSubmit={() => {
            void submit();
          }}
          focus={!saving && field === 'startTime'}
          placeholder="YYYY-MM-DD HH:mm，可选"
        />
      </Box>

      <Box>
        <Text color={labelColor('endTime')}>{field === 'endTime' ? '❯' : ' '}</Text>
        <Box width={9}>
          <Text color={labelColor('endTime')}>结束时间</Text>
        </Box>
        <LineInput
          value={endTimeText}
          onChange={(value) => handleChange(setEndTimeText, value)}
          onSubmit={() => {
            void submit();
          }}
          focus={!saving && field === 'endTime'}
          placeholder="YYYY-MM-DD HH:mm，可选"
        />
      </Box>

      <Box>
        <Text color={labelColor('repeatInterval')}>
          {field === 'repeatInterval' ? '❯' : ' '}
        </Text>
        <Box width={9}>
          <Text color={labelColor('repeatInterval')}>循环间隔</Text>
        </Box>
        <LineInput
          value={repeatIntervalText}
          onChange={(value) => handleChange(setRepeatIntervalText, value)}
          onSubmit={() => {
            void submit();
          }}
          focus={!saving && field === 'repeatInterval'}
          placeholder="整数天数，可选"
        />
      </Box>

      <Box marginTop={1}>
        {error !== null ? (
          <Text color="red">{error}</Text>
        ) : saving ? (
          <Text color="yellow">保存中…</Text>
        ) : (
          <Text dimColor>
            Tab/↑↓ 切换字段 · Enter {field === 'title' ? '下一项' : '保存'} · Esc 取消
          </Text>
        )}
      </Box>

      <Box marginTop={1}>
        <Box flexDirection="column">
          <Text dimColor>
            {mode === 'create'
              ? '时间可留空，按本机时区输入；设置循环间隔需填写开始或结束时间。'
              : '完成状态请在列表中切换；有循环间隔的 Todo 完成时会自动顺延。'}
          </Text>
          <Text dimColor>
            系统标签（完成的、未完成的、循环的、过期的、未开始的）由系统自动维护。
          </Text>
        </Box>
      </Box>
    </Box>
  );
}
