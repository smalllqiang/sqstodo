import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from 'ink-testing-library';
import {
  addDaysToTodoTime,
  type CreateTodoInput,
  type Todo,
  type TodoFilter,
  type UpdateTodoInput,
} from '../src/domain/todo.js';
import { App } from '../src/tui/App.js';
import type { TodoApi } from '../src/tui/api-client.js';
import { filterTodos } from '../src/tui/format.js';

type View = ReturnType<typeof render>;

class FakeTodoApi implements TodoApi {
  readonly todos: Todo[] = [];
  failNextList = false;
  private nextId = 1;

  async list(filter: TodoFilter = 'all'): Promise<Todo[]> {
    if (this.failNextList) {
      this.failNextList = false;
      throw new Error('后端暂时不可用');
    }
    return filterTodos(this.todos, filter).map((todo) => ({ ...todo }));
  }

  seed(todos: Todo[]): void {
    for (const todo of todos) {
      this.todos.push(todo);
      this.nextId = Math.max(this.nextId, todo.id + 1);
    }
  }

  async create(input: CreateTodoInput): Promise<Todo> {
    const now = '2026-01-01T00:00:00.000Z';
    const todo: Todo = {
      id: this.nextId++,
      title: input.title,
      description: input.description,
      completed: false,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      repeatInterval: input.repeatInterval ?? null,
      tags: [...(input.tags ?? [])],
      createdAt: now,
      updatedAt: now,
    };
    this.todos.unshift(todo);
    return { ...todo };
  }

  async update(id: number, input: UpdateTodoInput): Promise<Todo> {
    const index = this.todos.findIndex((todo) => todo.id === id);
    const current = this.todos[index];
    if (index < 0 || current === undefined) {
      throw new Error('Todo 不存在');
    }
    const startTime =
      input.startTime === undefined ? current.startTime : input.startTime;
    const endTime = input.endTime === undefined ? current.endTime : input.endTime;
    const repeatInterval =
      input.repeatInterval === undefined
        ? current.repeatInterval
        : input.repeatInterval;
    const completed = input.completed ?? current.completed;
    const updatesRecurrence =
      input.completed === true && repeatInterval !== null;
    const updated: Todo = {
      ...current,
      title: input.title ?? current.title,
      description: input.description ?? current.description,
      completed: updatesRecurrence ? false : completed,
      startTime:
        updatesRecurrence && startTime !== null
          ? addDaysToTodoTime(startTime, repeatInterval)
          : startTime,
      endTime:
        updatesRecurrence && endTime !== null
          ? addDaysToTodoTime(endTime, repeatInterval)
          : endTime,
      repeatInterval,
      tags: input.tags === undefined ? current.tags : [...input.tags],
    };
    this.todos[index] = updated;
    return { ...updated };
  }

  async delete(id: number): Promise<void> {
    const index = this.todos.findIndex((todo) => todo.id === id);
    if (index < 0) {
      throw new Error('Todo 不存在');
    }
    this.todos.splice(index, 1);
  }
}

function stripAnsi(frame: string): string {
  return frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
}

async function waitFor(
  view: View,
  predicate: (frame: string) => boolean,
  description: string,
): Promise<string> {
  const deadline = Date.now() + 2000;
  let frame = '';
  while (Date.now() < deadline) {
    frame = stripAnsi(view.lastFrame() ?? '');
    if (predicate(frame)) {
      return frame;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`等待 ${description} 超时，最后一帧：\n${frame}`);
}

async function waitForText(view: View, text: string): Promise<string> {
  return waitFor(view, (frame) => frame.includes(text), text);
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

test('TUI adds, toggles, edits, filters and deletes todos', async () => {
  const api = new FakeTodoApi();
  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitForText(view, '还没有 Todo，按 a 新增一个');
    assert.match(stripAnsi(view.lastFrame() ?? ''), /全部 0/);

    // Add the first todo, leaving the description empty.
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('第一项');
    await waitForText(view, '第一项');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('\r');
    await waitForText(view, '已新增待办');
    assert.equal(api.todos.length, 1);
    assert.equal(api.todos[0]?.title, '第一项');
    assert.equal(api.todos[0]?.description, '');

    // Toggle the selected todo.
    view.stdin.write(' ');
    await waitForText(view, '已标记为完成');
    assert.equal(api.todos[0]?.completed, true);

    // Add a second todo and edit both fields with Tab.
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('第二项');
    await waitForText(view, '第二项');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('\r');
    await waitForText(view, '已新增待办');
    assert.equal(api.todos[0]?.title, '第二项');

    view.stdin.write('e');
    await waitForText(view, '编辑 Todo');
    await waitForText(view, '第二项');
    view.stdin.write(' 改');
    await waitForText(view, '第二项 改');
    view.stdin.write('\t');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('新描述');
    await waitForText(view, '新描述');
    view.stdin.write('\r');
    await waitForText(view, '已保存修改');
    assert.equal(api.todos[0]?.title, '第二项 改');
    assert.equal(api.todos[0]?.description, '新描述');
    assert.equal(api.todos[0]?.completed, false);

    // Cancel a delete.
    view.stdin.write('d');
    await waitForText(view, '删除 Todo');
    await waitForText(view, 'y / Enter 确认');
    view.stdin.write('n');
    await waitFor(view, (frame) => !frame.includes('删除 Todo') && frame.includes('第二项 改'), '取消删除');
    assert.equal(api.todos.length, 2);

    // Confirm a delete.
    view.stdin.write('d');
    await waitForText(view, '删除 Todo');
    view.stdin.write('y');
    await waitFor(view, (frame) => frame.includes('已删除：第二项 改') && frame.includes('第一项'), '确认删除');
    assert.deepEqual(api.todos.map((todo) => todo.title), ['第一项']);

    // Filter to active (the remaining todo is completed, so the list is empty).
    view.stdin.write('\u001b[C');
    await waitFor(view, (frame) => frame.includes('当前筛选下没有 Todo') && frame.includes('待办 0'), '待办筛选');

    // Filter to completed; the remaining todo is visible. Toggle it back and it leaves the view.
    view.stdin.write('\u001b[C');
    await waitFor(view, (frame) => frame.includes('第一项') && !frame.includes('当前筛选下没有 Todo'), '已完成筛选');
    view.stdin.write(' ');
    await waitFor(
      view,
      (frame) => frame.includes('已恢复为待办') && frame.includes('当前筛选下没有 Todo'),
      '在已完成筛选中恢复待办',
    );
    assert.equal(api.todos[0]?.completed, false);

    // Move left back to the active filter; the restored todo is visible again.
    view.stdin.write('\u001b[D');
    await waitForText(view, '第一项');
    assert.match(stripAnsi(view.lastFrame() ?? ''), /待办 1/);
  } finally {
    view.unmount();
  }
});

test('TUI rejects an empty title and cancels the form with Escape', async () => {
  const api = new FakeTodoApi();
  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitForText(view, '还没有 Todo，按 a 新增一个');
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('\r');
    await waitForText(view, '标题不能为空');
    assert.equal(api.todos.length, 0);

    view.stdin.write('\u001b');
    await waitFor(view, (frame) => !frame.includes('新建 Todo') && frame.includes('还没有 Todo'), 'Esc 取消表单');
    assert.equal(api.todos.length, 0);
  } finally {
    view.unmount();
  }
});

test('TUI waits for a successful initial load before allowing mutations', async () => {
  const api = new FakeTodoApi();
  api.seed([
    {
      id: 1,
      title: '既有待办 A',
      description: '',
      completed: false,
      startTime: null,
      endTime: null,
      repeatInterval: null,
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 2,
      title: '既有待办 B',
      description: '',
      completed: true,
      startTime: null,
      endTime: null,
      repeatInterval: null,
      tags: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  api.failNextList = true;

  const view = render(<App api={api} apiBaseUrl="http://example.test" />);
  try {
    await waitForText(view, '加载失败：后端暂时不可用');
    await waitForText(view, '列表加载失败，按 r 重试');

    // Creating must stay blocked until the list has loaded successfully.
    view.stdin.write('a');
    await sleep(50);
    assert.ok(!stripAnsi(view.lastFrame() ?? '').includes('新建 Todo'));
    assert.equal(api.todos.length, 2);

    // Retrying loads the existing todos; then creating is allowed and keeps them visible.
    view.stdin.write('r');
    await waitFor(
      view,
      (frame) => frame.includes('既有待办 A') && frame.includes('既有待办 B') && frame.includes('全部 2'),
      '刷新后显示既有待办',
    );
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('新增的待办');
    await waitForText(view, '新增的待办');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('\r');
    await waitFor(
      view,
      (frame) => frame.includes('已新增待办') && frame.includes('全部 3') && frame.includes('既有待办 A'),
      '新增后保留既有待办',
    );
    assert.deepEqual(api.todos.map((todo) => todo.title), ['新增的待办', '既有待办 A', '既有待办 B']);
  } finally {
    view.unmount();
  }
});

test('TUI ignores Ctrl shortcuts in the list and form', async () => {
  const api = new FakeTodoApi();
  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitForText(view, '还没有 Todo，按 a 新增一个');

    // Ctrl+A must not open the create form.
    view.stdin.write('\u0001');
    await sleep(50);
    assert.ok(!stripAnsi(view.lastFrame() ?? '').includes('新建 Todo'));

    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('abc');
    await waitForText(view, 'abc');

    // Ctrl+A/E/U must not insert stray letters into the title.
    view.stdin.write('\u0001');
    view.stdin.write('\u0005');
    view.stdin.write('\u0015');
    await sleep(30);
    view.stdin.write('X');
    await waitForText(view, 'abcX');

    // Exercise cursor movement, Delete and Backspace: abcX -> abYcX -> abYX -> abX -> abZX.
    view.stdin.write('\u001b[D');
    await sleep(20);
    view.stdin.write('\u001b[D');
    await sleep(20);
    view.stdin.write('Y');
    await waitForText(view, 'abYcX');
    view.stdin.write('\u001b[3~');
    await waitForText(view, 'abYX');
    view.stdin.write('\u007f');
    await waitForText(view, 'abX');
    view.stdin.write('Z');
    await waitForText(view, 'abZX');

    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('\r');
    await waitForText(view, '已新增待办');
    assert.equal(api.todos[0]?.title, 'abZX');

    // Ctrl+D in the list must not open the delete confirmation.
    view.stdin.write('\u0004');
    await sleep(50);
    assert.ok(!stripAnsi(view.lastFrame() ?? '').includes('删除 Todo'));
    assert.equal(api.todos.length, 1);
  } finally {
    view.unmount();
  }
});

test('TUI adds, edits, displays and filters tags', async () => {
  const api = new FakeTodoApi();
  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitForText(view, '还没有 Todo，按 a 新增一个');

    // Create a todo and reach the tags field with Tab.
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('第一项');
    await waitForText(view, '第一项');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('工作, 紧急');
    await waitForText(view, '工作, 紧急');
    view.stdin.write('\r');
    await waitForText(view, '已新增待办');
    assert.deepEqual(api.todos[0]?.tags, ['工作', '紧急']);
    await waitForText(view, '#工作 #紧急');

    // Create a second todo with a different tag.
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('第二项');
    await waitForText(view, '第二项');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('生活');
    await waitForText(view, '生活');
    view.stdin.write('\r');
    await waitForText(view, '已新增待办');
    assert.deepEqual(api.todos[0]?.tags, ['生活']);

    // Select the first todo and append a tag while editing.
    view.stdin.write('j');
    await waitForText(view, '#工作 #紧急');
    view.stdin.write('e');
    await waitForText(view, '编辑 Todo');
    await waitForText(view, '工作, 紧急');
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write(', 加急');
    await waitForText(view, '工作, 紧急, 加急');
    view.stdin.write('\r');
    await waitForText(view, '已保存修改');
    assert.deepEqual(api.todos[1]?.tags, ['工作', '紧急', '加急']);
    await waitForText(view, '#工作 #紧急 #加急');

    // Cycle tag filters: 工作 -> 加急 -> 紧急 -> 生活 -> 全部.
    view.stdin.write('t');
    await waitFor(
      view,
      (frame) => frame.includes('第一项') && !frame.includes('第二项'),
      '按工作标签筛选',
    );
    view.stdin.write('t');
    await waitFor(
      view,
      (frame) => frame.includes('第一项') && !frame.includes('第二项'),
      '按加急标签筛选',
    );
    view.stdin.write('t');
    await waitFor(
      view,
      (frame) => frame.includes('第一项') && !frame.includes('第二项'),
      '按紧急标签筛选',
    );
    view.stdin.write('t');
    await waitFor(
      view,
      (frame) => frame.includes('第二项') && !frame.includes('第一项'),
      '按生活标签筛选',
    );
    view.stdin.write('t');
    await waitFor(
      view,
      (frame) => frame.includes('第一项') && frame.includes('第二项'),
      '取消标签筛选',
    );
  } finally {
    view.unmount();
  }
});

test('TUI applies and clears a boolean tag filter expression', async () => {
  const api = new FakeTodoApi();
  const timestamp = '2026-01-01T00:00:00.000Z';
  api.seed([
    {
      id: 1,
      title: '甲乙',
      description: '',
      completed: false,
      startTime: null,
      endTime: null,
      repeatInterval: null,
      tags: ['1', '2'],
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 2,
      title: '只有三',
      description: '',
      completed: false,
      startTime: null,
      endTime: null,
      repeatInterval: null,
      tags: ['3'],
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 3,
      title: '无标签',
      description: '',
      completed: false,
      startTime: null,
      endTime: null,
      repeatInterval: null,
      tags: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 4,
      title: '只有一',
      description: '',
      completed: false,
      startTime: null,
      endTime: null,
      repeatInterval: null,
      tags: ['1'],
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ]);

  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitFor(
      view,
      (frame) =>
        frame.includes('甲乙') &&
        frame.includes('只有三') &&
        frame.includes('无标签') &&
        frame.includes('只有一'),
      '加载全部待办',
    );

    // Apply (1 AND 2) OR (NOT 3): only the todo tagged 3 is excluded.
    view.stdin.write('f');
    await waitForText(view, 'Enter 应用');
    await waitForText(view, '(1 AND 2) OR (NOT 3)');
    view.stdin.write('(1 AND 2) OR (NOT 3)');
    await waitForText(view, '(1 AND 2) OR (NOT 3)');
    view.stdin.write('\r');
    await waitFor(
      view,
      (frame) =>
        frame.includes('已应用标签筛选') &&
        frame.includes('甲乙') &&
        frame.includes('无标签') &&
        frame.includes('只有一') &&
        !frame.includes('只有三'),
      '应用标签表达式筛选',
    );

    // An invalid expression keeps the filter screen open with an error.
    view.stdin.write('f');
    await waitForText(view, 'Enter 应用');
    view.stdin.write('1 AND');
    await waitForText(view, '1 AND');
    view.stdin.write('\r');
    await waitForText(view, '筛选表达式错误');
    assert.ok(stripAnsi(view.lastFrame() ?? '').includes('标签筛选'));

    // Escape cancels without changing the applied filter.
    view.stdin.write('\u001b');
    await waitFor(
      view,
      (frame) => frame.includes('甲乙') && !frame.includes('只有三') && !frame.includes('标签筛选'),
      '取消输入返回筛选结果',
    );

    // An empty expression clears the filter and shows every todo again.
    view.stdin.write('f');
    await waitForText(view, 'Enter 应用');
    view.stdin.write('\r');
    await waitFor(
      view,
      (frame) =>
        frame.includes('已清除标签筛选') &&
        frame.includes('只有三') &&
        frame.includes('甲乙'),
      '清除标签表达式筛选',
    );
  } finally {
    view.unmount();
  }
});

test('TUI creates a recurring todo and shifts its times when toggled complete', async () => {
  const api = new FakeTodoApi();
  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitForText(view, '还没有 Todo，按 a 新增一个');

    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('每周例会');
    await waitForText(view, '每周例会');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');

    // description -> tags -> startTime -> endTime -> repeatInterval
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('2026-12-19 09:00');
    await waitForText(view, '2026-12-19 09:00');
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('2026-12-20 21:00');
    await waitForText(view, '2026-12-20 21:00');
    view.stdin.write('\t');
    await sleep(20);
    view.stdin.write('7');
    await sleep(20);
    view.stdin.write('\r');
    await waitForText(view, '已新增待办');

    const created = api.todos[0];
    assert.equal(created?.startTime, '2026-12-19T09:00');
    assert.equal(created?.endTime, '2026-12-20T21:00');
    assert.equal(created?.repeatInterval, 7);
    await waitForText(view, '开始 2026-12-19 09:00 · 结束 2026-12-20 21:00 · 每 7 天');

    view.stdin.write(' ');
    await waitForText(view, '已按循环间隔顺延');
    assert.equal(api.todos[0]?.completed, false);
    assert.equal(api.todos[0]?.startTime, '2026-12-26T09:00');
    assert.equal(api.todos[0]?.endTime, '2026-12-27T21:00');
    await waitForText(view, '开始 2026-12-26 09:00 · 结束 2026-12-27 21:00 · 每 7 天');
    assert.match(stripAnsi(view.lastFrame() ?? ''), /已完成 0/);
  } finally {
    view.unmount();
  }
});

test('TUI rejects a repeat interval without start or end time', async () => {
  const api = new FakeTodoApi();
  const view = render(<App api={api} apiBaseUrl="http://example.test" />);

  try {
    await waitForText(view, '还没有 Todo，按 a 新增一个');
    view.stdin.write('a');
    await waitForText(view, '新建 Todo');
    view.stdin.write('缺时间');
    await waitForText(view, '缺时间');
    view.stdin.write('\r');
    await waitForText(view, 'Enter 保存');

    // description -> tags -> startTime -> endTime -> repeatInterval
    for (let index = 0; index < 4; index++) {
      view.stdin.write('\t');
      await sleep(20);
    }
    view.stdin.write('7');
    await sleep(20);
    view.stdin.write('\r');
    await waitForText(view, '设置循环间隔前请填写开始时间或结束时间');
    assert.equal(api.todos.length, 0);
  } finally {
    view.unmount();
  }
});
