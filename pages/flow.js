// Fictional quarterly plan. Each leaf represents one task.
const plan = [
  ['QBR-01', 'Halve release time', [
    ['AI-10', 'Agent-led delivery', '#9ee9c2', [
      ['ST-11', 'Triage new bugs', ['Group duplicate reports', 'Reproduce checkout crash', 'Write failing test']],
      ['ST-12', 'Draft fixes', ['Patch cart totals', 'Open pull request']]
    ]],
    ['AI-20', 'Automated QA', '#a2c2ff', [
      ['ST-21', 'Verify each patch', ['Run browser tests', 'Check keyboard access', 'Post test evidence']]
    ]]
  ]],
  ['QBR-02', 'AI resolves 80% of tickets', [
    ['AI-30', 'Support agents', '#ffbd86', [
      ['ST-31', 'Route requests', ['Classify refund cases', 'Flag disputed charges']],
      ['ST-32', 'Draft replies', ['Cite refund policy']]
    ]],
    ['AI-40', 'Knowledge upkeep', '#d6aeff', [
      ['ST-41', 'Close doc gaps', ['Update help article']]
    ]]
  ]]
]
const tasks = []
for (const goal of plan) for (const epic of goal[2]) for (const story of epic[3]) {
  for (const title of story[2]) {
    const id = 'RW-' + (401 + tasks.length)
    tasks.push([goal, epic, story, [id, title]])
  }
}
const shortTitles = ['Group reports','Repro crash','Write test','Fix totals','Open PR','Run tests','Check keys','Post evidence','Sort refunds','Flag disputes','Cite policy','Update docs']
const agents = ['Claude Code','Codex','Codex','Claude Code','Claude Code','Codex','Cursor','Codex','Gemini CLI','Claude Code','Gemini CLI','Cursor']
const columns = [0, 1, 2, 3].map(depth => [...new Set(tasks.map(t => t[depth]))])
const plot = document.querySelector('#plot')
const pick = document.querySelector('#pick')
const mobile = matchMedia('(max-width:1000px)')
const color = task => task[1][2]
const members = node => tasks.filter(t => t.includes(node))
const taskId = t => t[3][0]
const pathIds = node => members(node).map(taskId).join(' ')
const label = (x, y, title, type = '') => '<text x="'+x+'" y="'+y+'" class="'+type+'">'+title+'</text>'
let mode = 'flow'
pick.add(new Option('All 12 tasks', ''))
for (const t of tasks) pick.add(new Option(t[3].join(' · '), taskId(t)))

function sankey() {
  const small = mobile.matches
  const width = small ? 340 : 1160
  const height = small ? 410 : 510
  const xs = small ? [3, 73, 148, 232] : [4, 268, 536, 806]
  const unit = small ? 13 : 20
  const positions = new Map()
  let bars = '', links = ''
  columns.forEach((column, depth) => {
    const x = xs[depth]
    bars += label(x, 13, ['QBRs', 'AI EPICS', 'STORIES', 'TASKS'][depth], 'tag')
    const gap = (height - 32 - tasks.length * unit) / column.length
    let y = 32 + gap / 2
    for (const node of column) {
      const group = members(node)
      const h = group.length * unit
      const tone = depth ? color(group[0]) : '#edf3e7'
      positions.set(node, {x, y, group})
      bars += '<g data-path="'+pathIds(node)+'" style="--tone:'+tone+'">'
      bars += '<rect x="'+x+'" y="'+y+'" width="5" height="'+h+'" fill="'+tone+'"/>'
      bars += '<rect x="'+x+'" y="'+(y+h/2-14)+'" width="'+((xs[depth+1]||width)-x)+'" height="28" fill="transparent"/>'
      const mid = y + h/2
      if (small && depth === 3) {
        bars += label(x+10,mid-2,node[0],'tag') + label(x+10,mid+11,shortTitles[tasks.indexOf(group[0])])
      } else if (small) bars += label(x+9, mid+4, node[0], 'tag')
      else if (depth === 3) bars += label(x+14,mid+5,node[0],'tag') + label(x+83,mid+5,node[1])
      else bars += label(x+14,mid-6,node[0]+' · '+group.length,'tag') + label(x+14,mid+14,node[1])
      bars += '</g>'
      y += h + gap
    }
  })
  // One equal-width stripe per task, contiguous within each parent.
  for (const t of tasks) for (let d=0; d<3; d++) {
    const from = positions.get(t[d]), to = positions.get(t[d+1])
    const y1 = from.y + unit*(from.group.indexOf(t)+.5)
    const y2 = to.y + unit*(to.group.indexOf(t)+.5)
    const mid = (from.x + to.x)/2
    links += '<path class="ribbon" data-path="'+taskId(t)+'" fill="none" stroke="'+color(t)+'" stroke-width="'+unit+'" d="M'+(from.x+5)+' '+y1+' C'+mid+' '+y1+' '+mid+' '+y2+' '+to.x+' '+y2+'"/>'
  }
  return '<svg aria-hidden="true" class="'+(small?'mobile':'wide')+'" viewBox="0 0 '+width+' '+height+'">'+links+bars+'</svg>'
}

function summary() {
  const radial = mode === 'radial'
  const groups = [...columns[radial ? 1 : 2]].sort((a,b) => members(b).length - members(a).length)
  let marks = '', list = ''
  // Each story encloses one to three equally sized task circles.
  const centers = [[134,122],[353,122],[148,310],[338,310],[68,423],[413,423]]
  groups.forEach((node, i) => {
    const group = members(node)
    const tone = color(group[0])
    list += '<button data-path="'+pathIds(node)+'"><b style="--tone:'+tone+'">'+node[0]+'</b>'+node[1]+' · '+group.length+'</button>'
    if (radial) {
      const r = 211-i*42
      const circumference = Math.PI*2*r
      marks += label(187,245-r,node[0],'tag')
      group.forEach((t,j) => {
        const segment = circumference/6
        marks += '<circle class="slice" data-path="'+taskId(t)+'" cx="240" cy="240" r="'+r+'" fill="none" stroke="'+tone+'" stroke-width="31" stroke-dasharray="'+(segment-4)+' '+circumference+'" transform="rotate('+(-90+j*60)+' 240 240)"/>'
      })
    } else {
      const [x,y] = centers[i]
      const radius = [0,44,77,88][group.length]
      marks += '<circle data-path="'+pathIds(node)+'" cx="'+x+'" cy="'+y+'" r="'+radius+'" stroke="'+tone+'" fill="'+tone+'" fill-opacity=".07"/>'
      marks += label(x-18,y-radius-6,node[0],'tag')
      group.forEach((t,j) => {
        const angle = j*2*Math.PI/group.length + (group.length===3 ? -Math.PI/2 : 0)
        const offset = [0,0,36,42][group.length]
        const cx=x+Math.cos(angle)*offset, cy=y+Math.sin(angle)*offset
        marks += '<g data-path="'+taskId(t)+'"><circle cx="'+cx+'" cy="'+cy+'" r="33" fill="'+tone+'" fill-opacity=".35"/>'+label(cx-21,cy+4,taskId(t),'id')+'</g>'
      })
    }
  })
  return '<div class="summary"><svg aria-hidden="true" viewBox="0 0 480 480">'+marks+'</svg><div>'+list+'</div></div>'
}

function trace(ids) {
  const chosen = tasks.filter(t => ids.includes(taskId(t)))
  for (const item of plot.querySelectorAll('[data-path]')) {
    const match = chosen.some(t => item.dataset.path.includes(taskId(t)))
    item.classList.toggle('dim', !!chosen.length && !match)
    item.classList.toggle('lit', match)
  }
  let description = 'Select a task to follow it back to its quarterly goal.'
  if (chosen.length) {
    const shared = chosen[0].filter(node => chosen.every(t => t.includes(node)))
    description = shared.map(n=>n[1]).join(' → ')
    if (chosen.length === 1) description += ' · ' + agents[tasks.indexOf(chosen[0])]
    if (chosen.length > 1) description += ' · '+chosen.length+' tasks'
  }
  document.querySelector('#trail').textContent = description
}

function renderFlow() {
  document.querySelector('#guide').textContent = {
    flow: 'QBR goals → AI epics → stories → tasks. Wider bands carry more tasks. Select a task to see its agent and goal.',
    radial: 'AI epics sorted by task count, largest first. Each segment is one task. Select a segment to see its story.',
    pack: 'Each circle groups the tasks in one story. Select a task to trace it back to its quarterly goal.'
  }[mode]
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',String(b.dataset.mode===mode))
  plot.innerHTML = mode==='flow' ? sankey() : summary()
  trace(pick.value)
}
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => {
  mode = b.dataset.mode
  renderFlow()
}
plot.onclick = event => {
  const ids = event.target.closest('[data-path]')?.dataset.path || ''
  if (ids && ![...pick.options].some(o=>o.value===ids)) return
  pick.value = pick.value === ids ? '' : ids
  trace(pick.value)
}
for (const column of columns.slice(0,3)) for (const node of column) {
  const ids = pathIds(node)
  if (ids.includes(' ')) pick.add(new Option(node.slice(0,2).join(' · '), ids))
}
pick.onchange = () => trace(pick.value)
mobile.addEventListener('change',renderFlow)
renderFlow()
document.querySelector('#flow').hidden = false
