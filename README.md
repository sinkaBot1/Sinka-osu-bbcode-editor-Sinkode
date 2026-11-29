<div align="center">

<img src="logo/Sinkode-logo-mix.png" alt="Sinkode 标志" width="480" />

# osu! BBCode Editor | Sinkode

**写 osu! 简介不用再靠猜：边写边看，复制即用。**

[![质量检查](https://github.com/sinkaBot1/Sinka-osu-bbcode-editor-Sinkode/actions/workflows/ci.yml/badge.svg)](https://github.com/sinkaBot1/Sinka-osu-bbcode-editor-Sinkode/actions/workflows/ci.yml)

`CodeMirror 6` · `实时预览` · `源码扫描线` · `语法诊断` · `本地模板` · `中文帮助`

**在线使用**：<https://sinkodeosu.site/>

[快速开始](#快速开始) · [支持的标签](#第一版支持的标签) · [隐私与安全](#隐私与安全) · [遇到问题](#遇到问题) · [MIT 许可证](LICENSE)

</div>

一个只面向 osu! 个人简介（user page）的网页版 BBCode 编辑器。它把「写 BBCode → 立刻看到接近 osu! 的效果 → 发现语法问题 → 复制到 osu!」放进同一个网页里完成：不需要登录 osu!，不上传草稿；读取玩家公开主页时通过本项目自有 Worker 完成，前端不直接请求 osu! API。

> **兼容范围**：本项目以锁定版本 osu-web 的可观察行为为基准，只覆盖[当前列出的标签](#第一版支持的标签)，不是「支持 osu! 全部标签」的通用 BBCode 工具。已登记的有意差异见[兼容差异与基准](docs/differences.md)。

## 目录

- [这个工具能做什么](#这个工具能做什么)
- [第一版支持的标签](#第一版支持的标签)
- [隐私与安全](#隐私与安全)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [常用命令](#常用命令)
- [项目结构](#项目结构)
- [兼容性与许可证边界](#兼容性与许可证边界)
- [鸣谢](#鸣谢)
- [参与开发](#参与开发)
- [文档索引](#文档索引)
- [部署与发布现状](#部署与发布现状)
- [遇到问题](#遇到问题)

## 这个工具能做什么

- **编辑**：CodeMirror 6 编辑器，带行号、自动换行、语义高亮、错误波浪线，以及一个覆盖常用标签的工具栏。
- **补全**：输入 `[` 或标签名前几个字母，弹出候选（例如 `[cen` → `[centre] 居中标签`），用 `↑` `↓` 选择、`Tab` 或 `Enter` 确认、`Esc` 关闭。
- **诊断**：未闭合、多余结束、错误嵌套、未知标签、无效参数、越界字号等问题在底栏汇总，展开后显示行、列和说明，点击可跳到对应位置。
- **实时预览**：停止输入约 150 毫秒后刷新预览，包含标题、引用、列表、notice、剧透、折叠框、图片、音频、YouTube、imagemap 等已支持标签的交互。
- **源码行扫描线**：在预览面板头打开扫描线，拖动横线即可定位到对应的 BBCode 源码行；编辑器用整行强调块跟随，不改变光标、选区或撤销历史。
- **多模板与自动保存**：模板保存在你自己的浏览器里（IndexedDB），停止输入约 500 毫秒后自动保存，刷新后恢复上次编辑的模板。
- **一键复制**：复制的是你在编辑器里的**原文**；诊断、预览和高亮不会改写它。
- **玩家主页读取**：三模式搜索栏按玩家名、玩家 ID 或玩家主页 URL 定位玩家。玩家名支持模糊搜索，先列出候选，点选后读取；玩家 ID 与主页 URL 直接精确读取。通过自有 Worker 读取该玩家公开主页的 BBCode 原文，显示为只读参考卡片；可复制或按需插入到光标处，不覆盖草稿。
- **中文帮助**：内置固定的简体中文 BBCode 参考，可搜索、按分类筛选、展开示例。

## 第一版支持的标签

| 分类 | 标签 |
| --- | --- |
| 文本格式 | `b`、`i`、`u`、`s`（`strike` 仅作为 `s` 的兼容别名） |
| 参数格式 | `color`、`size` |
| 链接与媒体 | `url`、`img`、`email`、`youtube`、`audio`、`imagemap` |
| 布局 | `centre` |
| 特殊内容 | `code`、`c`、`quote`、`list`、`spoiler`、`spoilerbox` |
| osu! 相关 | `heading`、`notice`、`box`、`profile` |

现在的版本**不包含**：`[left]`、`[right]`、已废弃的 `[google]`、`[lucky]`、旧版标题写法、云同步、账号登录、媒体上传。范围外标签会按「未知标签」诊断，不会被静默丢弃；标签裁剪与差异见[兼容差异与基准](docs/differences.md) D-06，其他限制见[范围与已知限制](docs/roadmap.md)。

## 隐私与安全

- 模板只保存在你的浏览器里（IndexedDB）；清除站点数据、无痕模式或换设备会导致模板丢失。
- 读取玩家公开主页时，玩家名搜索只向本项目自有 Worker 发送搜索关键词；点选候选或使用其他模式时只发送玩家标识（数字 ID 或 `@用户名`）；不发送编辑内容、模板名称或剪贴板。Worker 使用应用凭据访问 osu! API，访客不需要登录 Sinkode 或 osu!。
- Worker 会保留运行日志用于分析；日志只保留排查所需的最小字段，不包含编辑内容、模板名称、剪贴板、`client_secret` 或 access token。
- 玩家搜索与参考卡片中的头像由浏览器直接向 Worker 返回的 osu! 头像地址请求；国旗来自项目构建产物，不产生外部请求。
- 预览中的远程图片、音频和 YouTube 仍由浏览器直接向第三方地址请求；输入按纯文本处理，不会执行脚本。

## 环境要求

- **Node.js 22 或更高版本**（同时会得到 `npm`）。Windows、macOS、Linux 均可。
- 仅支持桌面端浏览器：最新版 Chrome、Edge 或 Firefox；视口宽度至少 1024px，拓展尺寸为 1024、1440 和 2560。
- 运行前端不需要其他全局工具、Docker、数据库或账号；Worker 由维护者单独部署。

## 快速开始

1. **安装 Node.js**：打开 <https://nodejs.org/>，下载标有 **LTS** 的安装包并一路默认安装。
2. **取得代码**：在命令行里执行 `git clone https://github.com/sinkaBot1/Sinka-osu-bbcode-editor-Sinkode.git`（没有 Git 时也可用 GitHub 页面上的 “Download ZIP” 解压）。
3. **进入项目目录**：`cd Sinka-osu-bbcode-editor-Sinkode`
4. **确认 Node 版本**：`node --version` 应输出 `v22` 或更高；若报“不是内部或外部命令”，说明第 1 步没装好或需要重开命令行窗口。
5. **安装依赖**（第一次需要联网，之后可离线）：`npm ci`
6. **启动开发服务器**：`npm run dev`，然后在浏览器打开终端里打印的地址（默认 <http://localhost:15173/>，端口固定，原因见[遇到问题](#遇到问题)）。
7. 看到编辑器界面即成功。按 `Ctrl + C` 结束开发服务器。
8. **（可选，只有要跑端到端测试时才需要）安装测试浏览器**：`npx playwright install --with-deps chromium`。这一步会下载约数百 MB 的浏览器，Linux 上不要省略 `--with-deps`；只做编辑和预览时不需要它。

> Windows 提示：若 PowerShell 报“因为在此系统上禁止运行脚本”而无法执行 `npm`，改用 `npm.cmd`（例如 `npm.cmd run dev`），或在 Git Bash / CMD 里执行同样的命令。
>
> 换行符提示：仓库用 `.gitattributes` 固定 LF。如果本地出现“大量文件格式不符、CI 却通过”的 `format:check` 失败，先确认 `.gitattributes` 还在，再重新检出工作区；其他情况见[遇到问题](#遇到问题)。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动开发服务器，改代码后浏览器会自动刷新 |
| `npm run build` | 生成可部署的静态产物到 `dist/` |
| `npm run preview` | 本地预览 `dist/` 里的产物（需先 build） |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run lint` | ESLint 代码规范检查 |
| `npm run style:check` | 检查样式值只引用令牌、不写字面量（CI 会跑，本地也该跑） |
| `npm run format` | 用 Prettier 自动格式化 |
| `npm run format:check` | 只检查格式，不改文件 |
| `npm run test` | 运行单元与组件测试（Vitest） |
| `npm run test:watch` | 开发时持续运行单元测试 |
| `npm run test:e2e` | 用 Chromium 跑端到端流程（Playwright，会自动启动开发服务器） |
| `npm run test:e2e:preview` | 对**生产产物**跑同一套端到端流程 |
| `npm run docs:check` | 检查 Markdown 标题结构、本地链接与锚点是否有效 |
| `node tests/check-osu-web-fixtures.mjs` | 校验 osu-web 固定样例矩阵是否完整、可追溯 |

提交代码前按[测试说明 · 六条固定命令](docs/testing.md#3-六条固定命令)的顺序运行。

## 项目结构

```text
src/
  app/            应用启动、工作台外壳与主题令牌
  bbcode/         领域核心：标签元数据、扫描器、诊断、兼容预览管线与安全策略
  editor/         CodeMirror 集成：高亮、补全、工具栏命令
  preview/        安全预览容器、媒体与折叠交互
  templates/      Pinia 状态、IndexedDB 存储、模板界面与复制
  players/        玩家搜索面板、Worker 客户端、输入校验与国家/地区展示
  help/           固定中文标签参考
  shared/         少量无领域归属的复用工具
tests/
  fixtures/osu-web/  锁定的 osu-web 行为固定样例（输入、期望、证据说明）
  unit/              单元与组件测试
  e2e/               浏览器端到端流程
docs/                兼容性、测试、工作台、主题、图标、字体与范围限制文档
scripts/             仓库维护脚本（文档检查、样例断言生成）
logo/                品牌素材（仅 PNG）
```

## 兼容性与许可证边界

- 解析行为以锁定提交 osu-web `61b0a41431395f86ff68fa12744f3266448ec885` 为基准；基准提交、宽度测量（正文最大宽度 `890px`）和有意差异记录在[兼容差异与基准](docs/differences.md)。
- osu-web 使用 AGPL-3.0，本项目使用 MIT。为保持许可证隔离，本项目**不复制** osu-web 或 MOBE 的任何源码、正则、样式与素材，只用本项目自己的架构独立实现相同的**可观察行为**，并以手工记录的「输入 → 输出」固定样例作为证据。
- 本项目代码采用 [MIT 许可证](LICENSE)；`logo/` 内的品牌素材属于项目维护者，不随代码许可证一并授予商标使用权。

## 鸣谢

- **[MOBE](https://github.com/SisypheOvO/MOBE)**：Vue + TypeScript + Vite 这套技术选型，还有补全、实时预览、多模板这些功能的大致思路，都是从它那里来的，谢谢作者 SisypheOvO。标签支持它比这个项目做得全，想要更加完善的编辑器功能推荐用 <https://mobe.sisy.cc/>。
- **[osu-web](https://github.com/ppy/osu-web)**：做得不一样的地方都写在[兼容差异与基准](docs/differences.md)里。

## 参与开发

- 先读[协作规则](AGENTS.md)与[文档入口](docs/README.md)；改行为前先改文档与固定样例，再改实现。提交说明、代码注释与用户文案使用简体中文，标识符使用英文，一次提交只做一件事。
- 不要复制 osu-web 或 MOBE 的代码、正则、样式、字体与素材；只把可观察行为写成固定样例后独立实现。
- 预览配色由三套主题令牌管理，改色与令牌维护规则见[主题说明](docs/theme.md)与[协作规则](AGENTS.md#文档与实现)。
- 代码改动提交前按[测试说明 §3](docs/testing.md#3-六条固定命令)运行固定命令；自动化测试的隔离规则见[测试说明 §6](docs/testing.md#6-增加端到端测试)。

## 文档索引

按“我想做什么”查文档，完整入口在[文档入口](docs/README.md)。最常打开的这几份：

- [协作规则](AGENTS.md)：改代码前必须遵守的约定，规则冲突时以它为准。
- [兼容差异与基准](docs/differences.md)：锁定的 osu-web 基准、关键数值与有意差异。
- [测试说明](docs/testing.md)：测试分层、六条固定命令、新增固定样例的完整步骤。
- [范围与已知限制](docs/roadmap.md)：当前范围与已知限制。

界面相关的规则（工作台、主题、图标、编辑器字体）也在同一份索引里按任务列出。

## 部署与发布现状

- 在线站点：<https://sinkodeosu.site/>（GitHub Pages + 自定义域名，`www` 自动跳转裸域名）。
- 玩家主页读取由独立部署的 Cloudflare Worker 提供；前端只请求该 Worker，不直接请求 osu! API。
- 检查与发布是两条独立工作流：[`ci.yml`](.github/workflows/ci.yml) 在推送和 Pull Request 上跑静态检查/构建与端到端测试；[`pages.yml`](.github/workflows/pages.yml) 在 `main` 推送或手动触发时自行安装、构建并把 `dist/` 发布到 Pages，**不等待 `ci.yml` 的检查结果**。两条工作流都只发布前端，Worker 独立部署。
- 站点在域名根路径发布，因此 `vite.config.ts` 固定 `base: '/'`；改回 `github.io` 项目页形式时必须同步改成 `/<仓库名>/`，否则线上白屏。

## 遇到问题

| 现象 | 常见原因与处理 |
| --- | --- |
| `npm ci` 报找不到锁文件或网络超时 | 确认在仓库根目录执行，并确认网络可访问 npm registry；不要改用其他包管理器，也不要跳过完整性校验 |
| `npm run build` 在本机报 `Access is denied` 后失败 | 个别受限 Windows 会话无法删除系统临时目录里的 esbuild 临时文件；把本次进程的 `TEMP` 与 `TMP` 指向 `node_modules/.cache/build-temp` 后重试即可 |
| `npm run test:e2e` 首次运行报缺少浏览器 | 执行 `npx playwright install --with-deps chromium`（Linux CI 上需要 `--with-deps`） |
| `npm run dev` 启动失败并报 `EACCES: permission denied` | 可能是操作系统的端口预留导致：Hyper-V / WSL / Docker etc.  WinNAT 会从动态端口段里挖走整块，任何程序都无法绑定。开发端口固定为 `15173`，正是为了落在动态端口段之外（本机为 `1024–15000`，Windows 默认为 `49152–65535`）。用 `netsh interface ipv4 show excludedportrange protocol=tcp` 查看被排除的区间；管理员 PowerShell 里依次执行 `net stop winnat`、`net start winnat` 可让它重新分配。不要用 `--port` 临时换端口：新端口不在 Worker 的跨域白名单里，玩家搜索会失败 |
| 页面打开是空白 | 按 `F12` 打开开发者工具查看 Console 报错；先确认 `npm run dev` 仍在运行 |
| 刷新后模板不见了 | 模板存在浏览器本地：检查是否使用了无痕窗口、是否清理过站点数据，或换过浏览器/设备 |
| 玩家主页读取失败 | 确认 Worker 已部署且网络可达；玩家不存在、主页受限、限流或超时时按提示处理，稍后可重试 |
| 玩家搜索没有结果或提示限流 | 玩家名模糊搜索是用户名包含匹配，不是拼写纠错；可换更完整的关键词，或改用玩家 ID / 主页 URL。提示限流时稍后重试，不要连续刷新 |

更多排查入口：[测试说明](docs/testing.md)（测试失败怎么定位）、[兼容差异与基准](docs/differences.md)（预览与 osu! 不一致时）、[范围与已知限制](docs/roadmap.md)（项目范围与已知限制）。
