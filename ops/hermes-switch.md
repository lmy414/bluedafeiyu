# Hermes 运维与旧桥接

蓝色大肥鱼生产审核由 `dafeiyu-v2-editorial.timer` 启动。宿主机每分钟启动临时审核容器检查排期，容器中的 Hermes 按 `*/5 * * * *` 调度 `dafeiyu-review-cycle`。博客 `hermes-webui` 使用自己的容器、状态与调度。 [独立审核运维](README.md#独立-hermes-审核)

## 当前审核

容器通过宿主机网络调用 `http://127.0.0.1:4331`。审核使用 `dafeiyu_editorial` 插件和 OpenKodo 原生视觉。`ops/hermes/install-review.sh` 安装配置、工具与技能，并从受保护的来源文件生成 `/etc/dafeiyu-v2/hermes-bridge.env`。该文件供独立容器读取。 [接口契约](../docs/架构与重构方案.md#hermes-与入站接口) · [审核技能](hermes/editorial-skill/SKILL.md)

更新技能、插件或审核令牌时，先等待当前审核结束，再在生产检出以 root 重新安装。临时停止计时器后，等正在运行的 `dafeiyu-v2-editorial.service` 自然退出。安装后确认排期，再启动计时器。

```bash
cd /srv/new-business/dafeiyu-v2
systemctl stop dafeiyu-v2-editorial.timer
systemctl show dafeiyu-v2-editorial.service -p ActiveState -p SubState -p Result
```

确认审核服务为 `inactive` 后执行以下命令。

```bash
bash ops/hermes/install-review.sh
bash ops/hermes/run-review.sh list
systemctl start dafeiyu-v2-editorial.timer
```

QQ 插件仍使用入站协议。使用主域时，`DAFEIYU_QQ_INBOUND_URL` 为 `https://xn--pssy23gqgbz2d718b.com/api/v1/adapters/qq/events`。插件的 `DAFEIYU_QQ_INBOUND_TOKEN` 与 API 的 `QQ_INBOUND_TOKEN` 配对。调整后按插件部署流程重新加载环境，核对授权群的入队结果。

## 历史 SSH 桥接

切流期间，旧客户端通过 SSH 调用宿主机的 `/usr/local/sbin/dafeiyu-hermes-bridge agent-tool`。该入口保留供兼容探针使用。在宿主机以 root 检查 `hermes` 用户的固定 sudo 桥接。四路预期均返回 `200`。

```bash
for target in submission admin videos requests; do
  printf '{"target":"%s","action":"list"}\n' "$target" |
    runuser -u hermes -- sudo -n /usr/local/sbin/dafeiyu-hermes-bridge agent-tool |
    jq -er '.status'
done
```

切流存档中，旧桥接进程通过 `HERMES_REVIEW_API_URL` 与 `HERMES_ADMIN_API_URL` 选择站点。v2 目标为 `http://127.0.0.1:4331`，旧版后台使用 `http://127.0.0.1:3100`。历史配置文件为 `/etc/dafeiyu/hermes.env`，与独立容器的 `/etc/dafeiyu-v2/hermes-bridge.env` 分开维护。

## 历史切流回滚

2026 年 11 月 28 日的跨版本回滚演练使用 `/srv/new-business/backups/v2-switch-3fl19937/rollback.sh`，覆盖当时的 Nginx、旧桥接和服务状态。恢复旧版前须协调停止 v2 的写入和相关任务，保留 PostgreSQL 新增记录，再按切流存档确认 QQ 入站、Cloudflare 重定向和旧站发布服务。完成后用源站和公网检查旧站详情页、桥接队列和新写入的处理目标。 [运维回滚](README.md#回滚)
