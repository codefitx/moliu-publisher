# 导出兼容性检查

先运行 `npm run check`，确认 DOM 结构、Markdown 边界和深色对比度测试都已通过。

如果要用浏览器跑完整矩阵（含微信官方结构校验器），先克隆校验源码到指定提交：

```sh
git clone https://github.com/wechatjs/verify-article-structure-spec.git /tmp/moliu-wechat-spec
git -C /tmp/moliu-wechat-spec checkout --detach bd110f9070c61f0fdf83fbf8b516e24bf455dfda
npm run compat:serve -- --wechat-source /tmp/moliu-wechat-spec
```

打开终端输出的地址，依次运行矩阵、官方结构检查和 Mermaid / SVG 转 PNG 检查。报告会写入 `dist/compat/`。如需对比修复前的输出，可以加 `--baseline-source <绝对路径>`。

服务只监听 `127.0.0.1`。不传 `--wechat-source` 时会跳过官方结构校验。

- 矩阵范围：3 套主题 × 4 个宽度（320 / 393 / 427 / 677）× 3 种配色（浅色 / 暗底 / 官方 `mp-darkmode` 转换）× 2 套字体模拟 × 2 个字号（100% / 130%），共 144 项。
- 对比度标准：正文 ≥ 4.5:1，大字 ≥ 3:1。
- 浏览器检查只在桌面 Chromium 里模拟手机宽度和字体。最终显示和图片转存仍需在公众号后台粘贴、保存重开，并用真机扫码预览确认。
