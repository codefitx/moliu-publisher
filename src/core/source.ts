export interface SourceRange {
  start: number;
  end: number;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)??---[ \t]*(?:\r?\n|$)/;

export function matchFrontmatter(content: string): RegExpExecArray | null {
  return FRONTMATTER.exec(content);
}

/**
 * Ranges that must never be touched by text substitution: frontmatter,
 * fenced code blocks and inline code spans. Kept independent of the renderer
 * so the image pipeline can skip examples inside documentation.
 */
export function findProtectedRanges(content: string): SourceRange[] {
  const ranges: SourceRange[] = [];
  const frontmatter = matchFrontmatter(content);
  const bodyStart = frontmatter ? frontmatter[0].length : 0;
  if (frontmatter) ranges.push({ start: 0, end: bodyStart });

  const lines = content.slice(bodyStart).split("\n");
  let offset = bodyStart;
  let fence: { char: string; length: number; start: number } | null = null;
  let indentedCode = false;
  let previousBlank = true;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineStart = offset;
    const lineEnd = lineStart + line.length;
    offset = lineEnd + 1;

    if (fence) {
      if (isClosingFence(line, fence)) {
        ranges.push({ start: fence.start, end: Math.min(offset, content.length) });
        fence = null;
      }
      previousBlank = false;
      continue;
    }

    const opening = FENCE_OPEN.exec(line);
    if (opening && (opening[1][0] !== "`" || !opening[2].includes("`"))) {
      fence = { char: opening[1][0], length: opening[1].length, start: lineStart };
      indentedCode = false;
      previousBlank = false;
      continue;
    }

    // CommonMark indented code cannot interrupt a paragraph, so only enter
    // after a blank line (or document start) and keep blank lines inside it.
    if (/^(?: {4}|\t)/.test(line) && (indentedCode || previousBlank)) {
      indentedCode = true;
      ranges.push({ start: lineStart, end: lineEnd });
      continue;
    }
    if (!line.trim()) {
      previousBlank = true;
      continue;
    }
    indentedCode = false;
    previousBlank = false;

    for (const range of findInlineCodeRanges(line, lineStart)) ranges.push(range);
  }

  if (fence) ranges.push({ start: fence.start, end: content.length });
  return ranges;
}

export function isWithinRanges(index: number, ranges: SourceRange[]): boolean {
  for (const range of ranges) {
    if (index < range.start) return false;
    if (index < range.end) return true;
  }
  return false;
}

function isClosingFence(line: string, fence: { char: string; length: number }): boolean {
  const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return !!closing && closing[1][0] === fence.char && closing[1].length >= fence.length;
}

function findInlineCodeRanges(line: string, lineStart: number): SourceRange[] {
  const ranges: SourceRange[] = [];
  let index = 0;

  while (index < line.length) {
    if (line[index] !== "`") {
      index += 1;
      continue;
    }

    let openingLength = 1;
    while (line[index + openingLength] === "`") openingLength += 1;

    let cursor = index + openingLength;
    let closingEnd = -1;
    while (cursor < line.length) {
      if (line[cursor] !== "`") {
        cursor += 1;
        continue;
      }
      let closingLength = 1;
      while (line[cursor + closingLength] === "`") closingLength += 1;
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
    ranges.push({ start: lineStart + index, end: lineStart + closingEnd });
    index = closingEnd;
  }

  return ranges;
}
