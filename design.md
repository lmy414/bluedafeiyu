# 蓝色大肥鱼设计系统

本规范约束 `apps/web`、`apps/admin` 和 `packages/ui`。修改页面前先查本表，再查[项目组件](packages/ui/)和 [coss Particles](https://coss.com/ui/particles)。先有可复用的组件和使用语义，再排页面。

## 组件从哪里来

1. **基础控件只用 [coss ui](https://coss.com/ui/docs)**。从[官方注册表](https://coss.com/ui/r/registry.json)选择组件，按固定版本取源码。前后台共用一份组件，以 Base UI 处理交互，以 Tailwind CSS 4 生成样式。
2. 先复用仓库中已有的组件和组合。需要组合时优先从 Particles 选择。示例里的业务数据、英文文案、模拟跳转和框架路由要替换成本站的真实内容。
3. 页面只决定内容、顺序、响应式布局、数据与动作。禁止在页面写一套新按钮、下拉框、浮层、卡片、标签、输入框或状态提示。禁止给单页临时加颜色、圆角、阴影和交互变体。不要在应用里再引一套组件库。
4. 找不到合适方案时，先写清需求、查过的组件、缺失能力和候选组合。经站长确认后才能扩充基础控件。新增上游组件要更新来源、适配说明、对照页和检查用例。
5. 网站专有逻辑包括图像尺寸与缩放、瀑布流、连载页码、作品关系、来源授权、上传审核和多语路由。保留这些数据和行为。它们的操作入口仍从库中选。原生链接、表单、图片、列表、标题和对话框属于文档语义。使用原生元素承载现有行为时沿用库的样式及交互约定。

## 四层职责

| 层级 | 改什么 | 在哪里维护 |
| --- | --- | --- |
| 设计变量 | 品牌原色、文字、背景、状态、布局、字体和主题 | `packages/shared/src/design/tokens.css` 和 `packages/ui` 主题映射 |
| 基础组件 | 按钮、输入、列表选择、弹层、面包屑、标签和状态 | `packages/ui` 的 coss 源文件 |
| 组合 | 搜索、角色多选、排序、分类导航、工具栏、分页和空状态 | `packages/ui` 和应用的数据适配层 |
| 页面 | 选择模板、组织真实作品和作者数据、声明标题层级 | 前台 Astro 页面与后台 React 页面 |

## 上游版本和适配

[组件源码](packages/ui/src/coss/)取自 [cosscom/ui 的 30e2d2b](https://github.com/cosscom/ui/tree/30e2d2bc4fdfa71087dd9d14cb309323023e7fd2/apps/ui/registry/default)。`ui/` 下引入 27 个组件文件，`lib/` 下引入 `utils.ts`，保留 [MIT 许可证](packages/ui/LICENSE.coss)。`@dafeiyu/ui` 直接导出源码，前后台构建时分别编译。

| 文件 | 本站适配 |
| --- | --- |
| `src/coss/` 中的导入 | 把上游的 `@/registry/default/` 和 `@/lib/utils` 换成包内相对路径 |
| `alert.tsx` | 导出已有的 `alertVariants`，供服务端标记引用 |
| `card.tsx`、`dialog.tsx`、`empty.tsx`、`sheet.tsx`、`toolbar.tsx` | 将原组件的类名提取为导出常量。React 组件和 [Astro 样式入口](packages/ui/src/styles.ts)共用原值 |
| `segmented-control.tsx` | 按钮传入 `aria-pressed` 时同步 `data-pressed`，供上游选中指示器读取。链接沿用 `aria-current` |
| [theme.css](packages/ui/src/theme.css) | 连接品牌变量、Tailwind 主题与 `data-theme`，统一按键焦点、触屏目标、强制颜色和减少动画设置 |

更新时记录新的提交号，核对许可证、依赖、图标、浮层层级和上述改动，再跑两个应用的构建及回归。禁止用初始化命令覆盖本站的主题和框架配置。

## 视觉基线

图像是浏览的主体。保留大肥鱼标志、蓝白明色、深蓝灰暗色、角色立绘和图框角标。角色强调色局限在角色介绍及相关入口。正文、状态和危险操作的语义在所有角色页保持一致。

| 原含义 | 统一变量或规则 | 用途 |
| --- | --- | --- |
| `--bg`、`--ink` | `--background`、`--foreground` | 页面底色与正文 |
| `--surface` | `--card`、`--card-foreground` | 内容表面与其文字 |
| `--panel`、旧 `--muted` | `--muted`、`--muted-foreground` | 次级背景与次要文字，不能互换 |
| 旧 `--accent`、`--primary-ink` | `--primary`、`--primary-foreground` | 品牌主操作和反白文字 |
| 悬停、选中 | `--accent`、`--accent-foreground` | 菜单、选项和当前项，选中还要有图标或状态属性 |
| `--line`、`--line-strong` | `--border`、`--input`、`--field-border` | 分隔线、控件底色和必要边界分开处理。表单边界使用 `--field-border` |
| 焦点 | `--ring` | 键盘焦点，不能被固定栏或浮层遮住 |
| 消息、成功、警告、错误 | `--info`、`--success`、`--warning`、`--destructive` 及配对文字色 | 图标或文字说明状态，不能只靠颜色 |
| 弹层 | `--popover`、`--popover-foreground` | 菜单和选择器，包括挂载到 body 的浮层 |

- 桌面侧栏 64 px，顶栏 46 px，分类或面包屑栏 49 px。窄屏优先保留搜索、投稿和当前页上下文。筛选换行时不得遮住内容。正文使用系统中日韩字体回退。数量、尺寸和页码用等宽数字。
- 间距使用 4 px 基准，常用 4、8、12、16、24、32 px。紧凑标签用 12 px，控件和正文用 14～16 px，分组标题用 18～20 px，页面主标题按视口缩放。跟随组件自带字号、尺寸和圆角变体。
- 正文对比度至少 4.5∶1，大字和必要的图形边界至少 3∶1。浅色分隔线只作装饰。交互目标在触屏上尽量达到 44 px。支持键盘、可见焦点、减少动画、强制颜色和 200% 文本缩放。

## 业务与官方组件对照

编号用于在注册表中定位参考实现。按需要引入依赖，示例不整页照搬。

| 场景 | 组件或 Particle | 语义与适配要求 |
| --- | --- | --- |
| 投稿、保存、复制、预览 | [Button](https://coss.com/ui/docs/components/button) | 一组只突出一个主操作。跳转用链接，执行动作用按钮，图标按钮提供可访问名称 |
| 搜索 | [p-input-group-20](https://coss.com/ui/particles?tags=search) | `role=search` 的 GET 表单。保留 `q`、当前语言和回车提交 |
| 分类切换 | [p-navigation-1](https://coss.com/ui/particles?tags=navigation) | `nav` 中的真实链接，当前项用 `aria-current`。同页内切换面板才用 Tabs |
| 角色多选 | [p-group-23、p-combobox-9](https://coss.com/ui/particles?tags=combobox) | 组合选择，显示已选项、移除、清除和应用。保留最多 12 个角色、交集语义和 URL 回填 |
| 排序、跳页、编辑单选 | [p-select-1](https://coss.com/ui/particles?tags=select)、RadioGroup | 下拉列表用 Select，平铺的互斥选项用 RadioGroup。区分显示文案和提交值。提交筛选重置页码 |
| 面包屑 | [p-breadcrumb-3](https://coss.com/ui/particles?tags=breadcrumb) | 各层使用真实路径，最后一项标明当前位置。与面包屑结构化数据保持一致 |
| 上一页、下一页 | [p-pagination-2](https://coss.com/ui/particles?tags=pagination) | 替换 `next/link` 和示例哈希，输出可抓取的 `a[href]`。加载更多只增强已有链接 |
| 作品与角色 | [Card](https://coss.com/ui/particles?tags=card)、Badge | 主体链接到详情，图库点击可打开预览，原图下载是独立链接。角色立绘和头像沿用带尺寸的图片。属性用 Badge |
| 图片操作 | [p-toolbar-1](https://coss.com/ui/particles?tags=toolbar) | 下载走原图链接。复制、缩放和复位是动作。详情页用链接切换前后作品，预览层用按钮在当前列表中切换 |
| 图片预览、移动导航 | [Dialog](https://coss.com/ui/docs/components/dialog)、[Sheet](https://coss.com/ui/particles?tags=sheet) | 具名浮层，关闭后归还焦点。保留浏览器后退、Esc 和图片查看器手势 |
| 空结果、加载、失败 | [p-empty-1](https://coss.com/ui/particles?tags=empty%20state)、Spinner、Alert、Toast | 无匹配时提供清除筛选链接。接口失败时保留查询条件并提供重试。前台状态用 `role="status"`，后台操作反馈用 Toast |
| 投稿与编辑 | Field、Input、Textarea、[p-input-5](https://coss.com/ui/particles?tags=input)、Checkbox | 标签和提示关联控件。文件名、提交值、校验及进度不可丢失 |
| 审核列表 | Table、Badge、Button、Dialog | 表头可读、筛选可回放。危险操作明确说明对象和影响，保留已有权限与二次确认。确认框默认聚焦取消 |

### 从业务入口找到组合

| 使用位置 | 实现与行为 |
| --- | --- |
| 顶栏、分类、面包屑、翻页和空结果 | [Navigation.tsx](packages/ui/src/Navigation.tsx) 输出可直接浏览的 HTML。分类用 SegmentedControl 的链接形式，当前项来自服务端路由 |
| 图库、角色档案、分类和搜索 | [CategoryTabsBar.astro](apps/web/src/components/CategoryTabsBar.astro) 同时提供交互筛选和无脚本 GET 表单。[GalleryFilters.tsx](packages/ui/src/GalleryFilters.tsx) 暂存多选，应用时与服务端共用 [query.ts](packages/ui/src/query.ts) 编码。取消恢复已提交的顺序 |
| 投稿、漫画跳页、后台编辑 | [Choice.tsx](packages/ui/src/Choice.tsx) 负责单选、必填和表单重置。阅读器通过 ReaderJump 跳转，前后页仍是链接。[UiSelect.tsx](apps/admin/src/components/UiSelect.tsx) 将后台字段映射为选项 |
| 图片查看、移动菜单、活动弹窗 | [WorkBench.astro](apps/web/src/components/WorkBench.astro) 复用详情和预览的数据与布局。前台用原生 `dialog` 承担置顶、焦点约束和 Esc 关闭，外观来自 Dialog 或 Sheet。语言与更多链接用 `details` 和 Card |
| 后台列表和编辑器 | [ui.tsx](apps/admin/src/components/ui.tsx) 组合字段、列表、状态、分页和确认框。[editors.tsx](apps/admin/src/components/editors.tsx) 组织作品、署名、授权和翻译字段。审核、发布、删除仍由原业务处理程序执行 |

静态链接和原生按钮使用 [styles.ts](packages/ui/src/styles.ts) 暴露的 coss 变体，同时标注对应的 `data-slot`。图片预览动态生成的标签从服务端模板继承同一组类名。原生文件输入保留选择、拖放与粘贴行为。

## 页面组合与迁移顺序

1. 共用外壳。主导航、全局搜索、语言和主题、投稿、面包屑、页脚。先处理桌面和窄屏，再处理各页面变体。
2. 首页。站名和定位之后给出常用找图入口、角色和精选内容，保留赞助与最新投稿。角色代表作有固定入口，不挤掉最新作品流。
3. 图库与目录。一个主标题，分类导航、筛选、数量、列表、分页。角色、作者、视频和专题目录共用操作语义。不同内容保留自身比例和字段。
4. 角色档案。角色名称与来源、代表作品、类型和数量、作品流及关联阅读。分类页说明当前类型，避免重复展示大段角色介绍。
5. 作品详情。标题与面包屑、主图、操作、描述和来源授权、相关作品。预览和详情复用业务数据。普通作品链接到角色与分类的组合页。连载作品不计入普通图库，保留专题入口，有对应原稿页时直达阅读器。关掉脚本后仍能查看原作和导航。
6. 阅读页。专题、活动、社群、关于和更新记录使用可读的正文宽度与标题层级。漫画保留原稿页码和缺页提示。
7. 投稿和后台。复用字段、按钮、选择器、状态和反馈。后台表格优先保证筛选、选中和操作对象清晰。容器小于 36 rem 时按记录分组展示字段名和值。

| 区域 | 宽屏与窄屏布局 |
| --- | --- |
| 前台外壳 | 正文最大宽度 1450 px。视口不超过 1120 px 时筛选可换行。小于 900 px 时侧栏收起，顶栏高 56 px。无脚本时提供可展开的导航和语言链接 |
| 作品流 | 低于 540 px 时单列，达到 540、900、1200 px 时分别为两、三、四列。没有脚本时保留网格和翻页链接 |
| 作品详情 | 达到 960 px 时主图在左、说明与操作在右。窄屏先看图，再读来源、授权和关联作品 |
| 投稿 | 达到 980 px 使用表单和说明两列。窄屏按阅读顺序展示 |
| 后台 | 不超过 1150 px 时审核和专题编辑区改为单列，760 px 及以下收起侧栏，480 px 及以下表单和译文改为单列 |

## 验收和发布

在项目根目录运行 `pnpm --filter @dafeiyu/admin dev --port 4332 --strictPort`，打开[组件对照页](http://127.0.0.1:4332/admin/ui.html)。该页只在 Vite 开发环境提供，导航、搜索和翻页指向 4330 端口的本地图库，保存与移除只显示示例反馈。[对照页入口](apps/admin/ui.html)不进入正式后台构建。

每次变更都核对明暗主题、简中、繁中、英文和日文。至少覆盖 375、768 和 1440 px，键盘打开与关闭菜单、返回焦点、筛选回填、切页、图片预览、原图链接和投稿校验。后台在隔离数据上检查登录、表单和审核列表。任何预览都不能触发真实投稿、审核或外发。

公开页面沿用 Astro 服务端渲染。只对需要交互的组件加载客户端代码。核对无脚本 HTML 的标题、主图、详情链接、分页、canonical、hreflang 与 JSON-LD。保持已发布 slug、媒体键、作品 ID 和评论映射。不得为布局改动批量迁移网址、重置索引规则或改写作品数据。

提交前运行 `pnpm typecheck`、`pnpm test` 和 `pnpm build`。先在本地验收，再按[生产运维](ops/README.md)发布。本轮必须等站长看过本地版本并确认后再上线。
