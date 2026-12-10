import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { IssueSummary, ViewDisplay } from '../../src/model'
import type { ViewGroup } from '../../ui/viewModel'
import { BoardView } from '../../ui/views/BoardView'
import type { CellCtx } from '../../ui/views/IssueCells'

const display = (over: Partial<ViewDisplay> = {}): ViewDisplay => ({ layout: 'board', groupBy: 'status', orderBy: 'priority', showSubIssues: false, properties: [], ...over })
const groups: ViewGroup[] = [
  { key: 'Todo', label: 'Todo', issues: [] },
  { key: 'In Progress', label: 'In Progress', issues: [] },
]
const cells: CellCtx = { labels: new Map(), projects: new Map(), since: new Map(), now: 0 } as unknown as CellCtx
const html = (d: ViewDisplay, project?: string, gs = groups, hidden: { key: string; label: string }[] = []) => renderToStaticMarkup(createElement(BoardView, {
  groups: gs, hidden, display: d, config: null, cells, onDrop: () => {},
  ctx: { statuses: [], labels: [], projects: [], byId: new Map<string, IssueSummary>() },
  ...(project ? { project } : {}),
}))
const adds = (h: string) => [...h.matchAll(/<a class="ghost-btn group-add" href="([^"]+)" aria-label="([^"]+)">/g)].map((m) => [m[1]!.replaceAll('&amp;', '&'), m[2]])

describe('Board column "New issue"', () => {
  test('grouped by status: each column header has one, starting in its status and the board\'s project', () => {
    const h = html(display(), 'web')
    expect(adds(h)).toEqual([
      ['#/new?project=web&status=Todo', 'New issue in Todo'],
      ['#/new?project=web&status=In+Progress', 'New issue in In Progress'],
    ])
    expect(h).toContain('<span class="plus">+</span> New issue')
    // In the header, not in the cells.
    const head = h.slice(h.indexOf('board-head'), h.indexOf('class="lanes"'))
    expect(adds(head)).toHaveLength(2)
  })

  test('a board of several projects: the status only', () => {
    expect(adds(html(display()))).toEqual([['#/new?status=Todo', 'New issue in Todo'], ['#/new?status=In+Progress', 'New issue in In Progress']])
  })

  test('an empty status in "Hidden columns" has one too (creating there brings the column back)', () => {
    const h = html(display(), 'web', groups, [{ key: 'Done', label: 'Done' }])
    const aside = h.slice(h.indexOf('hidden-cols'))
    expect(adds(aside)).toEqual([['#/new?project=web&status=Done', 'New issue in Done']])
    expect(html(display({ groupBy: 'priority' }), 'web', groups, [{ key: '4', label: 'Low' }])).not.toContain('New issue')
  })

  test('grouped by anything else: none', () => {
    const byPriority: ViewGroup[] = [{ key: '1', label: 'Urgent', issues: [] }, { key: '2', label: 'High', issues: [] }]
    expect(adds(html(display({ groupBy: 'priority' }), 'web', byPriority))).toEqual([])
    expect(adds(html(display({ groupBy: 'project' }), 'web', [{ key: 'web', label: 'Web', issues: [] }]))).toEqual([])
    expect(html(display({ groupBy: 'priority' }), 'web', byPriority)).not.toContain('New issue')
  })
})
