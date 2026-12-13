<div align="center">
  <img src="apps/web/public/favicon.png" width="120" alt="蓝色大肥鱼站点图标">
  <h1>蓝色大肥鱼</h1>
  <p><strong>AI 娘二创开放档案与站内投稿审核平台（v2）</strong></p>
  <p>
    <a href="https://xn--pssy23gqgbz2d718b.com/"><img src="https://img.shields.io/website?url=https%3A%2F%2Fxn--pssy23gqgbz2d718b.com%2F&style=for-the-badge&label=site&up_message=online&down_message=offline" alt="站点在线状态"></a>
    <a href="apps/web/"><img src="https://img.shields.io/badge/frontend-Astro%205%20SSR-BC52EE?style=for-the-badge&logo=astro&logoColor=white" alt="前台使用 Astro 5 SSR"></a>
    <a href="apps/api/"><img src="https://img.shields.io/badge/backend-Hono%20%2B%20PostgreSQL-E36002?style=for-the-badge&logo=postgresql&logoColor=white" alt="后端使用 Hono 与 PostgreSQL"></a>
    <a href="docs/%E6%9E%B6%E6%9E%84%E4%B8%8E%E9%87%8D%E6%9E%84%E6%96%B9%E6%A1%88.md#r2-%E5%AA%92%E4%BD%93"><img src="https://img.shields.io/badge/media-Cloudflare%20R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="媒体托管在 Cloudflare R2"></a>
    <a href="package.json"><img src="https://img.shields.io/badge/Node.js-22.23.2-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="已验证 Node.js 22.23.2"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/code%20license-MIT-2ea44f?style=for-the-badge" alt="代码使用 MIT 许可"></a>
  </p>
  <p>
    <strong>简体中文</strong> ·
    <a href="README.en.md">English</a> ·
    <a href="README.ja.md">日本語</a>
  </p>
</div>

<blockquote>
  <p><strong>赞助合作 · Infistar 无限星河AI</strong> · <a href="https://www.infistar.cc/register?aff=MIRROR7EMAOSTUDI&ref_source=link">注册领 ¥5</a></p>
  <details>
    <summary>查看横幅和介绍</summary>
    <p><a href="https://www.infistar.cc/register?aff=MIRROR7EMAOSTUDI&ref_source=link"><img src="https://xn--pssy23gqgbz2d718b.com/sponsors/infistar-zh-2x1-single.png" width="360" alt="Infistar 无限星河AI 赞助横幅"></a></p>
    <p>Claude、GPT、Gemini、Grok、DeepSeek 等全家桶，一个 Key 接入主流大模型。</p>
    <ul>
      <li><strong>优惠费率接入：</strong>同样的主流模型，按实际用量计费更省心</li>
      <li><strong>官方直连渠道：</strong>支持模型能力验真，使用稳定放心</li>
      <li><strong>上千线路安全冗余自动切换：</strong>一条线出问题马上换下一条，不再总是报错</li>
      <li><strong>200+ 个模型、16 个品牌：</strong>文本、图片、视频一个 Key 全搞定</li>
      <li>100+ 顶级开源项目都在推荐，最高 10 万+ star</li>
      <li>AI 娘化设定图补全与二创生图工作流跑起来，不再心疼模型额度</li>
    </ul>
    <p>通过<a href="https://www.infistar.cc/register?aff=MIRROR7EMAOSTUDI&ref_source=link">专属链接</a>注册直接送 ¥5</p>
  </details>
</blockquote>

---

“蓝色大肥鱼”是一个非官方的 AI 娘二创开放档案，收录围绕 AI 产品拟人化角色创作的梗图、插画、漫画、立绘、设定图、连载与 B 站二创视频。界面提供简体中文、繁体中文、英语和日语四个版本，每件作品均保留来源、署名、授权说明和原图下载入口。

生产环境已切换到 v2 架构，由 `lmy414/bluedafeiyu` 的 `main` 分支部署。PostgreSQL 保存业务数据，Cloudflare R2 托管图片资源，站内同时提供管理台与 OpenAPI v1。

## 常用入口

| 用途 | 地址 |
| --- | --- |
| 正式站 | <https://xn--pssy23gqgbz2d718b.com/> |
| 站内投稿（单图与 ZIP） | <https://xn--pssy23gqgbz2d718b.com/submit> |
| B 站视频作者登记 | <https://xn--pssy23gqgbz2d718b.com/submit?mode=creator> |
| OpenAPI v1 索引 | <https://xn--pssy23gqgbz2d718b.com/open-api/v1/index.json> |
| OpenAPI 文档与关于页 | <https://xn--pssy23gqgbz2d718b.com/about#open-api> |
| 社群页（Discord、QQ 群与微信公众号） | <https://xn--pssy23gqgbz2d718b.com/community> |
| GitHub Issue 图片投稿 | <https://github.com/lmy414/ai-girl-stickers/issues/new?template=sticker-submission.yml> |
| 署名更正与下架申请 | <https://github.com/lmy414/ai-girl-stickers/issues/new?template=takedown-request.yml> |
| 投稿入口与历史图片存档仓 | <https://github.com/lmy414/ai-girl-stickers> |

公开交流使用 [Discord](https://discord.gg/pmECYDChY) 和 [QQ 群“蓝色大肥鱼”](https://qm.qq.com/q/pLsmlo1J0Q)，微信公众号可在社群页扫码关注。

## 仓库分工

| 仓库 | 定位与职责 |
| --- | --- |
| [`lmy414/bluedafeiyu`](https://github.com/lmy414/bluedafeiyu)（本仓库） | v2 前台、Hono 后端、React 管理台、共享包、内置审核工具与部署运维配置 |
| [`lmy414/ai-girl-stickers`](https://github.com/lmy414/ai-girl-stickers) | GitHub 投稿、署名更正与下架申请入口，并保留 v1 历史图片存档 |

升级到 v2 后，网站的原图、缩略图、展示图、角色立绘与作者头像全部由 Cloudflare R2 公开桶提供，`ai-girl-stickers` 不再作为线上图片下载来源，仅保留历史图片与 GitHub Issue 表单入口。

## 系统架构

下图说明各组件之间的数据流，不包含生产主机、端口和密钥配置。

```mermaid
flowchart LR
  subgraph Entry["访问与入站"]
    V[浏览器与 API 客户端]
    Q[QQ 投稿群]
    GH[GitHub Issue 表单<br/>ai-girl-stickers]
  end

  subgraph Edge["边缘与入口"]
    CF[Cloudflare CDN<br/>Turnstile 与缓存清除]
    NG[Nginx]
  end

  subgraph App["v2 应用服务"]
    WEB[Astro 5 SSR 前台<br/>apps/web]
    API[Hono API 与 React 管理台<br/>apps/api · apps/admin]
    DB[(PostgreSQL 16)]
  end

  subgraph Storage["Cloudflare R2"]
    MEDIA[公开媒体桶<br/>原图 · 缩略图 · 展示图]
    STAGE[私有暂存桶<br/>待审原图]
    BACKUP[私有备份桶<br/>数据库归档 · 下架隔离]
  end

  subgraph Automation["审核与后台任务"]
    HM[独立 Hermes 审核容器<br/>ops/hermes]
    LLM[视觉与多语言模型]
    JOB[同步、对账与重试任务]
    RSS[RSSHub 与 Bilibili]
    FS[飞书通知外发箱]
  end

  V --> CF --> NG
  NG --> WEB
  NG --> API
  WEB --> API
  API --> DB
  API --> STAGE
  API --> MEDIA
  API --> BACKUP
  V -.->|直链读取与下载| MEDIA
  Q --> API
  GH <-->|拉取投稿、核验并回复关闭| JOB
  JOB --> DB
  JOB --> RSS
  JOB --> FS
  JOB --> BACKUP
  HM <-->|受限审核工具| API
  HM --> LLM
```

### 数据与媒体边界

- **PostgreSQL 16**：保存作品、角色、分类、专题与连载、投稿队列、视频与创作者、下架申请、异步批任务和审计记录，使用 `pg_trgm` 和 GIN 索引支持多语言检索。
- **Cloudflare R2 三桶隔离**：公开媒体桶存放原图与派生 WebP（缩略图宽上限 480 px，展示图宽上限 1600 px），站内下载和 OpenAPI 共用同一公开直链；私有暂存桶保存待审原图；私有备份桶保存定时数据库归档和下架隔离媒体。
- **可见性与下架**：隐藏作品只撤下公开页面与列表；下架先将媒体复制到私有隔离区，再清理公开对象并触发 Cloudflare 缓存清除；永久删除同时移除隔离对象，在数据库保留 `sha256` 墓碑防止重复投稿。

## 审核与发布机制

v2 的内容流转拆成四条队列，全部围绕后端状态机运行。

```mermaid
flowchart TD
  IN[网页 / ZIP / QQ / GitHub Issue 入站] --> STG[验图查重 · 写入暂存桶与投稿队列]
  STG --> REV[独立审核容器领取 · 原图视觉审核]
  REV -->|通过| LOC[生成中文草稿与英日译文 · 三语与置信度校验]
  REV -->|存疑或信息不足| MAN[进入人工复核队列]
  REV -->|不符收录规则| REJ[标记拒绝并记录原因]
  LOC --> PUB[写入 R2 公开桶 · 落库发布 · 清理暂存图]
  PUB -->|成功| LIVE[公网可访问 · 刷新 Cloudflare 缓存 · 发送通知]
  PUB -->|偶发失败| RETRY[写入持久发布重试队列 · 指数退避重试]
  MAN -->|站长后台收录| BULK[manual-include 批任务补全与发布]
```

**（1）图片投稿审核与发布**

网页单图与 ZIP、QQ 群入站和 GitHub Issue 对账导入的投稿，先校验文件与摘要，原图写入 R2 私有暂存桶。独立审核任务领取后检查原图、补全中文字段并分别校验英文和日文译文。缺少有效英日译文的作品不会自动上线。审核通过后由后端立即生成派生图并发布到 R2 公开桶；发布环节发生临时故障时，记录写入持久化重试队列，由定时任务按指数退避重试，不再漏出队列。

**（2）B 站视频发现与审核**

作者在站内登记 B 站 UID 后，视频同步任务通过本机 RSSHub 发现近期公开投稿，核对作者归属并按 BV 号去重，再抓取封面与预览帧。缺失预览帧的排队视频由同一任务按退避策略自动补抓。视频审核要求实际查看封面与预览帧，确认属于 AI 角色二创、达到置信度要求并完成英日译文后才公开展示；本站只展示元数据与封面，播放链接指向 B 站原页面。

**（3）署名、来源更正与下架申请**

对账任务定期从 `ai-girl-stickers` 读取带 `takedown` 标签的 Issue。审核任务核对原投稿账号与申请内容：权属清晰的更正或下架按规则执行，涉及外部权属核实、永久删档或信息冲突的转站长人工处理。处理完成并验证公开页面和 OpenAPI 后，对账任务自动回复并关闭原 Issue。

**（4）站长异步批任务**

站长可在管理台创建四类批量任务：`ai-fill`（补全缺失中文字段与译文）、`translate`（保留中文重译英日）、`translate-topic`（专题英日翻译）和 `manual-include`（人工收录投稿补全并发布）。任务按版本校验保护已有人工编辑内容。

## 内置审核工具

自建的审核插件、技能规范和调度脚本全部放在本仓库的 [`ops/hermes/`](ops/hermes/) 目录中，不依赖外部私有脚本仓库。

| 路径 | 职责 |
| --- | --- |
| [`ops/hermes/editorial-plugin/plugin.yaml`](ops/hermes/editorial-plugin/plugin.yaml) | 插件清单，声明 `dafeiyu-editorial` 提供的 11 个业务工具 |
| [`ops/hermes/editorial-plugin/__init__.py`](ops/hermes/editorial-plugin/__init__.py) | 工具实现，仅通过回环 API 调用队列接口，内置定时任务门禁与原生视觉校验 |
| [`ops/hermes/editorial-skill/SKILL.md`](ops/hermes/editorial-skill/SKILL.md) | 审核与多语言编辑规程，约束图片、视频、专题翻译与下架申请的处理边界 |
| [`ops/hermes/config.yaml`](ops/hermes/config.yaml) | 独立审核容器的模型提供方与插件启用配置（密钥仅保存在宿主机环境文件） |
| [`ops/hermes/setup-review.py`](ops/hermes/setup-review.py) | 注册并维护审核定时任务 `dafeiyu-review-cycle` |
| [`ops/hermes/install-review.sh`](ops/hermes/install-review.sh)、[`run-review.sh`](ops/hermes/run-review.sh)、[`container.sh`](ops/hermes/container.sh) | 同步插件与技能、构建运行桥接环境并拉起短生命周期审核容器 |

插件暴露 `dafeiyu_tasks`、`dafeiyu_claim`、`dafeiyu_read`、`dafeiyu_save_draft`、`dafeiyu_save_video`、`dafeiyu_save_request`、`dafeiyu_save_locale`、`dafeiyu_save_topic_locale`、`dafeiyu_topic_finish`、`dafeiyu_finish` 和 `dafeiyu_release` 共 11 个受限工具。审核代理只能通过这组工具读写后端队列，无法直接访问数据库、修改 R2 对象、执行宿主机命令或自行外发消息。

## 仓库结构

| 路径 | 职责 |
| --- | --- |
| `apps/web/` | Astro 5 服务端渲染前台，提供四语图库、连载阅读、视频、创作者档案和 Markdown 入口 |
| `apps/api/` | Hono 业务接口、Drizzle Schema 与迁移、R2 媒体服务、审核接口和定时作业 |
| `apps/admin/` | React + Vite 管理台，构建产物由 API 挂载在 `/admin/` |
| `packages/shared/` | 前后端共享类型、校验规则、蓝白主题变量与图标资产 |
| `packages/ui/` | 前台和管理台共用的 coss ui 组件、主题映射以及搜索、选择与分页组合 |
| `ops/` | 生产部署脚本、Nginx 配置、systemd 单元、Chromium 校验和内置 Hermes 审核工具 |
| `scripts/` | 旧站数据导入、R2 媒体迁移、全量兼容校验和本地验证脚本 |
| `docs/` | 系统架构、数据契约和接口设计文档 |

## 参与开发

本仓库处于稳定维护期。改动前先在本仓库确认开放 Issue，再按[贡献指南](CONTRIBUTING.md)建立分支和 PR；一个 PR 只解决一个具体问题。风险分级、验证与回退证据见[工程规范](ENGINEERING.md)，专项细则见[工程文档](docs/engineering/README.md)，仓库变更记入[更新记录](CHANGELOG.md)。

## 本地开发

推荐 Node.js 22.23.2，支持范围为 `^22.22.3 || ^24.16.0 || >=26.3.0`。使用 pnpm 11.22.0 和 PostgreSQL 16。数据库迁移会启用 `pg_trgm` 扩展，请使用独立的开发数据库和 R2 配置。

```bash
pnpm install --frozen-lockfile
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm db:migrate
```

环境变量说明见 [生产运维 · 环境变量](ops/README.md#环境变量)。填好配置后，在三个终端分别启动服务（默认端口：API `4331`、前台 `4330`、后台 Vite `5173`）：

```bash
pnpm dev:api
pnpm dev:web
pnpm dev:admin
```

调整界面前请阅读[设计系统](design.md)。启动后台开发服务后，可在该服务的 `/admin/ui.html` 查看组件对照页。这里的保存与移除只显示示例反馈，导航、搜索和翻页会打开本地前台。正式后台构建不含此页。

首次登录管理台前，传入 `DATABASE_URL`、`ADMIN_EMAIL` 和 `ADMIN_PASSWORD` 初始化管理员账号：

```bash
pnpm --filter @dafeiyu/api admin:init
```

提交前执行类型检查、测试和完整构建；修改数据库 Schema 时用 `pnpm db:generate` 生成迁移并核对 SQL：

```bash
pnpm typecheck
pnpm test
pnpm build
```

## 文档索引

- [工程规范](ENGINEERING.md) 与 [贡献指南](CONTRIBUTING.md)：开工条件、风险分级、验证、回退和 PR 流程；变更记入 [CHANGELOG.md](CHANGELOG.md)。
- [开发约定](AGENTS.md)：项目边界、Git 同步规范和不可变契约。
- [设计系统](design.md)记录 coss ui 来源、组件选用、响应式布局和验收方法。
- [架构与重构方案](docs/架构与重构方案.md)：数据模型、R2 对象规范、审核发布状态机和接口说明。
- [生产运维](ops/README.md)：部署与回滚步骤、环境变量、六个 systemd 计时器及故障排查。
- [Hermes 与旧桥接](ops/hermes-switch.md)：独立审核容器与旧版宿主机 SSH 桥接的关系说明。

## 版权说明

这是一个非官方同人整理项目，作品图片的著作权始终归原作者所有。收录到站点或公开展示不代表对作品授予 MIT 或其他开源许可。使用图片前，请以对应作品详情页标注的来源与授权说明为准。本仓库代码按 MIT 许可发布，见 [`LICENSE`](LICENSE)。
