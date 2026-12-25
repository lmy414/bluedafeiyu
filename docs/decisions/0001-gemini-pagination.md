# 0001 Gemini 普通分页收录试点

- 状态：已回退（2026-12-25，见 [#147](https://github.com/lmy414/bluedafeiyu/issues/147)）
- 日期：2026-12-18
- 关联：[Issue #138](https://github.com/lmy414/bluedafeiyu/issues/138)、[Issue #147](https://github.com/lmy414/bluedafeiyu/issues/147)

## 回退记录（2026-12-25）

2026-12-25 GSC 网页索引编制钻取显示，176 条「重复网页，Google 选择的规范网页与用户指定的不同」（2026-12-19 验证失败）最新样本集中为 `/characters/gemini?page=4..7` 与 `/en/characters/gemini/illustration?page=2` 等试点分页，Google 未认可将其作为独立规范页。按原回退预案恢复所有普通分页的 `noindex,follow`、无参数 canonical 与空 alternate。

## 背景

Gemini 插画的第 2 至 4 页分别列出不同作品。统一禁止索引且把规范地址指回首页，会让这些列表缺少可独立收录的地址。

## 决定

仅试点四语的 `/characters/gemini` 和已解析的角色分类路径。普通列表有作品、数据可用且查询只有 `?page=N` 时，第 2 页起使用自身的规范地址。四语互链保留页码，`x-default` 指向同页简体中文。第一页保留无参数地址。筛选、排序、预览、异常或重复页码、空态与越界页均不进入试点。

## 影响

页面 URL、Open Graph、结构化数据中的页面地址与跨语言链接指向同一页。作品和专题沿用原地址和真实关联。保留分类规范化、旧路径跳转、站点地图和其他角色的收录策略。允许抓取和索引不能保证搜索引擎收录。

## 备选方案

保留全部分页的原规则无法观察独立收录的效果。一次放开全部角色会扩大误收录风险，并失去 GPT 与千问对照。

## 回退

回退试点提交，重新部署并刷新受影响页面缓存。核对分页恢复 `noindex,follow`、无参数 canonical 和无语言 alternate，确认详情和历史跳转可用。无需修改作品数据。
