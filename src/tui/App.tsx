import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import {
  TODO_FILTERS,
  type CreateTodoInput,
  type Todo,
  type TodoFilter,
} from '../domain/todo.js';
import type { TagExpression } from '../domain/tag-filter.js';
import type { TodoApi } from './api-client.js';
import { ConfirmDelete } from './ConfirmDelete.js';
import { TagFilterInput } from './TagFilterInput.js';
import { TodoForm } from './TodoForm.js';
import {
  FILTER_LABELS,
  collectTags,
  countTodos,
  filterTodos,
  formatTodoSchedule,
  getErrorMessage,
  truncateToWidth,
} from './format.js';

interface AppProps {
  api: TodoApi;
  apiBaseUrl: string;
}

type FormState =
  | { mode: 'create' }
  | { mode: 'edit'; todo: Todo };

const MAX_ITEM_WINDOW = 7;
// Borders, header, tabs, scroll hints, detail, status and key hints add up to
// 17 rows in the list screen.
const CHROME_ROWS = 17;

function useTerminalSize(): { columns: number; rows: number } {
  const [size, setSize] = useState({
    columns: process.stdout.columns ?? 80,
    rows: process.stdout.rows ?? 24,
  });

  useEffect(() => {
    const handleResize = (): void => {
      setSize({
        columns: process.stdout.columns ?? 80,
        rows: process.stdout.rows ?? 24,
      });
    };
    handleResize();
    process.stdout.on('resize', handleResize);
    return () => {
      process.stdout.off('resize', handleResize);
    };
  }, []);

  return size;
}

export function App({ api, apiBaseUrl }: AppProps) {
  const { exit } = useApp();
  const { columns, rows } = useTerminalSize();
  const frameWidth = Math.max(48, Math.min(columns, 100));
  const contentWidth = frameWidth - 4;
  const itemWindow = Math.max(1, Math.min(MAX_ITEM_WINDOW, rows - CHROME_ROWS));

  const [todos, setTodos] = useState<Todo[]>([]);
  const [filter, setFilter] = useState<TodoFilter>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [tagExpression, setTagExpression] = useState<{
    text: string;
    ast: TagExpression;
  } | null>(null);
  const [filterEditing, setFilterEditing] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Todo | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const loaded = await api.list('all');
        if (!cancelled) {
          setTodos(loaded);
          setLoading(false);
          setHasLoaded(true);
          setErrorMessage(null);
        }
      } catch (error) {
        if (!cancelled) {
          setLoading(false);
          setErrorMessage(`加载失败：${getErrorMessage(error)}`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [api]);

  const availableTags = useMemo(() => collectTags(todos), [todos]);
  const visibleTodos = useMemo(
    () => filterTodos(todos, filter, tagFilter, tagExpression?.ast ?? null),
    [todos, filter, tagFilter, tagExpression],
  );
  const counts = useMemo(() => countTodos(todos), [todos]);

  useEffect(() => {
    if (tagFilter !== null && !availableTags.includes(tagFilter)) {
      setTagFilter(null);
    }
  }, [availableTags, tagFilter]);

  const foundIndex = visibleTodos.findIndex((todo) => todo.id === selectedId);
  const selectedIndex =
    foundIndex >= 0 ? foundIndex : visibleTodos.length > 0 ? 0 : -1;
  const selectedTodo = selectedIndex >= 0 ? visibleTodos[selectedIndex] ?? null : null;
  const effectiveSelectedId = selectedTodo?.id ?? null;

  useEffect(() => {
    if (effectiveSelectedId !== selectedId) {
      setSelectedId(effectiveSelectedId);
    }
  }, [effectiveSelectedId, selectedId]);

  const windowStart = Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(itemWindow / 2),
      visibleTodos.length - itemWindow,
    ),
  );
  const windowEnd = Math.min(visibleTodos.length, windowStart + itemWindow);
  const windowTodos = visibleTodos.slice(windowStart, windowEnd);

  const refresh = async (): Promise<void> => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const loaded = await api.list('all');
      setTodos(loaded);
      setHasLoaded(true);
      setErrorMessage(null);
      setNotice('已刷新');
    } catch (error) {
      setErrorMessage(`刷新失败：${getErrorMessage(error)}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const toggleSelected = async (): Promise<void> => {
    if (selectedTodo === null || busyRef.current) {
      return;
    }

    const todo = selectedTodo;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    setErrorMessage(null);
    try {
      const updated = await api.update(todo.id, { completed: !todo.completed });
      setTodos((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (todo.repeatInterval !== null && !todo.completed && !updated.completed) {
        setNotice('已按循环间隔顺延');
      } else {
        setNotice(updated.completed ? '已标记为完成' : '已恢复为待办');
      }
    } catch (error) {
      setErrorMessage(`更新失败：${getErrorMessage(error)}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const changeFilter = (delta: number): void => {
    const currentIndex = TODO_FILTERS.indexOf(filter);
    const nextIndex = (currentIndex + delta + TODO_FILTERS.length) % TODO_FILTERS.length;
    const nextFilter = TODO_FILTERS[nextIndex];
    if (nextFilter !== undefined) {
      setFilter(nextFilter);
    }
  };

  const cycleTagFilter = (): void => {
    if (availableTags.length === 0) {
      return;
    }
    setTagExpression(null);
    const currentPosition =
      tagFilter === null ? 0 : availableTags.indexOf(tagFilter) + 1;
    const nextPosition = (currentPosition + 1) % (availableTags.length + 1);
    const nextTag = nextPosition === 0 ? null : availableTags[nextPosition - 1] ?? null;
    setTagFilter(nextTag);
  };

  const moveSelection = (delta: number): void => {
    if (visibleTodos.length === 0) {
      return;
    }
    const currentIndex =
      selectedIndex >= 0 ? selectedIndex : 0;
    const nextIndex = Math.max(
      0,
      Math.min(visibleTodos.length - 1, currentIndex + delta),
    );
    const nextTodo = visibleTodos[nextIndex];
    if (nextTodo !== undefined) {
      setSelectedId(nextTodo.id);
    }
  };

  const handleFormSubmit = async (input: CreateTodoInput): Promise<void> => {
    if (form === null) {
      return;
    }

    if (form.mode === 'create') {
      const created = await api.create(input);
      setTodos((current) => [created, ...current.filter((todo) => todo.id !== created.id)]);
      setFilter('all');
      setTagFilter(null);
      setTagExpression(null);
      setSelectedId(created.id);
      setForm(null);
      setErrorMessage(null);
      setNotice('已新增待办');
      return;
    }

    const updated = await api.update(form.todo.id, {
      title: input.title,
      description: input.description,
      tags: input.tags,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      repeatInterval: input.repeatInterval ?? null,
    });
    setTodos((current) =>
      current.map((todo) => (todo.id === updated.id ? updated : todo)),
    );
    setForm(null);
    setErrorMessage(null);
    setNotice('已保存修改');
  };

  const handleDeleteConfirm = async (todo: Todo): Promise<void> => {
    await api.delete(todo.id);
    setTodos((current) => current.filter((item) => item.id !== todo.id));
    setDeleteTarget(null);
    setErrorMessage(null);
    setNotice(`已删除：${truncateToWidth(todo.title, 24)}`);
  };

  useInput((input, key) => {
    if (form !== null || deleteTarget !== null || filterEditing) {
      return;
    }
    if (key.ctrl || key.meta) {
      return;
    }

    if (input === 'q' || input === 'Q') {
      exit();
      return;
    }
    if (loading || busy || busyRef.current) {
      return;
    }

    if (key.upArrow || input === 'k') {
      moveSelection(-1);
      return;
    }
    if (key.downArrow || input === 'j') {
      moveSelection(1);
      return;
    }
    if (key.leftArrow) {
      changeFilter(-1);
      return;
    }
    if (key.rightArrow) {
      changeFilter(1);
      return;
    }
    if (input === ' ') {
      if (!hasLoaded) {
        return;
      }
      void toggleSelected();
      return;
    }
    if (input === 'a' || input === 'A') {
      if (!hasLoaded) {
        return;
      }
      setNotice(null);
      setErrorMessage(null);
      setForm({ mode: 'create' });
      return;
    }
    if (input === 'e' || input === 'E') {
      if (hasLoaded && selectedTodo !== null) {
        setNotice(null);
        setErrorMessage(null);
        setForm({ mode: 'edit', todo: selectedTodo });
      }
      return;
    }
    if (input === 'd' || input === 'D') {
      if (hasLoaded && selectedTodo !== null) {
        setNotice(null);
        setErrorMessage(null);
        setDeleteTarget(selectedTodo);
      }
      return;
    }
    if (input === 'r' || input === 'R') {
      void refresh();
      return;
    }
    if (input === 't' || input === 'T') {
      if (hasLoaded) {
        cycleTagFilter();
      }
      return;
    }
    if (input === 'f' || input === 'F') {
      if (hasLoaded) {
        setNotice(null);
        setErrorMessage(null);
        setFilterEditing(true);
      }
    }
  });

  if (filterEditing) {
    return (
      <TagFilterInput
        width={frameWidth}
        onSubmit={(expression, text) => {
          if (expression === null) {
            setTagExpression(null);
          } else {
            setTagExpression({ text, ast: expression });
            setTagFilter(null);
          }
          setFilterEditing(false);
          setErrorMessage(null);
          setNotice(expression === null ? '已清除标签筛选' : '已应用标签筛选');
        }}
        onCancel={() => setFilterEditing(false)}
      />
    );
  }

  if (form !== null) {
    return (
      <TodoForm
        key={form.mode === 'edit' ? `edit-${form.todo.id}` : 'create'}
        mode={form.mode}
        initial={
          form.mode === 'edit'
            ? {
                title: form.todo.title,
                description: form.todo.description,
                tags: form.todo.tags,
                startTime: form.todo.startTime,
                endTime: form.todo.endTime,
                repeatInterval: form.todo.repeatInterval,
              }
            : undefined
        }
        width={frameWidth}
        onSubmit={handleFormSubmit}
        onCancel={() => setForm(null)}
      />
    );
  }

  if (deleteTarget !== null) {
    return (
      <ConfirmDelete
        key={`delete-${deleteTarget.id}`}
        todo={deleteTarget}
        width={frameWidth}
        onConfirm={() => handleDeleteConfirm(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />
    );
  }

  const backendLabel = truncateToWidth(
    apiBaseUrl.replace(/^https?:\/\//, ''),
    Math.max(8, contentWidth - 11),
  );
  const titleWidth = Math.max(10, contentWidth - 5);
  const tags = selectedTodo?.tags ?? [];
  const tagsText =
    tags.length > 0 ? tags.map((tag) => `#${tag}`).join(' ') : '（无）';
  const description = selectedTodo?.description
    ? truncateToWidth(selectedTodo.description, Math.max(10, contentWidth - 8))
    : '（无）';
  const schedule = selectedTodo !== null ? formatTodoSchedule(selectedTodo) : '（无）';
  const hasSchedule =
    selectedTodo !== null &&
    (selectedTodo.startTime !== null ||
      selectedTodo.endTime !== null ||
      selectedTodo.repeatInterval !== null);
  const emptyMessage = loading
    ? '正在加载…'
    : !hasLoaded
      ? '列表加载失败，按 r 重试'
      : todos.length === 0
        ? '还没有 Todo，按 a 新增一个'
        : '当前筛选下没有 Todo';

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="cyan"
      paddingX={1}
      width={frameWidth}
    >
      <Box justifyContent="space-between">
        <Text bold color="cyan">
          SQS TODO
        </Text>
        <Text dimColor>{backendLabel}</Text>
      </Box>

      <Box marginTop={1} gap={2}>
        {TODO_FILTERS.map((item) => {
          const active = item === filter;
          return (
            <Text
              key={item}
              color={active ? 'cyan' : undefined}
              bold={active}
              inverse={active}
              dimColor={!active}
            >
              {` ${FILTER_LABELS[item]} ${counts[item]} `}
            </Text>
          );
        })}
        {tagFilter !== null ? (
          <Text color="magenta">
            {` #${truncateToWidth(tagFilter, Math.max(8, contentWidth - 20))} `}
          </Text>
        ) : null}
        {tagExpression !== null ? (
          <Text color="magenta">
            {` 筛选 ${truncateToWidth(tagExpression.text, Math.max(10, contentWidth - 28))} `}
          </Text>
        ) : null}
      </Box>

      <Box marginTop={1} flexDirection="column">
        <Text dimColor>
          {windowStart > 0 ? `↑ 上方还有 ${windowStart} 项` : ' '}
        </Text>
        <Box
          height={itemWindow}
          flexDirection="column"
          justifyContent={windowTodos.length === 0 ? 'center' : 'flex-start'}
          alignItems={windowTodos.length === 0 ? 'center' : 'stretch'}
        >
          {windowTodos.length === 0 ? (
            <Text dimColor>{emptyMessage}</Text>
          ) : (
            windowTodos.map((todo) => {
              const isSelected = todo.id === effectiveSelectedId;
              return (
                <Box key={todo.id}>
                  <Text color={isSelected ? 'cyan' : undefined} bold={isSelected}>
                    {isSelected ? '❯ ' : '  '}
                  </Text>
                  <Text color={todo.completed ? 'green' : undefined}>
                    {todo.completed ? '☑' : '☐'}
                  </Text>
                  <Text> </Text>
                  <Text
                    color={isSelected ? 'cyan' : todo.completed ? 'green' : undefined}
                    bold={isSelected}
                    strikethrough={todo.completed}
                  >
                    {truncateToWidth(todo.title, titleWidth)}
                  </Text>
                </Box>
              );
            })
          )}
        </Box>
        <Text dimColor>
          {windowEnd < visibleTodos.length
            ? `↓ 下方还有 ${visibleTodos.length - windowEnd} 项`
            : ' '}
        </Text>
      </Box>

      <Box marginTop={1} flexDirection="column">
        {selectedTodo !== null ? (
          <>
            <Text wrap="truncate-end">
              <Text bold>标签 </Text>
              <Text
                color={tags.length > 0 ? 'magenta' : undefined}
                dimColor={tags.length === 0}
              >
                {truncateToWidth(tagsText, Math.max(10, contentWidth - 5))}
              </Text>
            </Text>
            <Text wrap="truncate-end">
              <Text bold>描述 </Text>
              <Text dimColor>{description}</Text>
            </Text>
            <Text wrap="truncate-end">
              <Text bold>时间 </Text>
              <Text dimColor={!hasSchedule}>
                {truncateToWidth(schedule, Math.max(10, contentWidth - 5))}
              </Text>
            </Text>
          </>
        ) : (
          <>
            <Text> </Text>
            <Text> </Text>
            <Text> </Text>
          </>
        )}
      </Box>

      <Box marginTop={1}>
        {errorMessage !== null ? (
          <Text color="red">{truncateToWidth(errorMessage, contentWidth)}</Text>
        ) : busy ? (
          <Text color="yellow">处理中…</Text>
        ) : notice !== null ? (
          <Text color="green">{truncateToWidth(notice, contentWidth)}</Text>
        ) : (
          <Text> </Text>
        )}
      </Box>

      <Box marginTop={1} flexDirection="column">
        <Text dimColor>↑↓ 选择 · ←→ 状态 · t 标签 · f 表达式</Text>
        <Text dimColor>a 新增 · e 编辑 · d 删除 · r 刷新 · q 退出</Text>
      </Box>
    </Box>
  );
}
