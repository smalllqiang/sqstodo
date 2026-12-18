# SQS TODO

一个使用 **TypeScript** 编写的命令行 Todo 工具：后端提供基于 **SQLite** 的 Todo CRUD HTTP API，前端是一个用 **Ink（React）** 实现的简易终端界面（TUI）。

TUI 通过 HTTP API 访问后端，不直接读写数据库，因此既可以一条命令同时启动后端和 TUI，也可以把后端和 TUI 分在两个终端运行。

## 功能

- Todo 的新增、查询、修改、删除（CRUD）
- 标签（tags）：可为 Todo 添加多个标签，支持按标签循环筛选、布尔表达式筛选和标签统计
- 系统保留标签：`完成的`、`未完成的`、`循环的`、`过期的`、`未开始的` 由系统自动维护，用户不能手动修改，但和普通标签一样参与筛选与统计
- 时间计划：可选设置开始时间、结束时间和循环间隔；带循环间隔的 Todo 完成后自动顺延到下一次
- SQLite 持久化，默认数据库文件为 `data/todos.db`
- TUI 中支持新增、编辑、切换完成状态、设置时间计划、删除（带确认）、标签筛选（单标签与布尔表达式）、刷新；完成状态通过 `完成的` / `未完成的` 标签体现，不再作为主要筛选页签
- TUI 可连接本机或远程后端（`TODO_API_URL`）
- 后端参数校验和统一的 JSON 错误格式
- 列表分页窗口：条目较多时自动滚动，并提示上方/下方剩余项数

## 技术栈

- Node.js >= 22.13（使用已无需实验性标志的内置 `node:sqlite`，无需编译原生 SQLite 模块；Node 24 下不会输出 `ExperimentalWarning`）
- TypeScript 5.9，ESM
- Node.js 内置 `node:http`，无 Web 框架
- Ink 8 + React 19（文本输入框为项目内自实现的 `LineInput`）
- 测试使用 Node.js 内置的测试运行器（`node:test`）、`tsx` 和 `ink-testing-library`

## 快速开始

```bash
npm install
npm start
```

`npm start` 会：

1. 在 `127.0.0.1:3000` 启动内嵌 HTTP 后端；
2. 使用 `data/todos.db` 作为 SQLite 数据库；
3. 打开 TUI。按 `q` 退出后，内嵌后端也会一起关闭。

`npm start` 需要交互式终端；在 CI 或其他无 TTY 环境中，请使用 `npm run server` 只启动后端。

### 分开运行后端和 TUI

终端 A：

```bash
npm run server
```

终端 B：

```bash
npm run tui
```

`tui` 默认连接 `http://127.0.0.1:3000`。后端使用了其他端口时，指定 `TODO_API_URL`：

```bash
TODO_PORT=3001 npm run server
# 另一个终端
TODO_API_URL=http://127.0.0.1:3001 npm run tui
```

## TUI 按键

| 按键 | 作用 |
| --- | --- |
| `↑` / `↓`（或 `k` / `j`） | 在列表中移动 |
| `t` | 在所有标签（含系统保留标签）之间循环筛选（回到“全部标签”为止） |
| `f` | 打开标签表达式筛选输入框 |
| `空格` | 切换选中 Todo 的完成状态（自动切换 `完成的` / `未完成的` 标签） |
| `a` | 新增 Todo |
| `e` | 编辑选中的 Todo（标题、描述、标签、开始时间、结束时间和循环间隔） |
| `d` | 删除选中的 Todo，需要再次确认 |
| `r` | 从后端重新加载列表 |
| `q` | 退出 TUI |

在新增/编辑表单中：

| 按键 | 作用 |
| --- | --- |
| `Tab` / `↑` / `↓` | 在标题、描述、标签、开始时间、结束时间、循环间隔字段间切换 |
| `←` / `→`、`Home` / `End` | 在输入框内移动光标 |
| `Backspace` / `Delete` | 删除光标前/后的字符 |
| `Enter` | 在标题字段进入描述字段；在其他字段保存（其余字段可用 `Tab` 访问） |
| `Esc` | 取消并返回列表 |

在删除确认框中，`y` 或 `Enter` 确认删除，`n` 或 `Esc` 取消。

### 标签表达式筛选

按 `f` 打开筛选输入框，输入标签表达式后按 `Enter` 应用；`Esc` 取消并保留原有筛选，留空后按 `Enter` 清除筛选。

表达式语法与 SQL 布尔条件一致，支持 `(`、`)`、`AND`、`OR`、`NOT`（关键字不区分大小写），运算符优先级为 `NOT` > `AND` > `OR`：

```text
(1 AND 2) OR (NOT 3)
```

上述表达式表示：带有标签 `1` 和标签 `2`，或者不带标签 `3` 的 Todo。标签名按空白和括号分词，因此包含空白、括号或 `AND` / `OR` / `NOT` 的标签无法在表达式中使用（仍可用 `t` 循环筛选）。表达式筛选与 `t` 的单标签循环筛选互斥，使用其中一个会清除另一个。

标签字段使用逗号（半角 `,` 或全角 `，`）分隔，例如 `工作, 紧急`。首尾空白会被去除，空标签和重复标签会被忽略。

### 系统保留标签

以下标签由系统自动添加和移除，用户不能手动添加、删除或修改；除此之外，它们与普通标签完全一样，会出现在 Todo 的 `tags`、标签统计和标签筛选中：

| 标签 | 何时存在 |
| --- | --- |
| `完成的` | Todo 已完成时 |
| `未完成的` | Todo 未完成时 |
| `循环的` | 设置了循环间隔时 |
| `过期的` | 设置了结束时间且结束时间早于当前时间时 |
| `未开始的` | 设置了开始时间且开始时间晚于当前时间时 |

`完成的` 与 `未完成的` 互斥，并且总是有且只有一个；其余标签按条件独立出现。例如一个尚未开始、设置了循环间隔的未完成 Todo 会带有 `未完成的`、`循环的`、`未开始的`。系统标签排在用户标签之后；新增或编辑 Todo 时提交这些保留标签会返回校验错误，TUI 的编辑表单也不会把系统标签放进可编辑的标签输入框。

因为 `完成的` / `未完成的` 已经成为普通标签，TUI 不再提供按完成状态切换的主筛选页签；需要时可以用 `t` 循环筛选或按 `f` 输入 `完成的`、`未完成的` 等标签表达式。

### 开始时间、结束时间和循环间隔

开始时间、结束时间和循环间隔都是可选的：

- 开始时间和结束时间精确到分，TUI 中输入 `YYYY-MM-DD HH:mm`（例如 `2026-12-19 09:00`）；API 还接受 `YYYY-MM-DDTHH:mm` 和 `YYYYMMDDHHmm`，统一保存为 `YYYY-MM-DDTHH:mm`（不带时区的本地时间）
- 循环间隔是正整数天数（1 到 36500），TUI 中直接填写天数
- 设置循环间隔时，开始时间和结束时间至少要填写一个；两者都为空时不能设置循环间隔

带循环间隔的 Todo 被完成时不会变为完成状态（仍保留 `未完成的` 和 `循环的` 标签），而是把循环间隔直接加到已有的时间上：

```text
循环间隔 7 天
开始时间 2026-12-19 09:00，结束时间 2026-12-20 21:00
完成后
开始时间 2026-12-26 09:00，结束时间 2026-12-27 21:00
```

只设置了开始时间或结束时间时，只顺延存在的那一个。TUI 中按 `空格` 完成这类 Todo 后会提示“已按循环间隔顺延”。

说明：

- 输入框会忽略 `Ctrl+A`、`Ctrl+E`、`Ctrl+U` 等 Ctrl 组合键，不会把其中的字母插入文本。
- 首次加载失败时，界面会显示“列表加载失败，按 r 重试”，在成功加载列表前不会执行新增、编辑、删除或切换完成状态，避免用空列表覆盖服务端已有数据。
- TUI 的 HTTP 请求有 10 秒超时；超时或失败后可按 `r` 重试。
- 使用 `q` 或终端 `Ctrl+C` 退出时，退出码为 `0`；收到外部 `SIGINT` / `SIGTERM` 时会先恢复终端，再关闭后端和 SQLite，退出码分别为 `130` / `143`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TODO_HOST` | `127.0.0.1` | 后端监听地址 |
| `TODO_PORT` | `3000` | 后端监听端口 |
| `TODO_DB_PATH` | `data/todos.db` | SQLite 数据库文件路径 |
| `TODO_API_URL` | `http://127.0.0.1:3000` | 仅 `tui` 命令使用，指定要连接的后端地址；可以带路径前缀，但不能带查询参数或 `#` 片段 |

默认只监听本机回环地址。项目目前没有鉴权和权限控制，如果改成监听 `0.0.0.0` 或对外暴露端口，请自行放在可信网络或带鉴权的反向代理之后。

## HTTP API

所有 JSON 响应都使用 `Content-Type: application/json; charset=utf-8` 并带有 `Cache-Control: no-store`。`createdAt` / `updatedAt` 是 UTC 的 ISO 8601 字符串；`startTime` / `endTime` 是不带时区的本地时间，格式为 `YYYY-MM-DDTHH:mm`（精确到分）。

### 接口一览

| 方法与路径 | 说明 | 成功状态码 |
| --- | --- | --- |
| `GET /health` | 健康检查，返回 `{ "status": "ok" }` | 200 |
| `GET /api/todos` | 列出 Todo；可用 `?tag=标签` 筛选（含系统保留标签） | 200 |
| `GET /api/todos?status=active` | 兼容旧接口的状态筛选，可选 `all\|active\|completed`；主要筛选方式已改为标签 | 200 |
| `GET /api/tags` | 列出所有标签及其使用数量 | 200 |
| `POST /api/todos` | 新增 Todo | 201 |
| `GET /api/todos/:id` | 获取单个 Todo | 200 |
| `PATCH /api/todos/:id` | 修改 Todo 的任意部分字段 | 200 |
| `DELETE /api/todos/:id` | 删除 Todo | 204（无响应体） |

列表按创建时间倒序返回；同一毫秒创建的多条记录按 id 倒序。`GET /api/todos` 的响应格式：

```json
{
  "todos": [
    {
      "id": 1,
      "title": "买牛奶",
      "description": "两盒",
      "completed": false,
      "startTime": "2026-12-19T09:00",
      "endTime": "2026-12-20T21:00",
      "repeatInterval": 7,
      "tags": ["生活", "未完成的"],
      "createdAt": "2026-12-18T17:58:16.196Z",
      "updatedAt": "2026-12-18T17:58:16.196Z"
    }
  ]
}
```

其余成功响应直接返回 Todo 对象；`POST` 还会带 `Location: /api/todos/:id` 响应头。

### 创建 Todo

`POST /api/todos` 的请求体：

```json
{
  "title": "买牛奶",
  "description": "两盒",
  "startTime": "2026-12-19 09:00",
  "endTime": "2026-12-20 21:00",
  "repeatInterval": 7,
  "tags": ["生活", "紧急"]
}
```

- `title` 必填，字符串，去除首尾空白后不能为空，最多 200 个字符（按 Unicode 码点计数）
- `description` 可选，字符串，默认空字符串，去除首尾空白后最多 2000 个字符
- `tags` 可选，字符串数组，默认空数组；每个标签去除首尾空白后不能为空、最多 50 个字符，去重后最多 20 个标签，顺序保持不变；不能提交系统保留标签（`完成的`、`未完成的`、`循环的`、`过期的`、`未开始的`），系统标签会自动追加在用户标签之后
- `startTime` 可选，字符串或 `null`，开始时间，精确到分
- `endTime` 可选，字符串或 `null`，结束时间，精确到分
- `repeatInterval` 可选，正整数或 `null`，循环间隔天数（1 到 36500）；不设置时为 `null`
- 时间可写成 `YYYY-MM-DD HH:mm`、`YYYY-MM-DDTHH:mm` 或 `YYYYMMDDHHmm`，响应中统一为 `YYYY-MM-DDTHH:mm`
- 设置 `repeatInterval` 时 `startTime` 和 `endTime` 至少要有一个，否则返回校验错误
- 不接受未列出的字段

### 修改 Todo

`PATCH /api/todos/:id` 的请求体可以包含以下任意字段，至少提供一个：

```json
{
  "title": "买两盒牛奶",
  "description": "全脂",
  "completed": true,
  "startTime": "2026-12-19 09:00",
  "endTime": null,
  "repeatInterval": 7,
  "tags": ["生活", "已完成采购"]
}
```

- 未提供的字段保持不变
- `completed` 必须是布尔值
- `tags` 会整体替换原有的用户标签；传 `[]` 可清空用户标签；系统保留标签始终由系统自动维护，不能通过该字段添加或删除
- `startTime` / `endTime` 传 `null` 可清空对应时间，传字符串会覆盖原时间
- `repeatInterval` 传 `null` 可取消循环，传正整数表示每 N 天循环一次
- 带循环间隔的 Todo 收到 `completed: true` 时，不会变为已完成，而是把 `repeatInterval` 天直接加到已有的开始/结束时间上，响应中的 `completed` 仍为 `false`
- 不接受未列出的字段，空对象 `{}` 会被拒绝

`GET /api/tags` 的响应按使用数量倒序、标签名升序排列：

```json
{
  "tags": [
    { "tag": "未完成的", "count": 2 },
    { "tag": "生活", "count": 2 },
    { "tag": "紧急", "count": 1 }
  ]
}
```

系统保留标签也会计入这里，并可以像普通标签一样通过 `GET /api/todos?tag=未完成的` 或 TUI 的标签表达式筛选。

### 错误格式

错误响应统一为：

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "请求参数不合法：标题不能为空",
    "details": {
      "title": "标题不能为空"
    }
  }
}
```

常见状态码与错误码：

| HTTP 状态码 | 错误码 | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 字段缺失、类型错误、超长、未知字段、非法 `status`、提交系统保留标签 |
| 400 | `INVALID_JSON` | 请求体为空或不是合法 JSON |
| 400 | `INVALID_REQUEST` | 读取请求体失败 |
| 404 | `NOT_FOUND` | Todo 或路由不存在 |
| 405 | `METHOD_NOT_ALLOWED` | 方法不支持，响应带 `Allow` 头 |
| 413 | `PAYLOAD_TOO_LARGE` | 请求体超过 1 MiB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 写请求的 `Content-Type` 不是 `application/json` |
| 500 | `INTERNAL_ERROR` | 未预期的服务端错误 |

### curl 示例

```bash
# 健康检查
curl -s http://127.0.0.1:3000/health

# 新增
curl -s -X POST http://127.0.0.1:3000/api/todos \
  -H 'Content-Type: application/json' \
  -d '{"title":"写周报","description":"总结本周进展","tags":["工作"]}'

# 查看全部 / 按系统标签筛选未完成
curl -s http://127.0.0.1:3000/api/todos
curl -s 'http://127.0.0.1:3000/api/todos?tag=%E6%9C%AA%E5%AE%8C%E6%88%90%E7%9A%84'

# 按标签筛选 / 查看所有标签
curl -s 'http://127.0.0.1:3000/api/todos?tag=%E5%B7%A5%E4%BD%9C'
curl -s http://127.0.0.1:3000/api/tags

# 获取、修改、删除（把 1 换成实际的 id）
curl -s http://127.0.0.1:3000/api/todos/1
curl -s -X PATCH http://127.0.0.1:3000/api/todos/1 \
  -H 'Content-Type: application/json' \
  -d '{"completed":true}'
curl -s -X DELETE http://127.0.0.1:3000/api/todos/1
```

## 数据存储

SQLite 表结构：

```sql
CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  start_time TEXT,
  end_time TEXT,
  repeat_interval INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS todo_tags (
  todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  tag TEXT NOT NULL CHECK (length(trim(tag)) > 0),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (todo_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_todo_tags_tag ON todo_tags (tag);
```

用户标签单独存放在 `todo_tags` 表中，`position` 保留用户标签顺序。系统保留标签不写入数据库，而是在读取 Todo、统计标签或按标签筛选时根据完成状态、循环间隔和当前时间实时计算，因此过期 / 未开始 / 完成状态会随时间或状态变化自动添加或移除。旧数据库在启动时会自动创建该表，并为 `todos` 表补充 `start_time`、`end_time`、`repeat_interval` 列；已有 Todo 的标签为空数组，新增时间字段为 `NULL`。如果旧版数据库里已经存有系统保留标签，启动时会被清理，改由系统自动维护。数据库文件默认位于 `data/todos.db`，启动时会自动创建父目录。文件数据库使用 WAL 模式；`data/`、`*.db`、`*.db-shm`、`*.db-wal` 已在 `.gitignore` 中忽略。

## 项目结构

```text
src/
  cli.ts                  命令行入口：start / server / tui
  config.ts               环境变量解析
  shutdown.ts             SIGINT/SIGTERM 处理与退出码
  domain/
    todo.ts               Todo 类型、校验、系统保留标签、时间格式与循环顺延计算
    tag-filter.ts         标签布尔表达式解析与求值
  backend/
    todo-store.ts         node:sqlite 数据访问层
    http-server.ts        HTTP 路由、请求解析、错误响应
    start.ts              后端启动与优雅关闭
  tui/
    launch.tsx            Ink 渲染与退出清理（使用 Ink 的 alternate screen）
    App.tsx               列表、筛选、键盘交互、状态管理
    TagFilterInput.tsx    标签表达式筛选输入
    TodoForm.tsx          新增/编辑表单
    LineInput.tsx         单行文本输入（光标移动、编辑、Ctrl 快捷键过滤）
    ConfirmDelete.tsx     删除确认
    api-client.ts         TUI 使用的 HTTP 客户端
    format.ts             文本截断和列表辅助函数
test/
  config.test.ts          环境变量解析测试
  http-api.test.ts        HTTP API 集成测试
  shutdown.test.ts        信号处理和退出码测试
  todo-store.test.ts      SQLite 存储测试
  tui-app.test.tsx        TUI 按键和交互测试
  tui-api-client.test.ts  TUI API 客户端测试
  tui-format.test.ts      TUI 文本截断和筛选辅助测试
```

## 开发脚本

| 命令 | 说明 |
| --- | --- |
| `npm start` / `npm run dev` | 使用 `tsx` 启动后端 + TUI |
| `npm run server` | 使用 `tsx` 只启动后端 |
| `npm run tui` | 使用 `tsx` 只启动 TUI |
| `npm test` | 运行测试 |
| `npm run typecheck` | TypeScript 类型检查（含测试） |
| `npm run build` | 编译到 `dist/` |
| `npm run start:prod` | 运行编译后的后端 + TUI（先执行 `npm run build`） |
| `npm run server:prod` | 运行编译后的后端（先执行 `npm run build`） |

## 当前限制与后续方向

这是先完成后端 CRUD 和简易 TUI 的第一阶段版本，目前：

- 单用户、无鉴权、无多设备同步；
- TUI 只管理标题、描述、标签、时间计划和完成状态，没有优先级和提醒；开始/结束时间是不带时区的本地时间，精确到分；
- TUI 每次操作后直接使用接口返回的数据更新本地列表，按 `r` 可重新拉取全部数据；
- 没有提供浏览器 Web 界面或 CORS 支持。

后续可以在这个后端之上增加 Web 前端、截止日期、搜索、分页以及鉴权。
