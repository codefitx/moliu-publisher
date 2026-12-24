# Moliu Publisher (墨流)

**English** | [简体中文](README.zh-CN.md)

[![CI](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml/badge.svg)](https://github.com/codefitx/moliu-publisher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/codefitx/moliu-publisher?include_prereleases&label=release)](https://github.com/codefitx/moliu-publisher/releases)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D%201.15.0%20Desktop-7C3AED)](https://obsidian.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

An editorial desktop workspace for turning Obsidian Markdown notes into polished **WeChat Official Account** articles. Formatting, Mermaid rasterization, cover generation, device previews, preflight checks, paste self-checks, and image-bundle exports all run locally. Optionally, connect your own WeChat AppID/AppSecret to save drafts directly to the Official Account draft box — without any Moliu server in between.

- Plugin ID: `moliu-publisher`
- Display Name: `Moliu Publisher` (workbench branding: **墨流**)
- Platform: Desktop only, **Obsidian 1.15.0+**

---

## Highlights

### Preview-First Workbench
- Click **打开墨流排版** in the ribbon (or run the command) to open the workbench in the right sidebar. If it is already open elsewhere (main area, left sidebar, or pop-out window), it moves to the right sidebar while keeping the current draft state. Use **在主编辑区打开墨流排版** when you want a wider editor layout.
- Follow the active note automatically or pin a single article. Passively browsing notes never writes unused entries into `data.json`.
- Title, author, optional body decorations, theme, cover, and footer are saved per note and automatically restored across A → B → A switches. Global defaults only apply to newly formatted articles; existing articles can reset to defaults with one-click undo.
- Narrow-sidebar friendly: article info, cover, images, and preflight panels open cleanly inside the sidebar (`Esc` returns to preview) with copy and draft actions pinned at the bottom.

### Three Dark-Mode-Safe Themes
Every theme renders fully inline styles using platform fonts and expresses hierarchy through **borders and font weight** — avoiding pale tinted fills on blockquotes, inline code, table headers, and footers that WeChat's dark-mode algorithm turns into muddy gray blocks.

| Theme | ID | Style | Best For |
| --- | --- | --- | --- |
| **墨白** (Editorial) | `editorial` | Hairline rules, brick accent | Clean long-form essays & reading |
| **经典绿** (Classic Green) | `classic-green` | Dual-weight green bars, dashed rules | Illustrated posts & stories |
| **教程蓝** (Tutorial Blue) | `tutorial-blue` | Rule-framed headings, gridded tables | Technical guides & tutorials |

- All text combinations are verified to maintain **≥ 4.5:1 contrast** in both light mode and the official `mp-darkmode` algorithm.
- Outer margins are normalized: the first and last blocks (paragraphs, quotes, headings, rules, code blocks, tables, and images) never stack extra vertical margins onto the article container padding, and the last line of the optional header sits flush against its rule.

### Code Highlighting & Mermaid 12.4.1
- **Syntax highlighting**: 25 built-in `highlight.js` languages parsed as full blocks, then split into per-line semantic `<p>` paragraphs preserving cross-line token colors. Leading indentation uses non-breaking spaces (plain-text copy preserves raw Tabs); wrapped lines keep a hanging indent in `em` capped at 8 characters.
- **Mermaid diagrams**: Bundles **Mermaid 12.4.1** (`neutral` theme, `elk` layout, `strict` security level, deterministic IDs), independent of Obsidian 1.15's Pele renderer. Converts diagrams into up to 2× PNGs, deduplicates identical diagrams inside a note, caches read/base64 data in memory by modification time, and automatically re-renders when the Mermaid engine upgrades. Verified for `flowchart`, `sequence`, `class`, `state`, and `usecase-beta` (case-insensitive fence matching). See [docs/mermaid-compatibility.md](docs/mermaid-compatibility.md).

### Images, Covers & Clean Handoff
- **Local images**: Wikilink (`![[image]]`), inline (`![](...)`), and reference-style images are read as data URLs for preview and copy. Local SVGs are rasterized to PNG (safe fallback when percentage dimensions lack a `viewBox`). Code examples and non-image embeds (notes, PDFs, Canvas) are excluded from the image list.
- **Image handoff**: Inspect every image's source, status, and thumbnail. Copy any single image to the clipboard for direct upload inside the WeChat editor, or **export an image-handoff ZIP bundle** containing deduplicated local image files and an ordered Markdown checklist. External images are not downloaded into the ZIP.
- **Independent cover**: Generate crisp `1800×766` PNG covers (title supports explicit `|` line breaks, up to 3 lines) or import PNG/JPEG/WebP files (≤ 10 MB). View full-size, save out, and keep old files when replacing.
- **Separate metadata & body copy**: Copy **title** and **author** as plain text only; copy **body** as inline-styled HTML with a clear fallback notice if rich clipboard is unavailable. Preview metadata headers never leak into copied body HTML.
- **Smart title extraction**: The first top-level H1 is extracted as the article title and removed from the body (ignoring `#` comments in code blocks and stripping inline formatting).

### Device Previews
- Switch between **Adaptive**, **iPhone (393×852)**, and **Android · Pixel (427×952)**.
- **Reading mode** locks the content width to make full use of narrow sidebars; **Device mode** renders compact WebP phone bezels (cropped to opaque bounds so transparent margins never waste space) with desktop scrollbars hidden inside phone previews.
- Pop open an enlarged preview modal with fit-to-window and `100%` views. (Simulated layout; always verify final rendering in WeChat preview.)

### Local Preflight & Paste Self-Check
- **Delivery preflight**: Runs locally (zero network calls) and surfaces status right in the footer:
  - Export DOM structure, `span[leaf]` integrity, stray classes, inline styles, and unsafe URLs
  - Width overflow checks at `320 / 393 / 427 / 677 px`
  - WeChat dark-mode contrast checks using the bundled `mp-darkmode` algorithm
  - Image readiness, title/author limits (32 / 16 chars), external links, long code lines, wide tables (with CommonMark nested fence tracking)
  - Obsidian-only syntax (callouts, footnotes, highlights, tasks, math, `%%comments%%`, wikilinks, Dataview fields, Templater) and **unclosed HTML comments** (`<!--` without `-->`)
  - Exact 1-based source-line jump (even when the first H1 is not at the top of the note) and one-click Markdown report copy
- **Paste self-check**: Paste the copied body into a sandboxed local `iframe` to compare text, blocks, tables, code line breaks & indentation, images, links, inline styles, and leftover `class` attributes after going through the OS clipboard and browser.

### Optional Direct WeChat Draft Box Sync
Configure your Official Account **AppID**, **Account ID (`gh_...`)**, and **AppSecret** in settings to save drafts directly — free, local-to-WeChat, and **draft-only (never calls mass-publish or `freepublish`)**:
- Reuses a plugin-level `WechatClient` so `access_token` stays cached in memory (with concurrency-safe refresh on `40001`/`42001`).
- Transfers local and **HTTPS public external images** to WeChat; validates all external URLs before uploading and lists every site that will be contacted in the confirmation modal.
- Automatically converts/compresses unsupported or oversized images (body images under **1 MB**, covers including WebP under **10 MB**; animated GIFs become static).
- Built-in **IP whitelist helper** detects the egress IP reported by WeChat (or public IP fallback on successful auth), copies it, and links to WeChat settings.
- Per-AppID draft binding (older `0.8.0` drafts auto-bind to the configured account), SHA-256 LRU cover media cache (up to 200 entries), readback verification of title & cover, and explicit **unknown-result** warnings on network drops, incomplete responses, or HTTP 5xx responses during `draft/add` or `draft/update`.
- Enforces WeChat API limits upfront: title ≤ 32 chars, author ≤ 16 chars, digest ≤ 120 chars, content < 20,000 chars and < 1 MB.

---

## Installation

> **Compatibility**: Desktop only. Requires **Obsidian 1.15.0 or later** (while 1.15 is in early access, stable 1.14.x cannot install this version).

### Option 1: BRAT (Recommended during `0.x` beta)
1. Install and enable the **BRAT** plugin in Obsidian.
2. Open **Settings → BRAT → Add Beta Plugin**.
3. Enter `codefitx/moliu-publisher` and choose the latest pre-release (e.g., `0.1.0-beta.2`).
4. Reload plugins and enable **Moliu Publisher**.

### Option 2: Manual Install
1. Download `main.js`, `manifest.json`, and `styles.css` from [GitHub Releases](https://github.com/codefitx/moliu-publisher/releases).
2. Place them into `<your-vault>/.obsidian/plugins/moliu-publisher/`.
3. Reload Obsidian and enable **Moliu Publisher** in **Settings → Community plugins**.

### Option 3: Community Plugins Directory
Available after directory submission and approval: **Settings → Community plugins → Browse → search `Moliu Publisher`**.

### Upgrade & Migration Notes
- **From legacy plugin IDs**: Earlier versions used `inkflow` (or `editorial-publisher`). To keep settings, copy the old `data.json` into `.obsidian/plugins/moliu-publisher/data.json`, then disable/remove the old plugin so view types do not conflict.
- **From pre-reset internal builds (`0.5.0`–`0.9.0`)**:
  - Version numbering restarted from `0.0.0`. Until the public version exceeds `0.9.0`, manually overwrite the plugin files once.
  - HTML comments (`<!-- ... -->`) are stripped from exported body (code examples stay intact). An unclosed `<!--` hides all subsequent content per CommonMark and is flagged as an error in preflight with its source line.
  - Raw HTML blocks are exported as escaped literal text; Markdown inside them is not parsed.
  - Drafts saved by internal `0.8.0` auto-bind to the currently configured Official Account and continue showing **更新草稿** instead of duplicating.

---

## Quick Start

1. Open a Markdown note in Obsidian (the first top-level `# Heading` becomes the article title and is removed from the body).
2. Click **打开墨流排版** on the left ribbon to open the workbench in the right sidebar (use **在主编辑区打开墨流排版** for a wider view).
3. Select a theme, adjust title/author in **文章信息** (and optional body decorations if needed), and generate or import a cover in **封面**.
4. Check the footer **体检** status. Review any red/yellow items and jump straight to the source line.
5. Choose how to deliver:
   - **Direct draft sync (optional)**: Configure AppID, Account ID, and AppSecret in **Settings → 墨流 → 微信草稿箱**, test the connection (add your egress IP to the whitelist if prompted with `40164`), then click **存草稿**.
   - **Manual copy**: Click **复制标题** for the title field, then **复制正文** for the body editor. Optionally run **粘贴自检** to verify clipboard preservation, and use **复制这张图** or **导出补图材料** if any image needs manual upload.
6. In the WeChat MP backend, save and reopen the draft to verify images and formatting, then scan the QR preview on both iPhone and Android WeChat before publishing manually.

### Commands

| Command | ID | Description |
| --- | --- | --- |
| 打开墨流排版 | `open-sidebar` | Open (or move) the workbench in the right sidebar |
| 在主编辑区打开墨流排版 | `open-workspace` | Open (or move) the workbench in the main editor area |
| 准备当前公众号文章 | `prepare-current-note` | Open the workbench for the active Markdown note |
| 生成本篇独立封面 | `generate-current-cover` | Generate a `1800×766` PNG cover for the active note |
| 复制当前公众号正文 | `copy-current-wechat-html` | Copy inline-styled HTML body for the active note |
| 粘贴自检 | `check-paste` | Open the sandboxed local paste self-check modal |
| 保存到公众号草稿箱 | `send-draft` | Prepare and save/update the active note as a WeChat draft |
| 配置微信草稿箱 | `configure-wechat` | Open the WeChat account, AppSecret & IP whitelist modal |

### Settings Overview
- **Article defaults**: Official Account name (for preview chrome & cover) and default author (copied separately).
- **Default layout & body decorations**: Default theme, optional category label, body title repetition toggle (off by default for new installs), and optional footer text.
- **WeChat draft box**: AppID, Account ID (`gh_...`), AppSecret (`SecretStorage`), connection test, and IP whitelist helper.
- **Attachments**: Generated covers and Mermaid PNGs follow Obsidian's **Settings → Files and links → Default location for new attachments**.

---

## Privacy & Network Transparency

- **Offline by default**: No telemetry, no analytics, no remote config, and no Moliu servers.
- **User-triggered network requests only**:

| Action | Destination | Data Sent |
| --- | --- | --- |
| Test connection | `https://api.weixin.qq.com` | AppID & AppSecret to obtain `access_token` |
| Detect egress IP | `https://api.weixin.qq.com` (fallback if auth succeeds: `api.ipify.org`, `4.ipw.cn`, `ipv4.icanhazip.com`) | No secrets or article content sent to IP providers |
| Save draft | Confirmed HTTPS external image hosts → `https://api.weixin.qq.com` | Downloads external images directly, then uploads body HTML, images, and cover directly to your Official Account |
| Preview external images | Original image hosts | Loaded directly by Chromium inside the preview iframe |

- **Secret storage**: AppSecret is stored exclusively in Obsidian `SecretStorage` (never written to `data.json`). `access_token` lives strictly in memory and is redacted from error messages.
- **Known boundary (external image transfer)**: The plugin validates the initial URL (HTTPS, standard port 443, no embedded credentials, non-private/reserved IPv4/IPv6 literal, including RFC 5737/6890 and NAT64 `64:ff9b::/96`). Because Obsidian's `requestUrl` follows redirects and resolves DNS internally, the plugin cannot inspect redirect targets or DNS-resolved private IPs. Only image MIME responses are uploaded to your account, and the confirmation modal lists all sites to be contacted.

---

## Development

Requires **Node.js 22.12.0+** (required by Mermaid 12.4.1).

```bash
npm install        # Install dependencies
npm run dev        # Development build with inline sourcemap
npm run build      # Production build (main.js, ~6.1 MB)
npm test           # Run unit & host-adapter tests (Node built-in test runner)
npm run check      # typecheck + lint + test + version:check + licenses + build + node --check
npm run licenses   # Verify all bundled packages against THIRD_PARTY_NOTICES.md
```

- `npm run check` runs TypeScript strict checking (`tsc --noEmit`), ESLint (`eslint-plugin-obsidianmd`, 0 warnings), **257 tests**, version consistency, the **71-package** bundled license gate against [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), production bundling, and syntax verification.
- Compatibility notes and verification boundaries: [docs/plugin-verification.md](docs/plugin-verification.md) and [docs/mermaid-compatibility.md](docs/mermaid-compatibility.md).

---

## Versioning & Releases

Version numbers restart from `0.0.0` (earlier `0.5.0`–`0.9.0` builds were unpublished internal numbers). Versions strictly move forward following SemVer:

| Stage | Version | Rule |
| --- | --- | --- |
| Internal dev | `0.0.x` | Local vault testing only; no tag, excluded from `versions.json` |
| Prerelease | `0.x.0-beta.N` / `1.0.0-rc.N` | Limited device/WeChat testing; GitHub Pre-release, excluded from `versions.json` |
| Public beta | `0.x.0` / `0.x.y` | Feature milestone `+0.1.0`, fix `+0.0.1`; recorded in `versions.json` |
| Stable release | `1.0.0` | Core workflow verified on Obsidian desktop and WeChat MP backend |
| Post-1.0 | Strict SemVer | Breaking `+1.0.0`, feature `+0.1.0`, fix `+0.0.1` |

For plugins, a breaking change means saved drafts/settings cannot upgrade in place, or command/view IDs change.

```bash
npm run set-version -- <version>
npm run check
git commit -am "chore(release): <version>"
git tag -a <version> -m "Release <version>"
git push origin main --follow-tags
```

- Tags must **exactly match** `manifest.json`'s `version` with **no `v` prefix** (e.g., `0.1.0-beta.2`, `0.1.0`).
- Use annotated tags and never delete or re-tag after pushing.
- `npm run set-version` syncs `manifest.json`, `package.json`, and `package-lock.json`, and updates `versions.json` **only for non-prerelease versions**.
- Pushing a SemVer tag triggers [.github/workflows/release.yml](.github/workflows/release.yml), which verifies the tag, runs `npm run check`, generates SLSA artifact attestations for `main.js`, `manifest.json`, `styles.css`, `LICENSE`, and `THIRD_PARTY_NOTICES.md`, and creates a **Draft Release** (automatically marked `--prerelease` when the tag contains `-`).
- [.github/workflows/ci.yml](.github/workflows/ci.yml) runs `npm run check` on pushes to `main` and pull requests.
- After listing in the Obsidian Community Plugins directory, beta releases will use a root `manifest-beta.json` with GitHub Pre-releases so stable `manifest.json` stays untouched.

---

## License

Licensed under the [MIT License](LICENSE) © 老卫工坊. Third-party attributions (`markdown-it`, `highlight.js`, `mermaid`, `mp-darkmode`, `fflate`, Roboto font, and transitive bundled packages) are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
