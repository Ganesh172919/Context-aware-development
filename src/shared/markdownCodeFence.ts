/**
 * Markdown code fence helpers (format-sensitive).
 *
 * Several stores in this repository are “YAML inside Markdown”:
 * - goals registry
 * - decision history
 * - invariants registry
 * - component registry
 *
 * This module provides:
 * - strict “find heading, then find first matching ```lang fence after it” extraction
 * - safe replacement/insertion helpers that preserve the file’s existing line endings
 *
 * Why strict?
 * - It avoids ambiguous parsing and encourages stable, predictable registry layouts.
 *
 * References:
 * - Edge cases and pitfalls: `docs/EDGE_CASES.md`
 */
export type CodeFence = {
  eol: '\n' | '\r\n';
  lines: string[];
  startLine: number; // line index containing opening fence
  endLine: number; // line index containing closing fence
  lang: string;
};

function detectEol(text: string): '\n' | '\r\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export function findCodeFenceByMarker(
  markdown: string,
  options: { marker: string; lang: string }
): CodeFence | undefined {
  const eol = detectEol(markdown);
  const lines = splitLines(markdown);
  const beginMarker = `<!-- CAD:BEGIN ${options.marker} -->`;
  const endMarker = `<!-- CAD:END ${options.marker} -->`;

  const beginIndex = lines.findIndex((line) => line.trim() === beginMarker);
  if (beginIndex === -1) return undefined;

  const endIndex = lines.findIndex(
    (line, index) => index > beginIndex && line.trim() === endMarker
  );
  if (endIndex === -1) {
    throw new Error(`Marker end not found: ${endMarker}`);
  }

  const openFence = `\`\`\`${options.lang}`.toLowerCase();
  let startLine = -1;
  for (let i = beginIndex + 1; i < endIndex; i += 1) {
    if (lines[i]?.trim().toLowerCase() === openFence) {
      startLine = i;
      break;
    }
  }
  if (startLine === -1) {
    throw new Error(`Code fence not found inside marker ${options.marker}: \`\`\`${options.lang}`);
  }

  let endLine = -1;
  for (let i = startLine + 1; i < endIndex; i += 1) {
    if (lines[i]?.trim() === '```') {
      endLine = i;
      break;
    }
  }
  if (endLine === -1) {
    throw new Error(`Unclosed code fence inside marker ${options.marker}`);
  }

  return { eol, lines, startLine, endLine, lang: options.lang };
}

export function findCodeFenceAfterHeading(
  markdown: string,
  options: { heading: string; lang: string }
): CodeFence {
  const eol = detectEol(markdown);
  const lines = splitLines(markdown);

  const headingIndex = lines.findIndex((line) => line.trim() === options.heading.trim());
  if (headingIndex === -1) {
    throw new Error(`Heading not found: ${options.heading}`);
  }

  const openFence = `\`\`\`${options.lang}`.toLowerCase();
  let startLine = -1;
  for (let i = headingIndex + 1; i < lines.length; i++) {
    if (lines[i]?.trim().toLowerCase() === openFence) {
      startLine = i;
      break;
    }
  }
  if (startLine === -1) {
    throw new Error(`Code fence not found after heading ${options.heading}: \`\`\`${options.lang}`);
  }

  let endLine = -1;
  for (let i = startLine + 1; i < lines.length; i++) {
    if (lines[i]?.trim() === '```') {
      endLine = i;
      break;
    }
  }
  if (endLine === -1) {
    throw new Error(`Unclosed code fence after heading ${options.heading}`);
  }

  return { eol, lines, startLine, endLine, lang: options.lang };
}

export function getFenceContent(fence: CodeFence): string {
  return fence.lines.slice(fence.startLine + 1, fence.endLine).join(fence.eol);
}

export function replaceFenceContent(
  markdown: string,
  fence: CodeFence,
  newContent: string
): string {
  const insertion = newContent.length === 0 ? [] : newContent.replace(/\r?\n$/, '').split(/\r?\n/);
  const updated = [
    ...fence.lines.slice(0, fence.startLine + 1),
    ...insertion,
    ...fence.lines.slice(fence.endLine)
  ];
  return `${updated.join(fence.eol)}${fence.eol}`;
}

export function insertBeforeFenceEnd(
  markdown: string,
  fence: CodeFence,
  insertion: string
): string {
  const insertLines = insertion.length === 0 ? [] : insertion.replace(/\r?\n$/, '').split(/\r?\n/);
  const updated = [
    ...fence.lines.slice(0, fence.endLine),
    ...insertLines,
    ...fence.lines.slice(fence.endLine)
  ];
  return `${updated.join(fence.eol)}${fence.eol}`;
}
