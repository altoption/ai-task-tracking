const captions = {
  home: ['Graphite', 'See what needs you, then open Kanban or a chart for the whole workspace.'],
  project: ['Paper', 'Move cards between status columns on a project’s Kanban board.'],
  issue: ['Midnight', 'Follow a Sankey branch from the pricing page epic to an individual task.'],
  radial: ['Light', 'Compare issue counts by status. Select a ring in the app to see the matching work.'],
  circles: ['Plum', 'Each circle is an issue. Find a status group and open any issue in it.']
}
const tabs = document.querySelectorAll('[data-view]')
const screenshot = document.querySelector('figure img')
for (const tab of tabs) {
  tab.onclick = () => {
    const view = tab.dataset.view
    for (const item of tabs) item.setAttribute('aria-pressed', String(item === tab))
    screenshot.src = view + '.png'
    screenshot.parentElement.href = screenshot.src
    const [theme, caption] = captions[view]
    screenshot.alt = tab.textContent + ' in the ' + theme + ' theme. ' + caption
    document.querySelector('#tour figcaption small').textContent = theme + ' theme'
    document.querySelector('#tour figcaption span').textContent = caption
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
