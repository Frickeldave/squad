/**
 * Fence-aware markdown line scanning, shared by the decisions parser and archival.
 *
 * Both must agree on what an entry is: archival proves its moves by counting
 * entries. `decisions.md` contains fenced samples with lines like `### Contract`
 * or `# In workflows/squad.md:`, and those are not headings.
 *
 * This is the CommonMark subset those files need, not a markdown parser.
 */

/*
 * At most 3 spaces of indentation: from 4 on, the line is indented code. A BOM may
 * precede the first line. Adjacent groups never match the same characters, so that
 * no line, however long, makes these patterns backtrack.
 */
const FENCE_OPEN_RE = /^\uFEFF? {0,3}(?:(`{3,})[^`]*$|(~{3,}))/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * Groups: indentation (with any BOM), hashes, spacing, text, line ending.
 *
 * The trailing `\r` is captured on its own. JS's `.` excludes `\r`, so a naive
 * `(.*)$` matches ZERO headings in a CRLF file. `.squad/decisions.md` is CRLF on
 * Windows, where this repo is developed, so getting this wrong makes demotion a
 * silent no-op and makes append-verification pass vacuously.
 * Capturing the line ending also lets demotion rebuild a line byte-for-byte.
 */
export const HEADING_RE = /^(\uFEFF? {0,3})(#{1,6})([ \t]+)(?![ \t])([^\r]*)(\r?)$/;

export interface ScannedLine {
  readonly text: string;
  /** Inside a fenced block, its opening and closing lines included. */
  readonly inFence: boolean;
  /** 1-6 for a heading outside any fence, otherwise `null`. */
  readonly headingLevel: number | null;
}

export interface MarkdownScan {
  readonly lines: ScannedLine[];
  /** Index of the line opening a fence that is never closed, or `null`. */
  readonly unclosedFenceIndex: number | null;
}

/**
 * Scan a document line by line, tracking fenced code blocks.
 *
 * A fence closes only on the same character, in a run at least as long as the
 * opening one, with nothing after it. That is what lets a ```` block contain a
 * ``` block. An unclosed fence runs to the end of the document.
 */
export function scanMarkdownLines(markdown: string): MarkdownScan {
  const lines: ScannedLine[] = [];
  let fence: { marker: string; index: number } | null = null;

  markdown.split('\n').forEach((text, index) => {
    const bare = text.endsWith('\r') ? text.slice(0, -1) : text;

    if (fence) {
      lines.push({ text, inFence: true, headingLevel: null });
      // Same character and at least as long: the closer starts with the opener.
      if (FENCE_CLOSE_RE.exec(bare)?.[1]?.startsWith(fence.marker)) fence = null;
      return;
    }

    const open = FENCE_OPEN_RE.exec(bare);
    if (open) {
      fence = { marker: (open[1] ?? open[2])!, index };
      lines.push({ text, inFence: true, headingLevel: null });
      return;
    }

    lines.push({ text, inFence: false, headingLevel: HEADING_RE.exec(text)?.[2]?.length ?? null });
  });

  // Read through a cast: TypeScript doesn't see the assignments in the callback.
  const unclosed = fence as { index: number } | null;
  return { lines, unclosedFenceIndex: unclosed?.index ?? null };
}
