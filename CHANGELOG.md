# 更新记录

本文件记录仓库级、面向使用者和维护者的变更。站内 `/changelog` 是面向访客的独立记录，数据在 [`apps/web/src/content/changelog.json`](apps/web/src/content/changelog.json)，两者不互相替代。此前历史以 Git 提交和已发布记录为准；本文件从建立时开始记录，不追溯补写。

## 未发布

### 修复

- 四语角色档案用页面立绘标明主图。作品详情在图旁显示画面说明和对应的角色分类，未知授权不再把站内说明页标作许可证（[#139](https://github.com/lmy414/bluedafeiyu/issues/139)）。
- 两份站点地图不再列出标记为 `noindex` 的投稿页，四语投稿入口和表单保持可用（[#132](https://github.com/lmy414/bluedafeiyu/issues/132)）。
- 作品发布或可见性变化后，站点地图按目录修订号更新。清理公开目录缓存时同步刷新两份地图（[#128](https://github.com/lmy414/bluedafeiyu/issues/128)）。
- OpenAPI 并发读取同一快照时共享目录，计数更新后校验并复用未变化的内容。慢请求日志改用路由和缓存阶段，提供隔离基准脚本（[#119](https://github.com/lmy414/bluedafeiyu/issues/119)）。
- 部署时先验证备用版本，再切换请求。主服务未就绪时，旧版本继续提供页面和 API（[#118](https://github.com/lmy414/bluedafeiyu/issues/118)）。
- 部署保留最近两代 `/_astro` 哈希资源，缓存 HTML 请求的旧 CSS 和 JS 在切换后仍返回 `200`（[#150](https://github.com/lmy414/bluedafeiyu/issues/150)）。
- 角色档案和角色分类页的常见标签保留当前语言的显示名称，点击后按原始标签和已选角色查找作品（[#136](https://github.com/lmy414/bluedafeiyu/issues/136)）。

### 变更

- 优化前台首页 Hero 蓝白点阵舞台与角色强调色卡、Bento 统计条、瀑布流毛玻璃悬停浮层、看图台专业棋盘格画布及全站核心子页面与角色收录范围排版，并修复暗色模式主题切换提示与中屏操作栏折行（[#146](https://github.com/lmy414/bluedafeiyu/issues/146)）。
- 首页赞助位改为默认展开的紧凑横幅，整幅直达赞助方注册页；README 推广区同步改为默认展示单品牌横幅（[#144](https://github.com/lmy414/bluedafeiyu/issues/144)）。
- Gemini 档案与路径分类可按页码直达旧作品，普通分页使用各自的规范地址和四语链接（[#138](https://github.com/lmy414/bluedafeiyu/issues/138)）。
- 合并前检查单一 Issue 关联和工程质量，完整流程在隔离环境运行 PostgreSQL 与浏览器回归（[#92](https://github.com/lmy414/bluedafeiyu/issues/92)）。
- 生产发布核验 `main` 的完整提交号，完成服务检查后记录成功。发布后可以核对四语页面、媒体、站点地图和运维指标（[发布](https://github.com/lmy414/bluedafeiyu/pull/99)、[公网验收](https://github.com/lmy414/bluedafeiyu/pull/103)、[巡检](https://github.com/lmy414/bluedafeiyu/pull/104)）。
- 角色档案同步保留人工修改。批量收录支持预检、按清单摘要确认和续跑（[角色同步](https://github.com/lmy414/bluedafeiyu/pull/95)、[批量收录](https://github.com/lmy414/bluedafeiyu/pull/102)）。

### 文档

- 区分站点审核接口与可选执行器，补充队列查询、切换和回退步骤，运维示例改用通用配置（[#122](https://github.com/lmy414/bluedafeiyu/issues/122)）。
- 建立稳定期工程规范、贡献指南、决策记录入口和专项工程文档。主 README 增加参与开发入口（[#82](https://github.com/lmy414/bluedafeiyu/issues/82)）。

## 记录规则

- 随对应 PR 更新。发布时补日期，不预填未来日期。
- 分类使用“新增”“变更”“修复”“移除”“安全”。
- 每条写实际影响并链接 Issue 或 PR；计划中的工作不得写成已完成。
- 纯内部调整可以省略；涉及公开契约、数据、隐私或回退方式的变更必须记录。
