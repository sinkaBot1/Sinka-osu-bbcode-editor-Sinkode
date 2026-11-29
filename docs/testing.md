# 测试说明

> 面向第一次接触本仓库的人：本文解释每类测试负责什么、怎么运行、失败时怎么定位，以及**增加一个新测试或一条固定样例的完整步骤**。
> 相关文件：[兼容差异与基准](differences.md)、[范围与已知限制](roadmap.md)。

## 1. 速览

```bash
npm ci                 # 第一次：按锁文件安装依赖
npm run test           # 单元 + 组件测试（Vitest + jsdom）
npm run test:e2e       # 浏览器端到端流程（Playwright + Chromium）
```

`npm run test:e2e` 会自动启动开发服务器（<http://127.0.0.1:4173>），不需要你手动开 `npm run dev`；首次运行如果提示缺少浏览器，执行一次 `npx playwright install --with-deps chromium`。

## 2. 测试分层

| 层次 | 位置 | 运行方式 | 负责什么 |
| --- | --- | --- | --- |
| 固定样例（数据） | `tests/fixtures/osu-web/` | 由单元测试与脚本读取 | 锁定 osu-web 行为的「输入 → 期望」证据 |
| 单元测试 | `tests/unit/*.test.ts` | `npm run test` | 扫描器、诊断、预览兼容管线、URL 策略、清洗、存储、命名、字素簇、国家/地区名称 |
| 组件测试 | `tests/unit/*.test.ts`（Vue Test Utils） | `npm run test` | 工具栏、状态栏、模板界面、预览交互、帮助面板 |
| 行锚点测试 | `tests/unit/indicator-anchors.test.ts` | `npm run test` | 编译期锚点表与清理后 DOM 的一致性；几何仍只放在端到端 |
| 端到端测试 | `tests/e2e/*.spec.ts` | `npm run test:e2e` | 真实浏览器里的首次使用、保存恢复、复制、键盘、布局、预览扫描线、隐私拦截、玩家主页读取、玩家搜索（三模式，本地 Worker/mock） |
| 生产产物验收 | 同上，入口不同 | `npm run test:e2e:preview` | 同一套用例针对 `dist/` 构建产物运行 |
| 人工发布验收 | 无自动脚本 | 人工 | 真实第三方媒体、目标浏览器、公开地址烟测；真实 Worker 按维护者批准联调（发布前阶段） |

**自动化测试不访问真实第三方服务**。端到端测试默认拦截站外请求：导航返回空白页，其他请求返回空响应（见 `tests/e2e/helpers.ts` 的 `installNetworkIsolation`）；「预览请求了哪个地址」由测试自己控制，需要媒体的用例自行注册本地路由。玩家主页读取与玩家搜索使用本地 Worker 或路由 mock，搜索接口不访问真实 osu! 搜索接口，也不访问真实 Worker 或 osu! API。真实媒体只在发布前人工验收。

## 3. 六条固定命令

领域核心（`src/bbcode/`）或固定样例有任何改动，提交前必须依次跑完这一组：

| 顺序 | 命令 | 通过标准 |
| --- | --- | --- |
| 1 | `npm run format:check` | 输出 `All matched files use Prettier code style!` |
| 2 | `npm run lint` | 无 error 输出，退出码 0 |
| 3 | `npm run typecheck` | 无类型错误，退出码 0 |
| 4 | `npm run test` | 所有测试文件与用例通过，退出码为 0 |
| 5 | `npm run build` | 生成 `dist/`，退出码 0 |
| 6 | `npm run test:e2e` | 所有端到端用例通过，退出码为 0 |

另外三条辅助检查：

- `node tests/check-osu-web-fixtures.mjs`：校验固定样例矩阵的完整性、必备用例、标签覆盖与 `size` 边界。
- `npm run docs:check`：检查 Markdown 标题结构、本地链接与锚点是否有效。
- `npm run style:check`：检查 `src/app/theme.css` 里不再出现圆角、字号、时长、缓动与 `z-index` 字面量，并确认每个 `var(--x)` 都有声明（令牌或运行时写入）。令牌定义在 `src/app/scale.css`，组件规则只引用不写数值；迁移期尚未归一的取值走 `--legacy-*` 占位，规则见[主题与切换动效](theme.md)第 2 节。

只改文档时运行 `npm run format:check` 与 `npm run docs:check`；涉及代码的改动运行六条固定命令。

## 4. 增加一条固定样例（最重要的流程）

固定样例是「锁定 osu-web 的可观察行为」在本仓库里的唯一记录形式。**先写样例，再改实现**；禁止先改代码再补样例。

### 4.1 目录结构

在 `tests/fixtures/osu-web/` 下新建一个目录，名称用小写英文与连字符（例如 `size-boundary-30`）：

```text
问题描述/
  input.bbcode          原始输入（逐字节，不带额外空行处理）
  expected.json         期望的 token、诊断、预览 HTML 与说明
  metadata.json         基准 SHA、上游证据路径、有意差异
```

### 4.2 `metadata.json`

```json
{
  "case": "bold-basic",
  "category": "normal",
  "covers": ["b"],
  "basisSha": "61b0a41431395f86ff68fa12744f3266448ec885",
  "basisDate": "2026-09-04T07:44:14Z",
  "upstreamEvidence": [
    { "path": "tests/Libraries/bbcode_examples/basic_bold.html", "note": "上游自带样例：成对 b 标签输出为加粗语义元素，文本不变" }
  ],
  "intentionalDifferences": [],
  "notes": ""
}
```

字段要求（由 `tests/check-osu-web-fixtures.mjs` 强制检查）：

- `case` 必须与目录名一致。
- `category` 只能是 `normal`、`size`、`error`、`edge`、`aux`。
- `covers` 必须落在第一版标签集合内；辅助行为可以留空数组，但**每个第一版标签至少要被某个 case 覆盖**。
- `basisSha` / `basisDate` 必须等于锁定的 osu-web 基准（不得随上游新提交静默更换）。
- `upstreamEvidence` 至少一条，`path` 写上游仓库中作为证据的文件路径，`note` 写这条证据说明了什么。**只记录路径与结论，不搬运上游代码或素材。**
- `intentionalDifferences` 使用[兼容差异与基准](differences.md)里登记的差异编号（`D-01`…）；没有差异就留空数组。
- `input.bbcode` 里只允许出现 `example.com`、`example.org`、`youtube.com`、`youtu.be` 这类域名，避免样例偷偷依赖真实第三方。

### 4.3 `expected.json`

`expected.json` 记录三类期望：语义 token 及其偏移、诊断（代码与行列）、清理后的预览 HTML 与媒体描述。

- `status` 必须为 `asserted`，并让 `expectedAssertions.sourceUnchanged` 为 `true`（原文必须逐字节不变）。
- `tokens`、`diagnostics`、`preview` 三块可以按下面方式由当前实现生成；生成后必须**人工逐项审阅**，不能无条件覆盖基线。

```bash
node --experimental-strip-types scripts/generate-fixture-assertions.mts
```

> 说明：该脚本会重写所有样例的 `expectedAssertions` 字段，用于在实现与样例对齐后固化断言。运行前先提交当前状态，运行后用 `git diff` 逐条审阅差异，确认每条变化都能用上游证据解释；不能解释的差异必须回到代码或样例修正，不允许「批量接受」。

### 4.4 完成后必须做的检查

```bash
node tests/check-osu-web-fixtures.mjs   # 样例矩阵完整性
npm run test                             # 逐项断言通过
npm run test:e2e                         # 端到端未受影响
```

如果这次改动涉及新标签或新参数规则，还要同步更新：

- `src/bbcode/registry/tagRegistry.ts`（标签唯一元数据来源）；
- `docs/differences.md`（新增差异或基准数值）；
- 帮助内容（`src/help/helpContent.ts`）与相应测试。

## 5. 增加单元 / 组件测试

- 文件放在 `tests/unit/`，命名 `*.test.ts`；Vitest 只收集这个目录。
- 运行单个文件：`npx vitest run tests/unit/templates-storage.test.ts`。
- 按名称过滤：`npx vitest run -t "删除最后一个模板"`。
- 组件测试直接挂载 `src/` 下的 Vue 组件；需要 IndexedDB 时用 `fake-indexeddb`（已在 `tests/unit/setup.ts` 全局启用），不要依赖真实浏览器数据库。
- 断言「原文不变」时，比较的是编辑器原文或输入字符串本身，例如 `expect(scan.source).toBe(input)` / 重新读取 `input.bbcode` 逐字节比对。
- 行锚点属于纯数据，可在 jsdom 里验证：把 `sanitizedHtml` 放进 DOM，按与运行时相同的文本索引规则（排除音频播放器内部时间文字和媒体失败提示）解析 `lineAnchors` 的文本偏移、`<br>` 序号、块/媒体选择器序号。`tests/unit/indicator-anchors.test.ts` 同时遍历全部固定样例做可解析性检查；`Range.getClientRects()`、行盒顶与滚动换算仍只能放端到端。

## 6. 增加端到端测试

- 文件放在 `tests/e2e/`，命名 `*.spec.ts`；浏览器矩阵当前只有 Chromium（配置见 `playwright.config.ts`）。
- 执行前遵守[协作规则](../AGENTS.md#供应链隐私与网络)：测试默认只连接本机服务（包括本地 Worker 或 mock），确认入口已隔离；依赖或浏览器缺失时不能自动下载，确需访问真实 Worker 或 osu! API 时须先由维护者明确同意。
- 用 `tests/e2e/helpers.ts` 的 `openEditor()` / `openEmptyEditor()` 打开页面：在首次导航前安装浏览器上下文级站外请求拦截，覆盖主页面、iframe、新窗口、站外 WebSocket 与 Service Worker；允许的主机与拦截要求见[协作规则](../AGENTS.md#供应链隐私与网络)，默认允许清单只包含本机服务，站外媒体使用本地替身。
- `tests/e2e/network-isolation.spec.ts` 用第二层阻断保护验证新窗口首次导航与伪装本机域名；隔离失效时由保护层中止请求并让断言失败，不发出真实站外连接，也不调整 TLS、签名或依赖完整性检查。
- 涉及玩家主页读取与玩家搜索的用例使用本地 Worker 或路由 mock 提供响应；搜索接口使用本地 mock，不访问真实 osu! 搜索接口、真实 Worker 或 osu! API，也不把编辑内容、模板名称或剪贴板写进请求。玩家搜索面板的用例位于 `tests/e2e/player-search.spec.ts`；Playwright 启动被测站点时把 Worker 地址指到本机端口，规则见[玩家搜索面板](player-search.md#3-worker-请求)。确需放行真实 Worker 的用例必须先取得维护者明确同意，并只放行已登记的精确主机名。
- 预览扫描线的几何断言放在 `tests/e2e/indicator-line.spec.ts`：同帧比较扫描线与画布比例、线体、端点、命中区与高亮块几何（规格见[工作台说明](workbench.md#预览扫描线与源码行联动)），容差 `0.001px`。跟随滚动跳到视野外时逐帧采样 `.cm-scroller` 的 `scrollTop`，确认存在中间帧而不是瞬移。该文件继续使用 `openEditor()` 的上下文级站外拦截；图片与 iframe 使用本地替身，不访问真实媒体。同文件在 1024/1440/2560 三档宽度下检查面板头开关的文字标签、24px 命中下限、开关不溢出面板头且不与开合把手重叠；开启态的强调色在悬停时保持不变。
- 顶栏外链用例使用上述上下文级隔离，固定目标为维护者的 osu! 主页与项目 GitHub 仓库；验证链接属性、打开后的目标 URL、当前页面不被替换，以及新窗口显示统一隔离提供的空白页面。这些断言验证软件的外链行为，不验证站外网站是否在线。新增测试必须在导航前调用统一隔离入口。
- 常用命令：

```bash
npm run test:e2e -- tests/e2e/templates.spec.ts          # 只跑一个文件
npm run test:e2e -- --grep "复制"                        # 按名称过滤
npm run test:e2e -- --headed                             # 看见浏览器窗口
npm run test:e2e -- --debug                              # 单步调试
npm run test:e2e -- --repeat-each=10 --workers=4         # 抖动类问题复现
```

- 几何断言（宽度、间距）请**在同一帧内**读取相关矩形，并明确容差来源；仓库对 DOM 几何比较使用 `0.001px` 容差抵消亚像素舍入。真实布局回归必须仍能被抓到，不允许用大容差掩盖问题。
- 失败时先看 `test-results/` 里的失败截图与 trace（配置为首次重试时记录 trace），再决定是修实现还是修测试。
- imagemap 气泡还要读取截图像素确认尖端实际可见、两侧没有矩形背景。动效比较父子透明度相乘后的最终有效值；固定输入与维护者截图见[气泡修复证据](evidence/imagemap-tooltip-2026-10-03/README.md)。

## 7. 测试失败怎么定位

1. **看第一条失败信息**：每条断言都带用例名，固定样例断言会同时打印 case 名称。
2. **固定样例类失败**：先跑 `node tests/check-osu-web-fixtures.mjs` 区分「样例结构问题」和「实现行为问题」。
3. **端到端类失败**：
   - 页面空白 → 检查开发服务器是否被占用/未启动，或手动跑 `npm run dev` 确认页面本身可用；
   - 找不到元素 → 确认选择器与当前组件结构一致，避免用过长的样式类链；
   - 偶发几何失败 → 用 `--repeat-each` 复现，按第 6 节要求在同帧测量并记录依据。
4. **构建或环境类失败**：先确认 `npm run build` 能独立通过；受限 Windows 会话可把 `TEMP` 与 `TMP` 指向项目内可写目录（例如 `node_modules/.cache/build-temp`）后重试。
5. 修复后必须**重跑受影响的自动化测试**；人工复测发现的问题，同样先补自动化再复测。

## 8. CI 里跑什么

- `.github/workflows/ci.yml` 在 push 到 `main`、Pull Request 和手动触发时执行，分成两个并行 job：**静态检查与构建**（`npm ci` → 格式 → 文档链接 → lint → 样式令牌 → 类型 → 单元/组件 → 构建）和**端到端测试**（`npm ci` → 安装 Chromium → `npm run test:e2e`）。
- CI 使用干净的 Ubuntu 虚拟机，同时验证新环境能否按文档跑起来；Playwright 在 CI 上失败重试一次并保留 trace，失败时上传 `test-results/` 与 `playwright-report/`，本地不重试。
- 发布由独立的 `.github/workflows/pages.yml` 负责：`main` 推送或手动触发时，它自己执行 `npm ci → npm run build` 并发布 Pages，与 `ci.yml` 之间没有 `needs` 依赖，检查失败不会阻止上线；部署失败时只看 `pages.yml` 的运行日志。运行结果和失败步骤都在仓库的 **Actions** 页面查看。
