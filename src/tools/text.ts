// Arguments that hold Markdown. baseDescription is left alone: it must match the stored text exactly.
const TEXT_KEYS = new Set(['description', 'comment', 'body', 'content'])

/**
 * An agent that JSON-escapes its text twice sends one line with literal "\n" in it, and Markdown shows that as
 * text. Restore the line breaks when the text has none and an escaped one starts a paragraph, heading or list
 * item. Inline code (between backticks) keeps its "\n".
 */
export function fixEscapedNewlines(s: string): string {
  if (s.includes('\n') || !/\\n(\\n|#|-|\*|\d+\.)/.test(s)) return s
  return s.split('`').map((part, i) => (i % 2 ? part : part.replace(/\\r\\n|\\n/g, '\n'))).join('`')
}

/** Apply fixEscapedNewlines to every Markdown argument, including those of each item in save_issues. */
export function fixArgText<T>(v: T): T {
  if (Array.isArray(v)) return v.map(fixArgText) as T
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) =>
    [k, typeof x === 'string' && TEXT_KEYS.has(k) ? fixEscapedNewlines(x) : fixArgText(x)])) as T
}
