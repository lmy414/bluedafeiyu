# 生产运维

本文说明仓库提供的部署脚本、服务单元和核验方法。具体主机、目录、账号、排期和恢复清单由部署者在私有环境中维护。 [开发约定](../AGENTS.md) · [系统拓扑](../docs/架构与重构方案.md#系统拓扑)

| 组件 | 职责 |
| --- | --- |
| `nginx` | 在主域终止源站 TLS，处理代理和缓存头 |
| Web | Astro 服务端渲染和前台资源 |
| API | Hono 业务接口、管理台、审核校验和发布 |
| PostgreSQL 16 | 业务数据、任务进度、审计和通知状态 |
| RSSHub | 提供 B 站视频订阅，供视频同步任务读取 |
| 审核执行器 | 通过回环 API 逐项领取和提交审核结果。可选用 Hermes 或兼容客户端 |

## 部署

按[根包声明](../package.json)准备 Node.js 和 pnpm。数据库备份需要 PostgreSQL 16 客户端和 `zstd`。使用仓库提供的 Hermes 容器时还需要 Docker。

先核对[部署脚本](deploy-v2.sh)、[服务单元](systemd/)和 [Chromium 检查脚本](check-rsshub-chromium.sh)中的固定路径、服务账号和依赖。下文的 `CHECKOUT` 表示检出目录，`SERVICE_USER` 表示站点服务账号。它们只用于示例命令，设置这两个变量不会改写脚本或单元里的固定值。

**部署前确认审核执行器。** 环境目录中的 `hermes-model.env` 非空时，部署脚本会安装 Hermes 审核资源并启用 `dafeiyu-v2-editorial.timer`。文件缺失或为空时，脚本跳过这一步，但不会停用已运行的计时器。使用其他执行器时，先按[切换步骤](hermes-switch.md#切换与回退)核对调度和在途任务。

1. 在本地用锁文件安装依赖并运行相关检查，从 `main` 建分支、开 PR，PR 正文独立一行写 `Closes #<Issue 编号>`。在 Issue 或 PR 记录复核方式：复核人、实际运行的检查及结论，以及待发布的完整 40 位提交号。维护者复核并授权后合入 `main`；不得直接推送 `main`，也不得部署未记录复核的提交。取回 `main` 后确认提交号：

   ```bash
   git fetch origin main
   git rev-parse origin/main
   ```

   同时记录当前生产提交及本次迁移，确认最近一次数据库备份可用。
2. 在宿主机以 root 从生产工作目录执行下列命令。生产发布只接受 `main`，`EXPECTED_SHA` 必填且须为完整 40 位小写提交号。

   ```bash
   cd "${CHECKOUT:?}" || exit 1
   EXPECTED_SHA="<40 位提交号>"
   export EXPECTED_SHA
   bash ops/deploy-v2.sh
   ```

3. 脚本先核对 root 身份、检出目录和环境文件。取得部署锁后，脚本以服务账号核对分支为 `main`，工作树干净（含未跟踪文件）。从 `origin` 取回的 `main` 必须与 `EXPECTED_SHA` 相同，且当前 `HEAD` 可快进到该提交。任一项不符都会在安装依赖、构建和迁移前退出。

   校验通过后，脚本精确快进并记录提交号，验证 RSSHub Chromium。已有版本运行时，先按[平滑切换](#平滑切换)将请求转到旧构建的临时副本。再安装锁定依赖、构建四个包并执行 Drizzle 迁移。随后安装 systemd 单元，依次重启 API 和 Web，验证回环响应，启用发布重试计时器。

   全部步骤成功后，脚本复查 `HEAD` 仍为 `EXPECTED_SHA`，核验主服务并切回流量。旧请求结束后停止临时副本，打印并记录发布结果和回退方式。中途失败时，先核对日志、目标提交和发布前提交，再重试或回退。成功记录出现前不得视为已上线。
4. 迁移、服务或缓存规则有变化时，按下文完成上线核验。首次配置时按需启用 Web、API 和[站点计时器](#定时任务)。Issue 对账和飞书外发箱会操作生产目标，启用前核对目标仓库和群组。

发布前可在宿主机单独运行同一目标校验。成功时只输出已核验提交号，不移动当前分支。

```bash
EXPECTED_SHA="<40 位提交号>"
runuser -u "${SERVICE_USER:?}" -- bash "${CHECKOUT:?}/ops/verify-deploy-target.sh" \
  "$CHECKOUT" "$EXPECTED_SHA"
```

纯说明文档和环境示例可在宿主机只做快进拉取，但不得越过评审进入代码或运行配置提交。仍使用同一目标校验并以 `--apply` 精确快进，不要手工合并或指定未经校验的提交。独立部署的审核执行器需要按其自身流程更新。

```bash
EXPECTED_SHA="<40 位文档提交号>"
runuser -u "${SERVICE_USER:?}" -- bash "${CHECKOUT:?}/ops/verify-deploy-target.sh" \
  "$CHECKOUT" "$EXPECTED_SHA" --apply
```

### 从旧主分支首次切换

生产仍停在引入 `ops/verify-deploy-target.sh` 之前的 `main` 时，工作树里没有目标校验工具，旧 `ops/deploy-v2.sh` 也可能在快进移动工作树后继续读取已变化的文件。不要从旧工作树运行部署或手工执行 `git merge`。首次切换时，在部署锁内从已复核提交读取校验脚本，校验并快进后，再运行新检出的部署脚本。

先以站点服务账号取回 `main`，确认 `origin/main` 与复核记录中的完整 40 位提交号一致，并记录当前生产提交。

```bash
root="${CHECKOUT:?}"
runuser -u "${SERVICE_USER:?}" -- git -C "$root" fetch --quiet --no-tags origin main
runuser -u "$SERVICE_USER" -- git -C "$root" rev-parse 'origin/main^{commit}'
runuser -u "$SERVICE_USER" -- git -C "$root" rev-parse 'HEAD^{commit}'
```

确认输出与复核记录一致后，以 root 在同一个 shell 中持有与部署脚本相同的锁，从该提交读取校验脚本并精确快进。校验失败时先排查原因，不要继续，也不要移动工作树。切换前记录的当前生产提交是该次切换的回退依据；新脚本再次部署时会以目标提交作为 previous。

```bash
set -euo pipefail
EXPECTED_SHA="<已复核的 40 位提交号>"
[[ $EXPECTED_SHA =~ ^[0-9a-f]{40}$ ]]
exec 9>/run/lock/dafeiyu-v2-deploy.lock
flock -n 9
[[ $(runuser -u "$SERVICE_USER" -- git -C "$root" rev-parse 'origin/main^{commit}') == "$EXPECTED_SHA" ]]
runuser -u "$SERVICE_USER" -- git -C "$root" show "$EXPECTED_SHA:ops/verify-deploy-target.sh" | runuser -u "$SERVICE_USER" -- bash -s -- "$root" "$EXPECTED_SHA" --apply
flock -u 9
exec 9>&-
```

快进后，在同一 root shell 用新检出的部署脚本完成安装、迁移、重启和健康检查。该脚本会再次核对同一提交。

```bash
export EXPECTED_SHA
bash "$root/ops/deploy-v2.sh"
```

### 平滑切换

首次使用前，在 Nginx 的 `http` 上下文加载一次[上游映射](nginx/dafeiyu-v2-handover.conf)。按[代理片段](nginx/dafeiyu-v2-proxy.inc)更新 Web 和 API 的 `proxy_pass`，保留已有的安全、压缩和缓存配置。备份旧配置，执行 `nginx -t`，通过后重载并核对首页、英文立绘分类页和 API。首次更新部署脚本本身时，按[首次切换步骤](#从旧主分支首次切换)先核验目标版本。

[切换脚本](web-handover.sh)只在部署期间用服务账号多运行一组 Web 和 API。临时副本读取单独复制的构建产物，Web 只访问配套的回环 API。切换前须确认备用端口空闲、内存足够同时构建和运行两组服务，并确保迁移能兼容前一版应用。脚本不复制数据库或依赖目录。涉及破坏性迁移时另行安排维护窗口。

脚本在两个方向都要求健康接口、首页和 `/en/categories/standing` 实际返回 `200`。Nginx 重载后，脚本等待旧工作进程退出。若主服务未就绪，备用版本继续接流量。检查两个 `dafeiyu-v2-standby-*.service` 的状态和日志，修复后用已复核的完整提交号重试。临时单元和路由标记在重启主机后失效，恢复期间保持主机运行。

若重载后无法确认旧请求已结束，保留两组进程。核对运行中的 Nginx 工作进程、路由标记和两个上游。确认主服务可用且旧工作进程已退出后，再停止临时单元，清理脚本生成的 `previous` 标记和临时构建。需要回到原代理配置时，先按[回滚](#回滚)恢复可用的主服务，再恢复备份的代理片段，移除上游映射，检查配置并重载。

隔离验证需要 Linux、Nginx、Python 3、Node.js 和已构建的 Web。在仓库根目录运行 `python3 tests/ops/web-handover.py`。测试使用样例 API、临时代理和动态回环端口，分别记录直接重启、正常切换、主服务不可用和切回时的状态码及耗时。

### 旧哈希资源

前台 HTML 的浏览器缓存为 60 秒、边缘缓存 300 秒并允许 600 秒后台更新，而 `/_astro/` 上的哈希文件使用一年 `immutable` 缓存。构建会清空 `apps/web/dist`，因此部署前把当前 `_astro` 归档到 `apps/web/.build/assets/gen-<序号>`，构建完成后再把归档里新构建没有的同名文件放回。同名文件始终以本次构建为准，构建输出路径和文件名不变。

- 默认保留两代，单代约 2 MB，归档上限约 4 MB；放回后 `dist` 最多比单次构建多两代旧文件。`DAFEIYU_V2_ASTRO_GENERATIONS=0` 关闭保留并清理归档，也只能取 `0`–`9`。未设置或取值无效时按 2 处理，不会让部署失败。
- 归档、放回和清理都在部署锁内执行，失败只打印提示并沿用原有行为，不改变校验、构建、迁移、重启和切换顺序。归档目录由站点服务账号持有，Nginx 不读取它。
- 切换期间旧构建仍由 `.build/standby` 提供服务，与本归档互不影响；回滚仍是回退 PR 重新部署。卸载该机制时回退提交即可，残留的 `apps/web/.build/assets` 可直接删除。

## 环境变量

环境文件由管理员私下维护，只向相应服务开放读取权限。更改 API 或 Web 配置后重启对应服务。Web 公共域名参与构建时的主机检查，修改它时走完整部署。

轮换审核令牌或 Issue 读取令牌时，同步更新获授权的客户端并验证队列查询。详见[凭据轮换](hermes-switch.md#凭据轮换)。

| 文件 | 变量与用途 |
| --- | --- |
| `api.env` | `HOST`、`PORT` 指定监听地址和端口。`NODE_ENV=production`，`SITE_PUBLIC_URL` 为主域，`ADMIN_DIST_DIR` 指向管理台构建目录。`TRUST_PROXY_HOPS` 按可信代理层数设置，`ALLOWED_ORIGINS` 只列批准的额外来源 |
| `api.env` | `SLOW_REQUEST_LOG_MS` 设置慢请求日志阈值，单位为毫秒，取正整数。未设置或无效时使用 2000 ms。请求耗时超过阈值时写日志。 |
| `api.env` | `ADMIN_REQUEST_TIMEOUT_MS` 设置管理和 Hermes 接口返回响应的超时阈值，单位为毫秒，取正整数且小于 75000，未设置或无效时使用 60000 ms。超时返回 `504 request_timeout`，已开始的数据库与 I/O 工作会继续。 |
| `api.env` | `DATABASE_URL` 使用运行账号，迁移须有建表和启用 `pg_trgm` 的权限。`SESSION_SECRET` 至少 32 字符，轮换后已有管理会话失效 |
| `api.env` | `DB_POOL_MAX` 为每个进程的连接池上限（默认 10），`DB_IDLE_TIMEOUT_S` 为连接空闲回收时间（秒，默认 60），`DB_MAX_LIFETIME_S` 为连接最长存活时间（秒，默认 1800） |
| `api.env` | `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` 用于媒体、暂存及备份桶的对象读写。桶名由 `R2_MEDIA_BUCKET`、`R2_STAGING_BUCKET`、`R2_BACKUPS_BUCKET` 指定，`R2_PUBLIC_BASE_URL` 设为图片域 |
| `api.env` | `TURNSTILE_SECRET_KEY` 与前台站点键配对。`HERMES_REVIEW_TOKEN` 和 `ADMIN_WORKER_TOKEN` 分别授权投稿审核与站长、视频及申请工具。旧版投稿令牌可用 `SUBMISSION_HERMES_REVIEW_TOKEN` 兜底 |
| `api.env` | `QQ_INBOUND_TOKEN` 与 QQ 插件入站令牌配对，旧名为 `SUBMISSION_QQ_INBOUND_TOKEN`。`SUBMISSION_QQ_GROUP_ALLOWLIST` 为群号列表，`SUBMISSION_QQ_IMAGE_HOST_ALLOWLIST` 为远程图片主机列表，均以逗号分隔。可用 `SUBMISSION_QQ_ENABLED=false` 暂停入站，`SUBMISSION_MAX_BYTES` 和 `SUBMISSION_QQ_TIMEOUT_MS` 分别控制大小和下载超时 |
| `api.env` | `SUBMISSION_AI_MIN_CONFIDENCE` 控制图片自动通过的置信度下限，默认 `0.6` |
| `api.env` | `CF_ZONE_ID` 和 `CF_API_TOKEN` 成对配置。令牌仅授予目标 Zone 的 `Cache Purge → Purge` 权限 |
| `api.env` | `FEISHU_NOTIFY_APP_ID`、`FEISHU_NOTIFY_APP_SECRET`、`FEISHU_NOTIFY_CHAT_ID` 用于机器人通知，应用须能向目标群发送消息 |
| `api.env` | 视频任务读取 `RSSHUB_URL` 和 `BILIBILI_PUBLIC_COOKIE`。`RSSHUB_URL` 必须是本机 IPv4 回环 HTTP 源。备份任务可用 `DAFEIYU_BACKUP_TMPDIR` 指定服务账号可写的临时目录 |
| `web.env` | `HOST`、`PORT` 指定监听地址和端口，`API_BASE_URL` 指向内部 API，`PUBLIC_SITE_URL` 为主域。`PUBLIC_TURNSTILE_SITEKEY`、`PUBLIC_GA_ID`、`PUBLIC_GA_MEASUREMENT_ID` 为公开值 |
| `web.env` | `API_TIMEOUT_MS` 可覆盖前台服务发起常规 API 请求的超时，单位为毫秒 |
| `issue.env` | `SUBMISSION_GITHUB_TOKEN` 读内容仓 Issue，`GITHUB_WRITE_TOKEN` 回复并关闭 Issue。旧配置可用 `GITHUB_TOKEN` 兜底。若需指定对账机器人账号，使用 `GITHUB_BOT_LOGIN`。确认对账服务加载了对应配置 |
| `hermes-model.env` | 可选的 Hermes 模型凭据，变量名见[容器入口](hermes/container.sh)。此文件非空会触发审核资源安装和调度 |
| `hermes-bridge.env` | 由 Hermes 安装脚本从 `api.env` 和 `issue.env` 生成，供审核容器只读挂载 |

开发和部署模板见 [API 环境示例](../apps/api/.env.example) 与 [Web 环境示例](../apps/web/.env.example)。`ADMIN_EMAIL` 与 `ADMIN_PASSWORD` 仅供 `admin:init` 初始化站长账号时使用。

## 定时任务

以下 5 项站点任务与审核执行器独立。默认调度见[仓库中的 systemd 单元](systemd/)。

| 计时器 | 工作 |
| --- | --- |
| `dafeiyu-v2-video-sync.timer` | 同步到期作者并补抓待审视频预览帧 |
| `dafeiyu-v2-issue-reconcile.timer` | 对账投稿与更正申请，核验已发布结果后回复 Issue |
| `dafeiyu-v2-feishu-outbox.timer` | 重试未发送的飞书通知 |
| `dafeiyu-v2-publication-retry.timer` | 重试到期的图片自动发布及人工收录批发布 |
| `dafeiyu-v2-db-backup.timer` | 用 `pg_dump` 逻辑备份，经 `zstd` 压缩后上传到备份桶的 `postgres/` 前缀，清理超过 30 天的数据库归档 |

用 `systemctl list-timers --all 'dafeiyu-v2-*'` 核对调度，用 `journalctl -u <对应的 .service>` 检查结果。一次性服务在结束后可能显示 `inactive`，以计时器状态、最近一次 `Result` 和日志判定是否正常。

### 审核调度

使用仓库提供的 Hermes 容器时，另有 `dafeiyu-v2-editorial.timer` 检查审核排期。使用兼容执行器时，核对所选调度系统的执行记录和站点的任务进度。切换前先暂停原执行器领取新任务，等待在途任务结束。详见[执行器接入与切换](hermes-switch.md)。

[只读巡检](../docs/runbooks/运营巡检与恢复.md#计时器)默认检查 Hermes 计时器和对应服务。外部调度使用 `--external-review-at` 传入最近一次成功预检的 Unix 秒数。巡检会核对预检时间和本地审核单元的停用状态。

### 发布重试与后台

后台“投稿”默认显示活动审核。用历史范围查看已关联作品的旧投稿。`auto_passed` 只表示通过审核。以 `published`、公开详情页及 OpenAPI 单件结果确认上线。关注发布重试服务日志与后台进度字段。出现永久错误时，先核对暂存图、摘要和当前投稿状态。对阻塞的人工收录批任务，可在后台“日志”的“异步任务”重试发布。批任务详情会保留失败条目和进度。 [审核与发布](../docs/架构与重构方案.md#审核与发布)

### B 站同步与补帧

根据 RSSHub 服务单元核对运行账号、工作目录、`CHROMIUM_EXECUTABLE_PATH` 和 `RSSHUB_SESSION_FILE`。浏览器缺失时，用与项目依赖匹配的 Patchright CLI 恢复 Chromium headless shell。确认服务账号可执行浏览器后，在仓库根目录以 root 运行 `bash ops/check-rsshub-chromium.sh`。

作者详情中的 `502` 可通过 RSSHub 日志和直连订阅复查。上游返回 `-352` 时，分别核验 RSSHub 和视频任务使用的会话。按所用版本的加载方式更新私有会话文件和 `BILIBILI_PUBLIC_COOKIE`。核验 B 站 `nav` 返回 `code=0`、`isLogin=true`。诊断结果只记录状态、作者 UID 和条数。

从宿主机检查 `/health` 与 `/bilibili/user/video/<UID>`。会话更新后可通过后台触发对应作者的同步，或等待计时器处理到期作者。预览帧由同一计时器补抓。保护已有视频及待复核进度，结合作者最近成功时间和补帧计数判断恢复。 [视频同步与审核](../docs/架构与重构方案.md#视频同步与审核)

## Nginx 和 Cloudflare

- 参考[主域配置](nginx/xn--pssy23gqgbz2d718b.com.v2.conf)核对域名、证书、代理和安全片段，确保 `dafeiyu-v2-cache.conf` 只加载一次。同步配置后先执行 `nginx -t`，通过后再执行 `systemctl reload nginx`。 [Nginx 配置目录](nginx/)
- `/_astro/` 继续通过 Web 服务读取构建产物，兼容 `UMask=0027`。成功响应使用一年 `immutable` 缓存。站点地图、`llms*.txt` 和 `robots.txt` 使用 5 分钟浏览器缓存、15 分钟边缘缓存和 1 小时边缘后台更新窗口。
- 后台总览的 Cloudflare 状态为 `configured`、`unavailable` 或 `failed`。发布及作品可见性变更时 API 会按受影响路径请求清除缓存。出现 `failed` 时检查 API 日志中的 HTTP 状态和错误码。轮换令牌后检查后台状态，并在授权窗口验证单文件清除，成功响应应为 HTTP `200` 且 `success=true`。授权范围保持在单 Zone。

### 边缘缓存规则

在主域 Zone 的 **Caching → Cache Rules** 中按顺序添加两条规则。绕过规则放在最后，同一设置以最后匹配的规则为准。 [Cloudflare 规则设置](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/) · [匹配顺序](https://developers.cloudflare.com/cache/how-to/cache-rules/order/)

1. **公开内容**。用下列表达式匹配主域的 `GET`、`HEAD` 和 `PURGE`。`PURGE` 让 Cloudflare [按 URL 清理单个文件](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/)时也能匹配这条规则。范围包括无后缀页面、语言前缀路径、站点地图、`llms*.txt`、`robots.txt`、`/_astro/*` 和 OpenAPI。将 **Cache eligibility** 设为 **Eligible for cache**，将 **Edge TTL** 设为 **Use cache control-header if present, bypass cache if not**。**Browser TTL** 选 **Respect origin**。保留默认缓存键。

   ```text
   (http.host eq "xn--pssy23gqgbz2d718b.com" and http.request.method in {"GET" "HEAD" "PURGE"})
   ```

2. **后台、接口、搜索、投稿和预览**。用下列表达式匹配，将 **Cache eligibility** 设为 **Bypass cache**。内部审核和 CMS 路径仍由源站拒绝公网访问。

   ```text
   (http.host eq "xn--pssy23gqgbz2d718b.com" and (
     http.request.uri.path in {"/admin" "/api" "/cms-api" "/submit" "/submit/" "/submit.html" "/submit.html/" "/search" "/search/" "/search.html" "/search.html/"} or
     starts_with(http.request.uri.path, "/admin/") or
     starts_with(http.request.uri.path, "/api/") or
     starts_with(http.request.uri.path, "/cms-api/") or
     http.request.uri.path wildcard "/*/submit" or
     http.request.uri.path wildcard "/*/submit/" or
     http.request.uri.path wildcard "/*/submit.html" or
     http.request.uri.path wildcard "/*/submit.html/" or
     http.request.uri.path wildcard "/*/search" or
     http.request.uri.path wildcard "/*/search/" or
     http.request.uri.path wildcard "/*/search.html" or
     http.request.uri.path wildcard "/*/search.html/" or
     any(url_decode(http.request.uri.args.names[*])[*] eq "preview-event-popup")
   ))
   ```

清理 `/open-api/v1/` 时，API 把 `/sitemap.xml` 和 `/sitemap-zh.xml` 的完整路径加入同一批[前缀清理请求](https://developers.cloudflare.com/cache/how-to/purge-cache/purge_by_prefix/)。Web 在复用站点地图前核对目录修订号。修订号变化时重新生成地图。无法读取修订号时，Web 直接查询列表生成地图，跳过进程内缓存。

发布作品后，按[公网验收](../docs/公网验收.md)核对两份地图里的作品地址。若清理接口返回成功，公网仍缺条目，先比较源站和公网的 `<loc>`，再检查缓存规则和缓存键。源站内容正确时，可用两份地图的完整文件路径清理前缀，随后复验。

发布规则后，先发 `GET` 填充缓存，再用 `curl -sI` 检查 `cf-cache-status: HIT`。构建资源还应返回 `cache-control: public, max-age=31536000, immutable`。

```bash
site=https://xn--pssy23gqgbz2d718b.com
for path in /characters/deepseek /sitemap.xml /sitemap-zh.xml /llms-full.txt; do
  curl -fsS -o /dev/null "$site$path"
  curl -sI "$site$path" | grep -i '^cf-cache-status:'
done
asset=$(curl -fsS "$site/" | grep -oE '/_astro/[^"[:space:]<>]+\.(css|js)' | head -n 1)
if [ -n "$asset" ]; then
  curl -fsS -o /dev/null "$site$asset"
  curl -sI "$site$asset" | grep -Ei '^(cf-cache-status|cache-control):'
fi
```

## 上线核验

按[审核调度](#审核调度)核对执行器，再检查站点服务、计时器和检出提交。以下示例使用仓库提供的单元名。将 `API_ORIGIN`、`WEB_ORIGIN`、`RSSHUB_URL` 设为各自的回环地址，`SITE_PUBLIC_URL` 设为公开站点地址，均不带末尾斜杠。健康检查和公开页面应返回 `200`，最后两个内部接口从公网访问应返回 `404`。

```bash
systemctl is-active dafeiyu-v2-api dafeiyu-v2-web dafeiyu-rsshub nginx
systemctl list-timers --all 'dafeiyu-v2-*' --no-pager
runuser -u "${SERVICE_USER:?}" -- git -C "${CHECKOUT:?}" status --short --branch
runuser -u "$SERVICE_USER" -- git -C "$CHECKOUT" rev-parse HEAD origin/main
curl -fsS --noproxy '*' "${API_ORIGIN:?}/api/v1/health"
curl -fsS --noproxy '*' -o /dev/null "${WEB_ORIGIN:?}/"
curl -fsS --noproxy '*' "${RSSHUB_URL:?}/health"
curl -fsS -o /dev/null "${SITE_PUBLIC_URL:?}/"
curl -fsS -o /dev/null "$SITE_PUBLIC_URL/open-api/v1/index.json"
curl -fsS -o /dev/null "$SITE_PUBLIC_URL/admin/"
curl -sS -o /dev/null -w '%{http_code}\n' "$SITE_PUBLIC_URL/api/v1/internal/agent"
curl -sS -o /dev/null -w '%{http_code}\n' "$SITE_PUBLIC_URL/cms-api/agent"
```

按变更核验后台数据库、R2 和 Cloudflare 健康状态，检查审核或同步服务最近一次执行。发布相关改动抽查四语详情、三个公开媒体对象和 OpenAPI 单件。页面相关改动抽查 `/zh-hant/characters/mimo` 的角色 JSON-LD 和创作者 `ProfilePage`。 [结构化数据契约](../docs/架构与重构方案.md#公开接口页面与兼容)

## 回滚

常规版本回滚走与发布相同的 Issue 和 PR 流程。先核对当前数据库与上一版应用的迁移兼容性；兼容时从 `main` 建回退分支，用 `git revert` 生成回退提交并开 PR，通过复核后合入 `main`，再以完整 40 位提交号按正常流程部署。部署脚本会打印发布前后提交号并写入系统日志，回退以这些记录为基准。不要直接推送 `main`，不要把生产检出重置到任意未核验提交，也不要跳过目标校验发布。需要立即恢复时，先暂停写入与相关作业、确认迁移兼容并完成备份，然后仍按上述回退 PR 流程部署。涉及不兼容迁移时，先暂停受影响写入与作业，备份当前库，再使用核验过的备份或修复迁移。在隔离库验证 PostgreSQL 逻辑备份后再恢复生产。保留回滚窗口新增的投稿、作品和审核决定供对账。

跨版本恢复时先盘点并备份新增写入，暂停相关任务，再核对目标版本的数据库、媒体、审核和 QQ 入站兼容性。确认源站与任务处理正常后，恢复对应的重定向规则、刷新缓存并复核公网路径。若只需更换审核执行器，按[切换与回退](hermes-switch.md#切换与回退)处理，保留站点数据和任务进度。
