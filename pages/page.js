const waves = document.querySelector('#waves')
for (const direction of [-1, 1]) {
  const group = document.createElementNS(waves.namespaceURI, 'g')
  for (let i = 0; i < 32; i++) {
    const line = document.createElementNS(waves.namespaceURI, 'path')
    const y = 200 + direction * (i * 5 - 75)
    line.setAttribute('d', 'M-10 ' + y + ' Q120 ' + (420-y) + ' 345 ' + (y-80) +
      ' H855 Q1080 ' + (420-y) + ' 1210 ' + y)
    line.setAttribute('stroke', '#83dca9')
    line.setAttribute('opacity', '.6')
    line.setAttribute('fill', 'none')
    group.append(line)
  }
  waves.append(group)
}

const captions = {
  home: 'Spot a stalled issue, a failing check and a question from an agent in one view.',
  project: 'See how work is grouped by status and which steps belong to each epic.',
  issue: 'Read the issue history and add your decision where the next agent will find it.'
}
const tabs = document.querySelectorAll('[data-view]')
const screenshot = document.querySelector('figure img')
for (const tab of tabs) {
  tab.onclick = () => {
    const view = tab.dataset.view
    for (const item of tabs) item.setAttribute('aria-pressed', String(item === tab))
    screenshot.src = view + '.png'
    screenshot.parentElement.href = screenshot.src
    screenshot.alt = tab.textContent + ' in AI Task Tracking'
    document.querySelector('figcaption').textContent = captions[view]
  }
}

const copy = document.querySelector('#copy')
copy.onclick = async () => {
  const command = document.querySelector('#cmd')
  try {
    await navigator.clipboard.writeText(command.textContent)
    copy.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(command)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    copy.textContent = 'Selected — copy manually'
  }
  setTimeout(() => { copy.textContent = 'Copy command' }, 2500)
}
