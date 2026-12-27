import { expect, test } from 'bun:test'
import type { IssueSummary } from '../../src/model'
import { DEFAULT_DISPLAY, viewFromQuery, viewToQuery } from '../../ui/viewModel'
import { availableLayouts, circleLabel, layouts, statusGroups, visibleIssues, workPaths, workTree } from '../../ui/workViews'

const issue = (id: string, parent: string | null = null, status = 'Todo') => ({id, parent, status} as IssueSummary)
const epic = issue('A')
const story = issue('B', 'A')
const tasks = [issue('C','B'), issue('D','B','Done')]

test('only offer applicable layouts, including a direct child on an issue page', () => {
  expect(availableLayouts([])).toEqual(['list','board'])
  expect(availableLayouts([story])).toEqual(['list','board'])
  expect(availableLayouts(tasks)).toEqual(['list','board','radial','circles'])
  expect(availableLayouts([story],epic)).toEqual(['list','board','sankey'])
  expect(availableLayouts([epic,story])).toEqual([...layouts])
})

test('only visible issues can contribute and multi-label groups count once', () => {
  const visible = visibleIssues(['one','two'].map(key => ({ key, label:key, issues:[story,...tasks] })))
  expect(visible).toHaveLength(3)
  expect(statusGroups(visible).map(([name,group])=>[name,group.length])).toEqual([['Todo',2],['Done',1]])
  const tree = workTree(visible)
  const paths = workPaths(tree,tree.leaves)
  expect(paths.find(p=>p.issue===story)?.weight).toBe(2)
  expect(paths.some(p=>p.issue===epic)).toBe(false)
  expect(workPaths(tree,tree.leaves.slice(0,1)).every(p=>p.weight===1)).toBe(true)
})

test('cycles cannot become flow links, even when opening an issue in that cycle', () => {
  const cyclic = issue('A','B')
  expect(availableLayouts([cyclic,story,...tasks])).not.toContain('sankey')
  const tree = workTree([story,...tasks],cyclic)
  expect(workPaths(tree,tree.leaves).find(n=>n.issue===cyclic)?.parent).toBeNull()
  expect(workTree([issue('S','S')]).leaves).toHaveLength(0)
})

test('layout links preserve filters and reject unknown layout values', () => {
  const base = { filter:{}, display:DEFAULT_DISPLAY }
  for (const layout of layouts) {
    const state = { filter:{ milestone:['Pilot'], project:['website'] }, display:{ ...DEFAULT_DISPLAY, layout } }
    expect(viewFromQuery(viewToQuery(state,base),base)).toEqual(state)
  }
  expect(viewFromQuery('v=1&layout=unknown',base).display.layout).toBe('list')
})

test('packed circles retain the full issue ID at dense and sparse sizes', () => {
  expect(circleLabel('Q-449', 40)).toEqual({ lines: ['Q-449'], fontSize: 13 })
  expect(circleLabel('Q-449', 16).lines).toEqual(['Q-', '449'])
  for (const id of ['Q-449', 'WEBTEAM-1234', '42']) {
    for (const radius of [10, 13, 16, 20, 35]) {
      const { lines, fontSize } = circleLabel(id, radius)
      expect(lines.join('')).toBe(id)
      expect(fontSize).toBeGreaterThan(0)
      expect(fontSize).toBeLessThanOrEqual(13)
    }
  }
})
