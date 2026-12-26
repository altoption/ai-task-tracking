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
// Each milestone records how many tasks have closed, in display order.
// Performance outcomes are fictional review results, independent of task counts.
const milestones = [
  [1, 0, 'Maya · Product lead', 'Sets two goals for Q3. Follow the work with the timeline.', [0,1]],
  [2, 1, 'Codex · Agent', 'Reproduces the checkout crash and writes a failing test.', [1,2]],
  [3, 3, 'Claude Code · Agent', 'Fixes cart totals and prepares a pull request.', [3,4]],
  [4, 4, 'Eli · Engineer', 'Pauses the merge to check whether a retry can double-charge a customer.', [4]],
  [5, 5, 'Cursor + Codex · Agents', 'Run keyboard and browser checks against the fix.', [5,6]],
  [6, 7, 'Codex · Agent', 'Attaches test evidence to the release review.', [7]],
  [7, 8, 'Eli · Engineer', 'Confirms release time fell from 4 days to 2. First goal met.', [8]],
  [8, 9, 'Gemini CLI · Agent', 'Flags disputed charges for human review.', [9]],
  [9, 9, 'Sam · Support lead', 'Keeps charge disputes with people and approves routine refunds for AI.', [9,10]],
  [10, 10, 'Gemini CLI · Agent', 'Adds policy citations to automated refund replies.', [10]],
  [11, 11, 'Cursor · Agent', 'Updates the help article from resolved cases.', [11]],
  [12, 12, 'Sam · Support lead', 'Audits 100 tickets. Agents resolved 83 without a handoff.', []],
  [13, 12, 'Maya · Product lead', 'Closes Q3. Release time halved and AI resolved 83% of tickets.', []]
]
const shortTitles = ['Group reports','Repro crash','Write test','Fix totals','Open PR','Run tests','Check keys','Post evidence','Sort refunds','Flag disputes','Cite policy','Update docs']
const agents = ['Claude Code','Codex','Codex','Claude Code','Claude Code','Codex','Cursor','Codex','Gemini CLI','Sam · Support lead','Gemini CLI','Cursor']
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

// Layout follows https://observablehq.com/@d3/sankey/2. Aggregate leaves
// into one weighted link per parent/child pair, retaining task IDs for tracing.
const layout = window.chartLayout
function sankey() {
  const small = mobile.matches
  const width = small ? 340 : 1160
  const height = small ? 432 : 520
  const nodes = columns.flat().map(row => ({row, id: row[0]}))
  const links = columns.slice(1).flatMap((column, depth) => column.map(row => {
    const group = members(row)
    return {source:group[0][depth][0], target:row[0], value:group.length}
  }))
  layout.sankey().nodeId(n => n.id).nodeWidth(small ? 5 : 9)
    .nodeSort(null).nodePadding(small ? 17 : 20)
    .extent([[2,34],[small ? 235 : 817,height-12]])({nodes,links})

  const curve = layout.sankeyLinkHorizontal()
  const tone = n => n.depth ? color(members(n.row)[0]) : '#dceee3'
  const headings = ['QBRs','AI EPICS','STORIES','TASKS'].map((text,depth) =>
    label(nodes.find(n=>n.depth===depth).x0,14,text,'tag')).join('')
  let pulses = ""
  const ribbons = links.map(({source,target,width,index},i) => {
    const gradient = '<linearGradient gradientUnits="userSpaceOnUse" x1="'+source.x1+'" x2="'+target.x0+'" id="band'+index+'"><stop stop-color="'+tone(source)+'"/><stop offset="1" stop-color="'+tone(target)+'"/></linearGradient>'
    pulses += '<path class="pulse" data-pulse="'+pathIds(target.row)+'" fill="none" d="'+curve(links[i])+'"/>'
    return gradient + '<path class="ribbon" data-path="'+pathIds(target.row)+'" fill="none" stroke="url(#band'+index+')" stroke-width="'+width+'" d="'+curve(links[i])+'"/>'
  }).join('')
  const bars = nodes.map(n => {
    const {x0,x1,y0,y1,row,depth,value} = n
    const mid = (y0+y1)/2
    const x = x1 + (small ? 5 : 10)
    let text
    if (small && depth === 3) {
      text = label(x,mid-2,n.id,'tag') + label(x,mid+11,shortTitles[tasks.indexOf(members(row)[0])])
    } else if (small) {
      text = label(x,mid+4,n.id,'tag')
    } else if (depth === 3) {
      text = label(x,mid+5,n.id,'tag') + label(x+68,mid+5,row[1])
    } else {
      text = label(x,mid-6,n.id+' · '+value,'tag') + label(x,mid+14,row[1])
    }
    if (depth === 3) {
      text += '<text class="status" x="'+(small ? 337 : 1146)+'" y="'+(mid+5)+'" text-anchor="end"></text>'
    }
    return '<g data-path="'+pathIds(row)+'" style="--tone:'+tone(n)+'">'+
      '<rect x="'+x0+'" y="'+y0+'" width="'+(x1-x0)+'" height="'+(y1-y0)+'" fill="'+tone(n)+'"/>'+
      '<rect x="'+x0+'" y="'+(mid-14)+'" width="'+(small ? 70 : 230)+'" height="28" fill="transparent"/>'+text+'</g>'
  }).join('')
  return '<svg aria-hidden="true" class="'+(small?'mobile':'wide')+'" viewBox="0 0 '+width+' '+height+'">'+headings+ribbons+pulses+bars+'</svg>'
}

function radialBars(groups) {
  const step = 2*Math.PI/(1+Math.max(...groups.map(n=>members(n).length)))
  const arc = layout.arc().cornerRadius(4).padAngle(.02)
  return groups.map((node,i) => {
    const r = 211-i*42
    return label(187,245-r,node[0],'tag') + members(node).map((t,j) => {
      const path = arc({innerRadius:r-16,outerRadius:r+16,startAngle:j*step,endAngle:(j+1)*step})
      return '<path transform="translate(240 240)" data-path="'+taskId(t)+'" fill="'+color(t)+'" d="'+path+'"/>'
    }).join('')
  }).join('')
}

function packedStories(groups) {
  const root = layout.hierarchy({children:groups.map(row=>({
    row, children:members(row).map(task=>({task}))
  }))}).count()
  layout.pack().size([480,480]).padding(18)(root)
  return root.descendants().slice(1).map(({data,x,y,r}) => {
    const t = data.task
    const row = t ? t[3] : data.row
    const tone = color(t || members(row)[0])
    return '<g data-path="'+pathIds(row)+'"><circle cx="'+x+'" cy="'+y+'" r="'+r+
      '" fill="'+tone+'" fill-opacity="'+(t ? .38 : .06)+'" stroke="'+tone+'"/>'+
      label(x-21,t ? y+4 : y-r+8,row[0],t?'id':'tag')+'</g>'
  }).join('')
}

function summary() {
  const radial = mode === 'radial'
  const groups = [...columns[radial ? 1 : 2]].sort((a,b) => members(b).length - members(a).length)
  const marks = radial ? radialBars(groups) : packedStories(groups)
  const list = groups.map(node => {
    const group = members(node)
    return '<button data-path="'+pathIds(node)+'"><b style="--tone:'+color(group[0])+'">'+node[0]+'</b>'+node[1]+' · '+group.length+'</button>'
  }).join('')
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
  paintProgress()
}
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => {
  mode = b.dataset.mode
  renderFlow()
}
plot.onpointerover = event => {
  if (event.pointerType === 'mouse' && !pick.value) {
    trace(event.target.closest('[data-path]')?.dataset.path || '')
  }
}
plot.onpointerleave = () => trace(pick.value)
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

const flow = document.querySelector('#flow')
const stage = document.querySelector('#stage')
const timeline = document.querySelector('#timeline')
const last = milestones.length - 1
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
timeline.max = last
let step = 0

function paintProgress() {
  const [week, count, actor, update, active] = milestones[step]
  const goals = week === 13 ? 2 : week >= 7 ? 1 : 0
  document.querySelector('#week').textContent = 'Week ' + week + ' / 13'
  document.querySelector('#actor').textContent = actor
  document.querySelector('#update').textContent = update
  document.querySelector('#score').textContent = count + '/12 tasks · ' + goals + '/2 goals'
  timeline.value = step
  timeline.setAttribute('aria-valuetext','Week '+week+'. '+actor+'. '+update)
  const live = active.map(i=>taskId(tasks[i]))
  const done = tasks.slice(0,count).map(taskId)
  for (const path of plot.querySelectorAll('[data-pulse]')) {
    path.classList.toggle('running',live.some(id=>path.dataset.pulse.includes(id)))
  }
  for (const mark of plot.querySelectorAll('[data-path]')) {
    const ids = mark.dataset.path.split(' ')
    const finished = ids.filter(id=>done.includes(id)).length
    const working = ids.some(id=>live.includes(id))
    const isGoal = mark.dataset.path === pathIds(plan[0]) || mark.dataset.path === pathIds(plan[1])
    const complete = isGoal ? (mark.dataset.path===pathIds(plan[0]) ? goals>=1 : goals===2) : finished===ids.length
    mark.classList.toggle('working', working)
    mark.classList.toggle('complete', complete)
    const status = mark.querySelector('.status')
    if (status) status.textContent = complete ? '✓' : working ? '●' : '·'
    const tag = mark.querySelector('.tag')
    if (tag && mode==='flow' && !status) {
      const id = tag.textContent.split(' ')[0]
      tag.textContent = id + (complete ? ' ✓' : mobile.matches ? '' : ' · '+finished+'/'+ids.length)
    }
  }
}

// Normal document scrolling drives the sticky scene. No wheel or touch interception.
function distance() {
  return flow.offsetHeight - stage.offsetHeight
}
function seek(value) {
  step = Math.min(last,Math.max(0,value))
  paintProgress()
  if (distance()>100 && !reduced.matches) {
    const top = window.scrollY + flow.getBoundingClientRect().top
    window.scrollTo({top:top + step/last*distance(),behavior:'instant'})
  }
}
function followScroll() {
  const length = distance()
  if (reduced.matches || length<100) return
  const relative = -flow.getBoundingClientRect().top/length
  const next = Math.round(Math.min(1,Math.max(0,relative))*last)
  if (step!==next) {
    step = next
    paintProgress()
  }
}
timeline.oninput = () => seek(Number(timeline.value))
document.querySelector('#previous').onclick = () => seek(step-1)
document.querySelector('#next').onclick = () => seek(step+1)
window.addEventListener('scroll',followScroll,{passive:true})
window.addEventListener('resize',followScroll)
flow.hidden = false
renderFlow()
followScroll()
