# 导出兼容性回归

先运行 `npm run check`。其中包括真实导出 DOM、Markdown 边界、纯文本降级，以及官方 `mp-darkmode` 颜色模型下的全部代码高亮颜色。

浏览器回归使用真实 `renderDocument` 输出、真实 `prepareAssets` / Mermaid / SVG 栅格化代码。Obsidian 文件操作只在测试宿主中模拟；颜色、布局、图片解码、canvas 均在浏览器中实际执行。

```sh
git clone https://github.com/wechatjs/verify-article-structure-spec.git /tmp/moliu-wechat-spec
git -C /tmp/moliu-wechat-spec checkout --detach bd110f9070c61f0fdf83fbf8b516e24bf455dfda
npm run compat:serve -- --wechat-source /tmp/moliu-wechat-spec
```

打开输出的本地地址，依次运行矩阵、官方结构检查、Mermaid 与 SVG 栅格化检查。结果写入 `dist/compat/`。服务仅监听 127.0.0.1；报告接收只允许本页来源和固定文件名。未传 `--wechat-source` 时禁用官方检查，不能把其余结果称为官方检查通过。

可选 `--baseline-source /absolute/path/to/source-backup` 会用备份源码对同一份验收稿生成修复前的 HTML，不需要切换或重置当前工作区。官方校验源码必须匹配锁定的提交；算法版本为 `mp-darkmode@1.2.3-alpha.6`，同一版本也用于插件内的发布预检深色对比度检查。

矩阵：3 个主题 × 4 个宽度（320 / 393 / 427 / 677）× 3 个颜色场景 × 2 个字体环境 × 2 个字号（100% / 130%）= 144 项。字号调整模拟文本放大，不等同于手机系统的完整缩放行为。iOS / Android 是字体和屏宽环境模拟，两者均在同一桌面 Chromium 中测量，未运行手机 WebKit 或微信。

三种颜色场景：浅色；只有外层背景变暗；官方算法完整转换。检查实际 computed style 对比度、文本矩形是否越界、表格和代码是否溢出、代码字符是否改变、块级代码行是否按顺序上下排列、图片加载与宽度比例，以及透明图片底色与黑色图形的对比度。普通文字最低要求 4.5:1，大字最低 3:1；该阈值是项目自己的可读性标准，不能与微信校验器默认阈值混称。

验收稿覆盖中英混排、换行、四至六级标题、引用与嵌套列表、粗斜体、链接、长代码行、代码中的 Mermaid 示例、三列与六列表格、表格对齐、横图、竖向图表和透明 PNG。栅格化按钮另外运行实际 Mermaid 与透明 SVG 转 PNG，检查不透明像素和图形内容；还需目视确认中文标签没有丢失。

官方校验器没有实现所有规范（例如字体族、leaf 结构）；它通过并不代表手机显示合格，所以必须同时运行本项目 DOM 检查和浏览器矩阵。HTML 的重新解析也只是本地序列化回归，不是微信公众号后台保存重开。

发布前仍须使用已登录后台完成粘贴、保存重开，再由后台预览二维码进入 iPhone / 安卓微信。不能用本地浏览器模拟替代该步骤。
