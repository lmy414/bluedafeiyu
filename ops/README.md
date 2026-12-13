# 生产运维

蓝色大肥鱼 v2 运行在 `locvps-hk`。生产检出为 `/srv/new-business/dafeiyu-v2`，归 `dafeiyu-v2` 用户所有，跟踪 `lmy414/bluedafeiyu` 的 `origin/main`。主域为 `xn--pssy23gqgbz2d718b.com`，`www` 跳转至主域。 [开发约定](../AGENTS.md) · [系统拓扑](../docs/架构与重构方案.md#系统拓扑)

| 服务 | 地址或路径 |
| --- | --- |
| `nginx` | 在主域终止源站 TLS，处理代理和缓存头 |
| `dafeiyu-v2-web` | Astro SSR，`127.0.0.1:4330` |
| `dafeiyu-v2-api` | Hono API 和 `/admin/`，`127.0.0.1:4331` |
| PostgreSQL 16 集群 `dafeiyuv2` | 回环端口 `5432`，数据库 `dafeiyu_v2`，数据目录 `/srv/new-business/dafeiyu-v2/pgdata` |
| `dafeiyu-rsshub` | `127.0.0.1:1200`，以 `dafeiyu-admin` 运行 |
| 独立 Hermes 审核 | systemd 启动短生命周期 Docker 容器，使用宿主机网络访问回环 API |

## 部署

生产使用系统级 Node.js 22.23.2、pnpm 11.22.0、PostgreSQL 16 客户端、`zstd` 和 Docker。systemd 固定使用 `/usr/bin/node`。更换版本前核对[根包声明](../package.json)中的 `engines.node`。

1. 在本地用锁文件安装依赖并运行相关检查，从 `main` 建分支、开 PR，PR 正文独立一行写 `Closes #<Issue 编号>`。在 Issue 或 PR 记录复核方式：复核人、实际运行的检查及结论，以及待发布的完整 40 位提交号。维护者复核并授权后合入 `main`；不得直接推送 `main`，也不得部署未记录复核的提交。取回 `main` 后确认提交号：

   ```bash
   git fetch origin main
   git rev-parse origin/main
   ```

   同时记录当前生产提交及本次迁移，确认最近一次数据库备份可用。
2. 在宿主机以 root 从生产工作目录执行下列命令。生产发布只接受 `main`，`EXPECTED_SHA` 必填且须为完整 40 位小写提交号。

   ```bash
   cd /srv/new-business/dafeiyu-v2
   EXPECTED_SHA="<40 位提交号>"
   export EXPECTED_SHA
   bash ops/deploy-v2.sh
   ```

3. 脚本在部署锁内核对 root 执行身份、生产检出和环境文件，再以 `dafeiyu-v2` 用户确认当前分支为 `main`、工作树干净（含未跟踪文件）。随后从 `origin` 取回 `main`，要求它与 `EXPECTED_SHA` 相同，且当前 `HEAD` 可快进到该提交。任一项不符都在安装依赖、构建和迁移前退出。校验通过后精确快进到已核验提交，只记录并打印发布前后提交号，此时还不宣告上线。接着验证 RSSHub Chromium，安装锁定依赖，构建四个包并执行 Drizzle 迁移。随后安装 systemd 单元，依次重启 API 和 Web 并验证回环响应。脚本启用发布重试计时器。存在 `hermes-model.env` 时也安装审核资源并启用审核计时器。全部步骤成功后，脚本再复查 `HEAD` 仍为 `EXPECTED_SHA`，才打印并写入系统日志的成功记录与回退方式。中途失败时，脚本说明目标提交和发布前提交，并提示检出与服务状态未经核实；应检查日志后再重试或回退。成功记录出现前不得视为已上线。
4. 迁移、服务或缓存规则有变化时，按下文完成上线核验。首次配置时用 `systemctl enable --now <单元>` 启用两项常驻服务和六个计时器。Issue 对账和飞书外发箱会操作生产目标，启用前核对目标仓库和群组。

发布前可在宿主机单独运行同一目标校验。成功时只输出已核验提交号，不移动当前分支。

```bash
EXPECTED_SHA="<40 位提交号>"
runuser -u dafeiyu-v2 -- bash /srv/new-business/dafeiyu-v2/ops/verify-deploy-target.sh \
  /srv/new-business/dafeiyu-v2 "$EXPECTED_SHA"
```

纯说明文档和环境示例可在宿主机只做快进拉取，但不得越过评审进入代码或运行配置提交。仍使用同一目标校验并以 `--apply` 精确快进，不要手工合并或指定未经校验的提交。Hermes 的 `SKILL.md` 随下次审核资源安装生效。使用 QuickSite Studio 的 `qss` 执行生产写操作时指定 `--server locvps-hk --yes --source agent-skill`。

```bash
EXPECTED_SHA="<40 位文档提交号>"
runuser -u dafeiyu-v2 -- bash /srv/new-business/dafeiyu-v2/ops/verify-deploy-target.sh \
  /srv/new-business/dafeiyu-v2 "$EXPECTED_SHA" --apply
```

### 从旧主分支首次切换

生产仍停在引入 `ops/verify-deploy-target.sh` 之前的 `main` 时，工作树里没有目标校验工具，旧 `ops/deploy-v2.sh` 也可能在快进移动工作树后继续读取已变化的文件。不要从旧工作树运行部署或手工执行 `git merge`。首次切换时，在部署锁内从已复核提交读取校验脚本，校验并快进后，再运行新检出的部署脚本。

先以 `dafeiyu-v2` 用户取回 `main`，确认 `origin/main` 就是复核记录中的完整 40 位提交号，并记录当前生产提交：

```bash
root=/srv/new-business/dafeiyu-v2
runuser -u dafeiyu-v2 -- git -C "$root" fetch --quiet --no-tags origin main
runuser -u dafeiyu-v2 -- git -C "$root" rev-parse 'origin/main^{commit}'
runuser -u dafeiyu-v2 -- git -C "$root" rev-parse 'HEAD^{commit}'
```

确认输出与复核记录一致后，以 root 在同一个 shell 中持有与部署脚本相同的锁，从该提交读取校验脚本并精确快进。校验失败时先排查原因，不要继续，也不要移动工作树。切换前记录的当前生产提交是该次切换的回退依据；新脚本再次部署时会以目标提交作为 previous。

```bash
set -euo pipefail
EXPECTED_SHA="<已复核的 40 位提交号>"
[[ $EXPECTED_SHA =~ ^[0-9a-f]{40}$ ]]
exec 9>/run/lock/dafeiyu-v2-deploy.lock
flock -n 9
[[ $(runuser -u dafeiyu-v2 -- git -C "$root" rev-parse 'origin/main^{commit}') == "$EXPECTED_SHA" ]]
runuser -u dafeiyu-v2 -- git -C "$root" show "$EXPECTED_SHA:ops/verify-deploy-target.sh" | runuser -u dafeiyu-v2 -- bash -s -- "$root" "$EXPECTED_SHA" --apply
flock -u 9
exec 9>&-
```

快进后，在同一 root shell 用新检出的部署脚本完成安装、迁移、重启和健康检查。该脚本会再次核对同一提交。

```bash
export EXPECTED_SHA
bash "$root/ops/deploy-v2.sh"
```

## 环境变量

宿主机配置保存在 `/etc/dafeiyu-v2/`，由 root 管理。`api.env`、`web.env` 为 `0640 root:dafeiyu-v2`，Issue 和 Hermes 凭证文件为 `0600 root:root`。使用私有编辑方式维护，避免输出文件内容。环境文件中的变量在下次服务启动时读取。更改 API 或 Web 配置后重启对应服务。Web 公共域名同时参与构建时的主机检查，修改它时走完整部署。修改 API 的 Hermes 令牌或 Issue 读取令牌后重新安装审核资源以更新桥接文件。

| 文件 | 变量与用途 |
| --- | --- |
| `api.env` | `HOST=127.0.0.1`、`PORT=4331`、`NODE_ENV=production`、`SITE_PUBLIC_URL` 为主域、`ADMIN_DIST_DIR=/srv/new-business/dafeiyu-v2/apps/admin/dist`、`TRUST_PROXY_HOPS=1`。`ALLOWED_ORIGINS` 只列批准的额外来源 |
| `api.env` | `SLOW_REQUEST_LOG_MS` 设置慢请求日志阈值，单位为毫秒，取正整数。未设置或无效时使用 2000 ms。请求耗时超过阈值时写日志。 |
| `api.env` | `ADMIN_REQUEST_TIMEOUT_MS` 设置管理和 Hermes 接口返回响应的超时阈值，单位为毫秒，取正整数且小于 75000，未设置或无效时使用 60000 ms。超时返回 `504 request_timeout`，已开始的数据库与 I/O 工作会继续。 |
| `api.env` | `DATABASE_URL` 使用运行账号，迁移须有建表和启用 `pg_trgm` 的权限。`SESSION_SECRET` 至少 32 字符，轮换后已有管理会话失效 |
| `api.env` | `DB_POOL_MAX` 为每个进程的连接池上限（默认 10），`DB_IDLE_TIMEOUT_S` 为连接空闲回收时间（秒，默认 60），`DB_MAX_LIFETIME_S` 为连接最长存活时间（秒，默认 1800） |
| `api.env` | `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` 用于媒体、暂存及备份桶的对象读写。桶名由 `R2_MEDIA_BUCKET`、`R2_STAGING_BUCKET`、`R2_BACKUPS_BUCKET` 指定，`R2_PUBLIC_BASE_URL` 设为图片域 |
| `api.env` | `TURNSTILE_SECRET_KEY` 与前台站点键配对。`HERMES_REVIEW_TOKEN` 和 `ADMIN_WORKER_TOKEN` 分别授权投稿审核与站长、视频及申请工具。旧版投稿令牌可用 `SUBMISSION_HERMES_REVIEW_TOKEN` 兜底 |
| `api.env` | `QQ_INBOUND_TOKEN` 与 QQ 插件入站令牌配对，旧名为 `SUBMISSION_QQ_INBOUND_TOKEN`。`SUBMISSION_QQ_GROUP_ALLOWLIST` 为群号列表，`SUBMISSION_QQ_IMAGE_HOST_ALLOWLIST` 为远程图片主机列表，均以逗号分隔。可用 `SUBMISSION_QQ_ENABLED=false` 暂停入站，`SUBMISSION_MAX_BYTES` 和 `SUBMISSION_QQ_TIMEOUT_MS` 分别控制大小和下载超时 |
| `api.env` | `SUBMISSION_AI_MIN_CONFIDENCE` 控制图片自动通过的置信度下限，默认 `0.6` |
| `api.env` | `CF_ZONE_ID` 和 `CF_API_TOKEN` 成对配置。令牌 `bluedafeiyu-v2-cache-purge` 仅授予主站单 Zone 的 `Cache Purge → Purge` |
| `api.env` | `FEISHU_NOTIFY_APP_ID`、`FEISHU_NOTIFY_APP_SECRET`、`FEISHU_NOTIFY_CHAT_ID` 用于机器人通知，应用须能向目标群发送消息 |
| `api.env` | 视频任务读取 `RSSHUB_URL=http://127.0.0.1:1200` 和 `BILIBILI_PUBLIC_COOKIE`。备份任务可用 `DAFEIYU_BACKUP_TMPDIR` 指定运行用户可写的临时目录 |
| `web.env` | `HOST=127.0.0.1`、`PORT=4330`、`API_BASE_URL=http://127.0.0.1:4331`、`PUBLIC_SITE_URL` 为主域。`PUBLIC_TURNSTILE_SITEKEY`、`PUBLIC_GA_ID`、`PUBLIC_GA_MEASUREMENT_ID` 为公开值 |
| `web.env` | `API_TIMEOUT_MS` 可覆盖前台服务发起常规 API 请求的超时，单位为毫秒 |
| `issue.env` | `SUBMISSION_GITHUB_TOKEN` 读内容仓 Issue，`GITHUB_WRITE_TOKEN` 回复并关闭 Issue。旧配置可用 `GITHUB_TOKEN` 兜底。若需指定对账机器人账号，使用 `GITHUB_BOT_LOGIN`。由 `dafeiyu-v2-issue-reconcile.service.d/credentials.conf` 加载 |
| `hermes-model.env` | `OPENKODO_API_KEY` 用于独立审核模型 |
| `hermes-bridge.env` | 安装脚本从 `api.env` 复制审核与站长令牌，从 `issue.env` 复制 `SUBMISSION_GITHUB_TOKEN`。容器只读挂载，轮换时更新来源文件并重新安装 |

开发和部署模板见 [API 环境示例](../apps/api/.env.example) 与 [Web 环境示例](../apps/web/.env.example)。`ADMIN_EMAIL` 与 `ADMIN_PASSWORD` 仅供 `admin:init` 初始化站长账号时使用。

## 定时任务

| 计时器 | 调度 | 工作 |
| --- | --- | --- |
| `dafeiyu-v2-video-sync.timer` | 每分钟 | 同步到期作者并补抓待审视频预览帧 |
| `dafeiyu-v2-issue-reconcile.timer` | 每 10 分钟 | 对账投稿与更正申请，核验已发布结果后回复 Issue |
| `dafeiyu-v2-feishu-outbox.timer` | 每分钟 | 重试未发送的飞书通知 |
| `dafeiyu-v2-publication-retry.timer` | 每分钟 | 重试到期的图片自动发布及人工收录批发布 |
| `dafeiyu-v2-editorial.timer` | 每分钟检查，Hermes 每 5 分钟计划触发 | 独立审核，兼顾图片、视频、申请与后台批任务 |
| `dafeiyu-v2-db-backup.timer` | 香港时间每日 03:30 | `pg_dump` 逻辑备份，经 `zstd` 压缩后上传 `dafeiyu-backups/postgres/`，清理超过 30 天的备份 |

用 `systemctl list-timers --all 'dafeiyu-v2-*'` 核对调度，用 `journalctl -u <对应的 .service>` 检查结果。一次性服务在结束后可能显示 `inactive`，以计时器状态、最近一次 `Result` 和日志判定是否正常。

### 独立 Hermes 审核

生产使用镜像 `hermes-webui:runtime-before-slim-20261124`、模型 `custom:openkodo` 的 `deepseek-v4.1-flash-1017`。容器读写 `/var/lib/dafeiyu-v2-editorial`（`0700 root:root`），任务名为 `dafeiyu-review-cycle`。审核技能和插件由 `ops/hermes/install-review.sh` 安装。安装时等待当前审核结束，避免与运行中的实例同时写入审核状态。

在生产检出以 root 查看排期和近期运行。`list` 可能提示 Hermes Gateway 未启动，本站由 systemd 调用 `hermes cron tick`，以计时器与运行日志核对调度。需要点跑时执行 `run-review.sh queue`，任务将在下次 systemd 检查时领取并处理真实队列。

```bash
bash ops/hermes/run-review.sh list
bash ops/hermes/run-review.sh runs
journalctl -u dafeiyu-v2-editorial.service -n 50 --no-pager
```

任务工具、队列处理约束及旧桥接见 [审核技能](hermes/editorial-skill/SKILL.md) 和 [Hermes 运维与旧桥接](hermes-switch.md)。

### 发布重试与后台

后台“投稿”默认显示活动审核。用历史范围查看已关联作品的旧投稿。`auto_passed` 只表示通过审核。以 `published`、公开详情页及 OpenAPI 单件结果确认上线。关注发布重试服务日志与后台进度字段。出现永久错误时，先核对暂存图、摘要和当前投稿状态。对阻塞的人工收录批任务，可在后台“日志”的“异步任务”重试发布。批任务详情会保留失败条目和进度。 [审核与发布](../docs/架构与重构方案.md#审核与发布)

### B 站同步与补帧

RSSHub 的工作目录为 `/srv/apps/dafeiyu-admin/src/ops/rsshub`。2026 年 11 月 29 日核验的版本为 RSSHub `1.0.0-master.70e402b`、Patchright `1.64.1`、Chromium `156.0.8078.4`。`/etc/dafeiyu/rsshub.env` 指定 `CHROMIUM_EXECUTABLE_PATH` 和 `RSSHUB_SESSION_FILE`。浏览器缺失时，在 RSSHub 工作目录用已安装的 Patchright CLI 恢复对应版本的 Chromium headless shell，保持 `dafeiyu-admin` 可执行，然后以 root 运行 `bash ops/check-rsshub-chromium.sh`。

作者详情中的 `502` 可通过 RSSHub 日志和直连订阅复查。上游返回 `-352` 时更新有效会话，并分别核验 RSSHub 与视频作业使用的会话。按现有会话维护流程原子替换 `/etc/dafeiyu/rsshub/session.json`，保留 `cookie`、`savedAt` 和 `0640 root:dafeiyu-admin`，更新 `savedAt` 后 RSSHub 热加载。同时维护 `api.env` 的 `BILIBILI_PUBLIC_COOKIE`，下一次视频任务会读取新值。核验 B 站 `nav` 返回 `code=0`、`isLogin=true`。诊断结果只记录状态、作者 UID 和条数。

从宿主机检查 `/health` 与 `/bilibili/user/video/<UID>`。会话更新后可通过后台触发对应作者的同步，或等待计时器处理到期作者。预览帧由同一计时器补抓。保护已有视频及待复核进度，结合作者最近成功时间和补帧计数判断恢复。 [视频同步与审核](../docs/架构与重构方案.md#视频同步与审核)

## Nginx 和 Cloudflare

- 主域源站配置为 `/etc/nginx/sites-enabled/xn--pssy23gqgbz2d718b.com`，对应仓库 [主域配置](nginx/xn--pssy23gqgbz2d718b.com.v2.conf)。代理和安全片段安装到 `/etc/nginx/snippets/`，`dafeiyu-v2-cache.conf` 在 `/etc/nginx/conf.d/` 加载一次。同步配置后先执行 `nginx -t`，通过后再执行 `systemctl reload nginx`。 [Nginx 配置目录](nginx/)
- `/_astro/` 继续通过 Web 服务读取构建产物，兼容 `UMask=0027`。成功响应使用一年 `immutable` 缓存。站点地图、`llms*.txt` 和 `robots.txt` 使用 5 分钟浏览器缓存、15 分钟边缘缓存和 1 小时边缘后台更新窗口。
- 后台总览的 Cloudflare 状态为 `configured`、`unavailable` 或 `failed`。发布及作品可见性变更时 API 会按受影响路径请求清除缓存。出现 `failed` 时检查 API 日志中的 HTTP 状态和错误码。轮换令牌后检查后台状态，并在授权窗口验证单文件清除，成功响应应为 HTTP `200` 且 `success=true`。授权范围保持在单 Zone。

### 边缘缓存规则

在主域 Zone 的 **Caching → Cache Rules** 中按顺序添加两条规则。绕过规则放在最后，同一设置以最后匹配的规则为准。 [Cloudflare 规则设置](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/) · [匹配顺序](https://developers.cloudflare.com/cache/how-to/cache-rules/order/)

1. **公开内容**。用下列表达式匹配主域的 `GET` 和 `HEAD`。范围包括无后缀页面、语言前缀路径、站点地图、`llms*.txt`、`robots.txt`、`/_astro/*` 和 OpenAPI。将 **Cache eligibility** 设为 **Eligible for cache**，将 **Edge TTL** 设为 **Use cache control-header if present, bypass cache if not**。**Browser TTL** 选 **Respect origin**。保留默认缓存键。

   ```text
   (http.host eq "xn--pssy23gqgbz2d718b.com" and http.request.method in {"GET" "HEAD"})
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

在宿主机核对服务、六个计时器和检出提交。下列访问应返回 `200`，两个内部探针从公网访问应返回 `404`。

```bash
systemctl is-active dafeiyu-v2-api dafeiyu-v2-web dafeiyu-rsshub nginx
systemctl list-timers --all 'dafeiyu-v2-*' --no-pager
runuser -u dafeiyu-v2 -- git -C /srv/new-business/dafeiyu-v2 status --short --branch
runuser -u dafeiyu-v2 -- git -C /srv/new-business/dafeiyu-v2 rev-parse HEAD origin/main
curl -fsS --noproxy '*' http://127.0.0.1:4331/api/v1/health
curl -fsS --noproxy '*' -o /dev/null http://127.0.0.1:4330/
curl -fsS --noproxy '*' http://127.0.0.1:1200/health
curl -fsS -o /dev/null https://xn--pssy23gqgbz2d718b.com/
curl -fsS -o /dev/null https://xn--pssy23gqgbz2d718b.com/open-api/v1/index.json
curl -fsS -o /dev/null https://xn--pssy23gqgbz2d718b.com/admin/
curl -sS -o /dev/null -w '%{http_code}\n' https://xn--pssy23gqgbz2d718b.com/api/v1/internal/agent
curl -sS -o /dev/null -w '%{http_code}\n' https://xn--pssy23gqgbz2d718b.com/cms-api/agent
```

按变更核验后台数据库、R2 和 Cloudflare 健康状态，检查审核或同步服务最近一次执行。发布相关改动抽查四语详情、三个公开媒体对象和 OpenAPI 单件。页面相关改动抽查 `/zh-hant/characters/mimo` 的角色 JSON-LD 和创作者 `ProfilePage`。 [结构化数据契约](../docs/架构与重构方案.md#公开接口页面与兼容)

## 回滚

常规版本回滚走与发布相同的 Issue 和 PR 流程。先核对当前数据库与上一版应用的迁移兼容性；兼容时从 `main` 建回退分支，用 `git revert` 生成回退提交并开 PR，通过复核后合入 `main`，再以完整 40 位提交号按正常流程部署。部署脚本会打印发布前后提交号并写入系统日志，回退以这些记录为基准。不要直接推送 `main`，不要把生产检出重置到任意未核验提交，也不要跳过目标校验发布。需要立即恢复时，先暂停写入与相关作业、确认迁移兼容并完成备份，然后仍按上述回退 PR 流程部署。涉及不兼容迁移时，先暂停受影响写入与作业，备份当前库，再使用核验过的备份或修复迁移。在隔离库验证 PostgreSQL 逻辑备份后再恢复生产。保留回滚窗口新增的投稿、作品和审核决定供对账。

2026 年 11 月 28 日切流演练使用 `/srv/new-business/backups/v2-switch-3fl19937/rollback.sh` 恢复宿主机。跨版本恢复时先盘点并备份 v2 新增写入，暂停相关任务，再核对旧站数据、旧任务和 QQ 入站目标。脚本恢复的是当时的源站配置与服务状态。确认 v1 源站和旧桥接正常后，再恢复 v1 的 Cloudflare 重定向、刷新缓存并复核公网路径及查询参数。边缘规则快照保存在本地 `.build/正式上线与数据迁移验收报告.md` 的“公网重定向与 v1 回滚步骤”。 [旧桥接与回滚范围](hermes-switch.md#历史切流回滚)
