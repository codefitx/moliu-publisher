# 墨流 · Moliu Publisher

[English](README.md) | **简体中文**

[![CI](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml/badge.svg)](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/codefitx/moliu-publisher?include_prereleases&label=release)](https://github.com/codefitx/moliu-publisher/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D%201.15.0%20Desktop-7C3AED)](https://obsidian.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

把 Obsidian 里的 Markdown 笔记排版成**微信公众号文章**的桌面端插件。排版、Mermaid 图表转 PNG、封面生成、设备预览、本地发布预检、粘贴自检与补图包导出均在本机完成；也可以选配自己的 AppID / AppSecret，直接把正文、图片和封面保存到公众号草稿箱，不经过任何墨流服务器。

- 插件 ID：`moliu-publisher`
- 目录显示名：`Moliu Publisher`（工作台内品牌：**墨流**）
- 平台要求：仅桌面端，**Obsidian 1.15.0 及以上**

---

## 核心特性

### 预览优先工作台
- 点击左侧图标栏的「打开墨流排版」（或执行同名命令），工作台默认在右侧栏打开；如果已经在主编辑区、左侧栏或独立窗口打开，会移到右侧栏并保留当前排版状态。需要更宽版面时，使用命令「在主编辑区打开墨流排版」。
- 支持跟随当前笔记或固定一篇。开启「跟随笔记」时被动浏览其他笔记不会往 `data.json` 写入多余的默认草稿记录。
- 标题、作者、正文装饰、主题、封面和页尾按笔记独立保存，切换 A → B → A 自动恢复。全局默认值只影响后续新建排版，已有文章可一键「恢复默认排版」并撤销。
- 窄侧栏友好：文章信息、封面、图片与体检面板在侧栏内覆盖展开（`Esc` 返回预览），复制与存草稿入口固定在底部。

### 三套深色模式安全主题
样式全部内联到元素，沿用平台字体。层级依靠**边线与字重**表达——引用、行内代码、表头和页尾不再铺浅色底，避免微信深色算法把浅底压成灰块。

| 主题 | ID | 风格 | 适用场景 |
| --- | --- | --- | --- |
| **墨白** | `editorial` | 细线分层、砖红强调 | 简洁阅读、长文随笔 |
| **经典绿** | `classic-green` | 双粗细绿色竖条、虚线分隔 | 图文文章、经验分享 |
| **教程蓝** | `tutorial-blue` | 框线结构、网格表格 | 技术教程、操作手册 |

- 三套主题的所有文字组合在浅色与微信官方 `mp-darkmode` 深色算法下均通过 **≥ 4.5:1 对比度**校验。
- 文章首尾留白统一归一：首尾块（段落、引用、标题、分隔线、代码块、表格、图片）不会再与文章容器内边距叠加，可选标题区末行到分隔线的距离保持一致。

### 代码高亮与 Mermaid 12.4.1
- **代码高亮**：内置 25 种 `highlight.js` 语言，先对整段代码解析高亮，再拆成逐行语义 `<p>` 段落并保留跨行 token 颜色；行首缩进使用不换行空格（纯文本复制保留原始 Tab）；长行折行后按原行缩进悬挂对齐（使用 `em` 单位，最多 8 个字符）。
- **Mermaid 图表**：内置完整 **Mermaid 12.4.1**（`neutral` 主题、`elk` 布局、`strict` 安全级别、确定性 SVG ID），独立于 Obsidian 1.15 的 Pele 渲染器。自动渲染为最高 2 倍清晰度 PNG，同一篇内相同图表自动复用，读盘/base64 结果按修改时间缓存，渲染器升级后自动重绘。已验证流程图、时序图、类图、状态图和 `usecase-beta`（围栏语言大小写不敏感）。详见 [docs/mermaid-compatibility.md](docs/mermaid-compatibility.md)。

### 图片、封面与交接
- **本地图片内联**：支持 `![[图片]]`、`![](...)` 与引用式图片；本地 SVG 自动栅格化为 PNG（无 `viewBox` 且使用百分比宽高的 SVG 会安全回退为默认尺寸）。代码示例以及笔记/PDF/Canvas 等非图片嵌入不计入图片清单。
- **图片与补图**：底部实时汇总图片数量与待处理项，展开后可查看来源、状态与缩略图。支持逐张「复制这张图」直接粘贴到公众号后台（通常更易触发微信按图片上传），或「导出补图材料」生成去重图片 + 按正文顺序排列清单的 ZIP（不下载外链）。
- **独立封面**：生成 `1800×766` PNG 封面（标题支持 `|` 手动换行，最多三行），或导入 PNG / JPEG / WebP（≤ 10 MB）；支持查看大图、另存，更换时保留旧文件。
- **标题与正文分开交接**：「复制标题」「复制作者」只写入纯文本；「复制正文」写入带行内样式的 HTML（富文本不可用时会明确提示降级）。预览里的微信标题区不会混入复制正文。
- **智能标题识别**：第一个顶层一级标题作为文章标题并从正文移除；代码块里的 `#` 注释不会被误判，标题中的加粗/行内代码等标记会自动转为纯文本。

### 设备预览
- 支持 **自适应**、**iPhone（393×852）**、**安卓 · Pixel（427×952）**。
- **阅读模式**锁定正文宽度以充分利用窄侧栏空间；**整机模式**使用瘦身后的 WebP 边框图（按机身不透明区域裁切适配，透明边距不占空间），手机预览内隐藏桌面滚动条。
- 支持弹窗放大预览与 `100%` 查看（属于阅读模拟，最终效果以微信预览为准）。

### 本地发布预检与粘贴自检
- **发布预检（体检）**：全程本地执行（不发起网络请求），结果实时显示在底部：
  - 导出 DOM 结构、`span[leaf]` 合法性、class 残留、内联样式与不安全链接
  - `320 / 393 / 427 / 677 px` 多宽度横向溢出检测
  - 内置官方 `mp-darkmode` 算法的深色对比度检测
  - 图片就绪状态、标题/作者长度上限（32 / 16 字）、外链、代码长行、宽表（按 CommonMark 追踪嵌套代码围栏）
  - Obsidian 专有语法（callout、脚注、高亮、任务列表、公式、`%%注释%%`、双链、Dataview、Templater）与**未闭合 HTML 注释**（`<!--` 无 `-->`）
  - 精确 1-based 原文行号跳转（即使第一个 H1 不在文首也不偏行），支持一键复制 Markdown 报告
- **粘贴自检**：把复制后的正文粘贴到隔离的本地沙箱 `iframe` 中，逐项对比文字、结构、表格、代码换行与缩进、图片、链接、内联样式和 class 残留，确认系统剪贴板与浏览器这一层保留了什么。

### 公众号草稿箱直连（可选，免费）
在设置中填写 **AppID**、**公众号 ID（`gh_...`）** 与 **AppSecret** 后即可直连微信接口保存草稿（**只保存草稿，绝不调用群发或 `freepublish`**）：
- 插件级复用 `WechatClient`，在内存中缓存 `access_token`（并处理并发 `40001` / `42001` 防重复刷新）。
- 本地图片与 **HTTPS 公网外链**均可转存；上传前统一校验全部外链地址，并在确认弹窗中列出将要访问的站点。
- 不支持或超限的图片会自动转换格式、逐步压缩（正文图 < **1 MB**，封面含 WebP < **10 MB**；GIF 等动图会变为静态图）。
- 内置 **IP 白名单辅助**：优先读取微信返回的实际出口 IP，连接成功时可按需经公共服务回退检测，支持一键复制与直达设置入口。
- 草稿按 AppID 绑定（早期内部 `0.8.0` 草稿自动归入当前账号）；封面按账号 + 内容 SHA-256 做 LRU 缓存（最多 200 条）；写入后回读标题与封面；`draft/add` 或 `draft/update` 遇网络中断、响应不完整或 HTTP 5xx JSON 响应时明确提示「结果未知」，防止盲目重复建稿。
- 事前校验接口上限：标题 ≤ 32 字、作者 ≤ 16 字、摘要 ≤ 120 字、正文 < 2 万字符且 < 1 MB。

---

## 安装

> **兼容性**：仅桌面端，要求 **Obsidian 1.15.0 及以上**（1.15 转正前，稳定版 1.14.x 暂无法安装）。

### 方式一：BRAT（`0.x` 测试阶段推荐）
1. 在 Obsidian 中安装并启用 **BRAT** 插件。
2. 打开 **设置 → BRAT → Add Beta Plugin**。
3. 填入 `codefitx/moliu-publisher`，选择最新预发布版本（如 `0.1.0-beta.2`）。
4. 重载插件并启用 **Moliu Publisher**。

### 方式二：手动安装
1. 从 [GitHub Releases](https://github.com/codefitx/moliu-publisher/releases) 下载 `main.js`、`manifest.json`、`styles.css`。
2. 放入 `<你的库>/.obsidian/plugins/moliu-publisher/`。
3. 重载 Obsidian，在 **设置 → 社区插件** 中启用 **Moliu Publisher**。

### 方式三：社区插件目录（上架后）
上架完成后可在 **设置 → 社区插件 → 浏览** 中搜索 `Moliu Publisher` 直接安装。

### 升级与迁移说明
- **从旧插件 ID 升级**：旧版 ID 为 `inkflow`（更早为 `editorial-publisher`）。如需保留配置，请将旧目录的 `data.json` 复制到 `.obsidian/plugins/moliu-publisher/data.json`，然后禁用/移除旧插件以免视图冲突。
- **从早期内部构建升级（`0.5.0`–`0.9.0`）**：
  - 版本号已从 `0.0.0` 重新开始；公开发布号超过 `0.9.0` 之前，装过旧构建的库需手动覆盖一次插件文件。
  - HTML 注释（`<!-- ... -->`）不再进入导出正文（代码块内示例保留）。未闭合的 `<!--` 按 CommonMark 规则会吞掉后续正文，发布预检会标红并定位到所在行。
  - 原始 HTML 块按转义文字导出，内部 Markdown 不再解析。
  - 内部 `0.8.0` 保存的草稿会自动绑定到当前配置的公众号，继续显示「更新草稿」。

---

## 快速上手

1. 在 Obsidian 中打开一篇 Markdown 笔记（第一个顶层 `# 一级标题` 会识别为文章标题并从正文中移除）。
2. 点击左侧图标栏的「打开墨流排版」在右侧栏打开工作台（或执行「在主编辑区打开墨流排版」）。
3. 选择排版主题，在「文章信息」中微调标题、作者（按需展开「正文装饰」），在「封面」中生成或导入封面。
4. 查看底部「体检」状态，处理标红项、确认黄灯项，可点击「定位原文」直接跳回源笔记对应行。
5. 选择交接方式：
   - **直连存草稿（可选）**：设置 → 墨流 → 微信草稿箱 → 配置账号，填好 AppID / 公众号 ID / AppSecret 并「测试连接」（若提示 `40164`，将公网 IP 加入公众号白名单），然后点击「存草稿」。
   - **手动复制**：先点「复制标题」粘贴到公众号标题栏，再点「复制正文」粘贴到正文区。可用「粘贴自检」验证剪贴板保留情况，缺图时使用「复制这张图」或「导出补图材料」。
6. 在公众号后台保存草稿并重新打开确认图片和样式，再点击「预览」用 iPhone / 安卓微信扫码检查实际效果，最后手动发布。

### 命令列表

| 命令名称 | ID | 说明 |
| --- | --- | --- |
| 打开墨流排版 | `open-sidebar` | 在右侧栏打开（或移入）工作台 |
| 在主编辑区打开墨流排版 | `open-workspace` | 在主编辑区打开（或移入）工作台 |
| 准备当前公众号文章 | `prepare-current-note` | 为当前 Markdown 笔记打开工作台 |
| 生成本篇独立封面 | `generate-current-cover` | 为当前笔记生成 `1800×766` PNG 封面 |
| 复制当前公众号正文 | `copy-current-wechat-html` | 复制当前笔记的内联样式 HTML 正文 |
| 粘贴自检 | `check-paste` | 打开本地沙箱粘贴自检弹窗 |
| 保存到公众号草稿箱 | `send-draft` | 准备并保存/更新当前笔记到微信草稿箱 |
| 配置微信草稿箱 | `configure-wechat` | 打开公众号账号、AppSecret 与 IP 白名单弹窗 |

### 设置说明
- **文章默认值**：公众号名称（仅用于阅读模拟与封面）、默认作者（单独复制）。
- **默认排版与正文装饰**：默认主题、可选栏目、正文重复标题开关（新安装默认关闭）与可选页尾文字。
- **微信草稿箱**：AppID、公众号 ID（`gh_...`）、AppSecret（`SecretStorage`）、测试连接与 IP 白名单辅助。
- **附件位置**：生成的封面与 Mermaid PNG 自动保存到 Obsidian **设置 → 文件与链接 → 新附件的默认位置**。

---

## 隐私与网络透明性

- **默认离线**：无遥测、无埋点、无远程配置、无墨流中转服务器。
- **仅在用户主动操作时发起网络请求**：

| 操作 | 目标地址 | 发送数据 |
| --- | --- | --- |
| 测试连接 | `https://api.weixin.qq.com` | AppID / AppSecret（换取 `access_token`） |
| 检测出口 IP | `https://api.weixin.qq.com`（连接成功时回退 `api.ipify.org`、`4.ipw.cn`、`ipv4.icanhazip.com`） | 不向公共 IP 服务发送密钥或正文 |
| 存草稿 | 已确认的 HTTPS 外链站点 → `https://api.weixin.qq.com` | 本机下载外链图片后，将正文、图片和封面直传你的公众号 |
| 预览外链图片 | 外链图片原站 | 由预览 iframe 的 Chromium 直接加载 |

- **密钥存储**：AppSecret 仅存于 Obsidian `SecretStorage`，不写入 `data.json`；`access_token` 仅保存在内存，并在错误提示中脱敏。
- **已知边界（外链转存）**：转存前只校验原始 URL（必须是 HTTPS、标准端口 443、无账号密码、非本机/私网/保留地址，含 RFC 5737/6890 与 NAT64 `64:ff9b::/96`）。由于 Obsidian `requestUrl` 自行处理重定向与 DNS 解析，插件无法识别重定向后的目标或解析到内网的域名。这类请求不携带登录信息，且仅图片类型响应会上传到你的公众号；确认弹窗会列出将访问的所有站点，请仅对可信笔记使用。

---

## 开发

需要 **Node.js 22.12.0 及以上**（Mermaid 12.4.1 构建要求）。

```bash
npm install        # 安装依赖
npm run dev        # 开发构建（带内联 sourcemap）
npm run build      # 生产构建（main.js，约 6.1 MB）
npm test           # 运行单元与宿主适配测试（Node 内置 test runner）
npm run check      # typecheck + lint + test + version:check + licenses + build + node --check
npm run licenses   # 核对打包进 main.js 的第三方依赖与 THIRD_PARTY_NOTICES.md
```

- `npm run check` 会依次执行 TypeScript 严格检查、ESLint（`eslint-plugin-obsidianmd`，0 警告）、**257 项测试**、版本一致性检查、**71 个打包依赖**的许可证门禁、生产构建和语法检查。
- 兼容性修复记录与未验收边界见 [docs/plugin-verification.md](docs/plugin-verification.md) 和 [docs/mermaid-compatibility.md](docs/mermaid-compatibility.md)。

---

## 版本号与发布

版本号从 `0.0.0` 重新开始（2026-12-12 之前的 `0.5.0`–`0.9.0` 为未对外发布过的内部编号），遵循严格 SemVer 且只能向前递增：

| 阶段 | 版本 | 规则 |
| --- | --- | --- |
| 内部开发 | `0.0.x` | 仅在本地自用库验证，不打 Tag、不写入公开 `versions.json` |
| 预发布验证 | `0.x.0-beta.N` / `1.0.0-rc.N` | 小范围验证真机与微信后台；发布为 GitHub Pre-release，不写入 `versions.json` |
| 公开测试 | `0.x.0` / `0.x.y` | 功能里程碑 `+0.1.0`，修复 `+0.0.1`；写入 `versions.json` 并发布正式 Release |
| 首个稳定版 | `1.0.0` | 核心流程在 Obsidian 实机与公众号后台均验收稳定 |
| 之后 | 严格 SemVer | 破坏性变更 `+1.0.0`，新功能 `+0.1.0`，修复 `+0.0.1` |

对插件而言，破坏性变更指已保存的排版/设置无法原地升级，或命令/视图标识变化。

```bash
npm run set-version -- <version>
npm run check
git commit -am "chore(release): <version>"
git tag -a <version> -m "Release <version>"
git push origin main --follow-tags
```

- **Tag 命名**：必须与 `manifest.json` 的 `version` 完全一致，**禁止加 `v` 前缀**（如 `0.1.0-beta.2`、`0.1.0`）。
- 使用附注标签，推送后永不删除重打；发版使用独立提交。
- `npm run set-version` 同步修改 `manifest.json`、`package.json`、`package-lock.json`，并且**仅对正式/公测版写入 `versions.json`**。
- 推送符合严格 SemVer 的 tag 会触发 [.github/workflows/release.yml](.github/workflows/release.yml)：校验 tag 与 `manifest.json` 一致后跑 `npm run check`，为 `main.js`、`manifest.json`、`styles.css`、`LICENSE`、`THIRD_PARTY_NOTICES.md` 生成 SLSA attestation，并创建带自动变更说明的 **Draft Release**（含 `-beta` / `-rc` 等标识自动标为 Pre-release）。
- [.github/workflows/ci.yml](.github/workflows/ci.yml) 在 `main` 分支 push 与 PR 上运行 `npm run check`。
- 上架 Obsidian 官方社区目录后，如仍需通过 BRAT 发布 beta 版本，将改用根目录 `manifest-beta.json` 搭配 GitHub Pre-release，不改动稳定版 `manifest.json`。

---

## 许可

基于 [MIT 协议](LICENSE) 开源 © 老卫工坊。第三方依赖（`markdown-it`、`highlight.js`、`mermaid`、`mp-darkmode`、`fflate`、Roboto 字体及其余打包依赖）的版权声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
