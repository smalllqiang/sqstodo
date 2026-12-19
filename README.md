# SQS TODO

一个使用 **TypeScript** 编写的命令行 Todo 工具：后端提供基于 **PostgreSQL** 的 Todo CRUD HTTP API，前端是一个用 **Ink（React）** 实现的简易终端界面（TUI）。

TUI 通过 HTTP API 访问后端，不直接读写数据库，因此既可以一条命令同时启动后端和 TUI，也可以把后端和 TUI 分在两个终端运行。

## 功能

- Todo 的新增、查询、修改、删除（CRUD）
- 标签（tags）：可为 Todo 添加多个标签，支持按标签循环筛选、布尔表达式筛选和标签统计
- 系统保留标签：`完成的`、`未完成的`、`循环的`、`过期的`、`未开始的` 由系统自动维护，用户不能手动修改，但和普通标签一样参与筛选与统计
- 时间计划：可选设置开始时间、结束时间和循环间隔；带循环间隔的 Todo 完成后自动顺延到下一次
- PostgreSQL 持久化，默认连接 docker compose 启动的 PostgreSQL 容器
- 版本化数据库迁移：记录已应用的版本，迁移只执行一次，启动时自动把旧数据升级到最新结构
- TUI 中支持新增、编辑、切换完成状态、设置时间计划、删除（带确认）、标签筛选（单标签与布尔表达式）、刷新；完成状态通过 `完成的` / `未完成的` 标签体现，不再作为主要筛选页签
- TUI 可连接本机或远程后端（`TODO_API_URL`）
- Bearer token 鉴权：除健康检查外的 API 都要求 `Authorization: Bearer <token>`
- 健康检查：`/health` 用于进程存活检查，`/health/ready` 用于检查数据库连接
- Docker Compose 容器化：API 镜像、开发栈与生产拓扑分离；生产环境由 Caddy 自动申请证书并提供 HTTPS
- 后端参数校验和统一的 JSON 错误格式
- 列表分页窗口：条目较多时自动滚动，并提示上方/下方剩余项数

## 技术栈

- Node.js >= 22.13
- PostgreSQL 17（通过 `pg` 驱动访问，无 ORM）
- TypeScript 5.9，ESM
- Node.js 内置 `node:http`，无 Web 框架
- Docker / Docker Compose
- Ink 8 + React 19（文本输入框为项目内自实现的 `LineInput`）
- 测试使用 Node.js 内置的测试运行器（`node:test`）、`tsx` 和 `ink-testing-library`

## 快速开始

```bash
npm install
npm run db:up
export TODO_API_TOKEN="$(openssl rand -base64 32)"
npm start
```

`npm start` 会：

1. 在 `127.0.0.1:3000` 启动内嵌 HTTP 后端，并启用 Bearer token 鉴权；
2. 连接默认 PostgreSQL 连接串 `postgres://sqstodo:sqstodo@127.0.0.1:55432/sqstodo`；
3. 使用同一个 token 打开 TUI。按 `q` 退出后，内嵌后端也会一起关闭。

`npm start` 需要交互式终端；在 CI 或其他无 TTY 环境中，请使用 `npm run server` 只启动后端。后端和 TUI 也可以改用 `TODO_API_TOKEN_FILE` 读取 token。

### PostgreSQL 容器

`compose.yaml` 与 `compose.dev.yaml` 提供开发用的 PostgreSQL 17 容器，`npm run db:up` 只启动其中的 `db` 服务：

```bash
npm run db:up      # 只启动 db 并等待健康检查通过
docker compose -f compose.yaml -f compose.dev.yaml ps
npm run db:down    # 停止并移除开发容器（保留数据卷）
npm run db:reset   # 删除开发数据卷并重新启动 db（会清空开发数据）
docker compose -f compose.yaml -f compose.dev.yaml down -v  # 同时删除数据卷
```

- 服务名：`db`
- 用户 / 密码 / 数据库：`sqstodo` / `sqstodo` / `sqstodo`（仅开发配置）
- 宿主机端口：`127.0.0.1:55432`，只绑定本机回环地址

需要进入容器检查数据时使用：

```bash
docker compose -f compose.yaml -f compose.dev.yaml exec db psql -U sqstodo -d sqstodo
```

后端和测试都通过 TCP 连接这个容器。如果使用其他 PostgreSQL，请通过 `TODO_DATABASE_URL` 或 `TODO_DATABASE_URL_FILE` 指定连接串。旧版 SQLite 文件（`data/todos.db`）不会自动迁移，本版本起后端只使用 PostgreSQL。

### 容器化开发栈

`compose.dev.yaml` 会同时启动 `db` 和构建好的 `api` 容器：

```bash
export TODO_API_TOKEN="$(openssl rand -base64 32)"
npm run compose:dev:up
npm run tui
npm run compose:dev:down
```

- `api` 和 `db` 只发布到 `127.0.0.1:3000` 和 `127.0.0.1:55432`；
- `api` 通过内部网络访问 `db:5432`；
- 两个服务都带健康检查，启动命令会等待健康；
- 未设置 `TODO_API_TOKEN` 时 API 容器会启动失败，TUI 也需要同一个 token；
- `npm start` 和容器化开发栈都会占用 `127.0.0.1:3000`，二者不能同时使用。

### 容器化生产拓扑

生产配置使用 secret 文件，由 Caddy 对外提供 HTTPS，数据库和 API 不发布主机端口：

```bash
# 先将 todo.slq.moe 的 DNS 指向服务器，并在防火墙放行 80/443
cp compose.prod.yaml.example compose.prod.yaml   # 按目标环境修改该文件
npm run secrets:init   # 生成 .secrets/ 下的数据库密码、连接串和 API token
npm run compose:prod:up
npm run compose:prod:down
```

- `.secrets/` 已加入 `.gitignore`；`npm run secrets:init` 写入的 secret 文件权限为 `600`，不会覆盖已有文件；
- 生产 overlay 以 `compose.prod.yaml.example` 为模板，复制为 `compose.prod.yaml` 后再修改；`compose.prod.yaml` 已加入 `.gitignore`，不会被 git 追踪；
- `db_password`、`database_url` 和 `api_token` 分别提供数据库密码、数据库连接串和 API token；
- 生产脚本使用 Compose 项目名 `sqstodo-prod`，不会替换默认项目名 `sqstodo` 下的开发容器；
- 生产数据库使用独立数据卷，不复用开发数据卷；
- 只有 `caddy` 发布 `80/tcp`、`443/tcp` 和 `443/udp`；`api` 和 `db` 仍只在 Compose 内部网络中可达，3000 和 5432 不发布到主机；
- Caddy 为 `todo.slq.moe` 自动申请和续期证书，HTTP 请求自动跳转到 HTTPS；证书和 Caddy 状态保存在命名卷 `sqstodo-prod-caddy-data` / `sqstodo-prod-caddy-config` 中；
- Caddy 只把 `/api` 和 `/api/*` 转发到 `api:3000`，路径保持不变；域名根目录和其他路径目前返回 404，预留给其他服务；
- `/health` 和 `/health/ready` 不通过 Caddy 暴露，只供容器内部健康检查使用；
- 可用 `TODO_DOMAIN` 覆盖 Caddy 使用的域名，默认 `todo.slq.moe`；
- `db_password` 与 `database_url` 中的密码必须一致；修改后不会自动更新已初始化数据卷中的数据库密码。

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

两个终端必须使用同一个 token（`TODO_API_TOKEN`，或指向同一文件的 `TODO_API_TOKEN_FILE`）；否则 TUI 请求会返回 401。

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

- 开始时间和结束时间精确到分；TUI 中按本机时区输入 `YYYY-MM-DD HH:mm`（例如 `2026-12-19 09:00`），列表和编辑表单也按本机时区显示。API 接受 `YYYY-MM-DD HH:mm`、`YYYY-MM-DDTHH:mm` 和 `YYYYMMDDHHmm`，可以在后面附加 `Z` 或 `±HH:mm` / `±HHmm` 时区偏移；统一保存并返回为 UTC 时间 `YYYY-MM-DDTHH:mmZ`。不带时区的 API 输入按服务端所在时区解释，以兼容旧客户端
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
- 使用 `q` 或终端 `Ctrl+C` 退出时，退出码为 `0`；收到外部 `SIGINT` / `SIGTERM` 时会先恢复终端，再关闭后端和 PostgreSQL 连接池，退出码分别为 `130` / `143`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TODO_HOST` | `127.0.0.1` | 后端监听地址 |
| `TODO_PORT` | `3000` | 后端监听端口 |
| `TODO_DATABASE_URL` | `postgres://sqstodo:sqstodo@127.0.0.1:55432/sqstodo` | PostgreSQL 连接串，支持 `postgres://` 和 `postgresql://` |
| `TODO_DATABASE_URL_FILE` | 无 | 从文件读取 PostgreSQL 连接串；与 `TODO_DATABASE_URL` 二选一 |
| `TODO_API_TOKEN` | 无（必填） | 服务端和 TUI 共用的 Bearer token，至少 32 个可见 ASCII 字符；与 `TODO_API_TOKEN_FILE` 二选一 |
| `TODO_API_TOKEN_FILE` | 无 | 从文件读取 token，文件内容首尾空白会被去除；与 `TODO_API_TOKEN` 二选一 |
| `TODO_API_URL` | `http://127.0.0.1:3000` | 仅 `tui` 命令使用，指定要连接的后端地址；可以带路径前缀，但不能带查询参数或 `#` 片段 |
| `TODO_DOMAIN` | `todo.slq.moe` | 仅生产 Compose 使用，Caddy 站点域名，用于自动申请 HTTPS 证书 |

测试使用 `TODO_TEST_DATABASE_URL` 覆盖测试数据库连接串；未设置时使用上述默认连接串，每个测试会创建并清理独立的 schema。

后端和 TUI 缺少有效 token 时都会拒绝启动。默认只监听本机回环地址；公网部署时由生产 overlay（从 `compose.prod.yaml.example` 复制出的 `compose.prod.yaml`）中的 Caddy 终止 HTTPS，并只转发 `/api`。

## HTTP API

所有 JSON 响应都使用 `Content-Type: application/json; charset=utf-8` 并带有 `Cache-Control: no-store`。`createdAt` / `updatedAt` 是 UTC 的 ISO 8601 字符串；`startTime` / `endTime` 是 UTC 的 ISO 8601 分钟精度字符串，格式为 `YYYY-MM-DDTHH:mmZ`（带时区）。

除 `/health` 和 `/health/ready` 外，所有 `/api/*` 接口都要求 `Authorization: Bearer <token>`。缺少或错误 token 返回 401 `UNAUTHORIZED`，响应带 `WWW-Authenticate: Bearer` 头。`/health` 只表示进程存活，不访问数据库；`/health/ready` 会检查数据库连接，数据库不可用时返回 503 `NOT_READY`。

### 接口一览

| 方法与路径 | 说明 | 成功状态码 |
| --- | --- | --- |
| `GET /health` | 存活检查（不访问数据库），返回 `{ "status": "ok" }` | 200 |
| `GET /health/ready` | 就绪检查（检查数据库连接），正常返回 `{ "status": "ready" }` | 200 |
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
      "startTime": "2026-12-19T01:00Z",
      "endTime": "2026-12-20T13:00Z",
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
  "startTime": "2026-12-19T09:00+08:00",
  "endTime": "2026-12-20T21:00+08:00",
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
- 时间可写成 `YYYY-MM-DD HH:mm`、`YYYY-MM-DDTHH:mm` 或 `YYYYMMDDHHmm`，可附加 `Z` 或 `±HH:mm` / `±HHmm` 时区偏移；响应中统一为 UTC 的 `YYYY-MM-DDTHH:mmZ`。不带时区的输入按服务端所在时区解释
- 设置 `repeatInterval` 时 `startTime` 和 `endTime` 至少要有一个，否则返回校验错误
- 不接受未列出的字段

### 修改 Todo

`PATCH /api/todos/:id` 的请求体可以包含以下任意字段，至少提供一个：

```json
{
  "title": "买两盒牛奶",
  "description": "全脂",
  "completed": true,
  "startTime": "2026-12-19T09:00+08:00",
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
- 带循环间隔的 Todo 收到 `completed: true` 时，不会变为已完成，而是把 `repeatInterval` 天直接加到已有的开始/结束时间上（按 UTC 增加 `repeatInterval × 24` 小时），响应中的 `completed` 仍为 `false`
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
| 401 | `UNAUTHORIZED` | 缺少或错误的 Bearer token |
| 404 | `NOT_FOUND` | Todo 或路由不存在 |
| 405 | `METHOD_NOT_ALLOWED` | 方法不支持，响应带 `Allow` 头 |
| 413 | `PAYLOAD_TOO_LARGE` | 请求体超过 1 MiB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 写请求的 `Content-Type` 不是 `application/json` |
| 500 | `INTERNAL_ERROR` | 未预期的服务端错误 |
| 503 | `NOT_READY` | 就绪检查无法连接数据库 |

### curl 示例

以下示例假设当前 shell 已设置 `TODO_API_TOKEN`：

```bash
AUTH="Authorization: Bearer $TODO_API_TOKEN"

# 健康检查
curl -s http://127.0.0.1:3000/health
curl -s http://127.0.0.1:3000/health/ready

# 新增
curl -s -X POST http://127.0.0.1:3000/api/todos \
  -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d '{"title":"写周报","description":"总结本周进展","tags":["工作"]}'

# 查看全部 / 按系统标签筛选未完成
curl -s -H "$AUTH" http://127.0.0.1:3000/api/todos
curl -s -H "$AUTH" 'http://127.0.0.1:3000/api/todos?tag=%E6%9C%AA%E5%AE%8C%E6%88%90%E7%9A%84'

# 按标签筛选 / 查看所有标签
curl -s -H "$AUTH" 'http://127.0.0.1:3000/api/todos?tag=%E5%B7%A5%E4%BD%9C'
curl -s -H "$AUTH" http://127.0.0.1:3000/api/tags

# 获取、修改、删除（把 1 换成实际的 id）
curl -s -H "$AUTH" http://127.0.0.1:3000/api/todos/1
curl -s -X PATCH -H "$AUTH" http://127.0.0.1:3000/api/todos/1 \
  -H 'Content-Type: application/json' \
  -d '{"completed":true}'
curl -s -X DELETE -H "$AUTH" http://127.0.0.1:3000/api/todos/1
```

## 数据存储

PostgreSQL 表结构：

```sql
CREATE TABLE IF NOT EXISTS todos (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  description TEXT NOT NULL DEFAULT '',
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  start_time TEXT,
  end_time TEXT,
  repeat_interval INTEGER,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS todo_tags (
  todo_id BIGINT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
  tag TEXT NOT NULL CHECK (btrim(tag) <> ''),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (todo_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_todo_tags_tag ON todo_tags (tag);
```

用户标签单独存放在 `todo_tags` 表中，`position` 保留用户标签顺序。系统保留标签不写入数据库，而是在读取 Todo、统计标签或按标签筛选时根据完成状态、循环间隔和当前时间实时计算，因此过期 / 未开始 / 完成状态会随时间或状态变化自动添加或移除。写入操作（包括循环顺延的读-改-写）使用事务，更新时对目标行加 `FOR UPDATE` 锁以避免并发覆盖。

默认连接开发 Compose 中的 PostgreSQL 容器，数据保存在 compose 的命名卷中；停止容器不会丢失数据，`docker compose -f compose.yaml -f compose.dev.yaml down -v` 会清空开发数据。

### 数据库迁移

数据库结构使用带版本号的迁移维护，执行器在 `src/backend/migrator.ts`，迁移文件在 `src/backend/migrations/`。已应用的版本记录在 `schema_migrations` 表中（`version`、`name`、`applied_at`）。后端启动时会自动执行所有待应用的迁移；一次运行中的全部待执行迁移在同一事务内完成，并用 PostgreSQL advisory lock 按 schema 串行化，因此并发启动不会重复执行，迁移失败时会回滚且不记录版本。

当前迁移：

| 版本 | 名称 | 内容 |
| --- | --- | --- |
| 1 | `baseline` | 创建 `todos` / `todo_tags` 及索引；为旧表补充 `start_time`、`end_time`、`repeat_interval` 列（`ADD COLUMN IF NOT EXISTS` 仅用于兼容旧结构） |
| 2 | `normalize_stored_times` | 把旧版本写入的无时区计划时间转换为 UTC |
| 3 | `remove_reserved_tags` | 清理旧版本可能误存的系统保留标签 |

也可以显式执行或查看迁移状态：

```bash
npm run db:migrate   # 执行待应用的迁移（启动后端时也会自动执行）
npm run db:status    # 查看每个版本的已应用 / 待执行状态
```

新增结构变化时，在 `src/backend/migrations/` 追加下一个版本号的迁移并加入 `MIGRATIONS` 列表，不要修改已经应用过的旧迁移。迁移只做向前迁移，不提供 `down` 脚本；开发阶段如果需要清空并重建数据，使用 `npm run db:reset`（会删除开发数据卷）。

## 项目结构

```text
Dockerfile               API 镜像（多阶段构建）
Caddyfile                生产 TLS 反向代理配置：仅转发 /api
compose.yaml             基础 Compose 服务（db + api）
compose.dev.yaml         开发 overlay：回环端口和开发凭据
compose.prod.yaml.example 生产 overlay 模板：Caddy TLS、secret、资源限制和独立数据卷
scripts/
  init-secrets.mjs       生成生产 secret 文件
src/
  cli.ts                  命令行入口：start / server / tui / migrate / migrate:status
  config.ts               环境变量解析
  auth.ts                 API token 校验与 Bearer 请求判断
  shutdown.ts             SIGINT/SIGTERM 处理与退出码
  domain/
    todo.ts               Todo 类型、校验、系统保留标签、时间格式与循环顺延计算
    tag-filter.ts         标签布尔表达式解析与求值
  backend/
    todo-store.ts         pg（PostgreSQL）数据访问层
    migrator.ts           版本化迁移执行器与状态查询
    migrations/           按版本排列的数据库迁移
      0001-baseline.ts
      0002-normalize-stored-times.ts
      0003-remove-reserved-tags.ts
      index.ts            迁移列表（新迁移追加到这里）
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
  helpers/
    test-database.ts      为每个测试创建并清理独立的 PostgreSQL schema
    test-api-token.ts     测试用 API token
  config.test.ts          环境变量解析测试
  http-api.test.ts        HTTP API 集成测试
  migrations.test.ts      迁移顺序、回滚、并发和版本记录测试
  shutdown.test.ts        信号处理和退出码测试
  todo-store.test.ts      PostgreSQL 存储测试
  tui-app.test.tsx        TUI 按键和交互测试
  tui-api-client.test.ts  TUI API 客户端测试
  tui-format.test.ts      TUI 文本截断和筛选辅助测试
```

`compose.yaml` 与 `compose.dev.yaml` 提供测试和本地运行用的 PostgreSQL 容器，`compose.prod.yaml.example` 提供带 Caddy HTTPS 入口、但不发布 api/db 端口的生产拓扑模板；使用时复制为 `compose.prod.yaml` 并按目标环境修改。

## 开发脚本

| 命令 | 说明 |
| --- | --- |
| `npm start` / `npm run dev` | 使用 `tsx` 启动后端 + TUI |
| `npm run server` | 使用 `tsx` 只启动后端 |
| `npm run tui` | 使用 `tsx` 只启动 TUI |
| `npm run db:up` | 只启动开发 PostgreSQL 容器并等待健康检查通过 |
| `npm run db:down` | 停止并移除开发容器（保留数据卷） |
| `npm run db:reset` | 删除开发数据卷并重新启动 PostgreSQL 容器（会清空开发数据） |
| `npm run db:migrate` | 执行待应用的数据库迁移（不启动后端） |
| `npm run db:status` | 查看数据库迁移状态 |
| `npm run compose:dev:up` | 构建镜像并启动开发栈 `db + api`（需要 `TODO_API_TOKEN`） |
| `npm run compose:dev:down` | 停止并移除开发栈 |
| `npm run compose:prod:up` | 构建并启动生产拓扑（含 Caddy；需要先从 `compose.prod.yaml.example` 复制出 `compose.prod.yaml`、执行 `npm run secrets:init` 并配置 DNS） |
| `npm run compose:prod:down` | 停止并移除生产栈（保留数据卷） |
| `npm run secrets:init` | 生成生产用的数据库密码、连接串和 API token secret 文件 |
| `npm test` | 运行测试（需要先执行 `npm run db:up`） |
| `npm run typecheck` | TypeScript 类型检查（含测试） |
| `npm run build` | 编译到 `dist/` |
| `npm run start:prod` | 运行编译后的后端 + TUI（先执行 `npm run build`） |
| `npm run server:prod` | 运行编译后的后端（先执行 `npm run build`） |

## 当前限制

这是先完成后端 CRUD 和简易 TUI 的第一阶段版本，目前：

- 单用户、单 token，token 拥有全部权限，没有用户账户和权限隔离；
- 数据库使用初始化时的单一账号，未拆分迁移账号和运行账号；
- 数据库迁移只支持向前迁移，没有 `down` 回滚脚本；开发库可重置，共享或生产库改结构前应先备份；
- TUI 只管理标题、描述、标签、时间计划和完成状态，没有优先级和提醒；开始/结束时间以 UTC 保存、按本机时区输入和显示，精确到分；
- TUI 每次操作后直接使用接口返回的数据更新本地列表，按 `r` 可重新拉取全部数据；
- 生产只通过 Caddy 暴露 `/api`，域名根目录和其他路径暂返回 404，留给后续站点；
- 没有提供浏览器 Web 界面或 CORS 支持。
