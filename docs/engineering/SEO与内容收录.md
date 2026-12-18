# SEO 与内容收录

本文件约束公开页面的收录规则和内容审核边界。URL、结构化数据和兼容策略的架构说明见[架构与重构方案](../架构与重构方案.md#公开接口页面与兼容)，审核工具和译文规则见[审核技能](../../ops/hermes/editorial-skill/SKILL.md)。

## URL 与索引

- 作品详情固定为 `/works/<slug>.html`，无后缀地址跳转到规范路径。已发布 `slug` 不得为 SEO 调整而批量迁移。
- 语言入口为根路径、`/zh-hant`、`/en`、`/ja`。连载阅读使用 `/topics/<id>/page/<原稿页码>`，缺页保留提示。
- 旧作品 Markdown 地址和旧图片地址保留兼容：仍公开的资源返回 `200`，或经 `301` 跳转到可读资源。
- 可索引页面默认输出无查询参数的 canonical，以及四语加 `x-default` 的 `hreflang`。[Gemini 分页试点](../decisions/0001-gemini-pagination.md)仅对角色档案和路径分类的有效普通分页保留 `?page=N`（N ≥ 2）。四语和 `x-default` 均指向同一页，默认语言为简中。第一页仍用无参数地址。
- 筛选、搜索、试点外的第二页及后续页、预览参数和越界页使用 `noindex`，并省略 `hreflang`。试点不接受额外参数、重复或非规范页码、空结果和降级响应。规则在 [`seo-index.ts`](../../apps/web/src/lib/seo-index.ts)，改动必须补测试。
- `robots.txt` 继续禁止抓取 `/admin/`、`/api/`、`/cms-api/`、`/search` 和 `/*/search`；不要为了让某个页面被收录而整体放开后台或接口路径。

## 元数据与结构化数据

- 标题、描述、canonical、`hreflang`、Open Graph 和 JSON-LD 由页面统一生成，不在单个组件里另写一套。页面级入口见 [`BaseLayout.astro`](../../apps/web/src/layouts/BaseLayout.astro) 和 [`page-seo.ts`](../../apps/web/src/lib/page-seo.ts)。
- 作品详情输出 `ImageObject` 等作品结构化数据；角色页输出 `CollectionPage`、`Thing` 和 `ItemList`；创作者页输出 `ProfilePage` 和 `Person`；专题按连载或合集输出 `ComicSeries`、`ComicIssue` 或 `CollectionPage`。以现有组件和测试为准，不凭印象添加字段。
- 结构化数据只写页面真实存在的内容。作者、来源和授权缺失时留空，不编造 `creator`、许可证或日期。
- 修改标题、描述或 JSON-LD 时同时核对四语页面、分享图和 OpenAPI 单件，避免页面与接口不一致。

## 发现入口与缓存

- 保留 `sitemap.xml`、`sitemap-zh.xml`、`robots.txt`、`llms.txt` 和 `llms-full.txt` 的现有入口与内容类型。
- 发布、编辑可见性和下架时按[发布服务](../../apps/api/src/services/publish.ts)刷新相关缓存；配置 `INDEXNOW_KEY` 时，发布流程会向 IndexNow 提交本地化路径。未配置时不要声称已提交。
- 公开页面和 OpenAPI 的缓存头见[接口与公开契约](接口与公开契约.md)。Cloudflare Cache Rules 在控制台维护，改动后按[生产运维](../../ops/README.md#边缘缓存规则)核对 `cf-cache-status`。
- 发布后先确认源站，再确认边缘；缓存未刷新时按受影响路径处理，不通过改 URL 绕过。

## 内容收录

本站收录围绕 AI 产品拟人化角色的同人二创，包括梗图、插画、漫画、立绘、设定图、连载和 B 站二创视频。以下规则适用于自动审核、人工复核和站长批次收录：

- 只收 AI 角色拟人化二创。拒绝真人肖像、无关通用表情包、明显盗用商业素材和违法内容。
- 图片必须实际查看原图；视频必须实际查看封面和预览帧，不能只凭标题、标签或作者登记判断。
- 作品须有可核对的中文内容。来源和授权说明按实际情况记录，缺失时留空；作者名、来源 URL 和授权文字逐字来自原稿或申请人，不猜测、不补写不存在的授权。
- 自动发布要求中文、英文和日文完整；英文不夹中文，日文不夹简体中文。角色名、站名和术语按[审核技能](../../ops/hermes/editorial-skill/SKILL.md)执行。
- 分类固定为 `meme`、`illustration`、`setting`、`comic`、`standing`、`other`，单选。标签不重复，译文与中文保持同数量、同顺序。
- 图片自动通过的置信度下限由 `SUBMISSION_AI_MIN_CONFIDENCE` 配置，默认 `0.6`；视频通过要求置信度不低于 `0.8`。阈值是过滤条件，不能替代人工判断。
- 证据不足、权属不清、需要外部核实、涉及永久删除或信息冲突时转人工，不把技术错误当成内容拒绝。
- 已关联作品的历史投稿保留原结论和关联，作品可见性由作品库管理；重审已关联投稿返回 `409`。下架和更正按[架构与重构方案](../架构与重构方案.md#审核与发布)执行。

公开投稿、ZIP、QQ 入站和 GitHub Issue 对账的完整流程见[架构与重构方案](../架构与重构方案.md#审核与发布)。站内预览不得触发真实投稿、审核或外发。

## 常规收录批次单据

站长在后台“日志”的“异步任务”创建 `ai-fill`、`translate`、`translate-topic` 或 `manual-include` 批次。每个批次最多 30 个 ID，入队时记录目标记录版本；重复入队或版本变化会拒绝或记录失败。

常规收录沿用后台任务记录作为单据，不另建表格。至少保留：

- 任务 ID、操作类型、条目 ID 和入队版本。
- 当前状态、失败或阻塞条目、`progress.pendingPublication`。
- 处理人、时间和实际发布结果。
- 失败重试记录；阻塞的批发布通过 `POST /api/v1/admin/bulk-jobs/:id/retry-publication` 重新入队。

批次完成后逐条核对失败和阻塞项，抽查公开页面与 OpenAPI 单件，确认四语、媒体直链、canonical 和可见性。批次涉及数据库或批量生产写时按 L4 执行，不能因为“常规收录”降级。

## 验证

```bash
pnpm --filter @dafeiyu/web test
pnpm --filter @dafeiyu/api test
pnpm typecheck
pnpm test
```

手动核对至少包括：

- 四语详情和角色页的 `200`、canonical、`hreflang`、JSON-LD 和语言切换。
- 旧作品地址和旧图片地址的 `200` 或 `301`。
- OpenAPI 单件的 `id`、`revision`、`detailUrl` 和媒体地址。
- 筛选、搜索和越界页的 `noindex`，以及 `robots.txt` 的禁止项。
- sitemap、`llms.txt` 和发布后的缓存状态。
- 批次任务的失败、阻塞、重试和公开结果。

## 回退

- 元数据、路由或重定向改动回退提交并重新部署，清除受影响缓存，确认旧 URL 仍可访问。
- 内容问题优先修正字段或调整可见性；不要删除作品或重建 ID。下架媒体从隔离区恢复，永久删除保留 `sha256` 墓碑。
- 批次发布出错时先暂停或停止后续条目，保留任务记录和已发布结果，再按条目修正；不要清空任务历史。
- 回退证据保留 URL、状态码、关键元数据片段、OpenAPI 结果和任务 ID。

[公网验收](../公网验收.md)按指定样本核对结构化数据、公开链接、媒体和两份 sitemap 的实际条目。全站持续巡检和 IndexNow 状态面板仍需另行跟踪。
