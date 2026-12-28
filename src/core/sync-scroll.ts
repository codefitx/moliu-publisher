import MarkdownIt from "markdown-it";

const headingParser = new MarkdownIt({ html: true });

/**
 * Returns 1-based line numbers of top-level ATX/Setext headings in `markdown`
 * (ignoring headings inside fenced code blocks or nested containers), matching
 * the direct `h1..h6` children of `.wechat-content > section` 1-to-1.
 */
export function extractTopLevelHeadingLines(markdown: string): number[] {
  if (!markdown.trim()) return [];
  const lines: number[] = [];
  for (const token of headingParser.parse(markdown, {})) {
    if (token.type === "heading_open" && token.level === 0 && token.map) {
      lines.push(token.map[0] + 1);
    }
  }
  return lines;
}

/**
 * Maps a 1-based raw note line number to a 1-based line number inside
 * `sourceBody` using `lineMap` (or `fallbackOffset` when `lineMap` is empty).
 */
export function rawLineToBodyLine(rawLine: number, lineMap: number[], fallbackOffset: number): number {
  const safeRaw = Number.isFinite(rawLine) ? rawLine : 1;
  if (!lineMap.length) return Math.max(1, Math.round(safeRaw - fallbackOffset));
  if (safeRaw <= lineMap[0]) return 1;
  if (safeRaw >= lineMap[lineMap.length - 1]) return lineMap.length;
  let low = 0;
  let high = lineMap.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lineMap[mid] < safeRaw) low = mid + 1;
    else high = mid;
  }
  return low + 1;
}

export interface SyncScrollParams {
  bodyLine: number;
  totalBodyLines: number;
  headingBodyLines: number[];
  headingOffsets: number[];
  maxScrollTop: number;
}

/**
 * Computes preview `scrollTop` by piecewise-linearly interpolating between
 * matching top-level heading anchors, falling back to proportional scroll
 * when headings are absent or out of sync.
 */
export function computePreviewScrollTop(params: SyncScrollParams): number {
  const maxScrollTop = Math.max(0, Number.isFinite(params.maxScrollTop) ? params.maxScrollTop : 0);
  const totalBodyLines = Math.max(1, params.totalBodyLines);
  if (maxScrollTop === 0 || totalBodyLines <= 1 || params.bodyLine <= 1) return 0;
  if (params.bodyLine >= totalBodyLines) return Math.round(maxScrollTop);

  const { headingBodyLines, headingOffsets } = params;
  if (headingBodyLines.length > 0 && headingBodyLines.length === headingOffsets.length) {
    const anchors: [number, number][] = [[1, 0]];
    for (let i = 0; i < headingBodyLines.length; i += 1) {
      const line = Math.max(1, Math.min(totalBodyLines, headingBodyLines[i]));
      const offset = Math.max(0, Math.min(maxScrollTop, headingOffsets[i]));
      const prev = anchors[anchors.length - 1];
      if (line > prev[0] && offset >= prev[1]) {
        anchors.push([line, offset]);
      }
    }
    const last = anchors[anchors.length - 1];
    if (totalBodyLines > last[0]) anchors.push([totalBodyLines, maxScrollTop]);
    for (let i = 0; i < anchors.length - 1; i += 1) {
      const [startLine, startOffset] = anchors[i];
      const [endLine, endOffset] = anchors[i + 1];
      if (params.bodyLine <= endLine) {
        const span = Math.max(1, endLine - startLine);
        const ratio = Math.max(0, Math.min(1, (params.bodyLine - startLine) / span));
        return Math.max(0, Math.min(Math.round(maxScrollTop), Math.round(startOffset + ratio * (endOffset - startOffset))));
      }
    }
  }

  const ratio = Math.max(0, Math.min(1, (params.bodyLine - 1) / Math.max(1, totalBodyLines - 1)));
  return Math.max(0, Math.min(Math.round(maxScrollTop), Math.round(ratio * maxScrollTop)));
}
