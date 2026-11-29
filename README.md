# 蓝色大肥鱼 v2

蓝色大肥鱼已在正式主域上线。本站收录 AI 拟人化角色的同人图片、连载和 B 站视频，提供简体中文、繁体中文、英语和日语页面。生产从 `lmy414/bluedafeiyu` 的 `main` 分支部署。 [正式站](https://xn--pssy23gqgbz2d718b.com/) · [OpenAPI v1](https://xn--pssy23gqgbz2d718b.com/open-api/v1/index.json)

## 组件与工作流程

| 目录 | 职责 |
| --- | --- |
| `apps/web` | Astro 5 服务端渲染前台，提供图库、连载、视频、创作者档案和 Markdown 阅读入口 |
| `apps/api` | Hono 业务接口、PostgreSQL 与 Drizzle 数据层、R2 媒体、审核协议和后台任务 |
| `apps/admin` | React 和 Vite 管理台，生产构建由 API 在 `/admin/` 提供 |
| `packages/shared` | 公共类型、校验规则、主题变量和图标 |
| `ops` | 生产部署、Nginx、systemd 和独立 Hermes 审核配置 |
| `scripts` | 旧数据迁移、媒体迁移、兼容校验和本地预览 |

图片投稿先写入 PostgreSQL 和 R2 私有暂存桶。独立 Hermes 容器用 OpenKodo 审图并补齐英日译文。后端校验后把原图和派生图写入 R2 公开桶，再发布作品。失败的待发布记录由计时器重试。B 站视频由 RSSHub 和视频计时器发现，补抓预览帧后进入独立的视频审核队列。

## 本地开发

使用 Node.js 22.12 或更新版本、pnpm 11.22.0 和 PostgreSQL 16。数据库迁移会创建 `pg_trgm` 扩展，开发数据库账号需要相应权限。使用独立的开发数据库和 R2 配置。

在仓库根目录安装依赖，并复制环境变量示例。填好 API 的数据库、R2 和会话配置后再执行迁移。环境变量的用途见 [生产运维](ops/README.md#环境变量)。

```bash
pnpm install --frozen-lockfile
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm db:migrate
```

在三个终端分别启动 API、前台和后台。API 默认监听 `127.0.0.1:4331`，前台在 `http://127.0.0.1:4330/`，Vite 后台默认在 `http://127.0.0.1:5173/admin/`。端口或来源变更时同时更新 API 的 `ALLOWED_ORIGINS`。

```bash
pnpm dev:api
pnpm dev:web
pnpm dev:admin
```

首次登录后台前，在开发环境为初始化命令提供 `DATABASE_URL`、`ADMIN_EMAIL` 和 `ADMIN_PASSWORD`，运行 `pnpm --filter @dafeiyu/api admin:init`。临时初始化密码放在当前进程环境或私有文件中。

提交前执行类型检查、测试和构建。修改 Drizzle Schema 时，用 `pnpm db:generate` 生成迁移并检查 SQL。

```bash
pnpm typecheck
pnpm test
pnpm build
```

## 文档

- 开发边界、Git 流程和兼容契约。 [开发约定](AGENTS.md)
- 生产部署、配置、定时任务和故障处理。 [生产运维](ops/README.md)
- 数据、路由、审核协议和发布流程。 [架构与重构方案](docs/架构与重构方案.md)
- 独立审核与旧 SSH 桥接的关系。 [Hermes 与旧桥接](ops/hermes-switch.md)
