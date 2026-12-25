# 墨流 · Moliu Publisher

[English](README.md) | **简体中文**

[![CI](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml/badge.svg)](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/codefitx/moliu-publisher?include_prereleases&label=release)](https://github.com/codefitx/moliu-publisher/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D%201.15.0%20Desktop-7C3AED)](https://obsidian.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

把 Obsidian 里的 Markdown 笔记排成微信公众号文章。支持选主题、做封面、看手机效果、渲染 Mermaid 图表和发前检查。排好后可以直接复制到公众号后台，或者填上自己的公众号配置一键存到草稿箱。所有操作都在本机运行，没有中转服务器。

仅桌面端，要求 **Obsidian 1.15.0 及以上**。

## 主要功能

### 侧栏实时预览
点击左侧图标栏的「打开墨流排版」，右侧栏会打开实时预览。需要更宽的版面时，可以运行「在主编辑区打开墨流排版」。面板可以跟随当前笔记切换，也可以固定在某一篇。每篇笔记的标题、作者、主题、封面和页尾单独保存，切走再切回来会自动恢复。

### 三套主题（适配深色模式）
样式全部内联到 HTML 元素上。引用、行内代码、表头和页尾靠边线和字重做区分，不铺浅色底，避免微信深色模式把浅底压成灰块。三套主题在浅色和微信深色算法下都满足 ≥ 4.5:1 对比度。

| 主题 | 风格 | 适合场景 |
| --- | --- | --- |
| **墨白** | 细线分层、砖红强调 | 长文随笔、日常阅读 |
| **经典绿** | 双粗细绿色竖条、虚线分隔 | 图文文章、经验分享 |
| **教程蓝** | 框线结构、网格表格 | 技术教程、操作手册 |

### 代码高亮与 Mermaid 图表
- 内置 25 种常用语言高亮，保留行首缩进和折行后的对齐。
- 内置 Mermaid 12.4.1，自动把图表转成高清 PNG（最高 2 倍清晰度）。支持的图表类型和限制见 [docs/mermaid-compatibility.md](docs/mermaid-compatibility.md)。

### 图片、封面与手机预览
- 自动读取 `![[图片]]`、`![](...)` 等本地图片并内嵌，本地 SVG 会自动转为 PNG。
- 在「图片与补图」面板里可以查看每张图片的状态，逐张点「复制这张图」粘贴到公众号后台，或者点「导出补图材料」打包去重图片和顺序清单 ZIP（不下载外链）。
- 封面支持生成 `1800×766` PNG（标题可用 `|` 手动换行，最多三行），也可以导入 PNG、JPEG 或 WebP（≤ 10 MB）。
- 预览支持自适应、iPhone（393×852）和安卓（427×952）三种尺寸，可弹窗放大查看。模拟效果仅供参考，发前请在微信里扫码预览。

### 发前检查与粘贴测试
- 「发前检查」在本地检查导出结构、窄屏溢出、微信深色对比度、图片状态、标题与作者字数、微信不支持的 Obsidian 语法以及未闭合的 HTML 注释。点击问题项可跳回原文对应行。
- 「粘贴测试」提供一个本地测试框。把「复制正文」的内容粘贴进去，可以核对文字、图片、代码缩进和样式是否完整通过了系统剪贴板。

### 直接存公众号草稿箱（可选，免费）
在设置中填好 AppID、公众号 ID（`gh_...`）和 AppSecret，就可以直接把正文、图片和封面保存到公众号草稿箱。**只存草稿，不会群发。**

- 本地图片和 HTTPS 外链图片都会转存到微信。超限或不支持的格式会自动转换压缩，动图会变成静态图。
- 内置出口 IP 检测，方便添加到公众号 IP 白名单。
- 保存后自动核对标题和封面。如果中途断网导致结果不确定，会明确提醒先去后台确认，避免重复建稿。

## 安装

> 仅支持桌面端，需要 **Obsidian 1.15.0 及以上**（Obsidian 1.15 正式发布前，1.14.x 暂不支持）。

### 通过 BRAT 安装（推荐）
1. 在 Obsidian 中安装并启用 **BRAT** 插件。
2. 打开 **设置 → BRAT → Add Beta Plugin**。
3. 填入 `codefitx/moliu-publisher`，选择最新的预发布版本。
4. 重载插件并启用 **Moliu Publisher**。

### 手动安装
1. 从 [GitHub Releases](https://github.com/codefitx/moliu-publisher/releases) 下载 `main.js`、`manifest.json` 和 `styles.css`。
2. 放进 `<你的库>/.obsidian/plugins/moliu-publisher/`。
3. 重载 Obsidian，在 **设置 → 社区插件** 中启用 **Moliu Publisher**。

上架官方社区插件市场后，也可以直接搜索 `Moliu Publisher` 安装。

## 使用方法

1. 打开一篇 Markdown 笔记。文中的第一个顶层 `# 标题` 会提取为文章标题，不留在正文中。
2. 点击左侧图标栏的「打开墨流排版」。
3. 选好主题，在「文章信息」里确认标题和作者，在「封面」里生成或导入封面。
4. 查看底部的「检查」状态。有问题项可以点「定位原文」跳回源笔记修改。
5. 发送到公众号：
   - **直接存草稿**：在 **设置 → 墨流 → 微信草稿箱** 填好账号配置并测试连接（提示 `40164` 时把公网 IP 加入公众号白名单），然后点「存草稿」。
   - **手动复制**：先点「复制标题」粘贴到标题栏，再点「复制正文」粘贴到正文区。可以点「粘贴测试」确认粘贴效果。有缺图时用「复制这张图」或「导出补图材料」补传。
6. 在公众号后台保存草稿并重新打开检查图片，用 iPhone 和安卓微信扫码预览确认后再手动发布。

### 常用命令

| 命令 | 作用 |
| --- | --- |
| 打开墨流排版 | 在右侧栏打开排版面板 |
| 在主编辑区打开墨流排版 | 在主编辑区打开排版面板 |
| 准备当前公众号文章 | 为当前笔记打开排版面板 |
| 生成本篇独立封面 | 为当前笔记生成 `1800×766` PNG 封面 |
| 复制当前公众号正文 | 复制当前笔记的内联样式 HTML 正文 |
| 粘贴测试 | 打开本地粘贴测试框 |
| 保存到公众号草稿箱 | 把当前笔记保存或更新到微信草稿箱 |
| 配置微信草稿箱 | 打开公众号账号、AppSecret 与 IP 白名单设置 |

- 生成的封面和 Mermaid PNG 会保存到 Obsidian **设置 → 文件与链接 → 新附件的默认位置**。

## 隐私与联网

默认离线运行，没有遥测、埋点和墨流服务器。只有在你主动操作时才会联网：

| 操作 | 请求地址 | 发送内容 |
| --- | --- | --- |
| 测试连接 | `https://api.weixin.qq.com` | AppID 和 AppSecret（换取 `access_token`） |
| 检测出口 IP | `https://api.weixin.qq.com`（连接成功时按需回退 `api.ipify.org`、`4.ipw.cn`、`ipv4.icanhazip.com`） | 不向公共 IP 服务发送密钥或正文 |
| 存草稿 | 已确认的 HTTPS 外链站点、`https://api.weixin.qq.com` | 下载外链图片后，把正文、图片和封面直接传给你的公众号 |
| 预览外链图片 | 外链图片原站 | 由预览框直接加载 |

AppSecret 只保存在 Obsidian 的 `SecretStorage` 里，不写入 `data.json`。`access_token` 只放在内存中。

转存外链前，弹窗会列出所有将被访问的域名，并且只允许公开的 HTTPS 地址。由于 Obsidian 的 `requestUrl` 会自行处理重定向和 DNS 解析，请只对可信的笔记使用外链转存。

## 本地开发

需要 **Node.js 22.12.0 及以上**。

```bash
npm install        # 安装依赖
npm run dev        # 开发构建
npm run build      # 生产构建
npm run check      # 类型检查、代码检查、测试、版本与协议检查、构建
```

验证记录和已知边界见 [docs/plugin-verification.md](docs/plugin-verification.md)。

## 许可

基于 [MIT 协议](LICENSE) 开源 © 老卫工坊。第三方依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
