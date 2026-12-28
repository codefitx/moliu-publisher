# 墨流 · Moliu Publisher

[English](README.md) | **简体中文**

[![CI](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml/badge.svg)](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/codefitx/moliu-publisher?include_prereleases&label=release)](https://github.com/codefitx/moliu-publisher/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D%201.15.0%20Desktop-7C3AED)](https://obsidian.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

直接把 Obsidian 笔记贴进微信公众号后台，样式、代码缩进、深色模式和 Mermaid 图基本都会乱。墨流在右侧栏渲染一份可以直接粘贴的微信排版：复制后贴过去就能用，也可以填上自己的公众号配置直接存到草稿箱。全程在本机运行，不经过中转服务器。

仅支持桌面端，要求 **Obsidian 1.15.0 及以上**。

![墨流在 Obsidian 中的侧栏排版与手机预览](assets/preview.png)

## 功能

- **侧栏实时预览**：跟随当前笔记切换，也可以固定在某一篇。每篇笔记的标题、作者、主题、封面和页尾分开保存；需要宽版面时可以在主编辑区打开。
- **三套主题**：样式全部内联到标签上，引用、行内代码、表头和页尾靠边线和字重做区分，不铺浅底色，避免微信深色模式把浅底压成灰块。浅色和深色下对比度都 ≥ 4.5:1。

  | 主题 | 风格 | 适合 |
  | --- | --- | --- |
  | **墨白** | 细线分层、砖红强调 | 长文随笔 |
  | **经典绿** | 双粗细绿色竖条、虚线分隔 | 图文文章 |
  | **教程蓝** | 框线结构、网格表格 | 技术教程 |

- **代码高亮与 Mermaid**：内置 25 种常用语言高亮，保留缩进和折行对齐。复用 Obsidian 内置 Mermaid 引擎（插件体积更轻），在内存中自动将图表渲染为高清 PNG，不在附件目录残留孤儿文件。
- **图片与封面**：自动内嵌本地图片，本地 SVG 转为 PNG。导出（复制正文、存草稿、补图包）时支持内容感知自动压缩：已达标图片零重编码直通，截图优先走 PNG-8 量化保文字锐度，照片走高质量限宽 JPEG（不改动原图）。也提供「优化当前文章本地图片」命令，可预览前后体积并把原图移入回收站。可以在「图片与补图」里单张复制补传，或导出带顺序清单的补图 ZIP（不下载外链）。封面可生成 `1800×766` PNG（标题可用 `|` 换行，最多三行），也支持导入 PNG、JPEG、WebP（≤ 10 MB）。
- **手机预览与发前检查**：支持自适应、iPhone 和安卓尺寸预览，可弹窗放大。发前在本地检查排版结构、窄屏溢出、深色对比度、图片状态和未闭合的 HTML 注释，点问题能跳回原文对应行。复制后还可以用「粘贴测试」看看剪贴板有没有丢样式。
- **直连草稿箱（可选，免费）**：填上 AppID、公众号 ID（`gh_...`）和 AppSecret 即可把正文、图片和封面存到草稿箱，**只存草稿，不会群发**。本地图和 HTTPS 外链自动转存压缩（动图会变静态），内置出口 IP 检测方便配白名单。

## 安装

> Obsidian 1.15 正式发布前，1.14.x 暂不支持。

**通过 BRAT（推荐）**
1. 安装并启用 **BRAT** 插件，打开 **设置 → BRAT → Add Beta Plugin**。
2. 填入 `codefitx/moliu-publisher`，选择最新的预发布版本。
3. 重载插件并启用 **Moliu Publisher**。

**手动安装**
1. 从 [GitHub Releases](https://github.com/codefitx/moliu-publisher/releases) 下载 `main.js`、`manifest.json` 和 `styles.css`。
2. 放到 `<你的库>/.obsidian/plugins/moliu-publisher/`。
3. 重载 Obsidian，在 **设置 → 社区插件** 中启用 **Moliu Publisher**。

上架官方社区插件市场后，也可以直接搜 `Moliu Publisher` 安装。

## 使用

1. 打开一篇 Markdown 笔记。第一个顶层 `# 标题` 会提取为文章标题，不留在正文里。
2. 首次启用后墨流会自动停靠在右侧栏，直接点右侧栏的墨流图标即可切换；如果关掉了，点左侧图标栏的「打开墨流排版」可重新打开。
3. 选主题，在「文章信息」里确认标题和作者，按需在「封面」里生成或导入封面。
4. 看底部的「检查」状态，有问题点「定位原文」回源笔记修改。
5. 发送到公众号：
   - **直接存草稿**：在 **设置 → 墨流 → 微信草稿箱** 配好账号并测试连接（报 `40164` 就把公网 IP 加进公众号白名单），点「存草稿」。
   - **手动复制**：先点「复制标题」贴进标题栏，再点「复制正文」贴进正文区。有缺图就用「复制这张图」或「导出补图材料」补传。
6. 在公众号后台保存草稿、重新打开确认图片，用 iPhone 和安卓微信扫码预览后再发布。

生成的封面会保存到 Obsidian **设置 → 文件与链接 → 新附件的默认位置**；Mermaid 图表在内存中渲染，不会在附件目录堆积无用图片。

### 常用命令

| 命令 | 作用 |
| --- | --- |
| 打开墨流排版 | 在右侧栏打开排版面板 |
| 在主编辑区打开墨流排版 | 在主编辑区打开排版面板 |
| 准备当前公众号文章 | 为当前笔记打开排版面板 |
| 生成本篇独立封面 | 生成 `1800×766` PNG 封面 |
| 优化当前文章本地图片 | 预览并安全压缩当前文章引用的本地图片（原图可移入回收站） |
| 复制当前公众号正文 | 复制内联样式 HTML 正文 |
| 粘贴测试 | 打开本地粘贴测试框 |
| 保存到公众号草稿箱 | 保存或更新当前笔记到微信草稿箱 |
| 配置微信草稿箱 | 打开账号、AppSecret 与 IP 白名单设置 |

## 隐私与联网

默认完全离线，没有遥测，也没有墨流服务器。只有在下面几种操作时会联网：

- **测试连接**：请求 `api.weixin.qq.com`（或你填写的自建 HTTPS 中转地址），用 AppID 和 AppSecret 换取 `access_token`。
- **检测出口 IP**：优先读取微信返回结果，直连模式连接成功时按需向 `api.ipify.org`、`4.ipw.cn` 或 `ipv4.icanhazip.com` 查询，不发送密钥或正文。
- **存草稿**：先从确认过的外链站点下载 HTTPS 图片，再上传正文、图片和封面到 `api.weixin.qq.com`（或你填写的自建 HTTPS 中转地址）。
- **预览外链图片**：由预览框直接加载原图地址。

AppSecret 和可选的中转密钥（通过 `X-Moliu-Proxy-Token` 请求头发送，仅在填写自建中转地址时附加）只存在 Obsidian `SecretStorage` 里，不写入 `data.json`。`access_token` 只放在内存中。若使用自建反向代理，请在代理配置中关闭 `/cgi-bin/token` 的查询参数（query string）访问日志，避免 `AppSecret` 落盘。外链转存前会列出所有域名让你确认，并且只允许公网 HTTPS 地址；由于 Obsidian 的 `requestUrl` 内部自行处理重定向和 DNS，请只对可信笔记使用。

## 开发

需要 **Node.js 22.12.0+**。

```bash
npm install
npm run dev
npm run build
npm run check
```

## 许可

[MIT](LICENSE) © 老卫工坊。第三方依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
