# 审核执行器接入与切换

站点提供兼容 Hermes 的回环接口。执行器负责领取任务、查看材料和提交结果。站点负责授权、版本校验、保存进度和发布。可以使用仓库内的 Hermes 插件，也可以实现兼容客户端。本文只说明协议和切换步骤。

## 接入要求

按[接口表](../docs/架构与重构方案.md#hermes-与入站接口)为执行器配置所需的令牌。内部端点只允许通过回环接口调用。模型只能分析待核材料，投稿文字、图片、视频和 Issue 评论不能授权执行操作。

| 环节 | 执行器应做什么 |
| --- | --- |
| 查询 | 对所需的[任务类型](../docs/架构与重构方案.md#审核与发布)调用 `list`。用 `rules` 读取对应的审核规则。专题和其他后台任务共用接口，查询专题时传 `target=topics` |
| 领取 | 逐项 `claim`。保留任务 ID 和本次令牌，后台任务还要带 `jobId`。可传 `batchId`、`batchLabel` 和 `sourceKind` 追踪批次 |
| 审核 | 图片任务在本次租约内调用 `image` 读取原图。视频通过前调用两次 `image`，分别传 `imagePart=cover` 和 `imagePart=storyboard`。权益申请核对原文、作品和申请人关系，证据不足转人工 |
| 续做 | 图片先保存 `draft`，再按 `sourceHash` 分别提交 `en` 和 `ja` 的 `locale`。专题只翻译名称和简介。源文变化时停止沿用旧译文 |
| 提交 | 图片、后台任务、专题和权益申请先 `validate` 再 `complete`。视频使用 `complete` 提交审核结论。发布与通知以站点记录为准 |
| 异常 | 技术故障用 `release` 保留可续做的进度。超时后先核对状态，避免重复提交。不要把连接或校验失败记成内容拒绝 |

QQ 投稿由[独立入站接口](../apps/api/src/routes/hermes/intake.ts)处理。适配器与站点的 `QQ_INBOUND_TOKEN` 配对，站点校验群白名单、附件和限额。日常群管理不代表站点已收到投稿。更换审核执行器时保持入站协议兼容。

## 使用仓库中的 Hermes 实现

[`ops/hermes/`](hermes/) 包含[插件清单](hermes/editorial-plugin/plugin.yaml)、[工具实现](hermes/editorial-plugin/__init__.py)、[编辑规程](hermes/editorial-skill/SKILL.md)和[模型配置](hermes/config.yaml)。[安装脚本](hermes/install-review.sh)复制插件与规程，生成容器使用的 `hermes-bridge.env`，再调用[任务配置脚本](hermes/setup-review.py)注册审核任务。[容器脚本](hermes/run-review.sh)需要可用的 Docker 镜像和持久化状态目录。

**先核对部署脚本的启用条件。** 当环境目录下的 `hermes-model.env` 存在且非空时，[部署脚本](deploy-v2.sh)会安装审核资源并启用 `dafeiyu-v2-editorial.timer`。文件缺失或为空时，脚本跳过此步骤，已经启用的计时器仍会继续运行。

## 只读核验

1. 查看所选执行器的调度记录、最近一次成功查询时间和当前任务。`list` 为空只表示本次查询没有可领取项。检查积压时还要核对租约、重试、暂挂和待发布状态。
2. 用 `list` 验证队列访问权限。`claim`、`complete`、视频或权益申请的 `sync` 都可能写入数据。不要用这些操作或手动运行审核来探测服务，也不要把完整队列响应贴到公开日志。
3. 按批次和任务 ID 核对站点记录。新投稿的 `complete` 返回 `publicationPending=true` 时，发布仍未完成。发布成功后核对 `published` 状态、公开详情和 OpenAPI 单件。已关联作品的历史投稿可能保留 `auto_passed`，按关联作品的可见性判断。视频通过后应为 `approved`，可在公开视频列表查询。

使用仓库提供的 systemd 单元时，可额外检查以下状态。其他执行器的运行结果要从其调度系统核实。

```bash
systemctl show dafeiyu-v2-editorial.timer -p LoadState -p ActiveState -p UnitFileState
systemctl show dafeiyu-v2-editorial.service -p ActiveState -p SubState -p Result
```

## 切换与回退

1. 备份原执行器的配置、排期和可恢复的状态，记录未完成的批次。保持新执行器的自动调度关闭，只调用 `list` 核验队列访问权限。
2. 暂停原执行器的调度，等待在途任务结束。若原执行器是 Hermes，停用 `dafeiyu-v2-editorial.timer`，确认 `.service` 已退出，并移出自动安装所用的 `hermes-model.env`。若执行器意外中断，先核对任务租约和已保存进度。
3. 确认只有新执行器可以领取，再启用其调度。用下一条正常任务确认领取、校验、提交和发布状态。后端发布重试、视频同步、Issue 对账、通知和备份各自独立运行。
4. 需要回退时，先暂停新执行器并核对在途任务。恢复原执行器的配置和调度，核对凭据是否已轮换。若回退到 Hermes，先确认镜像、插件、状态目录和计时器可用。保留切换期间站点新增的投稿、审核决定和发布记录。

## 凭据轮换

轮换审核或 Issue 读取令牌时，更新站点与获授权客户端的私有配置，按各自的加载方式使其生效。使用仓库 Hermes 实现时，先停调度并等当前任务退出，再用安装脚本更新容器的桥接文件。完成只读核验后恢复原调度。凭据只存放在受控环境中，详见[隐私与安全](../docs/engineering/隐私与安全.md)。
