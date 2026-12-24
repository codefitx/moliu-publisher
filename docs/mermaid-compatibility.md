# Mermaid compatibility

验证日期：2026-12-11。本轮使用本机 Google Chrome 的真实 DOM、Canvas 和 PNG 编码；不把该结果等同于 Obsidian 1.15 或微信后台验收。

## 当前结论

墨流已升级为**插件自带的 Mermaid 12.4.1**，继续使用独立实例，不切换到 Obsidian 的 Pele 或全局 `loadMermaid()`。

当前实践：

- 使用完整 `mermaid` 包并精确固定为 `12.4.1`，不使用缺少部分图型和 ELK 的 tiny 包。
- 显式使用 `layout: "elk"`，跟随 Mermaid 12 的默认布局方向；旧图的节点位置、尺寸和整体视觉可能改变，这是本次迁移接受的视觉更新。
- 保留 `theme: "neutral"`、`securityLevel: "strict"` 和 `startOnLoad: false`，不把用户笔记中的点击行为或脚本带入导出。
- 使用 `deterministicIds` 和固定 `deterministicIDSeed`，减少 SVG 内部 ID 的非确定性；不同机器的系统字体仍可能造成像素差异。
- 初始化失败会清除缓存 Promise，允许后续刷新真正重试；初始化与单图渲染错误分别提示，避免一次临时失败永久卡住工作台。
- 继续通过 `mermaid.render()` 生成 SVG，再以白底、最高 2 倍比例栅格化为 PNG。动画和交互最终是静态图。
- 缓存键包含 `mermaid-12.4.1-elk-neutral-strict-white-v1`；旧版 PNG 不会复用，同一版本、同一内容仍会复用。
- TypeScript 与 esbuild 目标已提升为 ES2024，与 Mermaid 12 的发布目标一致；开发构建明确要求 Node.js 22.12.0 及以上。
- DOMPurify 使用 3.5.1；`npm audit --omit=dev` 为 0 漏洞。自动测试先建立 JSDOM，再动态加载 Mermaid，避免 Node 中无 `window` 时的 DOMPurify 初始化差异。

实现位于 `src/core/assets.ts`，依赖声明位于 `package.json`。生产单文件 `main.js` 约 **6.7 MB**；动态导入仍推迟 Mermaid 初始化，但不能消除单文件读取和解析成本。

## 真实浏览器验收

临时宿主调用的是真实 `prepareAssets()`、Mermaid 12.4.1 和 `svgToPng()`；只模拟 Obsidian 的 Vault / FileManager。通过 Chrome DevTools Protocol 等待异步渲染完成，再读取 PNG 尺寸、非白像素并检查截图。

| 图型 | 覆盖内容 | PNG 尺寸 | 旧缓存已绕过 | 同版缓存复用 |
|---|---|---:|---|---|
| flowchart | 中文节点、判断与分支、ELK | 1292×380 | 是 | 是 |
| sequence | 中文参与者与双向消息 | 900×670 | 是 | 是 |
| class | 类、方法与关系 | 302×652 | 是 | 是 |
| state | 状态、迁移和中文标签 | 304×904 | 是 | 是 |
| `usecase-beta` | Mermaid 12 新图型、actor、systemBoundary | 748×362 | 是 | 是 |

五张图均成功加载为 PNG，非白像素检查通过，截图中文字和结构可见：

![Mermaid 12.4.1 五类图表 Chrome 验收](images/mermaid-12.4.1-check.png)

自动测试另用 `mermaid.parse()` 覆盖上述五类语法，并以宿主适配测试验证“首次初始化失败、第二次重试成功”和渲染错误阶段提示。2026-12-11 的 `npm run check` 全部通过：类型检查、lint、**176 项测试**、生产构建和 `node --check main.js`。

## 迁移依据

- Mermaid 12 的完整包已经内置 ELK，并将 flowchart、state、class 等图型的默认布局从 Dagre 改为 ELK；需要旧布局时才使用 `layout: "dagre"`，不是升级后的默认回退。
- 官方继续支持 `initialize()` 后调用 `render()` 的 API 集成方式；`strict` 是默认安全级别，墨流继续显式固定它。
- Mermaid 12 发布包以 ES2024 为目标。Obsidian 1.15 实机验证仍是确认宿主能力的必要步骤。
- 完整包保留 tiny 构建省略的图型、KaTeX 和 ELK，符合墨流“笔记中的 Mermaid 图都应尽量可导出”的目标，代价是包体增大。

参考：[Usage / API and securityLevel](https://mermaid.js.org/config/usage.html)、[Layouts](https://mermaid.js.org/config/layouts.html)、[Flowchart defaults](https://mermaid.js.org/syntax/flowchart.html)、[Use case diagrams](https://mermaid.js.org/syntax/usecase.html)、[Mermaid 12.4.1 release](https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4012.4.1)。

## 历史对比

2026-10-28 的旧记录曾比较 Mermaid 11.17.2 和 12.2.0，确认 12.x 的 ELK 与默认外观会改变旧图视觉；当时选择保留 11。用户现已明确要求升级，本次以 12.4.1 完成迁移，不再把“保持 11”作为建议。旧对比图保留为历史资料：

- [Mermaid 11 flowchart](images/mermaid-11-flowchart.png)
- [Mermaid 12 flowchart](images/mermaid-12-flowchart.png)

## 仍需验收

- 本机已确认安装 Obsidian 1.15.1，但隔离验收库的自动化打开未完成；仍需在真实 Obsidian 中验证插件加载、Pele 编辑器预览与独立 Mermaid 12.4.1 导出共存、旧缓存重绘和视图恢复。
- 在公众号后台保存重开并扫码检查 PNG；Chrome 成功不代表微信端验收完成。
- 本轮只实测五类图，没有宣称所有 Mermaid 12 图型、图标包、外部图片和复杂字体都已覆盖。
- 没有新增运行时字体下载；跨机器字体一致性和极端尺寸图仍需单独验证。
