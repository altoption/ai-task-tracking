import type { IssueSummary, ViewDisplay } from '../src/model'
import type { ViewGroup } from './viewModel'

export type Layout = ViewDisplay['layout']
export const layouts = ['list', 'board', 'sankey', 'radial', 'circles'] as const
export const isChart = (layout: Layout) => layout !== 'list' && layout !== 'board'

// A label grouping may show an issue in multiple columns. Count it just once.
export function visibleIssues(groups: ViewGroup[]) {
  const unique = new Map<string, IssueSummary>()
  for (const group of groups) for (const issue of group.issues) unique.set(issue.id, issue)
  return [...unique.values()]
}

export function availableLayouts(issues: IssueSummary[], root?: IssueSummary): Layout[] {
  const choices: Layout[] = ['list', 'board']
  if (issues.some(i => i.parent) && workTree(issues, root).leaves.length) choices.push('sankey')
  if (issues.length > 1) choices.push('radial', 'circles')
  return choices
}

// Only follow parents in the filtered set. Each leaf contributes one unit of flow.
// Breadth-first traversal leaves malformed cycles out of the graph.
export function workTree(issues: IssueSummary[], root?: IssueSummary) {
  const all = root ? [root, ...issues] : issues
  const byId = new Map(all.map(i => [i.id, i]))
  const kids = new Map<string, IssueSummary[]>()
  const queue: IssueSummary[] = []
  for (const i of all) {
    if (i === root || !i.parent || !byId.has(i.parent) || i.parent === i.id) queue.push(i)
    else {
      const group = kids.get(i.parent) ?? []
      group.push(i)
      kids.set(i.parent, group)
    }
  }
  const leaves: IssueSummary[] = []
  for (const i of queue) {
    const children = kids.get(i.id)
    if (children) for (const child of children) queue.push(child)
    else if (i !== root && i.parent && i.parent !== i.id && byId.has(i.parent)) leaves.push(i)
  }
  return { leaves, byId, root, excluded: all.length - queue.length }
}

export function workPaths(tree: ReturnType<typeof workTree>, leaves: IssueSummary[]) {
  const paths = new Map<string, { issue: IssueSummary; weight: number; parent: string | null }>()
  for (const leaf of leaves) {
    let current: IssueSummary | undefined = leaf
    const visited = new Set<string>()
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      const weight = paths.get(current.id)?.weight ?? 0
      const parent: string | null = current === tree.root || current.parent === current.id ? null : current.parent
      paths.set(current.id, { issue: current, weight: weight + 1, parent })
      current = parent ? tree.byId.get(parent) : undefined
    }
  }
  return [...paths.values()]
}

export function statusGroups(issues: IssueSummary[]) {
  const groups = new Map<string, IssueSummary[]>()
  for (const issue of issues) {
    const items = groups.get(issue.status) ?? []
    items.push(issue)
    groups.set(issue.status, items)
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length)
}

// Fit a monospaced ID inside the circle. Reserve room for the text halo and
// prefer one line unless breaking at the dash makes small labels easier to read.
export function circleLabel(id: string, radius: number) {
  const size = (lines: string[]) => {
    const halfWidth = Math.max(...lines.map(line => line.length)) * 0.31
    const halfHeight = lines.length * 0.59
    return Math.min(13, radius * 0.93 / Math.hypot(halfWidth, halfHeight))
  }
  const single = size([id])
  const split = id.lastIndexOf('-') + 1
  if (single < 10 && split && split < id.length) {
    const lines = [id.slice(0, split), id.slice(split)]
    const fontSize = size(lines)
    if (fontSize > single) return { lines, fontSize }
  }
  return { lines: [id], fontSize: single }
}
