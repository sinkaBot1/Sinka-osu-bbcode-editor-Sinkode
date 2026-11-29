# 兼容差异与基准

> 本文只登记与锁定 osu-web 的不同之处，以及判断差异所需的基准数值；具体行为由固定样例和自动化测试锁定。
> 基准提交：`61b0a41431395f86ff68fa12744f3266448ec885`（osu-web，AGPL-3.0）

## 1. 基准数值

| 项目 | 值 | 依据 |
| --- | --- | --- |
| 基准提交 | `61b0a41431395f86ff68fa12744f3266448ec885` | `tests/fixtures/osu-web/` 的 `basisSha` |
| 正文最大宽度 | `890px`（`1000 - 10×2 - 40 - 50`） | [预览测试](../tests/e2e/preview.spec.ts) |
| 正文字体 | `Inter, sans-serif`，14px，行高 1.5 | [字号测量测试](../tests/e2e/font-size-measure.spec.ts) |
| `[size]` 字号 | 30 / 150 / 200 → 4.2 / 21 / 28px | 同上 |

## 2. 有意差异

安全要求与 osu! 可见行为冲突时优先保护用户。`D-10`、`D-12` 已对齐，编号保留供固定样例引用；编号发布后不复用。

| 编号 | 差异 | 上游 vs 本项目 | 依据 |
| --- | --- | --- | --- |
| D-01 | profile 无数字 ID | 上游按用户名生成链接并附用户卡片标记；本项目只认纯数字 ID，其他写法保留为文本并诊断 | [profile-name-only](../tests/fixtures/osu-web/profile-name-only/metadata.json)、`basic_profile.html` |
| D-02 | 链接协议范围 | 上游保留 `ftp:` 等协议；本项目仅允许 `https:` 与规范 `mailto:`，其余降级为文本并诊断 | [url-forms](../tests/fixtures/osu-web/url-forms/metadata.json)、`basic_url.html` |
| D-03 | `[img]` 宽高 | 上游由服务端预取 `aspect-ratio` 与 `width`；本项目由浏览器加载后按原始比例和 `max-width: 100%` 缩放，失败显示失败状态 | [img-basic](../tests/fixtures/osu-web/img-basic/metadata.json)、`basic_img.html` |
| D-04 | 用户卡片 | 上游附 `js-usercard` 交互标记；本项目不实现 | [profile-with-id](../tests/fixtures/osu-web/profile-with-id/metadata.json)、`basic_profile.html` |
| D-05 | 内容区滚动上限 | 上游简介内容区有 `max-height: 400px` 内部滚动；本项目全高预览 | [PreviewPane.vue](../src/preview/PreviewPane.vue)、`page-extra.less` |
| D-06 | 标签集合裁剪 | 上游标签清单还含 `left`、`right` 等；本项目只支持当前集合，集合外按未知标签诊断 | [unknown-tag](../tests/fixtures/osu-web/unknown-tag/metadata.json)、`BBCodeFromDB.php` |
| D-07 | 外链打开方式 | 外部链接一律新标签页打开并带 `noopener noreferrer` | [顶栏测试](../tests/e2e/header.spec.ts)、[网络隔离测试](../tests/e2e/network-isolation.spec.ts) |
| D-08 | 保存阶段规范化 | 上游保存时剥离不匹配引用标记、压平多层引用；本项目不做任何规范化，也不提供回写 | `remove_quotes/` 上游样例 |
| D-09 | imagemap 热区可见性 | 上游热区默认不可见；本项目显示粉色半透明底色和边框，保证“看到的位置”等于“点击的位置” | [imagemap-basic](../tests/fixtures/osu-web/imagemap-basic/metadata.json)、[预览测试](../tests/e2e/preview.spec.ts) |
| D-10 | 预览字体（已对齐） | 上游 `Inter, sans-serif`、14px、行高 1.5；本项目一致 | [字号测量测试](../tests/e2e/font-size-measure.spec.ts) |
| D-11 | 媒体默认对齐 | 均左对齐；YouTube 为行内块、`16:9`、最宽 `425px` | [audio-basic](../tests/fixtures/osu-web/audio-basic/metadata.json)、[youtube-id-forms](../tests/fixtures/osu-web/youtube-id-forms/metadata.json) |
| D-12 | size 视觉缩放（已对齐） | 上游按 14px 基准的百分比显示；本项目一致 | [size-boundary-200](../tests/fixtures/osu-web/size-boundary-200/metadata.json)、[字号测量测试](../tests/e2e/font-size-measure.spec.ts) |
| D-13 | spoiler 揭示方式 | 上游默认黑色遮盖、仅选区覆盖处显示；本项目用黑字黑底与 `::selection` 只显示当前选中段 | [spoiler-inline](../tests/fixtures/osu-web/spoiler-inline/metadata.json)、[预览测试](../tests/e2e/preview.spec.ts) |
| D-14 | box / spoilerbox 外观 | 上游为字符式折叠标题；本项目无背景、边框和卡片填充，用可点击字符标题、主题令牌文字和原生展开语义 | [spoilerbox-basic](../tests/fixtures/osu-web/spoilerbox-basic/metadata.json)、[box-with-title](../tests/fixtures/osu-web/box-with-title/metadata.json) |
| D-15 | 折叠展开动画 | 上游 jQuery `slideDown`/`slideUp` 默认 400ms、`swing`；本项目用 Web Animations 在 400ms 内以 `ease-in-out` 过渡高度与上间距，结束后写入 `hidden` | [spoilerbox-basic](../tests/fixtures/osu-web/spoilerbox-basic/metadata.json)、[预览测试](../tests/e2e/preview.spec.ts) |
| D-16 | 病态输入整段回退 | 上游可能生成残缺元素；本项目参数或结构无法识别时，整对标签与内容保留为可见文本，交叉嵌套仍按上游模型渲染 | [box-bbcode-title](../tests/fixtures/osu-web/box-bbcode-title/metadata.json)、[领域测试](../tests/unit/bbcode-domain.test.ts) |
| D-17 | imagemap 说明文字承载 | 上游写入 `title`，由网页统一浮层渲染黑底白字气泡；本项目输出 `aria-label`，悬停 200ms 后自绘等价气泡，并处理定位、翻转、键盘与滚动收起 | [imagemap-basic](../tests/fixtures/osu-web/imagemap-basic/metadata.json)、[专项证据](evidence/imagemap-tooltip-2026-10-03/README.md) |
| D-18 | audio 播放器外观与状态 | 上游页面播放器 40px 高、最宽 520px，用 FontAwesome 图标和站点色板字体；本项目同结构尺寸，播放键改 CSS 图形，配色改用主题令牌，失败时显示媒体失败状态 | [audio-basic](../tests/fixtures/osu-web/audio-basic/metadata.json)、[预览测试](../tests/e2e/preview.spec.ts) |

## 3. 保持现状

- **列表标题结构**：上游把 `[list]` 后首行文本包成独立无符号列表元素，本项目放在列表元素内部。
- **无序列表元素类型**：上游输出有序列表元素加 `unordered` 类，本项目输出语义化无序列表；视觉一致，由 [排版测试](../tests/e2e/typography.spec.ts) 锁定。

## 4. 维护规则

- 新增差异：在 §2 加一行，同步对应 `metadata.json` 的 `intentionalDifferences`，并补充测试。
- 差异被对齐后保留编号，标注“已对齐”，不删除行以免固定样例失去引用。

## 5. 样例索引

固定样例位于 `tests/fixtures/osu-web/`，字段与矩阵见 [样例说明](../tests/fixtures/osu-web/README.md)，完整性由 `node tests/check-osu-web-fixtures.mjs` 校验。
