import { expect, test } from 'bun:test'
import { fixArgText, fixEscapedNewlines } from '../../src/tools/text'
import { callTool } from '../../src/tools/handlers'
import { Store } from '../../src/engine/store'
import { miniCopy } from '../engine/helpers'

test('double-escaped Markdown gets its line breaks back', () => {
  expect(fixEscapedNewlines('Intro.\\n\\n## Acceptance\\n- one\\n- two')).toBe('Intro.\n\n## Acceptance\n- one\n- two')
  expect(fixEscapedNewlines('Fix:\\n1. a\\r\\n2. b')).toBe('Fix:\n1. a\n2. b')
  // inline code keeps its \n
  expect(fixEscapedNewlines('Split on `a\\nb`.\\n\\nDone\\n- x')).toBe('Split on `a\\nb`.\n\nDone\n- x')
})

test('text that is not double-escaped is left alone', () => {
  for (const s of ['Has a real\nline and a \\n\\n', 'split lines on \\n', 'plain text', 'Lines end with \\n\\n here', 'Split on \\n in `a\\n\\nb\\n- c`']) expect(fixEscapedNewlines(s)).toBe(s)
})

test('only Markdown arguments are fixed, baseDescription is not', () => {
  const esc = 'a\\n\\nb\\n- c'
  expect(fixArgText({ title: esc, description: esc, baseDescription: esc, issues: [{ comment: esc }] }))
    .toEqual({ title: esc, description: 'a\n\nb\n- c', baseDescription: esc, issues: [{ comment: 'a\n\nb\n- c' }] })
})

test('save_issue stores a double-escaped description with real line breaks', async () => {
  const s = await Store.open(await miniCopy())
  const out = await callTool(s, 'save_issue', { title: 'T', project: 'Acme App', labels: ['Bug'], description: 'Intro\\n\\n## AC\\n- x' }, { actor: { actor: 'you' } }) as { id: string }
  expect(s.get(out.id)!.description).toBe('Intro\n\n## AC\n- x')
})
