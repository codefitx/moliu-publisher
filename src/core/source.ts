import MarkdownIt from "markdown-it";

export interface SourceRange {
  start: number;
  end: number;
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)??---[ \t]*(?:\r?\n|$)/;
const blockParser = new MarkdownIt({ html: true });

export function matchFrontmatter(content: string): RegExpExecArray | null {
  return FRONTMATTER.exec(content);
}

/**
 * Ranges that must never be touched by text substitution: frontmatter,
 * fenced/indented code blocks (including inside blockquotes and lists) and
 * inline code spans (including multi-line spans). Powered by markdown-it so
 * substitution boundaries agree with CommonMark rendering.
 */
export function findProtectedRanges(content: string): SourceRange[] {
  const ranges: SourceRange[] = [];
  const frontmatter = matchFrontmatter(content);
  const bodyStart = frontmatter ? frontmatter[0].length : 0;
  if (frontmatter) ranges.push({ start: 0, end: bodyStart });

  const body = content.slice(bodyStart);
  if (!body) return ranges;

  const lines = body.match(/[^\n]*\n|[^\n]+$/g) || [];
  const offsets: number[] = [bodyStart];
  for (const line of lines) {
    offsets.push(offsets[offsets.length - 1] + line.length);
  }
  const offsetAt = (lineIndex: number): number => {
    if (lineIndex <= 0) return bodyStart;
    if (lineIndex >= offsets.length) return content.length;
    return Math.min(offsets[lineIndex], content.length);
  };

  const tokens = blockParser.parse(body, {});
  let activeRowMap: [number, number] | null = null;
  let scannedRowStart = -1;
  for (const token of tokens) {
    if (token.type === "tr_open") {
      activeRowMap = token.map ?? null;
      continue;
    }
    if (token.type === "tr_close") {
      activeRowMap = null;
      continue;
    }
    if ((token.type === "fence" || token.type === "code_block") && token.map) {
      const start = offsetAt(token.map[0]);
      const end = offsetAt(token.map[1]);
      if (end > start) ranges.push({ start, end });
      continue;
    }
    if (token.type === "inline" && token.children?.some((child) => child.type === "code_inline")) {
      if (token.map) {
        const blockStart = offsetAt(token.map[0]);
        const blockEnd = offsetAt(token.map[1]);
        if (blockEnd > blockStart) {
          const slice = content.slice(blockStart, blockEnd);
          for (const range of findInlineCodeRanges(slice, blockStart)) {
            ranges.push(range);
          }
        }
      } else if (activeRowMap && activeRowMap[0] !== scannedRowStart) {
        scannedRowStart = activeRowMap[0];
        const rowStart = offsetAt(activeRowMap[0]);
        const rowEnd = offsetAt(activeRowMap[1]);
        if (rowEnd > rowStart) {
          const slice = content.slice(rowStart, rowEnd);
          for (const range of findTableRowInlineCodeRanges(slice, rowStart)) {
            ranges.push(range);
          }
        }
      }
    }
  }

  return mergeRanges(ranges);
}

export function isWithinRanges(index: number, ranges: SourceRange[]): boolean {
  for (const range of ranges) {
    if (index < range.start) return false;
    if (index < range.end) return true;
  }
  return false;
}

function mergeRanges(ranges: SourceRange[]): SourceRange[] {
  if (ranges.length <= 1) return ranges;
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: SourceRange[] = [{ ...ranges[0] }];
  for (let i = 1; i < ranges.length; i += 1) {
    const next = ranges[i];
    const current = merged[merged.length - 1];
    if (next.start <= current.end) {
      if (next.end > current.end) current.end = next.end;
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

/**
 * Finds CommonMark inline code spans across an entire inline token slice
 * (including spans that wrap across lines). Per CommonMark §6.1, backslashes
 * do not escape backticks inside an already-open code span.
 */
function findInlineCodeRanges(slice: string, sliceStart: number): SourceRange[] {
  const ranges: SourceRange[] = [];
  let index = 0;

  while (index < slice.length) {
    if (slice[index] !== "`" || isEscaped(slice, index)) {
      index += 1;
      continue;
    }

    let openingLength = 1;
    while (slice[index + openingLength] === "`") openingLength += 1;

    let cursor = index + openingLength;
    let closingEnd = -1;
    while (cursor < slice.length) {
      if (slice[cursor] !== "`") {
        cursor += 1;
        continue;
      }
      let closingLength = 1;
      while (slice[cursor + closingLength] === "`") closingLength += 1;
      if (closingLength === openingLength) {
        closingEnd = cursor + closingLength;
        break;
      }
      cursor += closingLength;
    }

    if (closingEnd === -1) {
      index += openingLength;
      continue;
    }
    ranges.push({ start: sliceStart + index, end: sliceStart + closingEnd });
    index = closingEnd;
  }

  return ranges;
}

/**
 * Splits a Markdown table row on unescaped `|` cell delimiters so unmatched
 * backticks in adjacent cells never pair across a column boundary, while
 * escaped `\|` stays inside its cell.
 */
function findTableRowInlineCodeRanges(row: string, rowStart: number): SourceRange[] {
  const ranges: SourceRange[] = [];
  let cellStart = 0;
  for (let i = 0; i <= row.length; i += 1) {
    if (i < row.length && (row[i] !== "|" || isEscaped(row, i))) continue;
    if (i > cellStart) {
      for (const range of findInlineCodeRanges(row.slice(cellStart, i), rowStart + cellStart)) {
        ranges.push(range);
      }
    }
    cellStart = i + 1;
  }
  return ranges;
}
