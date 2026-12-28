# Moliu Publisher (墨流)

**English** | [简体中文](README.zh-CN.md)

[![CI](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml/badge.svg)](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/codefitx/moliu-publisher?include_prereleases&label=release)](https://github.com/codefitx/moliu-publisher/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D%201.15.0%20Desktop-7C3AED)](https://obsidian.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Pasting Obsidian Markdown straight into the WeChat Official Account editor usually breaks styles, code indentation, dark mode, and Mermaid diagrams. Moliu renders a WeChat-ready preview in the sidebar so you can copy inline HTML right out, or enter your own WeChat credentials to save drafts directly. Everything runs locally with no relay server.

Desktop only, requires **Obsidian 1.15.0+**. The plugin UI is currently in Simplified Chinese.

![Moliu Publisher live sidebar preview in Obsidian](assets/preview.png)

## Features

- **Live sidebar preview**: Follow the active note or pin one article. Title, author, theme, cover, and footer are saved per note. Run a command to open it in the main editor when you want more room.
- **Three dark-mode-safe themes**: All styles are inlined. Quotes, inline code, table headers, and footers rely on borders and weight instead of light background fills, so WeChat dark mode doesn't flatten them into gray blocks. Contrast stays ≥ 4.5:1 in both light and dark modes.

  | Theme | Style | Good For |
  | --- | --- | --- |
  | **墨白** (Editorial) | Hairline rules, brick accent | Long-form essays |
  | **经典绿** (Classic Green) | Dual green bars, dashed rules | Illustrated posts |
  | **教程蓝** (Tutorial Blue) | Rule-framed headings, gridded tables | Technical guides |

- **Code highlighting and Mermaid**: 25 built-in languages with preserved indentation and wrapped alignment. Uses Obsidian's built-in Mermaid engine (keeping the plugin lightweight) and renders diagrams in memory to crisp PNGs without leaving orphan files in your attachments folder.
- **Images and covers**: Inlines local images and converts local SVGs to PNG. Export paths (copy body, save draft, ZIP bundle) apply content-aware auto-compression without touching source files: already-optimal images pass through untouched, UI screenshots use palette PNG-8 quantization to keep text sharp, and photos resize to high-quality JPEG. An explicit **优化当前文章本地图片** command previews per-image savings and moves originals to trash. In **图片与补图** (Images), copy single images to upload manually or export a ZIP bundle with an ordered checklist (external URLs are skipped). Generate `1800×766` PNG covers (`|` for manual line breaks, up to 3 lines) or import PNG, JPEG, or WebP files (≤ 10 MB).
- **Phone preview and local checks**: Preview at adaptive, iPhone, or Android widths with a zoomable modal. Local checks catch structure issues, narrow-screen overflow, dark-mode contrast, image problems, and unclosed HTML comments, with a jump back to the source line. **粘贴测试** (Paste check) verifies that styles survived the clipboard.
- **Direct draft sync (optional, free)**: Enter your AppID, Account ID (`gh_...`), and AppSecret to save straight to the WeChat draft box. **Drafts only, never publishes.** Local and HTTPS external images are uploaded and compressed automatically (animated GIFs become static). Includes an egress IP lookup for the WeChat whitelist.

## Installation

> While Obsidian 1.15 is in early access, stable 1.14.x cannot install this plugin.

**Via BRAT (recommended)**
1. Install and enable **BRAT**, then open **Settings → BRAT → Add Beta Plugin**.
2. Enter `codefitx/moliu-publisher` and choose the latest pre-release.
3. Reload plugins and enable **Moliu Publisher**.

**Manual install**
1. Download `main.js`, `manifest.json`, and `styles.css` from [GitHub Releases](https://github.com/codefitx/moliu-publisher/releases).
2. Copy them into `<your-vault>/.obsidian/plugins/moliu-publisher/`.
3. Reload Obsidian and enable **Moliu Publisher** in **Settings → Community plugins**.

Once listed in the Community Plugins directory, you can also install it directly by searching `Moliu Publisher`.

## Usage

1. Open a Markdown note. The first top-level `# Heading` becomes the title and is removed from the body.
2. On first enable, Moliu docks automatically in the right sidebar—click its tab icon there to switch to it (or click **打开墨流排版** in the left ribbon to reopen it if closed).
3. Pick a theme, adjust title and author in **文章信息** (Article info), and create or import a cover in **封面** (Cover).
4. Check the **检查** (Checks) status at the bottom; click **定位原文** (Go to source) on any issue to fix it in the note.
5. Send to WeChat:
   - **Direct draft**: Set up credentials in **Settings → 墨流 → 微信草稿箱** and test the connection (add your public IP to the whitelist on error `40164`), then click **存草稿** (Save draft).
   - **Manual copy**: Click **复制标题** (Copy title) for the title field, then **复制正文** (Copy body) for the body editor. Use **复制这张图** or **导出补图材料** for any missing images.
6. Save and reopen the draft in the WeChat backend to confirm images, preview with QR on iPhone and Android WeChat, then publish manually.

Generated covers follow Obsidian's **Settings → Files and links → Default location for new attachments**. Mermaid diagrams are rendered in memory and never pollute your attachments folder.

### Commands

| Command | What it does |
| --- | --- |
| 打开墨流排版 | Open the panel in the right sidebar |
| 在主编辑区打开墨流排版 | Open the panel in the main editor area |
| 准备当前公众号文章 | Open the panel for the active note |
| 生成本篇独立封面 | Generate an `1800×766` PNG cover |
| 优化当前文章本地图片 | Preview and safely optimize local images referenced by the active note |
| 复制当前公众号正文 | Copy inline-styled HTML body |
| 粘贴测试 | Open the local paste check modal |
| 保存到公众号草稿箱 | Save or update the active note as a draft |
| 配置微信草稿箱 | Open WeChat account, AppSecret, and IP whitelist settings |

## Privacy & Network

Offline by default, with no telemetry and no Moliu servers. Network requests only happen when you trigger them:

- **Test connection**: Calls `api.weixin.qq.com` (or your configured self-hosted HTTPS proxy) with your AppID and AppSecret to fetch an `access_token`.
- **Detect egress IP**: Reads WeChat's response first; in direct mode, falls back to `api.ipify.org`, `4.ipw.cn`, or `ipv4.icanhazip.com` if auth succeeds. No secrets or note content are sent to IP services.
- **Save draft**: Downloads confirmed HTTPS external images, then uploads body, images, and cover directly to `api.weixin.qq.com` (or your configured self-hosted HTTPS proxy).
- **Preview external images**: Loaded directly from their original hosts inside the preview frame.

`AppSecret` and the optional proxy token (sent via the `X-Moliu-Proxy-Token` header only when a custom proxy URL is configured) are kept only in Obsidian `SecretStorage`, never in `data.json`, and `access_token` stays in memory. If you operate a self-hosted reverse proxy, disable query-string access logging for `/cgi-bin/token` so `AppSecret` is not recorded in proxy logs. Before downloading external images for a draft, a dialog lists every host and only allows public HTTPS URLs. Because Obsidian's `requestUrl` handles redirects and DNS internally, only use external image transfer on notes you trust.

## Development

Requires **Node.js 22.12.0+**.

```bash
npm install
npm run dev
npm run build
npm run check
```

## License

[MIT](LICENSE) © 老卫工坊. Third-party attributions are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
