# 墨流排版验收（请勿发布）

这是一篇用于检查公众号编辑器与手机微信的测试稿。验收编号：ML-20261029。请检查图片、代码块、表格和文字换行。

## 01 图片：横图与流程图

下面的横图应完整显示，不拉伸，也不裁掉边缘；点开后文字应清楚。

![横图验收：1800×766](mp-qa-wide-20261029.png)

下面的流程图应从“接收用户任务”完整显示到“整理并返回结果”，连线和中文不能缺失。

![流程图验收](mp-qa-diagram-20261029.png)

## 02 代码：颜色、缩进和长行

下面的 Python 代码有注释、字符串、数字、两层缩进和空行。长行应能完整查看，不能让整篇文章被横向撑开。

```python
# 中文注释：检查缩进与高亮
MESSAGE = "接收任务 → 选择工具 → 返回结果"


def run_agent(message: str) -> str:
    if message.startswith("计算："):
        numbers = message.removeprefix("计算：").split("+")
        result = sum(int(value.strip()) for value in numbers)
        return f"计算结果：{result}"
    return "请提供一个可以处理的任务。"


# 故意保留一条长行：右侧应能看到 END_LONG_LINE
long_line = "ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz_0123456789_END_LONG_LINE"
print(run_agent("计算：128 + 64"))
```

预期输出：

```text
计算结果：192
```

## 03 表格：三列与长单元格

表头应有清晰层级，边框不丢失。每一行的内容都应可读，不能被遮挡或挤出屏幕。

| 检查项 | 示例内容 | 预期表现 |
| --- | --- | --- |
| 中文 | 接收任务、理解问题并选择合适的工具 | 单元格内自然换行 |
| 中英混排 | Agent、Python 3.12、API 与 Markdown | 字符完整，行高一致 |
| 长英文 | tool_calling_verification_20261029 | 长内容可读，不撑开整篇文章 |
| 数字 | 1,234.56 / 128 + 64 = 192 | 数字与标点完整 |

## 04 文字：换行与强调

同一段文字在 iPhone 与安卓上可以换行不同，但不应丢字、重叠或出现异常大的空隙。这里混合中文、English words、Python 3.12、数字 1234567890，以及中文标点：“引号”、（括号）、顿号和句号。

这里有 **加粗文字**、*强调文字*、行内代码 `run_agent(message)` 和图标 ✅。请检查它们没有把所在行撑高到影响阅读。

这一行以 Markdown 的两个空格结束，应在下一行继续。  
这句话应从新的一行开始，但仍属于同一段。

这是单独的新段落，应与上一段保持正常间距。

> 引用段落：检查左侧标记、内边距和中文换行。放大微信字体后，内容仍应完整可读。

1. 第一项：图片完整。
2. 第二项：代码可读。
3. 第三项：表格与正文没有横向溢出。

验收结束：END-20261029。

## 05 导出兼容性补充

正文 **强调与标点**，*斜体*，~~删除线~~，`inline_code_with_a_very_long_identifier_20261029`。

[很长的链接](https://example.com/long-path/verification_20261029_without_any_spaces_at_all?q=1&b=2)

> 引用中包含两段。
>
> 第二段有 **强调** 和子列表：
> - 一级
>   - 二级
>     - 三级

##### 五级标题不应过小

###### 六级标题仍然可读

| 左对齐 | 居中 | 右对齐 |
| :--- | :---: | ---: |
| 中文 | 居中内容 | 123,456.78 |

| 一 | 二 | 三 | 四 | 五 | 六 |
| --- | --- | --- | --- | --- | --- |
| 内容 | EnglishIdentifierWithoutSpaces | 混排 Python3.12 | 内容 | 内容 | 内容 |

````markdown
```mermaid
flowchart TD
  A[这是代码示例，不应生成图片] --> B[原样保留]
```
````

![透明图形应有稳定底色](transparent-diagram.png)

最后一行：END-COMPAT-AUDIT。
