# Moliu Publisher (墨流)

**English** | [简体中文](README.zh-CN.md)

[![CI](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml/badge.svg)](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/codefitx/moliu-publisher?include_prereleases&label=release)](https://github.com/codefitx/moliu-publisher/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D%201.15.0%20Desktop-7C3AED)](https://obsidian.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Format Obsidian Markdown notes for WeChat Official Account. Pick a theme, generate a cover, preview on phone sizes, render Mermaid diagrams, and run local checks before publishing. Copy the result straight into the WeChat editor, or connect your own WeChat account to save drafts directly. Everything runs locally with no Moliu server in between.

Desktop only, requires **Obsidian 1.15.0+**. The plugin UI is currently in Simplified Chinese.

## What It Does

### Live Sidebar Preview
Click **打开墨流排版** (Open Moliu) in the left ribbon to open the panel in the right sidebar, or run **在主编辑区打开墨流排版** (Open in main editor) for a wider layout. Follow the active note automatically or pin one article. Title, author, theme, cover, and footer are saved separately per note and restored when you switch back.

### Three Dark-Mode-Safe Themes
All styles are inlined directly on HTML elements. Blockquotes, inline code, table headers, and footers use borders and font weight instead of pale background fills, so WeChat's dark mode doesn't turn them into muddy gray blocks. Every theme meets ≥ 4.5:1 contrast in both light mode and WeChat's dark-mode algorithm.

| Theme | Style | Best For |
| --- | --- | --- |
| **墨白** (Editorial) | Hairline rules, brick accent | Long-form essays and reading |
| **经典绿** (Classic Green) | Dual-weight green bars, dashed rules | Illustrated posts and stories |
| **教程蓝** (Tutorial Blue) | Rule-framed headings, gridded tables | Technical guides and tutorials |

### Code Highlighting & Mermaid
- Highlights 25 built-in languages while keeping indentation and wrapped-line alignment.
- Bundles Mermaid 12.4.1 and renders diagrams as crisp PNGs (up to 2×). See [docs/mermaid-compatibility.md](docs/mermaid-compatibility.md) for supported diagram types and notes.

### Images, Covers & Phone Preview
- Inlines local images (`![[image]]`, `![](...)`) and converts local SVGs to PNG.
- The **图片与补图** (Images) panel lists every image and its status. Copy any image with **复制这张图** (Copy image) to upload manually, or click **导出补图材料** (Export image bundle) for a deduplicated ZIP with an ordered Markdown checklist. External images are not downloaded into the ZIP.
- Generate `1800×766` PNG covers (use `|` for manual line breaks, up to 3 lines) or import PNG, JPEG, or WebP files (≤ 10 MB).
- Preview in adaptive width, iPhone (393×852), or Android (427×952), with a zoomable modal. Always verify the final look with WeChat's QR preview.

### Pre-Publish Checks & Paste Check
- **发前检查** (Pre-publish checks) runs locally to catch structure issues, narrow-screen overflow, dark-mode contrast problems, image issues, title/author length limits, unsupported Obsidian syntax, and unclosed HTML comments. Click any flagged item to jump to its source line.
- **粘贴测试** (Paste check) opens a local test box. Paste the copied body to check whether text, images, code indentation, and inline styles survived the system clipboard.

### Direct WeChat Draft Box Sync (Optional, Free)
Add your AppID, Account ID (`gh_...`), and AppSecret in settings to save articles directly to your WeChat draft box. **Drafts only — it never calls publish APIs.**

- Transfers both local images and HTTPS external images to WeChat. Oversized or unsupported formats are converted and compressed automatically; animated GIFs become static.
- Includes a built-in egress IP helper for WeChat's IP whitelist.
- Re-checks the saved title and cover afterward. If the network drops mid-save, it warns you to check the draft box before retrying so you don't create duplicates.

## Installation

> Desktop only. Requires **Obsidian 1.15.0 or later** (while 1.15 is in early access, stable 1.14.x cannot install it).

### Via BRAT (Recommended)
1. Install and enable the **BRAT** plugin in Obsidian.
2. Go to **Settings → BRAT → Add Beta Plugin**.
3. Enter `codefitx/moliu-publisher` and pick the latest pre-release.
4. Reload plugins and enable **Moliu Publisher**.

### Manual Install
1. Download `main.js`, `manifest.json`, and `styles.css` from [GitHub Releases](https://github.com/codefitx/moliu-publisher/releases).
2. Place them in `<your-vault>/.obsidian/plugins/moliu-publisher/`.
3. Reload Obsidian and enable **Moliu Publisher** in **Settings → Community plugins**.

Once listed in the Community Plugins directory, you will also be able to install it directly by searching `Moliu Publisher`.

## Usage

1. Open a Markdown note. The first top-level `# Heading` becomes the article title and is removed from the body.
2. Click **打开墨流排版** (Open Moliu) in the left ribbon.
3. Choose a theme, review title and author in **文章信息** (Article info), and generate or import a cover in **封面** (Cover).
4. Check the **检查** (Checks) status in the footer. Click **定位原文** (Go to source) on any issue to fix it in the note.
5. Send it to WeChat:
   - **Direct draft sync**: Open **Settings → 墨流 → 微信草稿箱**, enter your credentials, test the connection (if you see `40164`, add your public IP to the WeChat whitelist), and click **存草稿** (Save draft).
   - **Manual copy**: Click **复制标题** (Copy title) for the title field, then **复制正文** (Copy body) for the body editor. Run **粘贴测试** (Paste check) if you want to verify clipboard output. Use **复制这张图** or **导出补图材料** for any missing images.
6. Save and reopen the draft in the WeChat backend to verify images, scan the QR preview on iPhone and Android WeChat, and publish manually.

### Commands

| Command | What it does |
| --- | --- |
| 打开墨流排版 | Open the panel in the right sidebar |
| 在主编辑区打开墨流排版 | Open the panel in the main editor area |
| 准备当前公众号文章 | Open the panel for the active note |
| 生成本篇独立封面 | Generate an `1800×766` PNG cover for the active note |
| 复制当前公众号正文 | Copy inline-styled HTML body for the active note |
| 粘贴测试 | Open the local paste check modal |
| 保存到公众号草稿箱 | Save or update the active note in the WeChat draft box |
| 配置微信草稿箱 | Open WeChat account, AppSecret, and IP whitelist settings |

- Generated covers and Mermaid PNGs follow Obsidian's **Settings → Files and links → Default location for new attachments**.

## Privacy & Network

Offline by default. No telemetry, no analytics, and no Moliu servers. Network calls only happen when you trigger them:

| Action | Destination | Data Sent |
| --- | --- | --- |
| Test connection | `https://api.weixin.qq.com` | AppID and AppSecret (to fetch `access_token`) |
| Detect egress IP | `https://api.weixin.qq.com` (fallback if auth succeeds: `api.ipify.org`, `4.ipw.cn`, `ipv4.icanhazip.com`) | No secrets or article content sent to IP services |
| Save draft | Confirmed HTTPS image hosts, `https://api.weixin.qq.com` | Downloads external images, then uploads body, images, and cover directly to your account |
| Preview external images | Original image hosts | Loaded directly by the preview frame |

`AppSecret` is stored only in Obsidian's `SecretStorage`, never in `data.json`. `access_token` stays strictly in memory.

Before fetching external images for a draft, a confirmation dialog lists every domain that will be contacted, and only public HTTPS URLs are allowed. Because Obsidian's `requestUrl` handles redirects and DNS internally, use external image transfer only on notes you trust.

## Development

Requires **Node.js 22.12.0+**.

```bash
npm install        # Install dependencies
npm run dev        # Development build
npm run build      # Production build
npm run check      # Typecheck, lint, tests, version & license checks, build
```

See [docs/plugin-verification.md](docs/plugin-verification.md) for verification notes and known boundaries.

## License

Licensed under the [MIT License](LICENSE) © 老卫工坊. Third-party attributions are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
