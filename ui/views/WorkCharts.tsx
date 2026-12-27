import { useMemo, useState } from 'react'
import { sankey, sankeyLeft, sankeyLinkHorizontal } from 'd3-sankey'
import { hierarchy, pack } from 'd3-hierarchy'
import { arc } from 'd3-shape'
import type { IssueSummary, StatusDef } from '../../src/model'
import { href } from '../router'
import { circleLabel, statusGroups, workPaths, workTree, type Layout } from '../workViews'
import { ConceptIcon } from '../components/icons'

const names = { list: 'List', board: 'Kanban', sankey: 'Sankey', radial: 'Radial', circles: 'Circles' }
const link = (i: IssueSummary) => href({ name: 'issue', id: i.id })
const title = (i: IssueSummary) => `${i.id} · ${i.title} · ${i.status}`
type Tone = (status: string) => string

export function LayoutButtons({ options, active, change }: {
  options: Layout[]; active?: Layout; change: (layout: Layout) => void
}) {
  return <div className="work-layouts" role="group" aria-label="Issue layout">
    {options.map(l => <button key={l} type="button" aria-pressed={active === l} onClick={() => change(l)}>
      {(l === 'list' || l === 'board') && <ConceptIcon concept={l} />}{names[l]}
    </button>)}
  </div>
}

type FlowNode = ReturnType<typeof workPaths>[number]
function Flow({ paths, tone }: { paths: FlowNode[]; tone: Tone }) {
  const graph = useMemo(() => {
    const ids = new Set(paths.map(p => p.issue.id))
    const links = paths.flatMap(({ issue, weight, parent }) => parent && ids.has(parent)
      ? [{ source: parent, target: issue.id, value: weight }] : [])
    if (!links.length) return null
    const layout = sankey<FlowNode, {}>().nodeId(n => n.issue.id).nodeAlign(sankeyLeft)
      .nodeWidth(8).nodePadding(34).nodeSort(null).iterations(0)
    const data = { nodes: paths.map(p => ({ ...p })), links }
    // Measure ranks before sizing: reserve enough room for the busiest column.
    const first = layout.size([640, paths.length * 60])(data)
    const counts: number[] = []
    for (const n of first.nodes) counts[n.depth!] = (counts[n.depth!] ?? 0) + 1
    const width = Math.max(640, counts.length * 270)
    const height = Math.max(245, Math.max(...counts) * 58)
    return { ...layout.extent([[8, 20], [width-207, height-20]])(data), width, height }
  }, [paths])
  if (!graph) return <p className="muted">No valid parent links in this selection.</p>
  const curve = sankeyLinkHorizontal<FlowNode, {}>()
  return <svg viewBox={`0 0 ${graph.width} ${graph.height}`} style={{minWidth:graph.width, maxWidth:graph.width*1.3, width:"100%"}} aria-label="Parent to sub-issue flow">
    {graph.links.map(l => <path key={l.index} d={curve(l) ?? ''} fill="none" stroke={tone((l.target as FlowNode).issue.status)} strokeOpacity=".32" strokeWidth={l.width} />)}
    {graph.nodes.map(n => <a key={n.issue.id} href={link(n.issue)} aria-label={title(n.issue)}>
      <title>{title(n.issue)}</title>
      <rect x={n.x0} y={n.y0} width={8} height={n.y1!-n.y0!} fill={tone(n.issue.status)} />
      <text x={n.x1!+7} y={(n.y0!+n.y1!)/2-3}>{n.issue.id} · {n.weight}</text>
      <text x={n.x1!+7} y={(n.y0!+n.y1!)/2+13}>{n.issue.title.length > 25 ? n.issue.title.slice(0,24)+'…' : n.issue.title}</text>
    </a>)}
  </svg>
}

type Bubble = { issue?: IssueSummary; children?: Bubble[] }
function Circles({ issues, tone }: { issues: IssueSummary[]; tone: Tone }) {
  const root = hierarchy<Bubble>({ children: statusGroups(issues).map(([, group]) => ({ children: group.map(issue => ({ issue })) })) }).count()
  const circles = pack<Bubble>().size([480,480]).padding(9)(root)
  return <svg viewBox="0 0 480 480" aria-label="Issues grouped by status">
    {circles.descendants().slice(1).map(n => {
      const i = n.data.issue
      if (!i) return <circle key={'group-'+n.children![0]!.data.issue!.id} cx={n.x} cy={n.y} r={n.r} stroke="var(--border-focus)" fill="var(--hover)" />
      const { lines, fontSize } = circleLabel(i.id, n.r)
      return <a key={i.id} href={link(i)} aria-label={title(i)}>
        <title>{title(i)}</title>
        <circle cx={n.x} cy={n.y} r={n.r} fill={tone(i.status)} fillOpacity=".32" stroke={tone(i.status)} />
        <text textAnchor="middle" style={{ fontFamily: 'var(--mono)', fontSize, strokeWidth: '0.14em' }}>
          {lines.map((line, index) => <tspan key={index} x={n.x}
            y={n.y + fontSize * (0.34 + index - (lines.length - 1) / 2)}>{line}</tspan>)}
        </text>
      </a>
    })}
  </svg>
}

export function WorkCharts({ layout, issues, statuses, root }: {
  layout: Layout; issues: IssueSummary[]; statuses: StatusDef[]; root?: IssueSummary
}) {
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState('')
  const tone: Tone = status => {
    const s = statuses.find(s => s.name === status)
    return s ? `var(--status-${s.type}, ${s.color})` : 'var(--muted)'
  }
  const flow = layout === 'sankey'
  const radial = layout === 'radial'
  const tree = useMemo(() => workTree(issues, root), [issues, root])
  const groups = useMemo(() => statusGroups(issues), [issues])
  const active = groups.find(([s]) => s === selected)?.[1]
  const items = flow ? tree.leaves : active ?? issues
  const size = flow ? 30 : 80
  const pages = Math.max(1, Math.ceil(items.length/size))
  const current = Math.min(page, pages-1)
  const slice = useMemo(() => items.slice(current*size, (current+1)*size), [items, current, size])
  const paths = useMemo(() => flow ? workPaths(tree, slice) : [], [tree, slice, flow])
  const select = (status: string) => { setSelected(selected === status ? '' : status); setPage(0) }
  const band = Math.min(45, 190/groups.length)
  const ring = arc().cornerRadius(3)
  return <div className="work-chart">
    <div className="work-caption">
      {flow ? `Parent → sub-issue · ${items.length} end tasks · width shows task count on this page`
        : radial ? 'Issues per status · largest first' : 'One circle per issue · grouped by status on this page'}
      {flow && tree.excluded > 0 && <span> · Cyclic paths excluded</span>}
    </div>
    {flow && <div className="work-key">{statusGroups(paths.map(n=>n.issue)).map(([status, group]) =>
      <span key={status}><i style={{background:tone(status)}}/> {status} · {group.length}</span>)}</div>}
    {!flow && <div className="work-key">{groups.map(([status, group]) =>
      <button key={status} type="button" aria-pressed={!!active && selected === status} onClick={() => select(status)}>
        <i style={{background:tone(status)}}/>{status} · {group.length}
      </button>)}</div>}
    {pages > 1 && <div className="work-pager">
      <button className="ghost-btn" disabled={!current} onClick={()=>setPage(current-1)}>Previous</button>
      {current+1} / {pages}
      <button className="ghost-btn" disabled={current===pages-1} onClick={()=>setPage(current+1)}>Next</button>
    </div>}
    {flow ? <div className="work-flow"><Flow paths={paths} tone={tone} /></div>
      : <div className="work-split">
        {radial ? <svg viewBox="0 0 480 480" aria-label="Issue counts by status">
          {groups.map(([status, group], index) => {
            const r = 224-index*band
            const angle = 5.5*group.length/groups[0]![1].length
            return <path key={status} transform="translate(240 240)" fill={tone(status)} opacity={!active || status === selected ? 1 : .25}
              onClick={() => select(status)} d={ring({ innerRadius:r-band*.8, outerRadius:r, startAngle:0, endAngle:angle }) ?? ''}>
              <title>{status} · {group.length}</title></path>
          })}
          <text x="240" y="244" textAnchor="middle">{items.length} issues</text>
        </svg> : <Circles issues={slice} tone={tone} />}
        <div className="work-index">{slice.map(i => <a key={i.id} href={link(i)}>
          <i style={{background:tone(i.status)}}/><span>{i.id}</span> {i.title}
        </a>)}</div>
      </div>}
  </div>
}
